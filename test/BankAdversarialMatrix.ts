import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { expect } from "chai";

// Table-driven adversarial matrix for DragonSealedBankV12 revised.
// Each row is an independent checked case; CASES counts them explicitly so
// the reported number is cases actually asserted, not mocha `it` blocks.
let CASES = 0;
const time = { latest: async () => (await ethers.provider.getBlock("latest"))!.timestamp,
  increase: async (n: number) => { await ethers.provider.send("evm_increaseTime", [n]); await ethers.provider.send("evm_mine", []); } };
async function enc64(addr: string, s: any, vals: bigint[]) { const i = fhevm.createEncryptedInput(addr, s.address); for (const v of vals) i.add64(v); return i.encrypt(); }
async function enc32(addr: string, s: any, v: bigint) { const i = fhevm.createEncryptedInput(addr, s.address); i.add32(v); return i.encrypt(); }
async function bit(h: any) { const r = await fhevm.publicDecrypt([h]); return Object.values(r.clearValues)[0]; }
async function mustRevert(fn: () => Promise<any>, needle: string) {
  try { await fn(); } catch (e: any) { expect(String(e?.message ?? e)).to.include(needle); CASES++; return; }
  throw new Error("expected revert: " + needle);
}
async function deploy() {
  const [owner, agent, poor, oracle, attacker, auditor] = await ethers.getSigners();
  const token: any = await (await ethers.getContractFactory("SealedJudgmentToken")).deploy();
  const bank: any = await (await ethers.getContractFactory("DragonSealedBankV12")).deploy(await token.getAddress(), oracle.address);
  return { owner, agent, poor, oracle, attacker, auditor, token, bank, addr: await bank.getAddress() };
}
async function mandate(bank: any, addr: string, owner: any, who: any, limit = 50000n, expiry?: number, perfTarget = 1000n, perfFee = 77n, stopLoss = 500n) {
  const now = await time.latest();
  const e = await enc64(addr, owner, [limit, 1n, stopLoss, BigInt(expiry ?? now + 3600), perfTarget, perfFee]);
  await bank.connect(owner).setMandate(who.address, ...e.handles, e.inputProof);
}
async function credit(bank: any, addr: string, oracle: any, who: any, score: bigint) {
  const c = await enc32(addr, oracle, score);
  await bank.connect(oracle).setCreditScore(who.address, c.handles[0], c.inputProof);
}
async function fundVault(ctx: any, amount = 500000n) {
  const { owner, token, bank, addr } = ctx; const now = await time.latest();
  await token.connect(owner).claimFaucet();
  await token.connect(owner).setOperator(addr, now + 86400);
  const e = await enc64(addr, owner, [amount]);
  await bank.connect(owner).depositVault(e.handles[0], e.inputProof);
}

