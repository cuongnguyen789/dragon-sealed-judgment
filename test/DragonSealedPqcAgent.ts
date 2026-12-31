import { ethers, fhevm, network } from "hardhat";
import { expect } from "chai";

const ML = { scheme: 0, pk: 1952, sig: 3309 };
const SLH = { scheme: 1, pk: 32, sig: 7856 };
const AMOUNT = ethers.zeroPadValue("0xaa", 32);
const ASSET = ethers.zeroPadValue("0x01", 32);
const PROOF = "0x1234";

function fakeKey(len: number, fill: number) { return new Uint8Array(len).fill(fill); }
function mockSig(len: number, digest: string) {
  const sig = new Uint8Array(len);
  sig.set(ethers.getBytes(digest), 0);
  return sig;
}
async function mustRevert(fn: () => Promise<any>, needle: string) {
  try { await fn(); } catch (e: any) { expect(String(e?.message ?? e)).to.include(needle); return; }
  throw new Error("expected revert: " + needle);
}
async function installMocks() {
  const mock = await (await ethers.getContractFactory("MockPqcPrecompile")).deploy();
  const code = await ethers.provider.getCode(await mock.getAddress());
  for (const a of ["0x0000000000000000000000000000000000000071", "0x0000000000000000000000000000000000000072"]) {
    await network.provider.send("hardhat_setCode", [a, code]);
  }
}
async function deployAgent(kind = ML, fill = 7) {
  await installMocks();
  const [owner, mandateOwner, attacker, auditor] = await ethers.getSigners();
  const bank: any = await (await ethers.getContractFactory("MockSealedBank")).deploy();
  const pk = fakeKey(kind.pk, fill);
  const agent: any = await (await ethers.getContractFactory("DragonSealedPqcAgent")).deploy(
    await bank.getAddress(), mandateOwner.address, kind.scheme, ethers.keccak256(pk));
  return { owner, mandateOwner, attacker, auditor, bank, agent, pk, kind };
}
async function deadline(agent: any, add = 3600) {
  const now = (await ethers.provider.getBlock("latest"))!.timestamp;
  return now + add;
}
async function exec(ctx: any, over: any = {}) {
  const { agent, pk, kind } = ctx;
  const action = over.action ?? 0, amount = over.amount ?? AMOUNT, asset = over.asset ?? ASSET;
  const proof = over.proof ?? PROOF, dl = over.deadline ?? await deadline(agent);
  const digest = over.digest ?? await agent.actionDigest(action, amount, asset, proof, dl);
  const sig = over.sig ?? mockSig(kind.sig, digest);
  const key = over.pk ?? pk;
  return agent.connect(over.from ?? ctx.attacker).executeActionPqc(action, amount, asset, proof, dl, key, sig);
}

