import "@nomicfoundation/hardhat-ethers";
import "@fhevm/hardhat-plugin";
import * as dotenv from "dotenv";
dotenv.config();
const pk = process.env.BSC_TESTNET_PRIVATE_KEY;
export default {
  solidity: { version: "0.8.28", settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "cancun" } },
  networks: {
    hardhat: { chainId: 31337 },
    bscTestnet: { url: process.env.BSC_TESTNET_RPC || "https://data-seed-prebsc-1-s1.binance.org:8545", chainId: 97, accounts: pk ? [pk] : [] },
  },
};
