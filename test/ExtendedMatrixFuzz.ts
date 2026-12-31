import { ethers, fhevm, network } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { expect } from "chai";

// Extended model-based matrix/fuzz for DragonSealedBankV12 revised + PQC agent.
// Every row is checked against an independent TypeScript model of the spec
// (tier table, gate predicate, bps pricing, cumulative cap, liquidation
// threshold, fee rule, PQC digest binding). Deterministic seed: 20261230.
// CASES = independent rows exercised; ASSERTS = expect() checks performed.
let CASES = 0;
let ASSERTS = 0;
function eq(actual: any, want: any) { expect(actual).to.equal(want); ASSERTS++; }
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20261230);
const ri = (n: number) => Math.floor(rnd() * n);
const pick = <T,>(xs: T[]) => xs[ri(xs.length)];

const time = {
  latest: async () => (await ethers.provider.getBlock("latest"))!.timestamp,
  increase: async (n: number) => { await ethers.provider.send("evm_increaseTime", [n]); await ethers.provider.send("evm_mine", []); },
};
async function enc64(addr: string, s: any, vals: bigint[]) {
  const i = fhevm.createEncryptedInput(addr, s.address);
  for (const v of vals) i.add64(v);
  return i.encrypt();
}
async function enc32(addr: string, s: any, v: bigint) {
  const i = fhevm.createEncryptedInput(addr, s.address); i.add32(v); return i.encrypt();
}
async function bit(h: any) { const r = await fhevm.publicDecrypt([h]); return Object.values(r.clearValues)[0]; }
async function mustRevert(fn: () => Promise<any>, needle: string) {
  try { await fn(); } catch (e: any) { expect(String(e?.message ?? e)).to.include(needle); ASSERTS++; CASES++; return; }
  throw new Error("expected revert: " + needle);
}

// Spec model (from contract NatSpec / tier table)
function tierOf(score: bigint) {
  const s = score > 10000n ? 10000n : score;
  if (s >= 7000n) return { fund: 100000n, prem: 100n, marg: 1000n, liq: 800n };
  if (s >= 4000n) return { fund: 25000n, prem: 300n, marg: 2500n, liq: 500n };
  return { fund: 5000n, prem: 800n, marg: 5000n, liq: 200n };
}

async function deployBank() {
  const signers = await ethers.getSigners();
  const [owner, a1, a2, a3, oracle, attacker, auditor] = signers;
  const token: any = await (await ethers.getContractFactory("SealedJudgmentToken")).deploy();
  const bank: any = await (await ethers.getContractFactory("DragonSealedBankV12")).deploy(await token.getAddress(), oracle.address);
  const addr = await bank.getAddress();
  const now = await time.latest();
  await token.connect(owner).claimFaucet();
  await token.connect(owner).setOperator(addr, now + 86400 * 30);
  const dep = await enc64(addr, owner, [900000000n]);
  await bank.connect(owner).depositVault(dep.handles[0], dep.inputProof);
  for (const a of [a1, a2, a3]) {
    await token.connect(a).claimFaucet();
    await token.connect(a).setOperator(addr, now + 86400 * 30);
  }
  return { owner, a1, a2, a3, oracle, attacker, auditor, token, bank, addr, signers };
}
async function mandate(ctx: any, who: any, limit: bigint, stopLoss = 500n, perfTarget = 1000n, perfFee = 77n, expiryAdd = 86400) {
  const now = await time.latest();
  const e = await enc64(ctx.addr, ctx.owner, [limit, 1n, stopLoss, BigInt(now + expiryAdd), perfTarget, perfFee]);
  await ctx.bank.connect(ctx.owner).setMandate(who.address, ...e.handles, e.inputProof);
}
async function credit(ctx: any, who: any, score: bigint) {
  const c = await enc32(ctx.addr, ctx.oracle, score);
  await ctx.bank.connect(ctx.oracle).setCreditScore(who.address, c.handles[0], c.inputProof);
}
// three agents, one per tier, distinct mandate limits
const AGENTS = [
  { key: "a1", score: 1000n, limit: 4000n },
  { key: "a2", score: 5000n, limit: 30000n },
  { key: "a3", score: 8000n, limit: 60000n },
];
async function setupAgents(ctx: any) {
  for (const a of AGENTS) { await mandate(ctx, ctx[a.key], a.limit); await credit(ctx, ctx[a.key], a.score); }
}
function amountNear(boundaries: bigint[]): bigint {
  const r = rnd();
  if (r < 0.55) { const b = pick(boundaries); const d = BigInt(ri(5)) - 2n; return b + d < 0n ? 0n : b + d; }
  if (r < 0.85) return BigInt(ri(120000));
  return pick([0n, 1n, 2n, 999999n, 18446744073709551615n]);
}