describe("DragonSealedPqcAgent (mock BEP-736 precompile, local)", function () {
  it("constructor pins bank/mandateOwner/owner/scheme/key hash, nonce 0, keyVersion 1", async function () {
    const { owner, mandateOwner, bank, agent, pk } = await deployAgent();
    expect(await agent.bank()).to.equal(await bank.getAddress());
    expect(await agent.mandateOwner()).to.equal(mandateOwner.address);
    expect(await agent.owner()).to.equal(owner.address);
    expect(await agent.scheme()).to.equal(0n);
    expect(await agent.publicKeyHash()).to.equal(ethers.keccak256(pk));
    expect(await agent.nonce()).to.equal(0n);
    expect(await agent.keyVersion()).to.equal(1n);
    expect(await agent.paused()).to.equal(false);
  });
  it("constructor rejects zero bank", async function () {
    const [, m] = await ethers.getSigners();
    await mustRevert(async () => (await ethers.getContractFactory("DragonSealedPqcAgent"))
      .deploy(ethers.ZeroAddress, m.address, 0, ethers.keccak256(fakeKey(1952, 1))), "zero addr");
  });
  it("constructor rejects zero mandateOwner", async function () {
    const bank: any = await (await ethers.getContractFactory("MockSealedBank")).deploy();
    await mustRevert(async () => (await ethers.getContractFactory("DragonSealedPqcAgent"))
      .deploy(await bank.getAddress(), ethers.ZeroAddress, 0, ethers.keccak256(fakeKey(1952, 1))), "zero addr");
  });
  it("constructor rejects zero key hash", async function () {
    const [, m] = await ethers.getSigners();
    const bank: any = await (await ethers.getContractFactory("MockSealedBank")).deploy();
    await mustRevert(async () => (await ethers.getContractFactory("DragonSealedPqcAgent"))
      .deploy(await bank.getAddress(), m.address, 0, ethers.ZeroHash), "zero key hash");
  });
  it("valid ML-DSA-65-shaped signature executes and increments nonce", async function () {
    const ctx = await deployAgent();
    await exec(ctx);
    expect(await ctx.bank.calls()).to.equal(1n);
    expect(await ctx.bank.lastAction()).to.equal(0n);
    expect(await ctx.bank.lastMandateOwner()).to.equal(ctx.mandateOwner.address);
    expect(await ctx.agent.nonce()).to.equal(1n);
  });
  it("any relayer may submit; authorization is the PQC signature, not msg.sender", async function () {
    const ctx = await deployAgent();
    await exec(ctx, { from: ctx.auditor });
    expect(await ctx.bank.calls()).to.equal(1n);
  });
  it("replay of the same signature reverts (nonce consumed)", async function () {
    const ctx = await deployAgent();
    const dl = await deadline(ctx.agent);
    const digest = await ctx.agent.actionDigest(0, AMOUNT, ASSET, PROOF, dl);
    const sig = mockSig(ML.sig, digest);
    await exec(ctx, { deadline: dl, sig });
    await mustRevert(() => exec(ctx, { deadline: dl, sig }), "bad pqc signature");
    expect(await ctx.bank.calls()).to.equal(1n);
  });
  it("signature for a different action reverts", async function () {
    const ctx = await deployAgent();
    const dl = await deadline(ctx.agent);
    const digest = await ctx.agent.actionDigest(1, AMOUNT, ASSET, PROOF, dl);
    await mustRevert(() => exec(ctx, { action: 0, deadline: dl, sig: mockSig(ML.sig, digest) }), "bad pqc signature");
  });
  it("signature for a different amount handle reverts", async function () {
    const ctx = await deployAgent();
    const dl = await deadline(ctx.agent);
    const digest = await ctx.agent.actionDigest(0, ethers.zeroPadValue("0xbb", 32), ASSET, PROOF, dl);
    await mustRevert(() => exec(ctx, { deadline: dl, sig: mockSig(ML.sig, digest) }), "bad pqc signature");
  });
  it("signature for a different asset handle reverts", async function () {
    const ctx = await deployAgent();
    const dl = await deadline(ctx.agent);
    const digest = await ctx.agent.actionDigest(0, AMOUNT, ethers.zeroPadValue("0x02", 32), PROOF, dl);
    await mustRevert(() => exec(ctx, { deadline: dl, sig: mockSig(ML.sig, digest) }), "bad pqc signature");
  });
  it("signature for a different FHE proof reverts", async function () {
    const ctx = await deployAgent();
    const dl = await deadline(ctx.agent);
    const digest = await ctx.agent.actionDigest(0, AMOUNT, ASSET, "0x9999", dl);
    await mustRevert(() => exec(ctx, { deadline: dl, sig: mockSig(ML.sig, digest) }), "bad pqc signature");
  });
  it("signature for a different deadline reverts", async function () {
    const ctx = await deployAgent();
    const dl = await deadline(ctx.agent);
    const digest = await ctx.agent.actionDigest(0, AMOUNT, ASSET, PROOF, dl + 100);
    await mustRevert(() => exec(ctx, { deadline: dl, sig: mockSig(ML.sig, digest) }), "bad pqc signature");
  });
  it("expired deadline reverts even with a matching signature", async function () {
    const ctx = await deployAgent();
    const dl = await deadline(ctx.agent, -10);
    await mustRevert(() => exec(ctx, { deadline: dl }), "expired");
  });
  it("action above 3 reverts before verification", async function () {
    const ctx = await deployAgent();
    await mustRevert(() => exec(ctx, { action: 4 }), "bad action");
    await mustRevert(() => exec(ctx, { action: 255 }), "bad action");
  });
  it("all four bank actions are accepted with valid signatures", async function () {
    const ctx = await deployAgent();
    for (const action of [0, 1, 2, 3]) await exec(ctx, { action });
    expect(await ctx.bank.calls()).to.equal(4n);
    expect(await ctx.agent.nonce()).to.equal(4n);
  });
  it("wrong public key (valid shape) reverts: key hash is pinned", async function () {
    const ctx = await deployAgent();
    await mustRevert(() => exec(ctx, { pk: fakeKey(ML.pk, 9) }), "bad pqc signature");
  });
  it("truncated public key reverts", async function () {
    const ctx = await deployAgent();
    await mustRevert(() => exec(ctx, { pk: fakeKey(ML.pk - 1, 7) }), "bad pqc signature");
  });
  it("oversized public key reverts", async function () {
    const ctx = await deployAgent();
    await mustRevert(() => exec(ctx, { pk: fakeKey(ML.pk + 1, 7) }), "bad pqc signature");
  });
  it("truncated signature reverts", async function () {
    const ctx = await deployAgent();
    const dl = await deadline(ctx.agent);
    const digest = await ctx.agent.actionDigest(0, AMOUNT, ASSET, PROOF, dl);
    await mustRevert(() => exec(ctx, { deadline: dl, sig: mockSig(ML.sig - 1, digest) }), "bad pqc signature");
  });
  it("oversized signature reverts", async function () {
    const ctx = await deployAgent();
    const dl = await deadline(ctx.agent);
    const digest = await ctx.agent.actionDigest(0, AMOUNT, ASSET, PROOF, dl);
    await mustRevert(() => exec(ctx, { deadline: dl, sig: mockSig(ML.sig + 1, digest) }), "bad pqc signature");
  });
  it("empty key and signature revert", async function () {
    const ctx = await deployAgent();
    await mustRevert(() => exec(ctx, { pk: new Uint8Array(0), sig: new Uint8Array(0) }), "bad pqc signature");
  });
  it("garbage signature of correct length reverts", async function () {
    const ctx = await deployAgent();
    await mustRevert(() => exec(ctx, { sig: fakeKey(ML.sig, 0x5a) }), "bad pqc signature");
  });
  it("signature bound to another agent contract (domain) reverts here", async function () {
    const a = await deployAgent();
    const b = await deployAgent();
    const dl = await deadline(a.agent);
    const digestB = await b.agent.actionDigest(0, AMOUNT, ASSET, PROOF, dl);
    await mustRevert(() => exec(a, { deadline: dl, sig: mockSig(ML.sig, digestB) }), "bad pqc signature");
  });
  it("verifyPqc view: true only for pinned key + matching digest", async function () {
    const { agent, pk } = await deployAgent();
    const dl = await deadline(agent);
    const digest = await agent.actionDigest(0, AMOUNT, ASSET, PROOF, dl);
    expect(await agent.verifyPqc(digest, pk, mockSig(ML.sig, digest))).to.equal(true);
    expect(await agent.verifyPqc(ethers.ZeroHash, pk, mockSig(ML.sig, digest))).to.equal(false);
    expect(await agent.verifyPqc(digest, fakeKey(ML.pk, 3), mockSig(ML.sig, digest))).to.equal(false);
  });
  it("paused agent rejects execution; unpause restores it", async function () {
    const ctx = await deployAgent();
    await ctx.agent.connect(ctx.owner).setPaused(true);
    await mustRevert(() => exec(ctx), "paused");
    await ctx.agent.connect(ctx.owner).setPaused(false);
    await exec(ctx);
    expect(await ctx.bank.calls()).to.equal(1n);
  });
  it("only owner can pause", async function () {
    const { agent, attacker } = await deployAgent();
    await mustRevert(() => agent.connect(attacker).setPaused(true), "only owner");
  });
  it("only owner can rotate key", async function () {
    const { agent, attacker } = await deployAgent();
    await mustRevert(() => agent.connect(attacker).rotateKey(0, ethers.keccak256(fakeKey(1952, 2))), "only owner");
  });
  it("rotateKey rejects zero hash", async function () {
    const { agent, owner } = await deployAgent();
    await mustRevert(() => agent.connect(owner).rotateKey(0, ethers.ZeroHash), "zero key hash");
  });
  it("key rotation invalidates old signatures and accepts the new key", async function () {
    const ctx = await deployAgent();
    const dl = await deadline(ctx.agent);
    const oldDigest = await ctx.agent.actionDigest(0, AMOUNT, ASSET, PROOF, dl);
    const oldSig = mockSig(ML.sig, oldDigest);
    const newPk = fakeKey(ML.pk, 42);
    await ctx.agent.connect(ctx.owner).rotateKey(0, ethers.keccak256(newPk));
    expect(await ctx.agent.keyVersion()).to.equal(2n);
    await mustRevert(() => exec(ctx, { deadline: dl, sig: oldSig }), "bad pqc signature");
    await exec(ctx, { pk: newPk });
    expect(await ctx.bank.calls()).to.equal(1n);
  });
  it("SLH-DSA-SHA2-128s scheme: valid signature executes", async function () {
    const ctx = await deployAgent(SLH, 11);
    expect(await ctx.agent.scheme()).to.equal(1n);
    await exec(ctx);
    expect(await ctx.bank.calls()).to.equal(1n);
  });
  it("SLH scheme rejects ML-DSA-shaped key/signature", async function () {
    const ctx = await deployAgent(SLH, 11);
    await mustRevert(() => exec(ctx, { pk: fakeKey(ML.pk, 11), sig: fakeKey(ML.sig, 0) }), "bad pqc signature");
  });
  it("rotation can switch scheme ML-DSA -> SLH-DSA", async function () {
    const ctx = await deployAgent();
    const slhPk = fakeKey(SLH.pk, 21);
    await ctx.agent.connect(ctx.owner).rotateKey(1, ethers.keccak256(slhPk));
    ctx.pk = slhPk; ctx.kind = SLH;
    await exec(ctx);
    expect(await ctx.bank.calls()).to.equal(1n);
  });
  it("grantAuditPqc valid signature forwards auditor/until and consumes nonce", async function () {
    const ctx = await deployAgent();
    const dl = await deadline(ctx.agent);
    const until = dl + 600;
    const digest = await ctx.agent.auditDigest(ctx.auditor.address, until, dl);
    await ctx.agent.connect(ctx.attacker).grantAuditPqc(ctx.auditor.address, until, dl, ctx.pk, mockSig(ML.sig, digest));
    expect(await ctx.bank.lastAuditor()).to.equal(ctx.auditor.address);
    expect(await ctx.bank.lastUntil()).to.equal(BigInt(until));
    expect(await ctx.agent.nonce()).to.equal(1n);
  });
  it("grantAuditPqc replay reverts", async function () {
    const ctx = await deployAgent();
    const dl = await deadline(ctx.agent);
    const until = dl + 600;
    const digest = await ctx.agent.auditDigest(ctx.auditor.address, until, dl);
    const sig = mockSig(ML.sig, digest);
    await ctx.agent.grantAuditPqc(ctx.auditor.address, until, dl, ctx.pk, sig);
    await mustRevert(() => ctx.agent.grantAuditPqc(ctx.auditor.address, until, dl, ctx.pk, sig), "bad pqc signature");
  });
  it("grantAuditPqc signature for another auditor reverts", async function () {
    const ctx = await deployAgent();
    const dl = await deadline(ctx.agent);
    const until = dl + 600;
    const digest = await ctx.agent.auditDigest(ctx.attacker.address, until, dl);
    await mustRevert(() => ctx.agent.grantAuditPqc(ctx.auditor.address, until, dl, ctx.pk, mockSig(ML.sig, digest)), "bad pqc signature");
  });
  it("grantAuditPqc signature for another until reverts", async function () {
    const ctx = await deployAgent();
    const dl = await deadline(ctx.agent);
    const digest = await ctx.agent.auditDigest(ctx.auditor.address, dl + 9999, dl);
    await mustRevert(() => ctx.agent.grantAuditPqc(ctx.auditor.address, dl + 600, dl, ctx.pk, mockSig(ML.sig, digest)), "bad pqc signature");
  });
  it("action signature cannot be reused as audit signature (type separation)", async function () {
    const ctx = await deployAgent();
    const dl = await deadline(ctx.agent);
    const digest = await ctx.agent.actionDigest(0, AMOUNT, ASSET, PROOF, dl);
    await mustRevert(() => ctx.agent.grantAuditPqc(ctx.auditor.address, dl + 600, dl, ctx.pk, mockSig(ML.sig, digest)), "bad pqc signature");
  });
  it("audit signature cannot be reused as action signature", async function () {
    const ctx = await deployAgent();
    const dl = await deadline(ctx.agent);
    const digest = await ctx.agent.auditDigest(ctx.auditor.address, dl + 600, dl);
    await mustRevert(() => exec(ctx, { deadline: dl, sig: mockSig(ML.sig, digest) }), "bad pqc signature");
  });
  it("grantAuditPqc expired deadline reverts", async function () {
    const ctx = await deployAgent();
    const dl = await deadline(ctx.agent, -5);
    const digest = await ctx.agent.auditDigest(ctx.auditor.address, dl + 600, dl);
    await mustRevert(() => ctx.agent.grantAuditPqc(ctx.auditor.address, dl + 600, dl, ctx.pk, mockSig(ML.sig, digest)), "expired");
  });
  it("paused agent rejects grantAuditPqc", async function () {
    const ctx = await deployAgent();
    await ctx.agent.connect(ctx.owner).setPaused(true);
    const dl = await deadline(ctx.agent);
    const digest = await ctx.agent.auditDigest(ctx.auditor.address, dl + 600, dl);
    await mustRevert(() => ctx.agent.grantAuditPqc(ctx.auditor.address, dl + 600, dl, ctx.pk, mockSig(ML.sig, digest)), "paused");
  });
  it("sequential nonces: 10 signed actions all execute in order", async function () {
    const ctx = await deployAgent();
    for (let i = 0; i < 10; i++) await exec(ctx, { action: i % 4 });
    expect(await ctx.bank.calls()).to.equal(10n);
    expect(await ctx.agent.nonce()).to.equal(10n);
  });
});

