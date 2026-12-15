import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
const time = {
  latest: async () => (await ethers.provider.getBlock("latest"))!.timestamp,
  increaseTo: async (ts: number) => {
    await ethers.provider.send("evm_setNextBlockTimestamp", [ts]);
    await ethers.provider.send("evm_mine", []);
  },
};

const U = 1_000_000n; // 1 cSUSD (6 decimals)

async function predict(c: any, addr: string, signer: any, eventId: number, p: number, stake: bigint) {
  const input = fhevm.createEncryptedInput(addr, signer.address);
  input.add32(p);
  input.add64(stake);
  const enc = await input.encrypt();
  return c.connect(signer).submitPrediction(eventId, enc.handles[0], enc.handles[1], enc.inputProof);
}

describe("DragonSealedJudgmentV3 (ERC-7984 + Chainlink oracle)", function () {
  it("price event: faucet -> operator -> sealed stake -> feed resolve -> reward in token", async function () {
    const [owner, alice, bob, anyone] = await ethers.getSigners();
    const token = await (await ethers.getContractFactory("SealedJudgmentToken")).deploy();
    await token.waitForDeployment();
    const feed = await (await ethers.getContractFactory("MockPriceFeed")).deploy();
    await feed.waitForDeployment();
    const c = await (await ethers.getContractFactory("DragonSealedJudgmentV3")).deploy(
      await token.getAddress(), await feed.getAddress());
    await c.waitForDeployment();
    const addr = await c.getAddress();

    expect(await token.symbol()).to.equal("cSUSD");
    expect(await token.decimals()).to.equal(6n);
    for (const s of [alice, bob]) await (await token.connect(s).claimFaucet()).wait();
    let faucetReverted = false;
    try { await (await token.connect(alice).claimFaucet()).wait(); } catch { faucetReverted = true; }
    expect(faucetReverted).to.equal(true);

    const now = await time.latest();
    const deadline = now + 3600;
    // Will BNB/USD be >= $450 at deadline? threshold in 8-dec feed units
    await (await c.createPriceEvent("Will BNB/USD be at or above $450 in 1 hour?", 450n * 100_000_000n, deadline)).wait();

    // without operator authorization the stake pull must revert
    let noOpReverted = false;
    try { await (await predict(c, addr, alice, 1, 80, 100n * U)).wait(); } catch { noOpReverted = true; }
    expect(noOpReverted).to.equal(true);

    for (const s of [alice, bob]) await (await token.connect(s).setOperator(addr, deadline + 86400)).wait();
    await (await predict(c, addr, alice, 1, 80, 100n * U)).wait();
    await (await predict(c, addr, bob, 1, 30, 5000n * U)).wait(); // over-stake: ERC-7984 transfers 0

    // resolve too early reverts; manual fallback blocked while feed live
    let earlyReverted = false;
    try { await (await c.connect(anyone).resolvePriceEvent(1)).wait(); } catch { earlyReverted = true; }
    expect(earlyReverted).to.equal(true);

    await time.increaseTo(deadline + 10);
    // predictions closed after deadline
    let lateReverted = false;
    try { await (await predict(c, addr, anyone, 1, 50, 1n * U)).wait(); } catch { lateReverted = true; }
    expect(lateReverted).to.equal(true);
    // no feed round after deadline yet
    await (await feed.set(460n * 100_000_000n, deadline - 100)).wait();
    let staleReverted = false;
    try { await (await c.connect(anyone).resolvePriceEvent(1)).wait(); } catch { staleReverted = true; }
    expect(staleReverted).to.equal(true);
    // owner cannot manually resolve while fallback delay not passed
    let manualReverted = false;
    try { await (await c.resolveManually(1, 0)).wait(); } catch { manualReverted = true; }
    expect(manualReverted).to.equal(true);

    // fresh round after deadline: $460 >= $450 -> outcome 1, anyone settles
    await (await feed.set(460n * 100_000_000n, deadline + 5)).wait();
    await (await c.connect(anyone).resolvePriceEvent(1)).wait();
    const ev = await c.events(1);
    expect(ev.closed).to.equal(true);
    expect(ev.outcome).to.equal(1n);
    expect(ev.manual).to.equal(false);
    expect(ev.resolvedPrice).to.equal(460n * 100_000_000n);

    for (const s of [alice, bob]) await (await c.connect(s).claimScore(1)).wait();
    const dec32 = (h: any, s: any) => fhevm.userDecryptEuint(FhevmType.euint32, h, addr, s);
    const decBal = async (s: any) =>
      fhevm.userDecryptEuint(FhevmType.euint64, await token.confidentialBalanceOf(s.address), await token.getAddress(), s);
    // alice p=80 score 9600, stake 100, reward 96 -> balance 996
    // bob p=30 score 5100, over-stake transferred 0, reward 0 -> balance 1000
    expect(await dec32(await c.seasonTotal(alice.address), alice)).to.equal(9600n);
    expect(await dec32(await c.seasonTotal(bob.address), bob)).to.equal(5100n);
    expect(await decBal(alice)).to.equal(996n * U);
    expect(await decBal(bob)).to.equal(1000n * U);

    await (await c.closeSeason()).wait();
    await (await c.revealTotal(alice.address)).wait();
    expect(await fhevm.publicDecryptEuint(FhevmType.euint32, await c.seasonTotal(alice.address))).to.equal(9600n);
  });

  it("manual fallback only after 24h feed outage, flagged manual", async function () {
    const [owner, alice] = await ethers.getSigners();
    const token = await (await ethers.getContractFactory("SealedJudgmentToken")).deploy();
    await token.waitForDeployment();
    const feed = await (await ethers.getContractFactory("MockPriceFeed")).deploy();
    await feed.waitForDeployment();
    const c = await (await ethers.getContractFactory("DragonSealedJudgmentV3")).deploy(
      await token.getAddress(), await feed.getAddress());
    await c.waitForDeployment();
    const now = await time.latest();
    const deadline = now + 3600;
    await (await feed.set(400n * 100_000_000n, now)).wait(); // last round before deadline
    await (await c.createPriceEvent("Will BNB/USD be at or above $450?", 450n * 100_000_000n, deadline)).wait();
    await time.increaseTo(deadline + 24 * 3600 + 10); // feed never updated again
    await (await c.resolveManually(1, 0)).wait();
    const ev = await c.events(1);
    expect(ev.closed).to.equal(true);
    expect(ev.manual).to.equal(true);
    expect(ev.outcome).to.equal(0n);
  });
});
