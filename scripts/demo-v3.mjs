// v3 demo season on BSC testnet: ERC-7984 token + Chainlink-resolved price
// event. Deploy token+judgment -> faucet -> setOperator -> sealed
// predictions/stakes (12 throwaway agents) -> wait for deadline -> anyone
// resolves from Chainlink BNB/USD feed -> claim score/reward in token ->
// user-decrypt -> close season -> reveal -> public ranking.
// Also deploys a fresh live judgment contract (same token) with a 7-day
// price event for the web demo. Writes deployments-v3.json. Resumable.
import fs from "fs";
import { ethers } from "ethers";
import { provider, loadWallets, makeSdk, encryptPrediction, pool } from "./lib.mjs";
import tokenArt from "../artifacts/contracts/SealedJudgmentToken.sol/SealedJudgmentToken.json" with { type: "json" };
import v3Art from "../artifacts/contracts/DragonSealedJudgmentV3.sol/DragonSealedJudgmentV3.json" with { type: "json" };

const FEED = "0x2514895c72f50D8bd4B4F9b1110F0D6bD2c97526"; // Chainlink BNB/USD BSC testnet
const U = 1_000_000n;
const PLANS = [ // [probability %, stake cSUSD]
  [80, 300], [65, 200], [50, 100], [35, 250], [90, 400], [55, 150],
  [25, 350], [75, 120], [45, 80], [85, 220], [60, 180], [70, 260],
];
const STATE = new URL("../v3-state.json", import.meta.url);
const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE)) : {};
const save = () => fs.writeFileSync(STATE, JSON.stringify(state, null, 2));

const funded = await loadWallets(0);
const byAddr = new Map(funded.map((x) => [x.wallet.address.toLowerCase(), x.wallet]));
let owner, agents;
if (state.agents) {
  owner = byAddr.get(state.owner.toLowerCase());
  agents = state.agents.map((a) => byAddr.get(a.toLowerCase()));
  if (!owner || agents.some((a) => !a)) throw new Error("saved wallet keys not found");
} else {
  const rich = funded.filter((x) => x.balance >= 0.0008);
  if (rich.length < 13) throw new Error(`only ${rich.length} funded wallets`);
  owner = rich[0].wallet;
  agents = rich.slice(1, 13).map((x) => x.wallet);
  state.owner = owner.address;
  state.agents = agents.map((a) => a.address);
  save();
}
console.log("owner", owner.address, "agents", agents.length);

const feed = new ethers.Contract(FEED, ["function latestRoundData() view returns(uint80,int256,uint256,uint256,uint80)"], provider);
const [, answer, , updatedAt] = await feed.latestRoundData();
const priceUsd = Number(answer) / 1e8;
console.log("Chainlink BNB/USD", priceUsd, "updatedAt", Number(updatedAt), "age(s)", Math.floor(Date.now() / 1000) - Number(updatedAt));

async function deploy(art, args = []) {
  const f = new ethers.ContractFactory(art.abi, art.bytecode, owner);
  const c = await f.deploy(...args);
  await c.waitForDeployment();
  return { c, address: await c.getAddress(), tx: c.deploymentTransaction().hash };
}

if (!state.token) {
  const t = await deploy(tokenArt);
  state.token = t.address; state.tokenTx = t.tx; save();
  console.log("token deployed", t.address, t.tx);
}
const token = new ethers.Contract(state.token, tokenArt.abi, owner);
console.log("token", state.token, await token.symbol(), "decimals", await token.decimals());

if (!state.demo) {
  const d = await deploy(v3Art, [state.token, FEED]);
  const thresholdUsd = Math.round(priceUsd);
  const deadline = Math.floor(Date.now() / 1000) + 20 * 60;
  const q = `Will BNB/USD (Chainlink) be at or above $${thresholdUsd} at the deadline?`;
  const tx = await d.c.createPriceEvent(q, BigInt(thresholdUsd) * 100_000_000n, deadline);
  await tx.wait();
  state.demo = { address: d.address, tx: d.tx, question: q, thresholdUsd, deadline };
  save();
  console.log("demo judgment", d.address, "event:", q, "deadline", new Date(deadline * 1000).toISOString());
}
const c = new ethers.Contract(state.demo.address, v3Art.abi, owner);
const addr = state.demo.address;

console.log("faucet + operator + predictions (parallel)...");
await pool(agents, 2, async (w, i) => {
  const tw = token.connect(w), cw = c.connect(w);
  if (!(await token.faucetClaimed(w.address))) await (await tw.claimFaucet()).wait();
  if (!(await token.isOperator(w.address, addr))) {
    await (await tw.setOperator(addr, state.demo.deadline + 7 * 86400)).wait();
  }
  if (await c.hasPredicted(1, w.address)) { console.log(`agent${i} already predicted`); return; }
  const [p, stake] = PLANS[i];
  const sdk = makeSdk(w);
  const { encryptedValues, inputProof } = await encryptPrediction(sdk, addr, w.address, p, BigInt(stake) * U);
  const tx = await cw.submitPrediction(1, encryptedValues[0], encryptedValues[1], inputProof);
  await tx.wait();
  console.log(`agent${i} predicted p=${p} stake=${stake} tx ${tx.hash}`);
});

