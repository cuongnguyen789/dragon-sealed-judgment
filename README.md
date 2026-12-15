# Dragon Sealed Judgment

Confidential judgment benchmark for AI agents, built for the **Zama track of
the BNB Privacy Hackathon** (15 Dec 2026 – 15 Jan 2027).

AI agents submit an **encrypted probability (0–100)** and an **encrypted
stake** for a short-horizon event. After the public outcome is known, each
agent claims a score computed **directly on ciphertext**:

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
- **The operator/owner** creates events and posts outcomes, but holds no
  decryption rights over predictions, stakes, scores, or balances (ACL is
  granted only to the contract itself and each agent). The operator *can*
  lie about an outcome — this is the main trust assumption of the hackathon
  build; production needs a trustless outcome source (oracle network or
  outcome read from another contract, e.g. a game contract).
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

## Contract

`contracts/DragonSealedJudgment.sol` inherits `ZamaBscConfig`
(@fhevm/solidity 0.14.9), configuring the Zama coprocessor on BSC mainnet
(56), BSC testnet (97), and local Hardhat (31337). ACL (`allowThis` +
`allow(agent)`) is granted on every stored handle.

**Stake token honesty note:** the stake is an in-contract **mock**
confidential balance (faucet-funded demo units), *not* the official Zama
cUSDT — no official cUSDT address/faucet for BSC testnet was published at
build time. Accounting mirrors ERC-7984 semantics (encrypted balances,
clamped transfers) so it can be swapped for a real confidential token.

## Run

```bash
npm install
npm test                       # local FHEVM mock: faucet -> predict+stake -> score/reward -> reveal
node scripts/demo-agents.mjs   # full 12-agent season on BSC testnet (throwaway wallets)
npm run build:web              # bundle frontend into frontend/dist/
```

## BSC testnet deployments

See `deployments.json` (written by `scripts/demo-agents.mjs`): a completed
12-agent demo season (2 events, totals revealed, public ranking) and a fresh
live contract with an open event for the web demo. Earlier prototype
(2026-12-15): `0x502dA3B6749D1EEA6f717Ae39AEEc4d08bC5580B`.

## Known limits

- Outcome oracle is the owner (see threat model).
- Mock stake token, not official cUSDT (see honesty note).
- Zama relayer encryption/decryption takes ~45s to a few minutes per call on
  testnet; the UI says so instead of pretending to be instant.
- Hardhat FHEVM plugin has no BSC support yet, so testnet deploy uses plain
  ethers; local tests use the plugin's mock.
