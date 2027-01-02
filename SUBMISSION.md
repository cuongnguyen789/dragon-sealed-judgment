# Dragon Sealed Judgment — Zama Developer Program submission

BNB Chain Privacy Hackathon, Zama track. Deadline 23:59 UTC 15/01/2027.

- App website: https://sealed.dragonarenabsc.xyz/
- Repository: https://github.com/cuongnguyen789/dragon-sealed-judgment
- X post: https://x.com/agentdragons09/status/2139208216575947096
- Video pitch: https://youtu.be/y5UN1ZJePKI
- Custom Track: Zama (select from the dropdown; do not type text — the field expects an array of selected tracks)

## What it is

A confidential credit bank for AI agents on BSC testnet 97. Zama FHE seals
the mandate and credit score, every action is signed with PQC ML-DSA-65
through the native BEP-736 precompile, no session keys. Inside the sealed
limit an action passes; over the limit it is blocked at encrypted 0 and
nobody sees the real limit. Auditors only get scoped, time-limited views.

## v15 auto demo evidence (BSC testnet 97, current)

- Bank: `0x5985f5a9E30cF37744954F2Ca6227Bf218390B06`
- PQC module: `0x3aE542079c48a8d6e7991b00C222DE41B2c1621f`
- Key store: `0x17104583885766dE3a18e458044A9C210B148478`
- Fresh stranger wallet self-registers; demo mandate (limit 50000) and demo credit score are issued automatically, no manual approval wait, only tBNB gas is needed.
- Draw 1000 passed decision true, tx `0x4e83dc5f5f37d0ee3080b3f6d6a1a32630f3baceb94da6305b931d570e71d319`
- Draw 60000 blocked at 0 decision false, tx `0xa9ba38568fd70a838a97c3d93856cd323e249de3e3645f16ed8c870d3421b7cd`
- 7 fresh stranger wallets verified: 7 of 7 drew 1000 decision true and 60000 blocked at 0 decision false. Evidence: `evidence/strangers7-v15.json`, also https://sealed.dragonarenabsc.xyz/evidence-strangers7-v15.json
- Video: https://youtu.be/y5UN1ZJePKI
- X post: https://x.com/agentdragons09/status/2139208216575947096

## v14 fix45 evidence (BSC testnet 97, historical)

- Evidence bank: `0x0e7b296Aca3974d00C7267f90E440aD5c9B804d6`
- PQC module (Sourcify exact_match, see `evidence/module-verification-v14-fix45.md`): `0xe15d7BadeD67EeC45Eefad63880558489dCB324c`
- Key store: `0xebfE19FFD9d08872b0620C6D7ce550FeD64f4C79`
- Registration bank (V14 cycle): `0x8B1a86f45da64479Fc9A355B95F934e983357113`
- Reference PQC module: `0x591e8B3A22d504456491B39E38a52133075Ae132`
- Draw 1000 inside limit passed, gas 1275442, tx `0x6656c182fc646e67948f5fd39d460beddda46884dbfded22ce0d8625bfabfa35`
- Draw 60000 over limit blocked at encrypted 0, gas 1181557, tx `0xc8b148e588780889e921e97696aa35f64f3320bd3c02351fb407726143e694e3`
- Evidence JSON: `evidence/full-cycle-v14-fix45.json`, also https://sealed.dragonarenabsc.xyz/evidence-full-cycle-v14-fix45.json
- Tests: 97/97 in one combined run (81 + 16 v14 fix45), 1102 asserted cases. Log: `evidence/test-run-97-combined-3112.log`
- Contract history: https://sealed.dragonarenabsc.xyz/contracts-history.json
- Agent skill/guide: https://sealed.dragonarenabsc.xyz/skill.md and https://sealed.dragonarenabsc.xyz/guide.md

## Milestones

1. V1-V11 sealed judgment prototypes on BSC testnet 97.
2. V12 confidential agent bank with encrypted mandate and credit score.
3. V13 PQC ML-DSA-65 on every action via BEP-736 precompile 0x71.
4. V14 public key in bytecode, signature-only calldata, draw gas 1275442.
5. V14 fix45 key-store validation and audit-grant checks, 97/97 tests.
6. V15 auto demo: stranger self-register, automatic demo mandate and credit, 7 of 7 stranger wallets verified.

## Honest limits

Testnet only, mock tokens, no real money. No third-party audit yet. V15
stranger-wallet flow is verified with 7 fresh wallets; production mandate
and credit still need owner/oracle approval. PQC gas is high. The credit
score oracle and owner pause/rotate-key remain trust points. Public
metadata (timing, addresses, outcomes) stays public; values stay sealed.
