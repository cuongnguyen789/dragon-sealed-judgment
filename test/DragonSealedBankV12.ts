import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { expect } from "chai";
const time={latest:async()=>(await ethers.provider.getBlock("latest"))!.timestamp,increase:async(n:number)=>{await ethers.provider.send("evm_increaseTime",[n]);await ethers.provider.send("evm_mine",[]);}};

async function enc64(addr: string, s: any, vals: bigint[]) {
  const i = fhevm.createEncryptedInput(addr, s.address);
  for (const v of vals) i.add64(v);
  return i.encrypt();
}
async function enc32(addr: string, s: any, v: bigint) {
  const i = fhevm.createEncryptedInput(addr, s.address);
  i.add32(v);
  return i.encrypt();
}
async function bit(handle: any) {
  const res = await fhevm.publicDecrypt([handle]);
  return Object.values(res.clearValues)[0];
}

describe("DragonSealedBankV12 experimental", function () {
  it("mandate + credit gate: within limit ok, over limit blocked, wrong asset blocked, expired blocked, low credit tighter", async function () {
    const [owner, agent, poor] = await ethers.getSigners();
    const token: any = await (await ethers.getContractFactory("SealedJudgmentToken")).deploy();
    const bank: any = await (await ethers.getContractFactory("DragonSealedBankV12")).deploy(await token.getAddress());
    const addr = await bank.getAddress();
    const now = await time.latest();
    // mandate: limit 50000, asset 1, stopLoss 500bps, expiry now+1h
    let e = await enc64(addr, owner, [50000n, 1n, 500n, BigInt(now + 3600)]);
    await bank.connect(owner).setMandate(agent.address, e.handles[0], e.handles[1], e.handles[2], e.handles[3], e.inputProof);
    e = await enc64(addr, owner, [50000n, 1n, 500n, BigInt(now + 3600)]);
    await bank.connect(owner).setMandate(poor.address, e.handles[0], e.handles[1], e.handles[2], e.handles[3], e.inputProof);
    // credit: agent good 8000, poor low 1000
    let c = await enc32(addr, agent, 8000n);
    await bank.connect(agent).setCreditScore(c.handles[0], c.inputProof);
    c = await enc32(addr, poor, 1000n);
    await bank.connect(poor).setCreditScore(c.handles[0], c.inputProof);

    const check = async (who: any, amount: bigint, asset: bigint) => {
      const x = await enc64(addr, who, [amount, asset]);
      await bank.connect(who).checkAction(owner.address, x.handles[0], x.handles[1], x.inputProof);
      return bit(await bank.lastDecision(who.address));
    };
    expect(await check(agent, 40000n, 1n)).to.equal(true);   // within mandate + credit
    expect(await check(agent, 60000n, 1n)).to.equal(false);  // over mandate limit
    expect(await check(agent, 1000n, 2n)).to.equal(false);   // wrong asset
    expect(await check(poor, 40000n, 1n)).to.equal(false);   // low credit fund limit 5000
    expect(await check(poor, 4000n, 1n)).to.equal(true);     // within tight limit
    await time.increase(3700);
    expect(await check(agent, 1000n, 1n)).to.equal(false);   // expired mandate
  });

  it("sealed liquidation threshold by credit tier", async function () {
    const [, agent] = await ethers.getSigners();
    const token: any = await (await ethers.getContractFactory("SealedJudgmentToken")).deploy();
    const bank: any = await (await ethers.getContractFactory("DragonSealedBankV12")).deploy(await token.getAddress());
    const addr = await bank.getAddress();
    const c = await enc32(addr, agent, 1000n); // liquidation 200bps
    await bank.connect(agent).setCreditScore(c.handles[0], c.inputProof);
    const liq = async (loss: bigint) => {
      const x = await enc64(addr, agent, [loss]);
      await bank.connect(agent).checkLiquidation(x.handles[0], x.inputProof);
      return bit(await bank.lastDecision(agent.address));
    };
    expect(await liq(150n)).to.equal(false);
    expect(await liq(250n)).to.equal(true);
  });

  it("selective audit expires; performance fee only when target met", async function () {
    const [owner, agent, auditor] = await ethers.getSigners();
    const token: any = await (await ethers.getContractFactory("SealedJudgmentToken")).deploy();
    const bank: any = await (await ethers.getContractFactory("DragonSealedBankV12")).deploy(await token.getAddress());
    const addr = await bank.getAddress();
    const now = await time.latest();
    await bank.connect(owner).grantAudit(auditor.address, now + 600);
    expect(await bank.canAudit(owner.address, auditor.address)).to.equal(true);
    await time.increase(700);
    expect(await bank.canAudit(owner.address, auditor.address)).to.equal(false);

    const fee = async (achieved: bigint) => {
      const x = await enc64(addr, agent, [achieved, 1000n, 77n]);
      await bank.connect(agent).performanceFee(x.handles[0], x.handles[1], x.handles[2], x.inputProof);
      return fhevm.userDecryptEuint(FhevmType.euint64, await bank.lastFee(agent.address), addr, agent);
    };
    expect(await fee(1200n)).to.equal(77n);
    expect(await fee(500n)).to.equal(0n);
  });

  it("real confidential token settlement: fund draw, insurance, position, order; blocked transfers 0", async function () {
    const [owner, agent] = await ethers.getSigners();
    const token: any = await (await ethers.getContractFactory("SealedJudgmentToken")).deploy();
    const bank: any = await (await ethers.getContractFactory("DragonSealedBankV12")).deploy(await token.getAddress());
    const addr = await bank.getAddress(); const taddr = await token.getAddress();
    const now = await time.latest();
    await token.connect(owner).claimFaucet(); await token.connect(agent).claimFaucet();
    const until = now + 86400;
    await token.connect(owner).setOperator(addr, until);
    await token.connect(agent).setOperator(addr, until);
    const bal = async (s:any)=>fhevm.userDecryptEuint(FhevmType.euint64, await token.confidentialBalanceOf(s.address), taddr, s);
    const moved = async (s:any)=>fhevm.userDecryptEuint(FhevmType.euint64, await bank.lastTransferred(s.address), addr, s);
    let e = await enc64(addr, owner, [500000n]);
    await bank.connect(owner).depositVault(e.handles[0], e.inputProof);
    expect(await moved(owner)).to.equal(500000n);
    e = await enc64(addr, owner, [50000n, 1n, 500n, BigInt(now + 3600)]);
    await bank.connect(owner).setMandate(agent.address, e.handles[0], e.handles[1], e.handles[2], e.handles[3], e.inputProof);
    const c = await enc32(addr, agent, 8000n);
    await bank.connect(agent).setCreditScore(c.handles[0], c.inputProof);
    const act = async (action:number, amount:bigint, asset=1n) => {
      const x = await enc64(addr, agent, [amount, asset]);
      await bank.connect(agent).executeAction(owner.address, action, x.handles[0], x.handles[1], x.inputProof);
      return moved(agent);
    };
    const before = await bal(agent);
    expect(await act(0, 40000n)).to.equal(40000n); // fund draw vault -> agent
    expect(await bal(agent)).to.equal(before + 40000n);
    expect(await act(1, 1000n)).to.equal(1000n); // insurance premium agent -> vault
    expect(await act(2, 2000n)).to.equal(2000n); // position margin
    expect(await act(3, 3000n)).to.equal(3000n); // order margin
    expect(await bal(agent)).to.equal(before + 34000n);
    expect(await act(0, 60000n)).to.equal(0n); // over mandate: encrypted 0
    expect(await act(1, 1000n, 2n)).to.equal(0n); // wrong asset: encrypted 0
    expect(await bal(agent)).to.equal(before + 34000n);
  });
});
