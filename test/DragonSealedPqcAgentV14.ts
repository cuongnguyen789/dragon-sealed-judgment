import { expect } from "chai";
import { ethers } from "hardhat";

// V14-specific tests (item 4). The BEP-736 precompile at 0x71 does not exist
// on the local Hardhat chain, so MockPqcPrecompile is installed there via
// hardhat_setCode. It is a MOCK: a "valid" signature carries the digest in
// its first 32 bytes. Real ML-DSA-65 verification was already proven on BSC
// testnet 97 in full-cycle-v14.json (draw 1,000 passed; 60,000 blocked).

const PK_LEN = 1952;
const SIG_LEN = 3309;

function makeKey(seed: number): Uint8Array {
  const k = new Uint8Array(PK_LEN);
  for (let i = 0; i < PK_LEN; i++) k[i] = (seed + i * 7) % 256;
  return k;
}
function mockSig(digest: string): Uint8Array {
  const s = new Uint8Array(SIG_LEN);
  s.set(ethers.getBytes(digest), 0);
  return s;
}


async function expectRevert(promise: Promise<any>, reason: string) {
  try {
    await promise;
  } catch (e: any) {
    expect(String(e.message || e)).to.include(reason);
    return;
  }
  throw new Error("expected revert: " + reason);
}

