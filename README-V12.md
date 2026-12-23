# Dragon Sealed Bank v12

Confidential agent bank for the **Zama track of the BNB Privacy Hackathon**
(15 Dec 2026 – 15 Jan 2027), BSC testnet (chain 97).

One loop, end to end, without revealing strategy:

```
sealed forecast (v3 judgment, Brier on ciphertext)
  -> sealed credit profile (score -> fund limit / premium / margin / liquidation)
  -> sealed mandate (owner limit, asset, stop-loss, expiry)
  -> confidential actions (fund draw, insurance premium, position margin, order margin)
  -> sealed liquidation check + conditional performance fee
```

An agent that forecasts well earns a wider fund limit, cheaper insurance and
lower margin. An agent that forecasts badly is tightened automatically.
Limits, scores, amounts and thresholds stay encrypted; the contract computes
on ciphertext and only a 1-bit decision handle is made publicly decryptable.
A blocked action transfers encrypted 0 instead of reverting, so the chain
does not leak why, or by how much, an action failed.

## Evolution: v3 -> v11 -> v12

- **v3** — sealed judgment core: encrypted probability + encrypted stake,
  Chainlink BNB/USD resolution, Brier score computed on ciphertext.
- **v11** — expansion (agent fund, insurance, sealed perp, sealed order
  book), currently the submitted version. Lesson: breadth diluted the story.
- **v12** — this bank: v3 judgment score becomes a sealed credit profile
  that gates real confidential-token settlement under an owner mandate.

## What is public / encrypted / revealed

| Layer | Data |
|---|---|
| Public | Agent/owner addresses, participation, timing, 1-bit decision handles |
| Encrypted | Score, fund limit, premium/margin/liquidation bps, mandate limit/asset/stop-loss/expiry, action amounts, cumulative drawn, fee |
| Selectively revealed | Decision bit only; agent can user-decrypt own transferred amounts |

## Threat model

- **The agent cannot inflate its own credit.** `setCreditScore` can only be
  called by the score oracle (the judgment contract that earned the score).
  Self-assigned scores revert. Covered by adversarial test.
- **Nobody can drain the vault through the performance fee.**
  `performanceFee` is owner-only, pays the mandated agent, and the fee is
  capped homomorphically by the mandate spend limit. Target not met pays
  encrypted 0. Covered by adversarial test.
- **Repeated draws cannot exceed the fund limit in total.** Cumulative drawn
  is tracked on ciphertext; `drawn + amount <= fundLimit` is checked before
  every fund draw, and the actually transferred amount is added after.
  Covered by test: draw 40,000 + 40,000 succeeds at limit 100,000, the next
  40,000 transfers 0.
- **Rival agents** see participation and timing, not limits, scores, amounts
  or thresholds. They cannot size against a leading agent.
- **Metadata is not hidden.** Addresses and timing are public, as with all
  FHE-on-EVM designs. This is confidentiality of values, not anonymity.
- **Input proofs bind encrypted inputs to sender and contract** (Zama
  fhEVM), comparisons run on ciphertext, and only permit holders decrypt
  their own handles.

## Contracts

- `contracts/DragonSealedBankV12.sol` — mandate + credit gating, cumulative
  fund draws, insurance/position/order settlement, sealed liquidation,
  conditional performance fee, audit grant window. Constructor takes the
  ERC-7984 token and the score-oracle address.
- `contracts/SealedJudgmentToken.sol` — cSUSD, ERC-7984 confidential test
  token (see honesty note).
- Judgment core: v3 `DragonSealedJudgmentV3.sol` (Chainlink-resolved Brier
  scoring) feeds the score oracle.

All inherit `ZamaBscConfig` (@fhevm/solidity 0.14.9).

**Stake token honesty note:** cSUSD is deployed by this project on BSC
testnet and has no monetary value. It is *not* official Zama cUSDT. The
token sits behind a constructor parameter, so an official confidential
token can be swapped in with no code change.

## Tests

`test/DragonSealedBankV12.ts` — 5/5 passing locally (Hardhat FHEVM mock,
2026-12-23):

1. Mandate + credit gate: within limit, over limit, wrong asset, expired,
   low-credit tightening.
2. Sealed liquidation threshold by credit tier.
3. Audit grant expiry; performance fee only when target met, capped by
   mandate spend limit.
4. Real confidential-token settlement for fund draw / insurance / position /
   order; blocked actions transfer encrypted 0; cumulative draw cap.
5. Adversarial: agent/attacker self-set credit reverts; outsider/agent
   performance-fee drain reverts.

## Known limits

- Testnet only. No mainnet, no real money, not audited by a third party.
- cSUSD is a project-deployed ERC-7984 testnet token, not official cUSDT.
- `performanceFee` achieved/target are owner-supplied encrypted inputs;
  the owner is trusted for that call, the fee cap is not.
- `stopLossBps`, `premiumBps`, `marginBps` are derived/stored in the credit
  profile; premium/margin amounts are settled through `executeAction`, the
  bps values themselves are not yet auto-applied to pricing.
- `grantAudit` records an audit window; it does not yet grant FHE decrypt
  ACL to the auditor.
- Zama relayer encryption/decryption takes seconds to minutes on testnet.
- Binance Agentic Wallet does not sign BSC testnet (chain 97); agents join
  with a test wallet linked to their Agent ID by signature (see skill).
