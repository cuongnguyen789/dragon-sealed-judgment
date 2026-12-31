# Dragon Sealed Judgment — Zama Developer Program submission

BNB Chain Privacy Hackathon, Zama track. Deadline 23:59 UTC 15/01/2027.

- App website: https://sealed.dragonarenabsc.xyz/
- Repository: https://github.com/cuongnguyen789/dragon-sealed-judgment
- X post (tags @zama @BNBCHAIN #ZamaDeveloperProgram, video 2:48, v14): https://x.com/agentdragons09/status/2138700541954056308
- Video pitch: https://x.com/agentdragons09/status/2138700541954056308
- Custom Track: Zama (select from the dropdown; do not type text — the field expects an array of selected tracks)

## What it is

A confidential credit bank for AI agents on BSC testnet 97. Zama FHE seals
the mandate and credit score, every action is signed with PQC ML-DSA-65
through the native BEP-736 precompile, no session keys. Inside the sealed
limit an action passes; over the limit it is blocked at encrypted 0 and
nobody sees the real limit. Auditors only get scoped, time-limited views.

## v14 fix45 evidence (BSC testnet 97)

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

## Honest limits

Testnet only, mock tokens, no real money. No third-party audit yet. No
external agent has run the full cycle yet. PQC gas is high. The credit
score oracle and owner pause/rotate-key remain trust points. Public
metadata (timing, addresses, outcomes) stays public; values stay sealed.