describe("DragonSealedPqcAgentV14 (fix45)", function () {
  let owner: any, mandateOwner: any, auditor: any, stranger: any;
  let bank: any, keyStore: any, agent: any;
  let key: Uint8Array, keyHash: string;

  before(async function () {
    [owner, mandateOwner, auditor, stranger] = await ethers.getSigners();
    const Mock = await ethers.getContractFactory("MockPqcPrecompile");
    const mock = await Mock.deploy();
    const code = await ethers.provider.getCode(await mock.getAddress());
    await ethers.provider.send("hardhat_setCode", ["0x0000000000000000000000000000000000000071", code]);
  });

  beforeEach(async function () {
    const Bank = await ethers.getContractFactory("MockSealedBank");
    bank = await Bank.deploy();
    key = makeKey(11);
    keyHash = ethers.keccak256(key);
    const Store = await ethers.getContractFactory("PqcPublicKeyStore");
    keyStore = await Store.deploy(key);
    const Agent = await ethers.getContractFactory("DragonSealedPqcAgentV14");
    agent = await Agent.deploy(await bank.getAddress(), mandateOwner.address, await keyStore.getAddress(), keyHash);
  });

  async function deployAgent(storeAddr: string, hash: string) {
    const Agent = await ethers.getContractFactory("DragonSealedPqcAgentV14");
    return Agent.deploy(await bank.getAddress(), mandateOwner.address, storeAddr, hash);
  }
  async function rawStore(code: Uint8Array) {
    const Raw = await ethers.getContractFactory("RawCodeStore");
    const r = await Raw.deploy(code);
    return r.getAddress();
  }
  async function futureDeadline() {
    const b = await ethers.provider.getBlock("latest");
    return b!.timestamp + 3600;
  }

  it("deploys with a valid key store and pinned hash", async function () {
    expect(await agent.keyStore()).to.equal(await keyStore.getAddress());
    expect(await agent.publicKeyHash()).to.equal(keyHash);
    expect(await agent.keyVersion()).to.equal(1n);
    expect(await agent.nonce()).to.equal(0n);
    expect(await agent.paused()).to.equal(false);
  });

  it("constructor rejects key store with wrong length", async function () {
    const addr = await rawStore(new Uint8Array(100));
    await expectRevert(deployAgent(addr, keyHash), "bad key store len");
  });

  it("constructor rejects key store with non-zero first byte", async function () {
    const code = new Uint8Array(1953);
    code[0] = 0x01;
    code.set(key, 1);
    const addr = await rawStore(code);
    await expectRevert(deployAgent(addr, keyHash), "bad key store prefix");
  });

  it("constructor rejects key hash mismatch", async function () {
    const wrong = ethers.keccak256(makeKey(99));
    await expectRevert(deployAgent(await keyStore.getAddress(), wrong), "key hash mismatch");
  });

  it("constructor rejects zero key store / zero hash", async function () {
    await expectRevert(deployAgent(ethers.ZeroAddress, keyHash), "zero");
    await expectRevert(deployAgent(await keyStore.getAddress(), ethers.ZeroHash), "zero");
  });

  it("rotateKey rejects wrong length, bad prefix, and hash mismatch", async function () {
    const short = await rawStore(new Uint8Array(10));
    await expectRevert(agent.rotateKey(short, keyHash), "bad key store len");
    const code = new Uint8Array(1953);
    code[0] = 0x02;
    code.set(key, 1);
    const badPrefix = await rawStore(code);
    await expectRevert(agent.rotateKey(badPrefix, keyHash), "bad key store prefix");
    const wrong = ethers.keccak256(makeKey(77));
    await expectRevert(agent.rotateKey(await keyStore.getAddress(), wrong), "key hash mismatch");
    // failed rotations must not change state
    expect(await agent.keyVersion()).to.equal(1n);
    expect(await agent.nonce()).to.equal(0n);
  });

  it("rotateKey by non-owner reverts", async function () {
    await expectRevert(agent.connect(stranger).rotateKey(await keyStore.getAddress(), keyHash), "only owner");
  });

  it("verifyPqc rejects wrong signature length", async function () {
    const digest = ethers.keccak256("0x1234");
    expect(await agent.verifyPqc(digest, new Uint8Array(100))).to.equal(false);
    expect(await agent.verifyPqc(digest, new Uint8Array(SIG_LEN - 1))).to.equal(false);
    expect(await agent.verifyPqc(digest, new Uint8Array(SIG_LEN + 1))).to.equal(false);
  });

  it("executeActionPqc with mock-valid signature increments nonce and calls bank", async function () {
    const deadline = await futureDeadline();
    const amount = ethers.keccak256("0x01");
    const asset = ethers.keccak256("0x02");
    const proof = "0xabcd";
    const digest = await agent.actionDigest(0, amount, asset, proof, deadline);
    await agent.connect(stranger).executeActionPqc(0, amount, asset, proof, deadline, mockSig(digest));
    expect(await agent.nonce()).to.equal(1n);
    expect(await bank.calls()).to.equal(1n);
    expect(await bank.lastMandateOwner()).to.equal(mandateOwner.address);
  });

  it("replaying the same signature fails after nonce increments", async function () {
    const deadline = await futureDeadline();
    const amount = ethers.keccak256("0x01");
    const asset = ethers.keccak256("0x02");
    const proof = "0xabcd";
    const digest = await agent.actionDigest(0, amount, asset, proof, deadline);
    const sig = mockSig(digest);
    await agent.executeActionPqc(0, amount, asset, proof, deadline, sig);
    await expectRevert(agent.executeActionPqc(0, amount, asset, proof, deadline, sig), "bad pqc signature");
  });

  it("pause blocks actions and audit grants; unpause restores", async function () {
    const deadline = await futureDeadline();
    await agent.setPaused(true);
    const amount = ethers.keccak256("0x01");
    const asset = ethers.keccak256("0x02");
    const digest = await agent.actionDigest(0, amount, asset, "0x", deadline);
    await expectRevert(agent.executeActionPqc(0, amount, asset, "0x", deadline, mockSig(digest)), "paused");
    const until = deadline + 86400;
    const aDigest = await agent.auditDigest(auditor.address, until, deadline);
    await expectRevert(agent.grantAuditPqc(auditor.address, until, deadline, mockSig(aDigest)), "paused");
    await expectRevert(agent.connect(stranger).setPaused(false), "only owner");
    await agent.setPaused(false);
    await agent.executeActionPqc(0, amount, asset, "0x", deadline, mockSig(digest));
    expect(await agent.nonce()).to.equal(1n);
  });

  it("grantAuditPqc rejects zero auditor", async function () {
    const deadline = await futureDeadline();
    const until = deadline + 86400;
    const digest = await agent.auditDigest(ethers.ZeroAddress, until, deadline);
    await expectRevert(agent.grantAuditPqc(ethers.ZeroAddress, until, deadline, mockSig(digest)), "zero auditor");
    expect(await agent.nonce()).to.equal(0n);
  });

  it("grantAuditPqc rejects until in the past or equal to now", async function () {
    const deadline = await futureDeadline();
    const b = await ethers.provider.getBlock("latest");
    const past = b!.timestamp - 10;
    const digest = await agent.auditDigest(auditor.address, past, deadline);
    await expectRevert(agent.grantAuditPqc(auditor.address, past, deadline, mockSig(digest)), "until in past");
    expect(await agent.nonce()).to.equal(0n);
  });

  it("grantAuditPqc with valid params increments nonce and calls bank", async function () {
    const deadline = await futureDeadline();
    const until = deadline + 86400;
    const digest = await agent.auditDigest(auditor.address, until, deadline);
    await agent.grantAuditPqc(auditor.address, until, deadline, mockSig(digest));
    expect(await agent.nonce()).to.equal(1n);
    expect(await bank.lastAuditor()).to.equal(auditor.address);
    expect(await bank.lastUntil()).to.equal(BigInt(until));
  });

  it("rotateKey invalidates signatures made under the old key version/nonce", async function () {
    const deadline = await futureDeadline();
    const amount = ethers.keccak256("0x01");
    const asset = ethers.keccak256("0x02");
    const oldDigest = await agent.actionDigest(0, amount, asset, "0x", deadline);
    const oldSig = mockSig(oldDigest);
    const key2 = makeKey(42);
    const Store = await ethers.getContractFactory("PqcPublicKeyStore");
    const store2 = await Store.deploy(key2);
    await agent.rotateKey(await store2.getAddress(), ethers.keccak256(key2));
    expect(await agent.keyVersion()).to.equal(2n);
    expect(await agent.nonce()).to.equal(1n);
    await expectRevert(agent.executeActionPqc(0, amount, asset, "0x", deadline, oldSig), "bad pqc signature");
    // a fresh signature over the new digest works
    const newDigest = await agent.actionDigest(0, amount, asset, "0x", deadline);
    await agent.executeActionPqc(0, amount, asset, "0x", deadline, mockSig(newDigest));
    expect(await agent.nonce()).to.equal(2n);
  });

  it("expired deadline reverts", async function () {
    const b = await ethers.provider.getBlock("latest");
    const deadline = b!.timestamp - 1;
    const amount = ethers.keccak256("0x01");
    const asset = ethers.keccak256("0x02");
    const digest = await agent.actionDigest(0, amount, asset, "0x", deadline);
    await expectRevert(agent.executeActionPqc(0, amount, asset, "0x", deadline, mockSig(digest)), "expired");
  });
});