describe("DragonSealedPqcAgent + real DragonSealedBankV12 revised (local FHE mock)", function () {
  it("PQC-authorized FundDraw settles in the real bank; over-limit settles decision=false", async function () {
    await installMocks();
    const [owner, , , oracle, attacker] = await ethers.getSigners();
    const token: any = await (await ethers.getContractFactory("SealedJudgmentToken")).deploy();
    const bank: any = await (await ethers.getContractFactory("DragonSealedBankV12")).deploy(await token.getAddress(), oracle.address);
    const bankAddr = await bank.getAddress();
    const pk = fakeKey(ML.pk, 7);
    const agent: any = await (await ethers.getContractFactory("DragonSealedPqcAgent")).deploy(
      bankAddr, owner.address, 0, ethers.keccak256(pk));
    const agentAddr = await agent.getAddress();
    const now = (await ethers.provider.getBlock("latest"))!.timestamp;
    // fund vault
    await token.connect(owner).claimFaucet();
    await token.connect(owner).setOperator(bankAddr, now + 86400);
    let inp = fhevm.createEncryptedInput(bankAddr, owner.address); inp.add64(500000n);
    let enc = await inp.encrypt();
    await bank.connect(owner).depositVault(enc.handles[0], enc.inputProof);
    // mandate owner -> PQC agent contract; credit for the agent contract
    inp = fhevm.createEncryptedInput(bankAddr, owner.address);
    for (const v of [50000n, 1n, 500n, BigInt(now + 3600), 1000n, 77n]) inp.add64(v);
    enc = await inp.encrypt();
    await bank.connect(owner).setMandate(agentAddr, ...enc.handles, enc.inputProof);
    const c = fhevm.createEncryptedInput(bankAddr, oracle.address); c.add32(8000n);
    const cenc = await c.encrypt();
    await bank.connect(oracle).setCreditScore(agentAddr, cenc.handles[0], cenc.inputProof);
    // encrypted action input bound to the agent contract as bank msg.sender
    const act = async (amount: bigint) => {
      const i2 = fhevm.createEncryptedInput(bankAddr, agentAddr);
      i2.add64(amount); i2.add64(1n);
      const e2 = await i2.encrypt();
      const dl = (await ethers.provider.getBlock("latest"))!.timestamp + 3600;
      const digest = await agent.actionDigest(0, e2.handles[0], e2.handles[1], e2.inputProof, dl);
      await agent.connect(attacker).executeActionPqc(0, e2.handles[0], e2.handles[1], e2.inputProof, dl, pk, mockSig(ML.sig, digest));
      const r = await fhevm.publicDecrypt([await bank.lastDecision(agentAddr)]);
      return Object.values(r.clearValues)[0];
    };
    expect(await act(40000n)).to.equal(true);
    expect(await act(60000n)).to.equal(false); // over mandate limit: encrypted 0 path
    expect(await agent.nonce()).to.equal(2n);
  });
});
