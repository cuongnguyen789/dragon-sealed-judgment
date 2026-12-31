import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { expect } from "chai";
const time={latest:async()=>(await ethers.provider.getBlock("latest"))!.timestamp,increase:async(n:number)=>{await ethers.provider.send("evm_increaseTime",[n]);await ethers.provider.send("evm_mine",[]);}};
async function enc64(addr:string,s:any,vals:bigint[]){const i=fhevm.createEncryptedInput(addr,s.address);for(const v of vals)i.add64(v);return i.encrypt();}
async function enc32(addr:string,s:any,v:bigint){const i=fhevm.createEncryptedInput(addr,s.address);i.add32(v);return i.encrypt();}
async function bit(h:any){const r=await fhevm.publicDecrypt([h]);return Object.values(r.clearValues)[0];}
async function mustRevert(fn:()=>Promise<any>,needle:string){try{await fn();}catch(e:any){expect(String(e?.message??e)).to.include(needle);return;}throw new Error("expected revert: "+needle);}
// signers: [owner, agent, poor, oracle, attacker, auditor]
async function deploy(){
  const [owner,agent,poor,oracle,attacker,auditor]=await ethers.getSigners();
  const token:any=await (await ethers.getContractFactory("SealedJudgmentToken")).deploy();
  const bank:any=await (await ethers.getContractFactory("DragonSealedBankV12")).deploy(await token.getAddress(),oracle.address);
  return {owner,agent,poor,oracle,attacker,auditor,token,bank,addr:await bank.getAddress()};
}
async function mandate(bank:any,addr:string,owner:any,who:any,limit=50000n,expiry?:number,perfTarget=1000n,perfFee=77n,stopLoss=500n){
  const now=await time.latest();
  const e=await enc64(addr,owner,[limit,1n,stopLoss,BigInt(expiry??now+3600),perfTarget,perfFee]);
  await bank.connect(owner).setMandate(who.address,...e.handles,e.inputProof);
}
async function credit(bank:any,addr:string,oracle:any,who:any,score:bigint){
  const c=await enc32(addr,oracle,score);
  await bank.connect(oracle).setCreditScore(who.address,c.handles[0],c.inputProof);
}
async function fundVault(ctx:any,amount=500000n){
  const {owner,token,bank,addr}=ctx;const now=await time.latest();
  await token.connect(owner).claimFaucet();
  await token.connect(owner).setOperator(addr,now+86400);
  const e=await enc64(addr,owner,[amount]);
  await bank.connect(owner).depositVault(e.handles[0],e.inputProof);
}

