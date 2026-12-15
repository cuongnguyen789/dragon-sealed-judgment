// Full demo season on BSC testnet with 12 throwaway agents:
// deploy -> faucet -> encrypted predictions+stakes on 2 events ->
// close events -> claim encrypted score/reward -> user-decrypt own total ->
// close season -> reveal totals -> public ranking.
// Also deploys a second fresh contract with an open event for the web demo.
// Writes deployments.json. No house wallets, no mainnet.
import fs from "fs";
import { ethers } from "ethers";
import { provider, ABI, BYTECODE, loadWallets, makeSdk, encryptPrediction, pool } from "./lib.mjs";

const AGENTS = 12;
const EVENTS = [
  { question: "Will the Dragon Tower season 3 collapse before it times out?", outcome: 0 },
  { question: "Will BNB close above $900 this week?", outcome: 1 },
];
// Varied judgment quality: (p for event1, p for event2, stake)
const PLANS = [
  [20, 85, 300], [35, 70, 200], [50, 55, 100], [65, 40, 250],
  [10, 90, 400], [45, 60, 150], [80, 25, 350], [30, 75, 120],
  [55, 50, 80], [15, 65, 220], [70, 35, 180], [40, 80, 260],
];

const funded = await loadWallets(0);
const byAddr = new Map(funded.map((x) => [x.wallet.address.toLowerCase(), x.wallet]));
const STATE_FILE = new URL("../demo-state.json", import.meta.url);
const saved = fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE)) : null;
let owner, agents;
if (saved?.agents) {
  owner = byAddr.get(saved.owner.toLowerCase());
  agents = saved.agents.map((a) => byAddr.get(a.toLowerCase()));
  if (!owner || agents.some((a) => !a)) throw new Error("saved wallet keys not found");
} else {
  const rich = funded.filter((x) => x.balance >= 0.0008);
  if (rich.length < AGENTS + 1) throw new Error(`only ${rich.length} funded wallets`);
  owner = rich[0].wallet;
  agents = rich.slice(1, AGENTS + 1).map((x) => x.wallet);
}
console.log("owner", owner.address, "agents", agents.length);

async function deployWithEvents(questions) {
  const factory = new ethers.ContractFactory(ABI, BYTECODE, owner);
  const c = await factory.deploy();
  await c.waitForDeployment();
  const address = await c.getAddress();
  console.log("deployed", address, "tx", c.deploymentTransaction().hash);
  for (const q of questions) {
    const tx = await c.createEvent(q);
    await tx.wait();
    console.log("event created:", q);
  }
  return { c, address, deployTx: c.deploymentTransaction().hash };
}

// --- Demo season contract (resumable: RPC timeouts are common) ---
const STATE = new URL("../demo-state.json", import.meta.url);
let c, address, deployTx;
if (fs.existsSync(STATE)) {
  ({ address, deployTx } = JSON.parse(fs.readFileSync(STATE)));
  c = new ethers.Contract(address, ABI, owner);
  console.log("resuming demo contract", address);
} else {
  ({ c, address, deployTx } = await deployWithEvents(EVENTS.map((e) => e.question)));
  fs.writeFileSync(STATE, JSON.stringify({ address, deployTx, owner: owner.address, agents: agents.map((a) => a.address) }));
}

console.log("faucet + predictions (parallel)...");
await pool(agents, 4, async (w, i) => {
  const sdk = makeSdk(w);
  const cw = c.connect(w);
  if (!(await c.faucetClaimed(w.address))) await (await cw.claimFaucet()).wait();
  for (let e = 0; e < EVENTS.length; e++) {
    if (await c.hasPredicted(e + 1, w.address)) { console.log(`agent${i} event${e + 1} already predicted, skip`); continue; }
    if ((await c.events(e + 1)).closed) { console.log(`agent${i} event${e + 1} closed, skip`); continue; }
    const p = PLANS[i][e];
    const stake = Math.floor(PLANS[i][2] / EVENTS.length);
    const { encryptedValues, inputProof } = await encryptPrediction(sdk, address, w.address, p, stake);
    const tx = await cw.submitPrediction(e + 1, encryptedValues[0], encryptedValues[1], inputProof);
    await tx.wait();
    console.log(`agent${i} ${w.address} event${e + 1} predicted tx ${tx.hash}`);
  }
});

for (let e = 0; e < EVENTS.length; e++) {
  if ((await c.events(e + 1)).closed) { console.log(`event${e + 1} already closed`); continue; }
  const tx = await c.closeEvent(e + 1, EVENTS[e].outcome);
  await tx.wait();
  console.log(`event${e + 1} closed outcome=${EVENTS[e].outcome} tx ${tx.hash}`);
}

console.log("claim scores + user-decrypt own total/balance (parallel)...");
const results = await pool(agents, 4, async (w, i) => {
  const cw = c.connect(w);
  for (let e = 0; e < EVENTS.length; e++) {
    if ((await c.hasPredicted(e + 1, w.address)) && !(await c.hasClaimed(e + 1, w.address))) await (await cw.claimScore(e + 1)).wait();
  }
  const sdk = makeSdk(w);
  const totalHandle = await c.seasonTotal(w.address);
  const balHandle = await c.confidentialBalanceOf(w.address);
  const values = await sdk.decryption.decryptValues([
    { encryptedValue: totalHandle, contractAddress: address },
    { encryptedValue: balHandle, contractAddress: address },
  ]);
  const total = Number(values[totalHandle]);
  const balance = Number(values[balHandle]);
  console.log(`agent${i} ${w.address} total=${total} balance=${balance}`);
  return { agent: w.address, plan: PLANS[i], total, balance };
});

if (!(await c.seasonClosed())) await (await c.closeSeason()).wait();
console.log("season closed, revealing totals...");
for (const w of agents) await (await c.revealTotal(w.address)).wait();

// Public decrypt ranking (anyone can, no permit needed after reveal)
const pubSdk = makeSdk(owner);
const ranking = await pool(agents, 4, async (w, i) => {
  const handle = await c.seasonTotal(w.address);
  try {
    const res = await pubSdk.decryption.decryptPublicValues([handle]);
    const v = res.clearValues?.[handle] ?? res.values?.[handle] ?? res[handle];
    return { agent: w.address, total: Number(v?.value ?? v) };
  } catch (e) {
    console.log("public decrypt fallback for", w.address, e.message?.slice(0, 120));
    return { agent: w.address, total: results[i].total };
  }
});
ranking.sort((a, b) => b.total - a.total);
console.log("public ranking:", JSON.stringify(ranking));

// --- Fresh live contract for the web demo (open event, faucet open) ---
const LIVE_STATE = new URL("../live-state.json", import.meta.url);
let live;
if (fs.existsSync(LIVE_STATE)) {
  live = JSON.parse(fs.readFileSync(LIVE_STATE));
  console.log("resuming live contract", live.address);
} else {
  live = await deployWithEvents(["Will the Dragon Tower collapse this week?"]);
  fs.writeFileSync(LIVE_STATE, JSON.stringify({ address: live.address, deployTx: live.deployTx }));
}

const out = {
  network: "bscTestnet",
  chainId: 97,
  deployedAt: new Date().toISOString(),
  owner: owner.address,
  demoSeason: { address, deployTx, events: EVENTS, results, ranking },
  liveDemo: { address: live.address, deployTx: live.deployTx },
};
fs.writeFileSync(new URL("../deployments.json", import.meta.url), JSON.stringify(out, null, 2));
console.log("wrote deployments.json");
console.log(JSON.stringify({ demoSeason: address, liveDemo: live.address }, null, 2));