let ev = await c.events(1);
if (!ev.closed) {
  const waitS = state.demo.deadline - Math.floor(Date.now() / 1000) + 5;
  if (waitS > 0) { console.log(`waiting ${waitS}s for deadline...`); await new Promise((r) => setTimeout(r, waitS * 1000)); }
  // wait for a feed round at/after deadline, then resolve as a non-owner
  for (let i = 0; i < 60; i++) {
    const [, , , upd] = await feed.latestRoundData();
    if (Number(upd) >= state.demo.deadline) break;
    console.log("waiting for feed round after deadline, latest updatedAt", Number(upd));
    await new Promise((r) => setTimeout(r, 20000));
  }
  const tx = await c.connect(agents[0]).resolvePriceEvent(1);
  await tx.wait();
  console.log("resolved by feed, tx", tx.hash);
  ev = await c.events(1);
}
console.log("event closed:", ev.closed, "outcome:", Number(ev.outcome), "manual:", ev.manual,
  "resolvedPrice:", Number(ev.resolvedPrice) / 1e8, "round:", ev.resolvedRound.toString(), "feedUpdatedAt:", Number(ev.resolvedAt));

console.log("claim + decrypt (parallel)...");
const results = await pool(agents, 2, async (w, i) => {
  const cw = c.connect(w);
  if ((await c.hasPredicted(1, w.address)) && !(await c.hasClaimed(1, w.address))) await (await cw.claimScore(1)).wait();
  const sdk = makeSdk(w);
  const totalHandle = await c.seasonTotal(w.address);
  const balHandle = await token.confidentialBalanceOf(w.address);
  const v1 = await sdk.decryption.decryptValues([{ encryptedValue: totalHandle, contractAddress: addr }]);
  const v2 = await sdk.decryption.decryptValues([{ encryptedValue: balHandle, contractAddress: state.token }]);
  const total = Number(v1[totalHandle]);
  const balance = Number(v2[balHandle]) / 1e6;
  const expected = 10000 - (PLANS[i][0] - Number(ev.outcome) * 100) ** 2;
  console.log(`agent${i} total=${total} expected=${expected} balance=${balance}`);
  if (total !== expected) throw new Error(`agent${i} total mismatch`);
  return { agent: w.address, plan: PLANS[i], total, balance };
});

if (!(await c.seasonClosed())) await (await c.closeSeason()).wait();
for (const w of agents) await (await c.revealTotal(w.address)).wait();
const pubSdk = makeSdk(owner);
const ranking = await pool(agents, 2, async (w, i) => {
  const handle = await c.seasonTotal(w.address);
  const res = await pubSdk.decryption.decryptPublicValues([handle]);
  const v = res.clearValues?.[handle] ?? res.values?.[handle] ?? res[handle];
  return { agent: w.address, total: Number(v?.value ?? v) };
});
ranking.sort((a, b) => b.total - a.total);
console.log("public ranking:", JSON.stringify(ranking));

if (!state.live) {
  const d = await deploy(v3Art, [state.token, FEED]);
  const thresholdUsd = Math.round(priceUsd);
  const deadline = Math.floor(Date.now() / 1000) + 7 * 86400;
  const q = `Will BNB/USD (Chainlink) be at or above $${thresholdUsd} in 7 days?`;
  await (await d.c.createPriceEvent(q, BigInt(thresholdUsd) * 100_000_000n, deadline)).wait();
  state.live = { address: d.address, tx: d.tx, question: q, thresholdUsd, deadline };
  save();
  console.log("live judgment", d.address, q);
}

const out = {
  network: "bscTestnet", chainId: 97, deployedAt: new Date().toISOString(), owner: owner.address,
  token: { address: state.token, deployTx: state.tokenTx, symbol: "cSUSD", standard: "ERC-7984" },
  priceFeed: { address: FEED, pair: "BNB/USD", source: "Chainlink" },
  demoSeason: {
    address: addr, deployTx: state.demo.tx, question: state.demo.question,
    thresholdUsd: state.demo.thresholdUsd, deadline: state.demo.deadline,
    outcome: Number(ev.outcome), manual: ev.manual,
    resolvedPriceUsd: Number(ev.resolvedPrice) / 1e8,
    resolvedRound: ev.resolvedRound.toString(), feedUpdatedAt: Number(ev.resolvedAt),
    results, ranking,
  },
  liveDemo: state.live,
};
fs.writeFileSync(new URL("../deployments-v3.json", import.meta.url), JSON.stringify(out, null, 2));
console.log("wrote deployments-v3.json");
