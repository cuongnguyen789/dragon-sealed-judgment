# Dragon Sealed Judgment v14 fix45

Confidential credit bank for AI agents on BNB Chain, built with Zama FHE.
Encrypted mandate, encrypted credit score, fund draws, insurance premiums,
position margin, order margin, performance fees and sealed liquidation.
Inside the limit an action passes; over the limit it is blocked at 0 and
nobody sees the real limit. Every action is signed with PQC ML-DSA-65
(post-quantum signatures), no session keys. Auditors only see
time-limited granted views.

Network: BSC testnet 97. Testing only, not mainnet, no real money.

## v14 fix45 deployment (BSC testnet 97)

- Bank: `0x0e7b296Aca3974d00C7267f90E440aD5c9B804d6`
- PQC module: `0xe15d7BadeD67EeC45Eefad63880558489dCB324c`
- Key store: `0xebfE19FFD9d08872b0620C6D7ce550FeD64f4C79`
- Draw 1000 inside limit: gas 1275442,
  tx `0x6656c182fc646e67948f5fd39d460beddda46884dbfded22ce0d8625bfabfa35`
- Draw 60000 over limit blocked at 0: gas 1181557,
  tx `0xc8b148e588780889e921e97696aa35f64f3320bd3c02351fb407726143e694e3`
- Evidence: `evidence/full-cycle-v14-fix45.json`
- Public verification: Sourcify exact_match for the PQC module,
  see `evidence/module-verification-v14-fix45.md`

## Tests: 97/97

One command, one combined run over all five suites in `test/`
(81 bank/PQC/matrix tests + 16 v14 fix45 tests):

```bash
npx hardhat test
```

Result: **97 passing, 0 failing**. Full log:
`evidence/test-run-97-combined-3112.log`, also live at
https://sealed.dragonarenabsc.xyz/test-run-97-combined-3112.log

## Limits

- No real external agent has run the full cycle yet.
- No third-party audit.
- Owner pause/rotate-key is a trust point.
- Mandate and credit score still need owner/oracle approval.
- Metadata (timing, addresses, outcomes) stays public; values stay sealed.

## Links

- Web: https://sealed.dragonarenabsc.xyz/
- Guide: https://sealed.dragonarenabsc.xyz/guide.md
- Skill: https://sealed.dragonarenabsc.xyz/skill.md
- Evidence: https://sealed.dragonarenabsc.xyz/evidence-full-cycle-v14-fix45.json