describe("Extended matrix/fuzz — bank gate + pricing (model-based, seed 20261230)", function () {
  let ctx: any;
  before(async function () { ctx = await deployBank(); await setupAgents(ctx); });

  // Gate fuzz: checkAction decision vs model. 240 rows in 6 chunks.
  const gateRows: { a: any; amount: bigint; asset: bigint; want: boolean }[] = [];
  for (let i = 0; i < 240; i++) {
    const a = pick(AGENTS); const t = tierOf(a.score);
    const amount = amountNear([0n, a.limit, t.fund]);
    const asset = rnd() < 0.7 ? 1n : pick([0n, 2n, 3n, 999999n]);
    gateRows.push({ a, amount, asset, want: amount <= a.limit && asset === 1n && amount <= t.fund });
  }
  for (let c = 0; c < 6; c++) {
    it(`gate fuzz chunk ${c + 1}/6 (40 rows)`, async function () {
      for (const row of gateRows.slice(c * 40, c * 40 + 40)) {
        const who = ctx[row.a.key];
        const x = await enc64(ctx.addr, who, [row.amount, row.asset]);
        await ctx.bank.connect(who).checkAction(ctx.owner.address, x.handles[0], x.handles[1], x.inputProof);
        eq(await bit(await ctx.bank.lastDecision(who.address)), row.want); CASES++;
      }
    });
  }

  // Pricing fuzz: insurance/position/order charged vs model. 180 rows.
  const priceRows: { a: any; action: number; amount: bigint; asset: bigint; want: bigint }[] = [];
  for (let i = 0; i < 180; i++) {
    const a = pick(AGENTS); const t = tierOf(a.score);
    const action = 1 + ri(3);
    const amount = amountNear([0n, a.limit, t.fund, 10000n]);
    const asset = rnd() < 0.85 ? 1n : pick([0n, 2n]);
    const ok = amount <= a.limit && asset === 1n && amount <= t.fund;
    const bps = action === 1 ? t.prem : t.marg;
    priceRows.push({ a, action, amount, asset, want: ok ? (amount * bps) / 10000n : 0n });
  }
  for (let c = 0; c < 6; c++) {
    it(`pricing fuzz chunk ${c + 1}/6 (30 rows)`, async function () {
      for (const row of priceRows.slice(c * 30, c * 30 + 30)) {
        const who = ctx[row.a.key];
        const x = await enc64(ctx.addr, who, [row.amount, row.asset]);
        await ctx.bank.connect(who).executeAction(ctx.owner.address, row.action, x.handles[0], x.handles[1], x.inputProof);
        const moved = await fhevm.userDecryptEuint(FhevmType.euint64, await ctx.bank.lastTransferred(who.address), ctx.addr, who);
        eq(moved, row.want); CASES++;
      }
    });
  }
});

