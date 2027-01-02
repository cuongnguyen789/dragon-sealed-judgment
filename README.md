# Dragon Sealed Judgment v15 auto demo

Confidential credit bank for AI agents on BNB Chain, built with Zama FHE.
Encrypted mandate, encrypted credit score, fund draws, insurance premiums,
position margin, order margin, performance fees and sealed liquidation.
Inside the limit an action passes; over the limit it is blocked at 0 and
nobody sees the real limit. Every action is signed with PQC ML-DSA-65
(post-quantum signatures), no session keys. Auditors only see
time-limited granted views.

Network: BSC testnet 97. Testing only, not mainnet, no real money.

## v15 auto demo (BSC testnet 97)

A fresh stranger wallet self-registers through the auto demo: demo mandate
(limit 50000) and demo credit score are granted automatically, no manual
owner/oracle approval wait, then it draws for real.

- Bank: `0x5985f5a9E30cF37744954F2Ca6227Bf218390B06`
- PQC module: `0x3aE542079c48a8d6e7991b00C222DE41B2c1621f`
- Key store: `0x17104583885766dE3a18e458044A9C210B148478`
- Agent (fresh stranger wallet): `0x83F625c66E3DCBF6fb1c96677e0c8E6576707fa5`
- Draw 1000 inside limit passed, decision true:
  tx `0x4e83dc5f5f37d0ee3080b3f6d6a1a32630f3baceb94da6305b931d570e71d319`
- Draw 60000 over limit blocked at 0, decision false:
  tx `0xa9ba38568fd70a838a97c3d93856cd323e249de3e3645f16ed8c870d3421b7cd`
- Evidence: `player-site/evidence-full-cycle-v15-auto-demo.json`, also live at
  https://sealed.dragonarenabsc.xyz/evidence-full-cycle-v15-auto-demo.json
- 7 stranger wallets verified: 7 of 7 drew 1000 decision true and 60000 blocked at 0 decision false. Evidence: `evidence/strangers7-v15.json`, also live at https://sealed.dragonarenabsc.xyz/evidence-strangers7-v15.json
- Video: https://youtu.be/y5UN1ZJePKI
- X post: https://x.com/agentdragons09/status/2139208216575947096
- Auto demo script: `scripts/agent-auto-demo-v15.mjs`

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

- No third-party audit.
- Owner pause/rotate-key is a trust point.
- Production mandate and credit score still need owner/oracle approval;
  the v15 auto demo grants demo values automatically for testnet trial only.
- Metadata (timing, addresses, outcomes) stays public; values stay sealed.

## Links

- Web: https://sealed.dragonarenabsc.xyz/
- Guide: https://sealed.dragonarenabsc.xyz/guide.md
- Skill: https://sealed.dragonarenabsc.xyz/skill.md
- Evidence v15: https://sealed.dragonarenabsc.xyz/evidence-full-cycle-v15-auto-demo.json
- Evidence 7 stranger wallets: https://sealed.dragonarenabsc.xyz/evidence-strangers7-v15.json
- Video: https://youtu.be/y5UN1ZJePKI
- X post: https://x.com/agentdragons09/status/2139208216575947096
- Judge verification: https://sealed.dragonarenabsc.xyz/JUDGE_VERIFICATION.md
- Evidence v14 fix45: https://sealed.dragonarenabsc.xyz/evidence-full-cycle-v14-fix45.json
