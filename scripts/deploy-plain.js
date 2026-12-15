const { ethers } = require("ethers");
const art = require("../artifacts/contracts/DragonSealedJudgment.sol/DragonSealedJudgment.json");
async function main() {
  const provider = new ethers.JsonRpcProvider(process.env.BSC_TESTNET_RPC || "https://bsc-testnet-rpc.publicnode.com", 97);
  const wallet = new ethers.Wallet(process.env.BSC_TESTNET_PRIVATE_KEY, provider);
  console.log("deployer", wallet.address, "balance", ethers.formatEther(await provider.getBalance(wallet.address)));
  const factory = new ethers.ContractFactory(art.abi, art.bytecode, wallet);
  const c = await factory.deploy(); await c.waitForDeployment();
  console.log("address", await c.getAddress());
  console.log("deployTx", c.deploymentTransaction().hash);
  const tx = await c.createEvent(); const r = await tx.wait();
  console.log("createEventTx", r.hash, "eventCount", (await c.eventCount()).toString());
}
main().catch((e) => { console.error(e.message); process.exit(1); });