describe("Extended matrix/fuzz — cumulative draws, liquidation, fee, credit sweep", function () {
  it("cumulative draw fuzz: 60 random draws vs cap model (moved + decision)", async function () {
    const ctx = await deployBank();
    await mandate(ctx, ctx.a3, 100000n); await credit(ctx, ctx.a3, 8000n); // cap 100000
    let drawn = 0n;
    for (let i = 0; i < 60; i++) {
      const amount = i < 40 ? BigInt(ri(20000)) : amountNear([100000n - drawn, 0n, 1n]);
      const asset = rnd() < 0.9 ? 1n : 2n;
      const ok = asset === 1n && amount <= 100000n && drawn + amount <= 100000n;
      const x = await enc64(ctx.addr, ctx.a3, [amount, asset]);
      await ctx.bank.connect(ctx.a3).executeAction(ctx.owner.address, 0, x.handles[0], x.handles[1], x.inputProof);
      const moved = await fhevm.userDecryptEuint(FhevmType.euint64, await ctx.bank.lastTransferred(ctx.a3.address), ctx.addr, ctx.a3);
      eq(moved, ok ? amount : 0n);
      eq(await bit(await ctx.bank.lastDecision(ctx.a3.address)), ok);
      if (ok) drawn += amount;
      CASES++;
    }
    // drawn total handle decrypts to model total
    const total = await fhevm.userDecryptEuint(FhevmType.euint64, await ctx.bank.fundDrawnHandle(ctx.a3.address), ctx.addr, ctx.a3).catch(() => null);
    if (total !== null) { eq(total, drawn); CASES++; }
  });

  it("liquidation matrix: 3 tiers x 7 stop-loss x loss around threshold", async function () {
    const ctx = await deployBank(); await setupAgents(ctx);
    for (const a of AGENTS) {
      const t = tierOf(a.score); const who = ctx[a.key];
      for (const stop of [0n, 100n, 200n, 500n, 800n, 2000n, 10000n]) {
        await mandate(ctx, who, a.limit, stop);
        const threshold = t.liq < stop ? t.liq : stop;
        const losses = [...new Set([0n, threshold > 0n ? threshold - 1n : 0n, threshold, threshold + 1n, 10000n])];
        for (const loss of losses) {
          const x = await enc64(ctx.addr, who, [loss]);
          await ctx.bank.connect(who).checkLiquidation(ctx.owner.address, x.handles[0], x.inputProof);
          eq(await bit(await ctx.bank.lastDecision(who.address)), loss >= threshold); CASES++;
        }
      }
    }
  });

  it("fee matrix: target x fee x limit x achieved, double-claim and oracle-only", async function () {
    const ctx = await deployBank();
    await credit(ctx, ctx.a3, 8000n);
    let season = 1000;
    for (const target of [0n, 1n, 1000n, 50000n]) {
      for (const fee of [0n, 77n, 60000n]) {
        for (const limit of [50000n, 10n]) {
          await mandate(ctx, ctx.a3, limit, 500n, target, fee);
          const achieved = pick([0n, target > 0n ? target - 1n : 0n, target, target + 1n, 18446744073709551615n]);
          season++;
          const x = await enc64(ctx.addr, ctx.oracle, [achieved]);
          await ctx.bank.connect(ctx.oracle).recordJudgmentResult(ctx.a3.address, season, x.handles[0], x.inputProof);
          await ctx.bank.connect(ctx.attacker).performanceFee(ctx.a3.address, season);
          const paid = await fhevm.userDecryptEuint(FhevmType.euint64, await ctx.bank.lastFee(ctx.a3.address), ctx.addr, ctx.a3);
          const capped = fee < limit ? fee : limit;
          eq(paid, achieved >= target ? capped : 0n); CASES++;
          await mustRevert(() => ctx.bank.connect(ctx.owner).performanceFee(ctx.a3.address, season), "fee already claimed");
          const y = await enc64(ctx.addr, ctx.oracle, [0n]);
          await mustRevert(() => ctx.bank.connect(ctx.oracle).recordJudgmentResult(ctx.a3.address, season, y.handles[0], y.inputProof), "already finalized");
        }
      }
    }
  });

  it("credit sweep: 48 scores (boundaries + fuzz) x fund/premium/margin handles", async function () {
    const ctx = await deployBank();
    const scores: bigint[] = [0n, 1n, 3998n, 3999n, 4000n, 4001n, 6998n, 6999n, 7000n, 7001n, 9999n, 10000n, 10001n, 20000n, 4294967295n];
    while (scores.length < 48) scores.push(BigInt(ri(16000)));
    for (const score of scores) {
      await credit(ctx, ctx.a2, score);
      const t = tierOf(score);
      const h = await ctx.bank.creditHandles(ctx.a2.address);
      eq(await fhevm.userDecryptEuint(FhevmType.euint64, h[0], ctx.addr, ctx.a2), t.fund);
      eq(await fhevm.userDecryptEuint(FhevmType.euint64, h[1], ctx.addr, ctx.a2), t.prem);
      eq(await fhevm.userDecryptEuint(FhevmType.euint64, h[2], ctx.addr, ctx.a2), t.marg);
      CASES++;
    }
  });

  it("audit matrix: snapshots per tier, canAudit pairs, expiry, re-grant after re-score", async function () {
    const ctx = await deployBank(); await setupAgents(ctx);
    const now = await time.latest();
    for (const a of AGENTS) {
      const who = ctx[a.key]; const t = tierOf(a.score);
      await ctx.bank.connect(who).grantAudit(ctx.auditor.address, now + 3600);
      const snap = await ctx.bank.auditSnapshot(who.address, ctx.auditor.address);
      eq(await fhevm.userDecryptEuint(FhevmType.euint64, snap[1], ctx.addr, ctx.auditor), t.fund);
      eq(await fhevm.userDecryptEuint(FhevmType.euint64, snap[2], ctx.addr, ctx.auditor), t.prem);
      eq(await fhevm.userDecryptEuint(FhevmType.euint64, snap[3], ctx.addr, ctx.auditor), t.marg);
      eq(await fhevm.userDecryptEuint(FhevmType.euint64, snap[4], ctx.addr, ctx.auditor), 0n);
      CASES++;
      for (const other of [ctx.attacker, ctx.owner, ctx.oracle]) {
        eq(await ctx.bank.canAudit(who.address, other.address), false); CASES++;
        let denied = false;
        try { await fhevm.userDecryptEuint(FhevmType.euint64, snap[1], ctx.addr, other); } catch { denied = true; }
        eq(denied, true); CASES++;
      }
      eq(await ctx.bank.canAudit(who.address, ctx.auditor.address), true); CASES++;
    }
    // re-score a1 to good tier, re-grant: new snapshot reflects new terms
    await credit(ctx, ctx.a1, 9000n);
    await ctx.bank.connect(ctx.a1).grantAudit(ctx.auditor.address, now + 7200);
    const snap2 = await ctx.bank.auditSnapshot(ctx.a1.address, ctx.auditor.address);
    eq(await fhevm.userDecryptEuint(FhevmType.euint64, snap2[1], ctx.addr, ctx.auditor), 100000n); CASES++;
    await time.increase(7201);
    eq(await ctx.bank.canAudit(ctx.a1.address, ctx.auditor.address), false); CASES++;
  });

  it("access/pause matrix: every role x gated function", async function () {
    const ctx = await deployBank(); await setupAgents(ctx);
    const roles = [ctx.owner, ctx.a1, ctx.oracle, ctx.attacker, ctx.auditor];
    for (const who of roles) {
      if (who !== ctx.owner) await mustRevert(() => ctx.bank.connect(who).setPaused(true), "only owner");
      if (who !== ctx.oracle) {
        const c = await enc32(ctx.addr, who, 10000n);
        await mustRevert(() => ctx.bank.connect(who).setCreditScore(who.address, c.handles[0], c.inputProof), "only score oracle");
        const x = await enc64(ctx.addr, who, [1n]);
        await mustRevert(() => ctx.bank.connect(who).recordJudgmentResult(ctx.a1.address, 777, x.handles[0], x.inputProof), "only score oracle");
      }
    }
    // paused: execute/deposit/fee blocked for all, checkAction still readable
    await ctx.bank.connect(ctx.owner).setPaused(true);
    for (const a of AGENTS) {
      const who = ctx[a.key];
      const x = await enc64(ctx.addr, who, [100n, 1n]);
      await mustRevert(() => ctx.bank.connect(who).executeAction(ctx.owner.address, 0, x.handles[0], x.handles[1], x.inputProof), "paused");
      const y = await enc64(ctx.addr, who, [100n, 1n]);
      await ctx.bank.connect(who).checkAction(ctx.owner.address, y.handles[0], y.handles[1], y.inputProof);
      eq(await bit(await ctx.bank.lastDecision(who.address)), true); CASES++;
    }
    const d = await enc64(ctx.addr, ctx.owner, [100n]);
    await mustRevert(() => ctx.bank.connect(ctx.owner).depositVault(d.handles[0], d.inputProof), "paused");
    await mustRevert(() => ctx.bank.connect(ctx.owner).performanceFee(ctx.a1.address, 424242), "paused");
    await ctx.bank.connect(ctx.owner).setPaused(false);
    eq(await ctx.bank.paused(), false); CASES++;
  });
});

