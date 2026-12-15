import { ethers } from "hardhat";
async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("deployer", deployer.address);
  const factory = await ethers.getContractFactory("DragonSealedJudgment");
  const c = await factory.deploy(); await c.waitForDeployment();
  console.log("address", await c.getAddress());
  console.log("deployTx", c.deploymentTransaction()?.hash);
  const tx = await c.createEvent(); const r = await tx.wait();
  console.log("createEventTx", r?.hash, "eventCount", (await c.eventCount()).toString());
}
main().catch((e) => { console.error(e); process.exit(1); });
