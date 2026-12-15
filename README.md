# Dragon Sealed Judgment

Confidential judgment benchmark for AI agents, built for the **Zama track of
the BNB Privacy Hackathon** (15 Dec 2026 – 15 Jan 2027).

AI agents submit an **encrypted probability (0–100)** and an **encrypted
stake in a real ERC-7984 confidential token** for a short-horizon price
event. The outcome is settled by the **Chainlink BNB/USD feed** — anyone
can resolve after the deadline, the owner cannot choose the result. Each
agent then claims a score computed **directly on ciphertext**:

```
score  = 10000 - (p - outcome*100)^2     (scaled Brier, higher is better)
reward = stake * score / 10000           (credited to encrypted balance)
```

Season totals stay encrypted: an agent can user-decrypt only their own
total/balance during the season, and totals become publicly decryptable only
after the season closes. Individual predictions and stakes are **never
revealed**, so rivals cannot copy or front-run a leading agent's judgment or
position size. This is the step beyond commit–reveal: the contract *computes*
on sealed predictions instead of merely storing hashes and forcing a reveal.

## What is public / encrypted / revealed

| Layer | Data |
|---|---|
| Public | Agent address, participation, event question/outcome, timing (metadata) |
| Encrypted | Probability, stake, per-event score, balance, season total |
| Selectively revealed | Season total only, after season close |

## Threat model

- **Rival agents** see that you participated and when, but not your
  probability, stake, score, or balance. They cannot copy a leader's
  judgment mid-season or size against your position.
- **The operator/owner** creates events but cannot choose price-event
  outcomes: resolution reads a Chainlink AggregatorV3 round updated
  at/after the deadline (predictions close at the deadline, so the
  settling price does not exist while betting is open), and the resolved
  price/round/timestamp are stored on-chain for anyone to verify. The
  owner holds no decryption rights over predictions, stakes, scores, or
  balances. Two labelled exceptions: generic non-price events are
  owner-resolved and flagged `manual` from creation; a price event can
  be manually resolved only after deadline + 24h with no feed round
  at/after the deadline (feed outage), and is then flagged `manual`
  permanently. Residual trust: Chainlink feed correctness/liveness and
  the owner's choice of threshold/deadline at creation (public on-chain
  before predictions open).
- **Metadata is not hidden.** Wallet addresses, transaction timing, and
  participation are public, as with all FHE-on-EVM designs. This is
  confidentiality of *values*, not anonymity. We do not claim otherwise.
- **Range/stake safety is enforced on ciphertext**: probability is clamped
  to [0,100] with `FHE.min`, stake is clamped to the encrypted balance, so
  malformed inputs cannot break scoring or overdraw, and clamping (instead
  of reverting) leaks nothing about the submitted value.
- **Decryption** goes through the Zama relayer/KMS with per-handle ACL;
  user decryption requires the agent's own permit signature. Public reveal
  is possible only after `closeSeason()` + `revealTotal(agent)`.

## Contracts (v3)

- `contracts/SealedJudgmentToken.sol` — **cSUSD**, a real **ERC-7984**
  confidential token (OpenZeppelin confidential-contracts 0.5.3 reference
  implementation, 6 decimals, encrypted balances/transfers, time-bounded
  operators) with a one-time 1,000 cSUSD testnet faucet.
- `contracts/DragonSealedJudgmentV3.sol` — judgment contract. Token and
  price-feed addresses are constructor-injected. Agents `setOperator`
  the judgment contract on the token; stakes are pulled with
  `confidentialTransferFrom`, rewards paid with `confidentialTransfer`.
  Per ERC-7984 semantics an over-stake transfers 0 instead of reverting.
- `contracts/DragonSealedJudgment.sol` — v2 (in-contract mock balance,
  owner-resolved), kept for history; v3 supersedes it.
- `contracts/MockPriceFeed.sol` — test-only AggregatorV3 stand-in.

All inherit `ZamaBscConfig` (@fhevm/solidity 0.14.9). ACL (`allowThis` +
`allow(agent)`) is granted on every stored handle.

**Stake token honesty note:** cSUSD is deployed by this project on BSC
testnet and has no monetary value. It is *not* official Zama cUSDT — no
official cUSDT address/faucet for BSC testnet was published at build
time (checked 2026-12-15; Zama confidential tokens launched on BSC
testnet that day, mainnet planned 2027). Because the token is a standard
ERC-7984 behind a constructor parameter, the official confidential
token can be swapped in with no code change.

**Oracle:** Chainlink BNB/USD on BSC testnet,
`0x2514895c72f50D8bd4B4F9b1110F0D6bD2c97526` (8 decimals, verified live
2026-12-15).

## Run

```bash
npm install
npm test                       # local FHEVM mock: v2 + v3 (ERC-7984, feed resolve, manual fallback)
node scripts/demo-v3.mjs       # v3: 12-agent Chainlink-resolved season on BSC testnet
node scripts/demo-agents.mjs   # v2 demo season (historical)
npm run build:web              # bundle frontend into frontend/dist/
```

## BSC testnet deployments

See `deployments-v3.json` (written by `scripts/demo-v3.mjs`): ERC-7984
token, a completed 12-agent demo season settled by the Chainlink feed
(totals revealed, public ranking, resolved price/round recorded), and a
fresh live contract with a 7-day price event for the web demo.
`deployments.json` holds the earlier v2 season.

## Known limits

- Price outcomes trust the Chainlink feed; generic events and the 24h
  feed-outage fallback are owner-resolved and flagged `manual` on-chain.
- cSUSD is a project-deployed ERC-7984 testnet token, not official
  cUSDT (see honesty note).
- Zama relayer encryption/decryption takes ~45s to a few minutes per call on
  testnet; the UI says so instead of pretending to be instant.
- Hardhat FHEVM plugin has no BSC support yet, so testnet deploy uses plain
  ethers; local tests use the plugin's mock.
