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
// signers: [owner, agent, poor, oracle, attacker, auditor]
async function deploy() {
  const [owner, agent, poor, oracle, attacker, auditor] = await ethers.getSigners();
  const token: any = await (await ethers.getContractFactory("SealedJudgmentToken")).deploy();
  const bank: any = await (await ethers.getContractFactory("DragonSealedBankV12")).deploy(await token.getAddress(), oracle.address);
  return { owner, agent, poor, oracle, attacker, auditor, token, bank, addr: await bank.getAddress() };
}
async function mandate(bank:any, addr:string, owner:any, who:any, limit=50000n, expiry?:number) {
  const now = await time.latest();
  const e = await enc64(addr, owner, [limit, 1n, 500n, BigInt(expiry ?? now + 3600)]);
  await bank.connect(owner).setMandate(who.address, e.handles[0], e.handles[1], e.handles[2], e.handles[3], e.inputProof);
}
async function credit(bank:any, addr:string, oracle:any, who:any, score:bigint) {
  const c = await enc32(addr, oracle, score);
  await bank.connect(oracle).setCreditScore(who.address, c.handles[0], c.inputProof);
}

describe("DragonSealedBankV12 completed", function () {
  it("mandate + credit gate: within limit ok, over limit blocked, wrong asset blocked, expired blocked, low credit tighter", async function () {
    const { owner, agent, poor, oracle, bank, addr } = await deploy();
    await mandate(bank, addr, owner, agent);
    await mandate(bank, addr, owner, poor);
    await credit(bank, addr, oracle, agent, 8000n);
    await credit(bank, addr, oracle, poor, 1000n);
    const check = async (who: any, amount: bigint, asset: bigint) => {
      const x = await enc64(addr, who, [amount, asset]);
      await bank.connect(who).checkAction(owner.address, x.handles[0], x.handles[1], x.inputProof);
      return bit(await bank.lastDecision(who.address));
    };
    expect(await check(agent, 40000n, 1n)).to.equal(true);
    expect(await check(agent, 60000n, 1n)).to.equal(false);
    expect(await check(agent, 1000n, 2n)).to.equal(false);
    expect(await check(poor, 40000n, 1n)).to.equal(false);
    expect(await check(poor, 4000n, 1n)).to.equal(true);
    await time.increase(3700);
    expect(await check(agent, 1000n, 1n)).to.equal(false);
  });

  it("sealed liquidation threshold by credit tier", async function () {
    const { agent, oracle, bank, addr } = await deploy();
    await credit(bank, addr, oracle, agent, 1000n); // liquidation 200bps
    const liq = async (loss: bigint) => {
      const x = await enc64(addr, agent, [loss]);
      await bank.connect(agent).checkLiquidation(x.handles[0], x.inputProof);
      return bit(await bank.lastDecision(agent.address));
    };
    expect(await liq(150n)).to.equal(false);
    expect(await liq(250n)).to.equal(true);
  });

  it("selective audit expires; performance fee only when target met, capped by mandate", async function () {
    const { owner, agent, oracle, auditor, token, bank, addr } = await deploy();
    const now = await time.latest();
    await bank.connect(owner).grantAudit(auditor.address, now + 600);
    expect(await bank.canAudit(owner.address, auditor.address)).to.equal(true);
    await time.increase(700);
    expect(await bank.canAudit(owner.address, auditor.address)).to.equal(false);
    // fund vault + mandate limit 50000 (fee cap), credit not needed for fee
    await token.connect(owner).claimFaucet();
    await token.connect(owner).setOperator(addr, now + 86400);
    let e = await enc64(addr, owner, [500000n]);
    await bank.connect(owner).depositVault(e.handles[0], e.inputProof);
    await mandate(bank, addr, owner, agent);
    const fee = async (achieved: bigint, amount: bigint) => {
      const x = await enc64(addr, owner, [achieved, 1000n, amount]);
      await bank.connect(owner).performanceFee(agent.address, x.handles[0], x.handles[1], x.handles[2], x.inputProof);
      return fhevm.userDecryptEuint(FhevmType.euint64, await bank.lastFee(agent.address), addr, agent);
    };
    expect(await fee(1200n, 77n)).to.equal(77n);
    expect(await fee(500n, 77n)).to.equal(0n);
    expect(await fee(1200n, 999999n)).to.equal(50000n); // capped by mandate spendLimit
  });

  it("real confidential token settlement: fund draw, insurance, position, order; blocked transfers 0; cumulative draw cap", async function () {
    const { owner, agent, oracle, token, bank, addr } = await deploy();
    const taddr = await token.getAddress();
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
    await mandate(bank, addr, owner, agent); // spendLimit 50000
    await credit(bank, addr, oracle, agent, 8000n); // fundLimit 100000, mandate is tighter
    const act = async (action:number, amount:bigint, asset=1n) => {
      const x = await enc64(addr, agent, [amount, asset]);
      await bank.connect(agent).executeAction(owner.address, action, x.handles[0], x.handles[1], x.inputProof);
      return moved(agent);
    };
    const before = await bal(agent);
    expect(await act(0, 40000n)).to.equal(40000n);
    expect(await bal(agent)).to.equal(before + 40000n);
    expect(await act(1, 1000n)).to.equal(1000n);
    expect(await act(2, 2000n)).to.equal(2000n);
    expect(await act(3, 3000n)).to.equal(3000n);
    expect(await bal(agent)).to.equal(before + 34000n);
    expect(await act(0, 60000n)).to.equal(0n); // over mandate
    expect(await act(1, 1000n, 2n)).to.equal(0n); // wrong asset
    // cumulative: already drew 40000 of 100000 fundLimit; draw 40000 ok (total 80000), next 40000 blocked (total would be 120000)
    expect(await act(0, 40000n)).to.equal(40000n);
    expect(await act(0, 40000n)).to.equal(0n);
    expect(await bal(agent)).to.equal(before + 74000n);
  });

  it("adversarial: agent cannot self-set credit; outsider cannot drain performance fee", async function () {
    const { owner, agent, oracle, attacker, bank, addr } = await deploy();
    await mandate(bank, addr, owner, agent);
    // agent tries to give itself a perfect score
    const mustRevert = async (fn: () => Promise<any>, needle: string) => {
      try { await fn(); } catch (err: any) {
        expect(String(err?.message ?? err)).to.include(needle);
        return;
      }
      throw new Error("expected revert containing: " + needle);
    };
    let c = await enc32(addr, agent, 10000n);
    await mustRevert(() => bank.connect(agent).setCreditScore(agent.address, c.handles[0], c.inputProof), "only score oracle");
    c = await enc32(addr, attacker, 10000n);
    await mustRevert(() => bank.connect(attacker).setCreditScore(attacker.address, c.handles[0], c.inputProof), "only score oracle");
    let x = await enc64(addr, attacker, [999999n, 1n, 999999n]);
    await mustRevert(() => bank.connect(attacker).performanceFee(attacker.address, x.handles[0], x.handles[1], x.handles[2], x.inputProof), "only owner");
    x = await enc64(addr, agent, [999999n, 1n, 999999n]);
    await mustRevert(() => bank.connect(agent).performanceFee(agent.address, x.handles[0], x.handles[1], x.handles[2], x.inputProof), "only owner");
    // oracle path still works
    await credit(bank, addr, oracle, agent, 8000n);
  });
});
