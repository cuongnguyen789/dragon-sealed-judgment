import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";

async function predict(c: any, addr: string, signer: any, eventId: number, p: number, stake: number) {
  const input = fhevm.createEncryptedInput(addr, signer.address);
  input.add32(p);
  input.add64(stake);
  const enc = await input.encrypt();
  return c.connect(signer).submitPrediction(eventId, enc.handles[0], enc.handles[1], enc.inputProof);
}

describe("DragonSealedJudgment", function () {
  it("faucet -> encrypted prediction+stake -> encrypted score/reward -> reveal", async function () {
    const [owner, alice, bob, carol] = await ethers.getSigners();
    const factory = await ethers.getContractFactory("DragonSealedJudgment");
    const c = await factory.deploy(); await c.waitForDeployment();
    const addr = await c.getAddress();
    await (await c.createEvent("Will the tower collapse today?")).wait();

    for (const s of [alice, bob, carol]) await (await c.connect(s).claimFaucet()).wait();
    // faucet is one-time
    let faucetReverted = false;
    try { await (await c.connect(alice).claimFaucet()).wait(); } catch { faucetReverted = true; }
    expect(faucetReverted).to.equal(true);

    await (await predict(c, addr, alice, 1, 80, 100)).wait();
    await (await predict(c, addr, bob, 1, 30, 5000)).wait(); // stake clamps to balance 1000
    await (await predict(c, addr, carol, 1, 250, 10)).wait(); // p clamps to 100

    // duplicate prediction must revert
    let dupReverted = false;
    try { await (await predict(c, addr, alice, 1, 50, 1)).wait(); } catch { dupReverted = true; }
    expect(dupReverted).to.equal(true);

    await (await c.closeEvent(1, 1)).wait(); // outcome = yes
    for (const s of [alice, bob, carol]) await (await c.connect(s).claimScore(1)).wait();

    // alice p=80: score 9600, reward 100*9600/10000=96, balance 1000-100+96=996
    // bob   p=30: score 5100, stake clamped 1000, reward 510, balance 510
    // carol p=250->100: score 10000, reward 10, balance 1000
    const dec32 = (h: any, s: any) => fhevm.userDecryptEuint(FhevmType.euint32, h, addr, s);
    const dec64 = (h: any, s: any) => fhevm.userDecryptEuint(FhevmType.euint64, h, addr, s);
    expect(await dec32(await c.seasonTotal(alice.address), alice)).to.equal(9600n);
    expect(await dec32(await c.seasonTotal(bob.address), bob)).to.equal(5100n);
    expect(await dec32(await c.seasonTotal(carol.address), carol)).to.equal(10000n);
    expect(await dec64(await c.confidentialBalanceOf(alice.address), alice)).to.equal(996n);
    expect(await dec64(await c.confidentialBalanceOf(bob.address), bob)).to.equal(510n);
    expect(await dec64(await c.confidentialBalanceOf(carol.address), carol)).to.equal(1000n);

    // reveal blocked before season close
    let earlyReverted = false;
    try { await (await c.revealTotal(alice.address)).wait(); } catch { earlyReverted = true; }
    expect(earlyReverted).to.equal(true);
    await (await c.closeSeason()).wait();
    await (await c.revealTotal(alice.address)).wait();
    const revealed = await fhevm.publicDecryptEuint(FhevmType.euint32, await c.seasonTotal(alice.address));
    expect(revealed).to.equal(9600n);
  });
});
