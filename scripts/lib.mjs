import fs from "fs";
import { ethers } from "ethers";
import { ZamaSDK } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/ethers";
import { node } from "@zama-fhe/sdk/node";
import { bscTestnet } from "@zama-fhe/sdk/chains";
import art from "../artifacts/contracts/DragonSealedJudgment.sol/DragonSealedJudgment.json" with { type: "json" };

export const RPC = process.env.BSC_TESTNET_RPC || "https://bsc-testnet-rpc.publicnode.com";
export const provider = new ethers.JsonRpcProvider(RPC, 97);
export const ABI = art.abi;
export const BYTECODE = art.bytecode;

const WALLET_FILES = [
  "/home/hatch/workspace/tower-v2-test/testnet/wallets100.json",
  "/home/hatch/workspace/tower-v2-test/testnet/wallets50.json",
  "/home/hatch/workspace/tower-v2-test/testnet/wallets18.json",
];

function collectKeys() {
  const keys = new Set();
  const walk = (o) => {
    if (!o) return;
    if (typeof o === "string") { if (/^0x[0-9a-fA-F]{64}$/.test(o)) keys.add(o); }
    else if (Array.isArray(o)) o.forEach(walk);
    else if (typeof o === "object") Object.values(o).forEach(walk);
  };
  for (const f of WALLET_FILES) { try { walk(JSON.parse(fs.readFileSync(f))); } catch {} }
  return [...keys];
}

/// Throwaway testnet wallets sorted by tBNB balance, richest first.
export async function loadWallets(minBalance = 0.0008) {
  const wallets = collectKeys().map((k) => new ethers.Wallet(k, provider));
  const withBal = [];
  for (const w of wallets) {
    const b = Number(ethers.formatEther(await provider.getBalance(w.address)));
    if (b >= minBalance) withBal.push({ wallet: w, balance: b });
  }
  withBal.sort((a, b) => b.balance - a.balance);
  return withBal;
}

export function makeSdk(wallet) {
  const chain = { ...bscTestnet, network: RPC };
  return new ZamaSDK(createConfig({ chains: [chain], provider, signer: wallet, relayers: { [chain.id]: node() } }));
}

export async function encryptPrediction(sdk, contractAddress, userAddress, p, stake) {
  return sdk.encrypt({
    values: [
      { value: BigInt(p), type: "euint32" },
      { value: BigInt(stake), type: "euint64" },
    ],
    contractAddress,
    userAddress,
  });
}

export async function pool(items, concurrency, fn) {
  const results = new Array(items.length);
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await fn(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}