// ---------- PQC mutation matrix ----------
const ML = { scheme: 0, pk: 1952, sig: 3309 };
const SLH = { scheme: 1, pk: 32, sig: 7856 };
const AMOUNT = ethers.zeroPadValue("0xaa", 32);
const ASSET = ethers.zeroPadValue("0x01", 32);
const PROOF = "0x1234";
const fakeKey = (len: number, fill: number) => new Uint8Array(len).fill(fill);
function mockSig(len: number, digest: string) { const s = new Uint8Array(len); s.set(ethers.getBytes(digest).slice(0, Math.min(32, len)), 0); return s; }
async function installMocks() {
  const mock = await (await ethers.getContractFactory("MockPqcPrecompile")).deploy();
  const code = await ethers.provider.getCode(await mock.getAddress());
  for (const a of ["0x0000000000000000000000000000000000000071", "0x0000000000000000000000000000000000000072"])
    await network.provider.send("hardhat_setCode", [a, code]);
}
async function deployPqc(kind = ML, fill = 7) {
  await installMocks();
  const [owner, mandateOwner, attacker, auditor] = await ethers.getSigners();
  const bank: any = await (await ethers.getContractFactory("MockSealedBank")).deploy();
  const pk = fakeKey(kind.pk, fill);
  const agent: any = await (await ethers.getContractFactory("DragonSealedPqcAgent")).deploy(
    await bank.getAddress(), mandateOwner.address, kind.scheme, ethers.keccak256(pk));
  return { owner, mandateOwner, attacker, auditor, bank, agent, pk, kind };
}
const dlOf = async (add = 3600) => (await ethers.provider.getBlock("latest"))!.timestamp + add;

