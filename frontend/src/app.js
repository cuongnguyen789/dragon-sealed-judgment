import { ethers } from "ethers";
import { ZamaSDK } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/ethers";
import { web } from "@zama-fhe/sdk/web";
import { bscTestnet } from "@zama-fhe/sdk/chains";

const JUDGE_ABI = [
  "function eventCount() view returns (uint256)",
  "function events(uint256) view returns (bool exists, bool closed, uint8 outcome, bool isPriceEvent, bool manual, int256 threshold, uint256 resolveAfter, int256 resolvedPrice, uint80 resolvedRound, uint256 resolvedAt, string question)",
  "function submitPrediction(uint256, bytes32, bytes32, bytes)",
  "function hasPredicted(uint256, address) view returns (bool)",
  "function resolvePriceEvent(uint256)",
  "function claimScore(uint256)",
  "function hasClaimed(uint256, address) view returns (bool)",
  "function seasonTotal(address) view returns (bytes32)",
  "function hasTotal(address) view returns (bool)",
  "function agentCount() view returns (uint256)",
  "function agents(uint256) view returns (address)",
];
const TOKEN_ABI = [
  "function claimFaucet() returns (bytes32)",
  "function faucetClaimed(address) view returns (bool)",
  "function setOperator(address, uint48)",
  "function isOperator(address, address) view returns (bool)",
  "function confidentialBalanceOf(address) view returns (bytes32)",
];
const FEED_ABI = ["function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)"];
const RPC = "https://bsc-testnet-rpc.publicnode.com";
const $ = (id) => document.getElementById(id);
const log = (m) => { $("log").textContent += m + "\n"; $("log").scrollTop = 1e9; };

let config, provider, signer, account, sdk, live, demo, token, feed;

async function init() {
  config = await (await fetch("config.json")).json();
  $("liveAddr").textContent = config.liveDemo.address;
  $("demoAddr").textContent = config.demoSeason.address;
  $("tokenAddr").textContent = config.token.address;
  $("feedAddr").textContent = config.priceFeed.address;
  renderRanking(config.demoSeason.ranking);
  $("demoMeta").textContent =
    `Resolved by Chainlink at $${config.demoSeason.resolvedPriceUsd.toFixed(2)} ` +
    `(threshold $${config.demoSeason.thresholdUsd}, outcome ${config.demoSeason.outcome}, manual: ${config.demoSeason.manual}).`;
  const read = new ethers.JsonRpcProvider(RPC, 97);
  demo = new ethers.Contract(config.demoSeason.address, JUDGE_ABI, read);
  live = new ethers.Contract(config.liveDemo.address, JUDGE_ABI, read);
  token = new ethers.Contract(config.token.address, TOKEN_ABI, read);
  feed = new ethers.Contract(config.priceFeed.address, FEED_ABI, read);
  const [, answer, , updatedAt] = await feed.latestRoundData();
  $("feedPrice").textContent = `$${(Number(answer) / 1e8).toFixed(2)} (updated ${new Date(Number(updatedAt) * 1000).toUTCString()})`;
  await renderEvents();
}

function renderRanking(ranking) {
  $("ranking").innerHTML = ranking
    .map((r, i) => `<tr><td>${i + 1}</td><td class="mono">${r.agent.slice(0, 8)}…${r.agent.slice(-6)}</td><td>${r.total}</td></tr>`)
    .join("");
}

async function renderEvents() {
  const n = Number(await live.eventCount());
  let html = "";
  for (let i = 1; i <= n; i++) {
    const ev = await live.events(i);
    const deadline = new Date(Number(ev.resolveAfter) * 1000).toUTCString();
    const status = ev.closed
      ? `closed, outcome ${ev.outcome}, resolved $${(Number(ev.resolvedPrice) / 1e8).toFixed(2)}${ev.manual ? " (manual fallback)" : " (Chainlink)"}`
      : `open until ${deadline}`;
    html += `<div class="event"><b>Event ${i}:</b> ${ev.question} <span class="tag">${status}</span></div>`;
  }
  $("events").innerHTML = html || "No events yet.";
}

async function connect() {
  if (!window.ethereum) { log("No wallet found. Install MetaMask or Binance Wallet."); return; }
  provider = new ethers.BrowserProvider(window.ethereum);
  await provider.send("eth_requestAccounts", []);
  try {
    await provider.send("wallet_switchEthereumChain", [{ chainId: "0x61" }]);
  } catch {
    await provider.send("wallet_addEthereumChain", [{
      chainId: "0x61", chainName: "BNB Smart Chain Testnet",
      nativeCurrency: { name: "tBNB", symbol: "tBNB", decimals: 18 },
      rpcUrls: [RPC], blockExplorerUrls: ["https://testnet.bscscan.com"],
    }]);
  }
  signer = await provider.getSigner();
  account = await signer.getAddress();
  const chain = { ...bscTestnet, network: RPC };
  sdk = new ZamaSDK(createConfig({ chains: [chain], provider, signer, relayers: { [chain.id]: web() } }));
  live = new ethers.Contract(config.liveDemo.address, JUDGE_ABI, signer);
  token = new ethers.Contract(config.token.address, TOKEN_ABI, signer);
  $("account").textContent = account;
  log("Connected " + account + " on BSC testnet.");
  await refreshMine();
}