describe("DragonSealedBankV12 revised — adversarial matrix", function () {
  it("credit tier boundaries: score -> fundLimit/premium/margin/liquidation", async function () {
    const { agent, oracle, bank, addr } = await deploy();
    const rows: [bigint, bigint, bigint, bigint, bigint][] = [
      [0n, 5000n, 800n, 5000n, 200n], [1n, 5000n, 800n, 5000n, 200n],
      [3999n, 5000n, 800n, 5000n, 200n], [4000n, 25000n, 300n, 2500n, 500n],
      [6999n, 25000n, 300n, 2500n, 500n], [7000n, 100000n, 100n, 1000n, 800n],
      [10000n, 100000n, 100n, 1000n, 800n], [10001n, 100000n, 100n, 1000n, 800n],
      [4294967295n, 100000n, 100n, 1000n, 800n],
    ];
    for (const [score, fl, prem, marg, liq] of rows) {
      await credit(bank, addr, oracle, agent, score);
      const h = await bank.creditHandles(agent.address);
      expect(await fhevm.userDecryptEuint(FhevmType.euint64, h[0], addr, agent)).to.equal(fl); CASES++;
      expect(await fhevm.userDecryptEuint(FhevmType.euint64, h[1], addr, agent)).to.equal(prem); CASES++;
      expect(await fhevm.userDecryptEuint(FhevmType.euint64, h[2], addr, agent)).to.equal(marg); CASES++;
      void liq; // liquidation handle has no agent ACL by design; checked via decision bit below
    }
  });

  it("mandate/credit gate matrix: amount x asset x tier", async function () {
    const { owner, agent, poor, oracle, bank, addr } = await deploy();
    await mandate(bank, addr, owner, agent); await mandate(bank, addr, owner, poor);
    await credit(bank, addr, oracle, agent, 8000n);   // fundLimit 100000, mandate 50000
    await credit(bank, addr, oracle, poor, 1000n);    // fundLimit 5000
    const check = async (who: any, amount: bigint, asset: bigint) => {
      const x = await enc64(addr, who, [amount, asset]);
      await bank.connect(who).checkAction(owner.address, x.handles[0], x.handles[1], x.inputProof);
      return bit(await bank.lastDecision(who.address));
    };
    const rows: [any, bigint, bigint, boolean][] = [
      [agent, 0n, 1n, true], [agent, 1n, 1n, true], [agent, 49999n, 1n, true],
      [agent, 50000n, 1n, true], [agent, 50001n, 1n, false], [agent, 100000n, 1n, false],
      [agent, 1000n, 0n, false], [agent, 1000n, 2n, false], [agent, 1000n, 999999n, false],
      [poor, 4999n, 1n, true], [poor, 5000n, 1n, true], [poor, 5001n, 1n, false],
      [poor, 50000n, 1n, false], [poor, 1000n, 2n, false], [poor, 0n, 1n, true],
    ];
    for (const [who, amt, asset, want] of rows) { expect(await check(who, amt, asset)).to.equal(want); CASES++; }
  });

  it("expiry matrix: before/at/after mandate expiry", async function () {
    const { owner, agent, oracle, bank, addr } = await deploy();
    const now = await time.latest();
    await mandate(bank, addr, owner, agent, 50000n, now + 100);
    await credit(bank, addr, oracle, agent, 8000n);
    const check = async () => {
      const x = await enc64(addr, agent, [1000n, 1n]);
      await bank.connect(agent).checkAction(owner.address, x.handles[0], x.handles[1], x.inputProof);
      return bit(await bank.lastDecision(agent.address));
    };
    expect(await check()).to.equal(true); CASES++;
    await time.increase(50);
    expect(await check()).to.equal(true); CASES++;
    await time.increase(100);
    expect(await check()).to.equal(false); CASES++;
    await time.increase(10000);
    expect(await check()).to.equal(false); CASES++;
  });

  it("pricing matrix: premium/margin by tier and action, over-limit charges 0", async function () {
    const ctx = await deploy(); const { owner, agent, poor, oracle, token, bank, addr } = ctx;
    await fundVault(ctx);
    const now = await time.latest();
    for (const s of [agent, poor]) { await token.connect(s).claimFaucet(); await token.connect(s).setOperator(addr, now + 86400); }
    await mandate(bank, addr, owner, agent); await mandate(bank, addr, owner, poor);
    await credit(bank, addr, oracle, agent, 8000n);
    await credit(bank, addr, oracle, poor, 5000n); // premium 300, margin 2500, fundLimit 25000
    const moved = async (s: any) => fhevm.userDecryptEuint(FhevmType.euint64, await bank.lastTransferred(s.address), addr, s);
    const act = async (who: any, action: number, amount: bigint) => {
      const x = await enc64(addr, who, [amount, 1n]);
      await bank.connect(who).executeAction(owner.address, action, x.handles[0], x.handles[1], x.inputProof);
      return moved(who);
    };
    const rows: [any, number, bigint, bigint][] = [
      [agent, 1, 10000n, 100n], [agent, 1, 50000n, 500n], [agent, 2, 10000n, 1000n],
      [agent, 3, 10000n, 1000n], [agent, 2, 50000n, 5000n], [agent, 1, 50001n, 0n],
      [poor, 1, 10000n, 300n], [poor, 2, 10000n, 2500n], [poor, 3, 20000n, 5000n],
      [poor, 1, 25001n, 0n], [poor, 2, 25000n, 6250n],
    ];
    for (const [who, action, amt, want] of rows) { expect(await act(who, action, amt)).to.equal(want); CASES++; }
  });

  it("cumulative draw matrix: repeated draws, exact cap, one unit over", async function () {
    const ctx = await deploy(); const { owner, agent, oracle, bank, addr } = ctx;
    await fundVault(ctx);
    await mandate(bank, addr, owner, agent, 100000n);
    await credit(bank, addr, oracle, agent, 8000n); // cap 100000
    const moved = async () => fhevm.userDecryptEuint(FhevmType.euint64, await bank.lastTransferred(agent.address), addr, agent);
    const draw = async (amt: bigint) => {
      const x = await enc64(addr, agent, [amt, 1n]);
      await bank.connect(agent).executeAction(owner.address, 0, x.handles[0], x.handles[1], x.inputProof);
      return moved();
    };
    const rows: [bigint, bigint][] = [
      [30000n, 30000n], [30000n, 30000n], [30000n, 30000n], [10001n, 0n],
      [10000n, 10000n], [1n, 0n], [0n, 0n],
    ];
    for (const [amt, want] of rows) { expect(await draw(amt)).to.equal(want); CASES++; }
    // re-score down then up: drawn total never resets
    await credit(bank, addr, oracle, agent, 1000n);
    expect(await draw(1n)).to.equal(0n); CASES++;
    await credit(bank, addr, oracle, agent, 9000n);
    expect(await draw(1n)).to.equal(0n); CASES++;
  });

  it("liquidation matrix: tighter of credit bps and stop-loss, both directions", async function () {
    const { owner, agent, oracle, bank, addr } = await deploy();
    await credit(bank, addr, oracle, agent, 8000n); // liq 800
    const liq = async (loss: bigint) => {
      const x = await enc64(addr, agent, [loss]);
      await bank.connect(agent).checkLiquidation(owner.address, x.handles[0], x.inputProof);
      return bit(await bank.lastDecision(agent.address));
    };
    await mandate(bank, addr, owner, agent, 50000n, undefined, 1000n, 77n, 300n); // threshold 300
    for (const [loss, want] of [[0n, false], [299n, false], [300n, true], [301n, true], [10000n, true]] as [bigint, boolean][]) {
      expect(await liq(loss)).to.equal(want); CASES++;
    }
    await mandate(bank, addr, owner, agent, 50000n, undefined, 1000n, 77n, 2000n); // threshold 800
    for (const [loss, want] of [[799n, false], [800n, true], [801n, true]] as [bigint, boolean][]) {
      expect(await liq(loss)).to.equal(want); CASES++;
    }
    await credit(bank, addr, oracle, agent, 1000n); // liq 200, stopLoss 2000 -> threshold 200
    for (const [loss, want] of [[199n, false], [200n, true]] as [bigint, boolean][]) {
      expect(await liq(loss)).to.equal(want); CASES++;
    }
  });

  it("oracle/fee matrix: seasons, target met/unmet/exact, cap, double claim, non-oracle writers", async function () {
    const ctx = await deploy(); const { owner, agent, oracle, attacker, bank, addr } = ctx;
    await fundVault(ctx);
    await mandate(bank, addr, owner, agent, 50000n, undefined, 1000n, 77n);
    const fee = async () => fhevm.userDecryptEuint(FhevmType.euint64, await bank.lastFee(agent.address), addr, agent);
    await mustRevert(() => bank.connect(owner).performanceFee(agent.address, 99), "not finalized");
    for (const who of [owner, agent, attacker]) {
      const x = await enc64(addr, who, [5000n]);
      await mustRevert(() => bank.connect(who).recordJudgmentResult(agent.address, 1, x.handles[0], x.inputProof), "only score oracle");
    }
    const seasons: [number, bigint, bigint][] = [
      [1, 999n, 0n], [2, 1000n, 77n], [3, 1001n, 77n], [4, 0n, 0n], [5, 18446744073709551615n, 77n],
    ];
    for (const [season, achieved, want] of seasons) {
      const x = await enc64(addr, oracle, [achieved]);
      await bank.connect(oracle).recordJudgmentResult(agent.address, season, x.handles[0], x.inputProof);
      const y = await enc64(addr, oracle, [0n]);
      await mustRevert(() => bank.connect(oracle).recordJudgmentResult(agent.address, season, y.handles[0], y.inputProof), "already finalized");
      await bank.connect(attacker).performanceFee(agent.address, season);
      expect(await fee()).to.equal(want); CASES++;
      await mustRevert(() => bank.connect(owner).performanceFee(agent.address, season), "fee already claimed");
    }
  });

  it("audit matrix: snapshot scope, outsider denial, expiry window, past-until revert", async function () {
    const { owner, agent, poor, oracle, attacker, auditor, bank, addr } = await deploy();
    await mandate(bank, addr, owner, agent);
    await credit(bank, addr, oracle, agent, 5000n); // 25000/300/2500
    const now = await time.latest();
    await mustRevert(() => bank.connect(poor).grantAudit(auditor.address, now + 600), "no credit");
    await mustRevert(() => bank.connect(agent).grantAudit(auditor.address, now - 1), "until in past");
    await bank.connect(agent).grantAudit(auditor.address, now + 600);
    expect(await bank.canAudit(agent.address, auditor.address)).to.equal(true); CASES++;
    expect(await bank.canAudit(agent.address, attacker.address)).to.equal(false); CASES++;
    expect(await bank.canAudit(poor.address, auditor.address)).to.equal(false); CASES++;
    const snap = await bank.auditSnapshot(agent.address, auditor.address);
    expect(await fhevm.userDecryptEuint(FhevmType.euint64, snap[1], addr, auditor)).to.equal(25000n); CASES++;
    expect(await fhevm.userDecryptEuint(FhevmType.euint64, snap[2], addr, auditor)).to.equal(300n); CASES++;
    expect(await fhevm.userDecryptEuint(FhevmType.euint64, snap[3], addr, auditor)).to.equal(2500n); CASES++;
    for (const who of [attacker, owner, poor]) {
      let denied = false;
      try { await fhevm.userDecryptEuint(FhevmType.euint64, snap[1], addr, who); } catch { denied = true; }
      expect(denied).to.equal(true); CASES++;
    }
    await time.increase(601);
    expect(await bank.canAudit(agent.address, auditor.address)).to.equal(false); CASES++;
  });

  it("access/pause matrix: no credit, no mandate, self-set credit, pause gates", async function () {
    const ctx = await deploy(); const { owner, agent, poor, oracle, attacker, bank, addr } = ctx;
    await fundVault(ctx);
    // no credit yet
    let x = await enc64(addr, agent, [1000n, 1n]);
    await mustRevert(() => bank.connect(agent).checkAction(owner.address, x.handles[0], x.handles[1], x.inputProof), "no credit");
    x = await enc64(addr, agent, [1000n, 1n]);
    await mustRevert(() => bank.connect(agent).executeAction(owner.address, 0, x.handles[0], x.handles[1], x.inputProof), "no credit");
    x = await enc64(addr, agent, [100n]);
    await mustRevert(() => bank.connect(agent).checkLiquidation(owner.address, x.handles[0], x.inputProof), "no credit");
    // credit but no mandate
    await credit(bank, addr, oracle, agent, 8000n);
    x = await enc64(addr, agent, [1000n, 1n]);
    await mustRevert(() => bank.connect(agent).checkAction(owner.address, x.handles[0], x.handles[1], x.inputProof), "no mandate");
    x = await enc64(addr, agent, [100n]);
    await mustRevert(() => bank.connect(agent).checkLiquidation(owner.address, x.handles[0], x.inputProof), "no mandate");
    await mustRevert(() => bank.connect(owner).performanceFee(agent.address, 1), "no mandate");
    // mandate from a different owner does not authorize actions under owner
    await mandate(bank, addr, attacker, agent);
    x = await enc64(addr, agent, [1000n, 1n]);
    await mustRevert(() => bank.connect(agent).checkAction(owner.address, x.handles[0], x.handles[1], x.inputProof), "no mandate");
    // self-set credit by every non-oracle role
    for (const who of [agent, poor, attacker, owner]) {
      const c = await enc32(addr, who, 10000n);
      await mustRevert(() => bank.connect(who).setCreditScore(who.address, c.handles[0], c.inputProof), "only score oracle");
    }
    // pause gates settlement, deposit and fee; only owner toggles
    await mandate(bank, addr, owner, agent);
    for (const who of [agent, attacker, oracle]) {
      await mustRevert(() => bank.connect(who).setPaused(true), "only owner");
    }
    await bank.connect(owner).setPaused(true);
    x = await enc64(addr, agent, [1000n, 1n]);
    await mustRevert(() => bank.connect(agent).executeAction(owner.address, 0, x.handles[0], x.handles[1], x.inputProof), "paused");
    const d = await enc64(addr, owner, [1000n]);
    await mustRevert(() => bank.connect(owner).depositVault(d.handles[0], d.inputProof), "paused");
    await bank.connect(owner).setPaused(false);
    x = await enc64(addr, agent, [1000n, 1n]);
    await bank.connect(agent).executeAction(owner.address, 0, x.handles[0], x.handles[1], x.inputProof);
    expect(await fhevm.userDecryptEuint(FhevmType.euint64, await bank.lastTransferred(agent.address), addr, agent)).to.equal(1000n); CASES++;
    console.log(`    [matrix] adversarial cases asserted: ${CASES}`);
    expect(CASES).to.be.greaterThan(100);
  });
});