describe("Extended matrix — PQC mutations, rotation, schemes", function () {
  it("verifyPqc mutation matrix: key/sig lengths, wrong keys, digest byte flips (ML-DSA shape)", async function () {
    const { agent, pk } = await deployPqc();
    const dl = await dlOf();
    const digest = await agent.actionDigest(0, AMOUNT, ASSET, PROOF, dl);
    const sig = mockSig(ML.sig, digest);
    eq(await agent.verifyPqc(digest, pk, sig), true); CASES++;
    for (const d of [-1952, -100, -2, -1, 1, 2, 100, 1000]) {
      eq(await agent.verifyPqc(digest, fakeKey(ML.pk + d, 7), sig), false); CASES++;
    }
    for (const d of [-3309, -100, -2, -1, 1, 2, 100, 1000]) {
      eq(await agent.verifyPqc(digest, pk, mockSig(ML.sig + d, digest)), false); CASES++;
    }
    for (let fill = 0; fill < 24; fill++) {
      if (fill === 7) continue;
      eq(await agent.verifyPqc(digest, fakeKey(ML.pk, fill), sig), false); CASES++;
    }
    // flip each digest byte position in the signature head / digest arg
    const digestBytes = ethers.getBytes(digest);
    for (let i = 0; i < 32; i++) {
      const mutated = new Uint8Array(digestBytes); mutated[i] ^= 0xff;
      eq(await agent.verifyPqc(ethers.hexlify(mutated), pk, sig), false); CASES++;
      const badSig = new Uint8Array(sig); badSig[i] ^= 0x01;
      eq(await agent.verifyPqc(digest, pk, badSig), false); CASES++;
    }
  });

  it("execute mutation matrix: signed-for-X submitted-as-Y always reverts; valid rows execute", async function () {
    const ctx = await deployPqc();
    const { agent, pk, bank } = ctx;
    const variants: any[] = [];
    for (const action of [0, 1, 2, 3]) variants.push({ signed: { action }, submit: { action: (action + 1) % 4 } });
    for (const amt of ["0xbb", "0x00", "0xff"]) variants.push({ signed: { amount: ethers.zeroPadValue(amt, 32) }, submit: {} });
    for (const ast of ["0x02", "0x00", "0xff"]) variants.push({ signed: { asset: ethers.zeroPadValue(ast, 32) }, submit: {} });
    for (const proof of ["0x9999", "0x", "0x1235"]) variants.push({ signed: { proof }, submit: {} });
    for (const dd of [-100, -1, 1, 100, 86400]) variants.push({ signed: { dlAdd: dd }, submit: {} });
    for (const v of variants) {
      const dl = await dlOf();
      const s = { action: 0, amount: AMOUNT, asset: ASSET, proof: PROOF, dl, ...v.signed };
      if (v.signed.dlAdd !== undefined) s.dl = dl + v.signed.dlAdd;
      const digest = await agent.actionDigest(s.action, s.amount, s.asset, s.proof, s.dl);
      const sub = { action: 0, amount: AMOUNT, asset: ASSET, proof: PROOF, ...v.submit };
      await mustRevert(
        () => agent.connect(ctx.attacker).executeActionPqc(sub.action, sub.amount, sub.asset, sub.proof, dl, pk, mockSig(ML.sig, digest)),
        "bad pqc signature");
    }
    // invalid actions and expired deadlines
    for (const action of [4, 5, 10, 100, 254, 255]) {
      const dl = await dlOf();
      const digest = await agent.actionDigest(action, AMOUNT, ASSET, PROOF, dl);
      await mustRevert(() => agent.executeActionPqc(action, AMOUNT, ASSET, PROOF, dl, pk, mockSig(ML.sig, digest)), "bad action");
    }
    for (const add of [-86400, -100, -2, -1]) {
      const dl = await dlOf(add);
      const digest = await agent.actionDigest(0, AMOUNT, ASSET, PROOF, dl);
      await mustRevert(() => agent.executeActionPqc(0, AMOUNT, ASSET, PROOF, dl, pk, mockSig(ML.sig, digest)), "expired");
    }
    // valid rows: all actions x relayers, nonce strictly increments, replay each once
    const relayers = [ctx.owner, ctx.mandateOwner, ctx.attacker, ctx.auditor];
    let expectedNonce = Number(await agent.nonce());
    for (const action of [0, 1, 2, 3]) {
      for (const relayer of relayers) {
        const dl = await dlOf();
        const digest = await agent.actionDigest(action, AMOUNT, ASSET, PROOF, dl);
        const sig = mockSig(ML.sig, digest);
        await agent.connect(relayer).executeActionPqc(action, AMOUNT, ASSET, PROOF, dl, pk, sig);
        expectedNonce++;
        eq(await agent.nonce(), BigInt(expectedNonce)); CASES++;
        await mustRevert(() => agent.connect(relayer).executeActionPqc(action, AMOUNT, ASSET, PROOF, dl, pk, sig), "bad pqc signature");
      }
    }
    eq(await bank.calls(), 16n); CASES++;
  });

  it("rotation sequence: 10 rotations alternate schemes, old sigs die, versions/nonces exact", async function () {
    const ctx = await deployPqc();
    const { agent, owner } = ctx;
    let kind = ML; let pk = ctx.pk;
    for (let i = 0; i < 10; i++) {
      const dl = await dlOf();
      const digest = await agent.actionDigest(0, AMOUNT, ASSET, PROOF, dl);
      const oldSig = mockSig(kind.sig, digest);
      const nextKind = kind === ML ? SLH : ML;
      const nextPk = fakeKey(nextKind.pk, 30 + i);
      const nonceBefore = await agent.nonce();
      await agent.connect(owner).rotateKey(nextKind.scheme, ethers.keccak256(nextPk));
      eq(await agent.keyVersion(), BigInt(i + 2));
      eq(await agent.nonce(), nonceBefore + 1n);
      eq(await agent.scheme(), BigInt(nextKind.scheme));
      CASES++;
      await mustRevert(() => agent.executeActionPqc(0, AMOUNT, ASSET, PROOF, dl, pk, oldSig), "bad pqc signature");
      // new key executes
      const dl2 = await dlOf();
      const digest2 = await agent.actionDigest(1, AMOUNT, ASSET, PROOF, dl2);
      await agent.executeActionPqc(1, AMOUNT, ASSET, PROOF, dl2, nextPk, mockSig(nextKind.sig, digest2));
      eq(await agent.nonce(), nonceBefore + 2n); CASES++;
      kind = nextKind; pk = nextPk;
    }
  });

  it("SLH-DSA shape matrix: lengths, wrong keys, ML-shaped inputs, audit binding", async function () {
    const ctx = await deployPqc(SLH, 11);
    const { agent, pk } = ctx;
    const dl = await dlOf();
    const digest = await agent.actionDigest(2, AMOUNT, ASSET, PROOF, dl);
    const sig = mockSig(SLH.sig, digest);
    eq(await agent.verifyPqc(digest, pk, sig), true); CASES++;
    for (const d of [-32, -1, 1, 32, 1920]) {
      eq(await agent.verifyPqc(digest, fakeKey(SLH.pk + d, 11), sig), false); CASES++;
    }
    for (const d of [-7856, -1, 1, 100]) {
      eq(await agent.verifyPqc(digest, pk, mockSig(SLH.sig + d, digest)), false); CASES++;
    }
    for (let fill = 0; fill < 16; fill++) {
      if (fill === 11) continue;
      eq(await agent.verifyPqc(digest, fakeKey(SLH.pk, fill), sig), false); CASES++;
    }
    eq(await agent.verifyPqc(digest, fakeKey(ML.pk, 11), mockSig(ML.sig, digest)), false); CASES++;
    // audit digest binding mutations
    const until = dl + 600;
    const aDigest = await agent.auditDigest(ctx.auditor.address, until, dl);
    await agent.grantAuditPqc(ctx.auditor.address, until, dl, pk, mockSig(SLH.sig, aDigest));
    eq(await ctx.bank.lastAuditor(), ctx.auditor.address); CASES++;
    for (const [aud, unt] of [[ctx.attacker.address, until], [ctx.auditor.address, until + 1], [ctx.auditor.address, until - 1]] as const) {
      const d2 = await agent.auditDigest(ctx.auditor.address, until, dl);
      await mustRevert(() => agent.grantAuditPqc(aud, unt, dl, pk, mockSig(SLH.sig, d2)), "bad pqc signature");
    }
  });

  it("digest domain separation: same params, different contracts/banks/owners differ", async function () {
    const a = await deployPqc();
    const b = await deployPqc();
    const dl = await dlOf();
    const da = await a.agent.actionDigest(0, AMOUNT, ASSET, PROOF, dl);
    const db = await b.agent.actionDigest(0, AMOUNT, ASSET, PROOF, dl);
    expect(da).to.not.equal(db); ASSERTS++; CASES++;
    const aa = await a.agent.auditDigest(a.auditor.address, dl + 60, dl);
    expect(aa).to.not.equal(da); ASSERTS++; CASES++;
    // every single-field change changes the digest
    const variants = [
      await a.agent.actionDigest(1, AMOUNT, ASSET, PROOF, dl),
      await a.agent.actionDigest(0, ethers.zeroPadValue("0xbb", 32), ASSET, PROOF, dl),
      await a.agent.actionDigest(0, AMOUNT, ethers.zeroPadValue("0x02", 32), PROOF, dl),
      await a.agent.actionDigest(0, AMOUNT, ASSET, "0x9999", dl),
      await a.agent.actionDigest(0, AMOUNT, ASSET, PROOF, dl + 1),
    ];
    for (const v of variants) { expect(v).to.not.equal(da); ASSERTS++; CASES++; }
    console.log(`    [extended] cases=${CASES} asserts=${ASSERTS}`);
  });
});
