import { ethers } from "ethers";
import { ZamaSDK } from "@zama-fhe/sdk";
import { createConfig } from "@zama-fhe/sdk/ethers";
import { web } from "@zama-fhe/sdk/web";
import { bscTestnet } from "@zama-fhe/sdk/chains";

const ABI = [
  "function eventCount() view returns (uint256)",
  "function events(uint256) view returns (bool exists, bool closed, uint8 outcome, string question)",
  "function claimFaucet()",
  "function faucetClaimed(address) view returns (bool)",
  "function submitPrediction(uint256, bytes32, bytes32, bytes)",
  "function hasPredicted(uint256, address) view returns (bool)",
  "function claimScore(uint256)",
  "function hasClaimed(uint256, address) view returns (bool)",
  "function seasonTotal(address) view returns (bytes32)",
  "function confidentialBalanceOf(address) view returns (bytes32)",
  "function hasTotal(address) view returns (bool)",
  "function hasBalance(address) view returns (bool)",
  "function agentCount() view returns (uint256)",
  "function agents(uint256) view returns (address)",
  "function seasonClosed() view returns (bool)",
];
const RPC = "https://bsc-testnet-rpc.publicnode.com";
const $ = (id) => document.getElementById(id);
const log = (m) => { $("log").textContent += m + "\n"; $("log").scrollTop = 1e9; };

let config, provider, signer, account, sdk, live, demo;

async function init() {
  config = await (await fetch("config.json")).json();
  $("liveAddr").textContent = config.liveDemo.address;
  $("demoAddr").textContent = config.demoSeason.address;
  renderRanking(config.demoSeason.ranking);
  const read = new ethers.JsonRpcProvider(RPC, 97);
  demo = new ethers.Contract(config.demoSeason.address, ABI, read);
  live = new ethers.Contract(config.liveDemo.address, ABI, read);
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
    html += `<div class="event"><b>Event ${i}:</b> ${ev.question} <span class="tag">${ev.closed ? "closed, outcome " + ev.outcome : "open"}</span></div>`;
  }
  $("events").innerHTML = html || "No events yet.";
}

async function connect() {
  if (!window.ethereum) { log("No wallet found. Install MetaMask or Binance Wallet."); return; }
  provider = new ethers.BrowserProvider(window.ethereum);
  await provider.send("eth_requestAccounts", []);
  try {
    await provider.send("wallet_switchEthereumChain", [{ chainId: "0x61" }]); // 97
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
  live = new ethers.Contract(config.liveDemo.address, ABI, signer);
  $("account").textContent = account;
  log("Connected " + account + " on BSC testnet.");
  await refreshMine();
}

async function refreshMine() {
  if (!account) return;
  $("faucetBtn").disabled = await live.faucetClaimed(account);
  $("predicted").textContent = (await live.hasPredicted(1, account)) ? "You already predicted on event 1 (encrypted)." : "";
}

$("connectBtn").onclick = () => connect().catch((e) => log("Error: " + e.message));
$("faucetBtn").onclick = async () => {
  try { log("Claiming faucet (1,000 encrypted mock cUSDT)…"); const tx = await live.claimFaucet(); await tx.wait(); log("Faucet claimed: " + tx.hash); await refreshMine(); }
  catch (e) { log("Error: " + e.message); }
};
$("predictBtn").onclick = async () => {
  try {
    const p = Number($("prob").value), stake = Number($("stake").value);
    log(`Encrypting probability ${p}% and stake ${stake} in your browser… (relayer can take a minute)`);
    const { encryptedValues, inputProof } = await sdk.encrypt({
      values: [{ value: BigInt(p), type: "euint32" }, { value: BigInt(stake), type: "euint64" }],
      contractAddress: config.liveDemo.address, userAddress: account,
    });
    log("Submitting encrypted prediction…");
    const tx = await live.submitPrediction(1, encryptedValues[0], encryptedValues[1], inputProof);
    await tx.wait();
    log("Prediction sealed on-chain: " + tx.hash + " — nobody can see your probability or stake.");
    await refreshMine();
  } catch (e) { log("Error: " + e.message); }
};
$("decryptBtn").onclick = async () => {
  try {
    const items = [];
    if (await live.hasBalance(account)) items.push({ label: "balance", handle: await live.confidentialBalanceOf(account) });
    if (await live.hasTotal(account)) items.push({ label: "season total", handle: await live.seasonTotal(account) });
    if (!items.length) { log("Nothing to decrypt yet — claim the faucet first."); return; }
    log("Decrypting your own values (permit signature may be requested)…");
    const values = await sdk.decryption.decryptValues(items.map((i) => ({ encryptedValue: i.handle, contractAddress: config.liveDemo.address })));
    for (const i of items) log(`Your ${i.label}: ${values[i.handle]}`);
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