async function refreshMine() {
  if (!account) return;
  $("faucetBtn").disabled = await token.faucetClaimed(account);
  $("predicted").textContent = (await live.hasPredicted(1, account)) ? "You already predicted on event 1 (encrypted)." : "";
}

$("connectBtn").onclick = () => connect().catch((e) => log("Error: " + e.message));
$("faucetBtn").onclick = async () => {
  try {
    log("Claiming faucet (1,000 cSUSD ERC-7984, encrypted balance)…");
    const tx = await token.claimFaucet(); await tx.wait();
    log("Faucet claimed: " + tx.hash);
    log("Authorizing judgment contract as ERC-7984 operator (7 days)…");
    const until = Math.floor(Date.now() / 1000) + 7 * 86400;
    const tx2 = await token.setOperator(config.liveDemo.address, until); await tx2.wait();
    log("Operator set: " + tx2.hash);
    await refreshMine();
  } catch (e) { log("Error: " + e.message); }
};
$("predictBtn").onclick = async () => {
  try {
    const p = Number($("prob").value), stake = Number($("stake").value);
    log(`Encrypting probability ${p}% and stake ${stake} cSUSD in your browser… (relayer can take a minute)`);
    const { encryptedValues, inputProof } = await sdk.encrypt({
      values: [{ value: BigInt(p), type: "euint32" }, { value: BigInt(Math.round(stake * 1e6)), type: "euint64" }],
      contractAddress: config.liveDemo.address, userAddress: account,
    });
    log("Submitting encrypted prediction + ERC-7984 stake…");
    const tx = await live.submitPrediction(1, encryptedValues[0], encryptedValues[1], inputProof);
    await tx.wait();
    log("Prediction sealed on-chain: " + tx.hash + " — nobody can see your probability or stake.");
    await refreshMine();
  } catch (e) { log("Error: " + e.message); }
};
$("resolveBtn").onclick = async () => {
  try {
    log("Resolving event 1 from Chainlink feed (anyone can call this after the deadline)…");
    const tx = await live.resolvePriceEvent(1); await tx.wait();
    log("Resolved: " + tx.hash);
    await renderEvents();
  } catch (e) { log("Error: " + e.message); }
};
$("claimBtn").onclick = async () => {
  try {
    log("Claiming encrypted score + cSUSD reward…");
    const tx = await live.claimScore(1); await tx.wait();
    log("Claimed: " + tx.hash);
  } catch (e) { log("Error: " + e.message); }
};
$("decryptBtn").onclick = async () => {
  try {
    const balHandle = await token.confidentialBalanceOf(account);
    const v1 = await sdk.decryption.decryptValues([{ encryptedValue: balHandle, contractAddress: config.token.address }]);
    log(`Your cSUSD balance: ${Number(v1[balHandle]) / 1e6}`);
    if (await live.hasTotal(account)) {
      const totalHandle = await live.seasonTotal(account);
      const v2 = await sdk.decryption.decryptValues([{ encryptedValue: totalHandle, contractAddress: config.liveDemo.address }]);
      log(`Your season total: ${v2[totalHandle]}`);
    }
  } catch (e) { log("Error: " + e.message); }
};
$("rankingBtn").onclick = async () => {
  try {
    if (!sdk) { log("Connect a wallet first to public-decrypt the demo ranking."); return; }
    log("Public-decrypting revealed demo-season totals from chain…");
    const n = Number(await demo.agentCount());
    const rows = [];
    for (let i = 0; i < n; i++) {
      const agent = await demo.agents(i);
      if (!(await demo.hasTotal(agent))) continue;
      const handle = await demo.seasonTotal(agent);
      const res = await sdk.decryption.decryptPublicValues([handle]);
      const v = res.clearValues?.[handle] ?? res.values?.[handle] ?? res[handle];
      rows.push({ agent, total: Number(v?.value ?? v) });
    }
    rows.sort((a, b) => b.total - a.total);
    renderRanking(rows);
    log("Ranking refreshed from chain (" + rows.length + " agents).");
  } catch (e) { log("Error: " + e.message); }
};

init().catch((e) => log("Init error: " + e.message));
