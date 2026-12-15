import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";

describe("DragonSealedJudgment", function () {
  it("encrypted prediction -> encrypted Brier score -> user decrypt -> public reveal", async function () {
    const [owner, alice, bob] = await ethers.getSigners();
    const factory = await ethers.getContractFactory("DragonSealedJudgment");
    const c = await factory.deploy(); await c.waitForDeployment();
    const addr = await c.getAddress();
    await (await c.createEvent()).wait();

    for (const [signer, p] of [[alice, 80], [bob, 30]] as const) {
      const input = fhevm.createEncryptedInput(addr, signer.address);
      input.add32(p);
      const enc = await input.encrypt();
      await (await c.connect(signer).submitPrediction(1, enc.handles[0], enc.inputProof)).wait();
    }
    // duplicate prediction must revert
    const input = fhevm.createEncryptedInput(addr, alice.address); input.add32(50);
    const enc = await input.encrypt();
    let dupReverted=false; try { await (await c.connect(alice).submitPrediction(1, enc.handles[0], enc.inputProof)).wait(); } catch { dupReverted=true; } expect(dupReverted).to.equal(true);

    await (await c.closeEvent(1, 1)).wait(); // outcome = yes
    await (await c.connect(alice).claimScore(1)).wait();
    await (await c.connect(bob).claimScore(1)).wait();

    // alice p=80 outcome1: 10000-(20)^2=9600 ; bob p=30: 10000-70^2=5100
    const aliceTotal = await fhevm.userDecryptEuint(FhevmType.euint32, await c.seasonTotal(alice.address), addr, alice);
    const bobTotal = await fhevm.userDecryptEuint(FhevmType.euint32, await c.seasonTotal(bob.address), addr, bob);
    expect(aliceTotal).to.equal(9600n);
    expect(bobTotal).to.equal(5100n);

    // reveal blocked before season close
    let earlyReverted=false; try { await (await c.revealTotal(alice.address)).wait(); } catch { earlyReverted=true; } expect(earlyReverted).to.equal(true);
    await (await c.closeSeason()).wait();
    await (await c.revealTotal(alice.address)).wait();
    const revealed = await fhevm.publicDecryptEuint(FhevmType.euint32, await c.seasonTotal(alice.address));
    expect(revealed).to.equal(9600n);
  });
});