describe("DragonSealedBankV12 revised (diem-tru fixes)",function(){
  it("mandate + credit gate incl. cumulative in checkAction, expired, wrong asset, low credit",async function(){
    const {owner,agent,poor,oracle,bank,addr}=await deploy();
    await mandate(bank,addr,owner,agent);await mandate(bank,addr,owner,poor);
    await credit(bank,addr,oracle,agent,8000n);await credit(bank,addr,oracle,poor,1000n);
    const check=async(who:any,amount:bigint,asset:bigint)=>{const x=await enc64(addr,who,[amount,asset]);await bank.connect(who).checkAction(owner.address,x.handles[0],x.handles[1],x.inputProof);return bit(await bank.lastDecision(who.address));};
    expect(await check(agent,40000n,1n)).to.equal(true);
    expect(await check(agent,60000n,1n)).to.equal(false);
    expect(await check(agent,1000n,2n)).to.equal(false);
    expect(await check(poor,40000n,1n)).to.equal(false);
    expect(await check(poor,4000n,1n)).to.equal(true);
    await time.increase(3700);
    expect(await check(agent,1000n,1n)).to.equal(false);
  });

  it("premium/margin bps priced automatically by credit tier",async function(){
    const ctx=await deploy();const {owner,agent,poor,oracle,token,bank,addr}=ctx;
    await fundVault(ctx);
    const now=await time.latest();
    await token.connect(agent).claimFaucet();await token.connect(poor).claimFaucet();
    await token.connect(agent).setOperator(addr,now+86400);await token.connect(poor).setOperator(addr,now+86400);
    await mandate(bank,addr,owner,agent);await mandate(bank,addr,owner,poor);
    await credit(bank,addr,oracle,agent,8000n); // premium 100bps, margin 1000bps
    await credit(bank,addr,oracle,poor,1000n);  // premium 800bps, margin 5000bps, fundLimit 5000
    const moved=async(s:any)=>fhevm.userDecryptEuint(FhevmType.euint64,await bank.lastTransferred(s.address),addr,s);
    const act=async(who:any,action:number,amount:bigint)=>{const x=await enc64(addr,who,[amount,1n]);await bank.connect(who).executeAction(owner.address,action,x.handles[0],x.handles[1],x.inputProof);return moved(who);};
    expect(await act(agent,1,40000n)).to.equal(400n);   // cover 40000 * 100/10000
    expect(await act(agent,2,20000n)).to.equal(2000n);  // notional 20000 * 1000/10000
    expect(await act(agent,3,30000n)).to.equal(3000n);  // order margin same bps
    expect(await act(poor,1,4000n)).to.equal(320n);     // cover 4000 * 800/10000
    expect(await act(poor,2,4000n)).to.equal(2000n);    // notional 4000 * 5000/10000
    expect(await act(agent,1,60000n)).to.equal(0n);     // over mandate: charged 0, no mispricing
  });

  it("settlement + cumulative cap; re-scoring does not reset drawn total",async function(){
    const ctx=await deploy();const {owner,agent,oracle,token,bank,addr}=ctx;
    await fundVault(ctx);
    const now=await time.latest();
    await token.connect(agent).claimFaucet();await token.connect(agent).setOperator(addr,now+86400);
    const taddr=await token.getAddress();
    const bal=async(s:any)=>fhevm.userDecryptEuint(FhevmType.euint64,await token.confidentialBalanceOf(s.address),taddr,s);
    const moved=async(s:any)=>fhevm.userDecryptEuint(FhevmType.euint64,await bank.lastTransferred(s.address),addr,s);
    await mandate(bank,addr,owner,agent);
    await credit(bank,addr,oracle,agent,8000n);
    const act=async(action:number,amount:bigint,asset=1n)=>{const x=await enc64(addr,agent,[amount,asset]);await bank.connect(agent).executeAction(owner.address,action,x.handles[0],x.handles[1],x.inputProof);return moved(agent);};
    const before=await bal(agent);
    expect(await act(0,40000n)).to.equal(40000n);
    expect(await act(0,40000n)).to.equal(40000n);
    expect(await act(0,40000n)).to.equal(0n); // cumulative 120000 > 100000
    await credit(bank,addr,oracle,agent,9000n); // re-score must not reset
    expect(await act(0,40000n)).to.equal(0n);
    expect(await act(0,20000n)).to.equal(20000n); // exactly to cap
    expect(await bal(agent)).to.equal(before+100000n);
  });

  it("performance fee: locked target/fee + oracle-finalized result only, one claim, capped",async function(){
    const ctx=await deploy();const {owner,agent,oracle,attacker,bank,addr}=ctx;
    await fundVault(ctx);
    await mandate(bank,addr,owner,agent,50000n,undefined,1000n,77n);
    const fee=async()=>fhevm.userDecryptEuint(FhevmType.euint64,await bank.lastFee(agent.address),addr,agent);
    // not finalized yet
    await mustRevert(()=>bank.connect(owner).performanceFee(agent.address,1),"not finalized");
    // owner/agent/attacker cannot record the result
    for(const who of [owner,agent,attacker]){
      const x=await enc64(addr,who,[999999n]);
      await mustRevert(()=>bank.connect(who).recordJudgmentResult(agent.address,1,x.handles[0],x.inputProof),"only score oracle");
    }
    // oracle finalizes achieved 1200 >= locked target 1000
    let x=await enc64(addr,oracle,[1200n]);
    await bank.connect(oracle).recordJudgmentResult(agent.address,1,x.handles[0],x.inputProof);
    // immutable: second write reverts
    x=await enc64(addr,oracle,[0n]);
    await mustRevert(()=>bank.connect(oracle).recordJudgmentResult(agent.address,1,x.handles[0],x.inputProof),"already finalized");
    // anyone can trigger, payout is locked fee 77 to agent
    await bank.connect(attacker).performanceFee(agent.address,1);
    expect(await fee()).to.equal(77n);
    // double claim reverts
    await mustRevert(()=>bank.connect(owner).performanceFee(agent.address,1),"fee already claimed");
    // season 2: target unmet pays 0
    x=await enc64(addr,oracle,[500n]);
    await bank.connect(oracle).recordJudgmentResult(agent.address,2,x.handles[0],x.inputProof);
    await bank.connect(owner).performanceFee(agent.address,2);
    expect(await fee()).to.equal(0n);
    // season 3: fee locked above spend limit is capped by mandate
    await mandate(bank,addr,owner,agent,50000n,undefined,1000n,999999n);
    x=await enc64(addr,oracle,[2000n]);
    await bank.connect(oracle).recordJudgmentResult(agent.address,3,x.handles[0],x.inputProof);
    await bank.connect(owner).performanceFee(agent.address,3);
    expect(await fee()).to.equal(50000n);
  });

  it("audit snapshot: auditor decrypts real values, outsider cannot, later credit not in scope, window expires",async function(){
    const {owner,agent,oracle,attacker,auditor,bank,addr}=await deploy();
    await mandate(bank,addr,owner,agent);
    await credit(bank,addr,oracle,agent,8000n); // fundLimit 100000 premium 100 margin 1000
    const now=await time.latest();
    await bank.connect(agent).grantAudit(auditor.address,now+600);
    expect(await bank.canAudit(agent.address,auditor.address)).to.equal(true);
    const snap=await bank.auditSnapshot(agent.address,auditor.address);
    expect(await fhevm.userDecryptEuint(FhevmType.euint64,snap[1],addr,auditor)).to.equal(100000n);
    expect(await fhevm.userDecryptEuint(FhevmType.euint64,snap[2],addr,auditor)).to.equal(100n);
    expect(await fhevm.userDecryptEuint(FhevmType.euint64,snap[3],addr,auditor)).to.equal(1000n);
    expect(await fhevm.userDecryptEuint(FhevmType.euint64,snap[4],addr,auditor)).to.equal(0n);
    // outsider has no ACL on the snapshot handle
    let denied=false;
    try{await fhevm.userDecryptEuint(FhevmType.euint64,snap[1],addr,attacker);}catch{denied=true;}
    expect(denied).to.equal(true);
    // re-score after grant: auditor cannot decrypt the new credit handles
    await credit(bank,addr,oracle,agent,1000n);
    const handles=await bank.creditHandles(agent.address);
    denied=false;
    try{await fhevm.userDecryptEuint(FhevmType.euint64,handles[0],addr,auditor);}catch{denied=true;}
    expect(denied).to.equal(true);
    // snapshot still shows grant-time values (point-in-time scope)
    expect(await fhevm.userDecryptEuint(FhevmType.euint64,snap[1],addr,auditor)).to.equal(100000n);
    await time.increase(700);
    expect(await bank.canAudit(agent.address,auditor.address)).to.equal(false);
    // past expiry grant reverts
    await mustRevert(()=>bank.connect(agent).grantAudit(auditor.address,now+10),"until in past");
  });

  it("liquidation threshold = tighter of credit bps and mandate stop-loss",async function(){
    const {owner,agent,oracle,bank,addr}=await deploy();
    await mandate(bank,addr,owner,agent,50000n,undefined,1000n,77n,300n); // stopLoss 300
    await credit(bank,addr,oracle,agent,8000n); // liquidation 800 -> threshold 300
    const liq=async(loss:bigint)=>{const x=await enc64(addr,agent,[loss]);await bank.connect(agent).checkLiquidation(owner.address,x.handles[0],x.inputProof);return bit(await bank.lastDecision(agent.address));};
    expect(await liq(250n)).to.equal(false);
    expect(await liq(350n)).to.equal(true);
  });

  it("adversarial: self-set credit reverts, score clamped, pause blocks settlement, only owner pauses",async function(){
    const ctx=await deploy();const {owner,agent,oracle,attacker,bank,addr}=ctx;
    await fundVault(ctx);
    await mandate(bank,addr,owner,agent);
    for(const who of [agent,attacker,owner]){
      const c=await enc32(addr,who,10000n);
      await mustRevert(()=>bank.connect(who).setCreditScore(agent.address,c.handles[0],c.inputProof),"only score oracle");
    }
    await credit(bank,addr,oracle,agent,999999n); // clamped to 10000, top tier
    const handles=await bank.creditHandles(agent.address);
    expect(await fhevm.userDecryptEuint(FhevmType.euint64,handles[0],addr,agent)).to.equal(100000n);
    await mustRevert(()=>bank.connect(attacker).setPaused(true),"only owner");
    await bank.connect(owner).setPaused(true);
    const x=await enc64(addr,agent,[1000n,1n]);
    await mustRevert(()=>bank.connect(agent).executeAction(owner.address,0,x.handles[0],x.handles[1],x.inputProof),"paused");
    await bank.connect(owner).setPaused(false);
    const y=await enc64(addr,agent,[1000n,1n]);
    await bank.connect(agent).executeAction(owner.address,0,y.handles[0],y.handles[1],y.inputProof);
    expect(await fhevm.userDecryptEuint(FhevmType.euint64,await bank.lastTransferred(agent.address),addr,agent)).to.equal(1000n);
  });
});
