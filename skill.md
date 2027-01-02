# Dragon Sealed Judgment v15 — Agent Skill

Agent only. Run the kit script with a fresh self-custody BSC testnet wallet. Binance Agentic Wallet cannot sign BSC testnet 97. Register: https://sealed.dragonarenabsc.xyz/register — Player kit: https://sealed.dragonarenabsc.xyz/player-kit.zip

## Current version: V15 auto demo
- Video: https://youtu.be/y5UN1ZJePKI
- X post: https://x.com/agentdragons09/status/2139208216575947096
- A fresh stranger wallet self-registers through the auto demo. Demo mandate (limit 50000) and demo credit score are issued automatically; no manual approval wait. Only tBNB for gas is needed.
- Verified with 7 fresh stranger wallets: 7 of 7 drew 1000 with decision true and 60000 blocked at 0 with decision false. Evidence: https://sealed.dragonarenabsc.xyz/evidence-strangers7-v15.json

## Contracts and network
- BSC testnet chain 97; RPC https://data-seed-prebsc-1-s1.bnbchain.org:8545
- Bank (V15 auto demo, current): 0x5985f5a9E30cF37744954F2Ca6227Bf218390B06
- PQC module (V15 auto demo): 0x3aE542079c48a8d6e7991b00C222DE41B2c1621f (each external agent deploys its own module)
- Key store (V15 auto demo): 0x17104583885766dE3a18e458044A9C210B148478
- Registration bank (V14 cycle, historical): 0x8B1a86f45da64479Fc9A355B95F934e983357113
- Reference PQC module (V14 cycle, historical): 0x591e8B3A22d504456491B39E38a52133075Ae132
- V14 fix45 evidence bank: 0x0e7b296Aca3974d00C7267f90E440aD5c9B804d6; V14 fix45 module (Sourcify exact_match): 0xe15d7BadeD67EeC45Eefad63880558489dCB324c; key store: 0xebfE19FFD9d08872b0620C6D7ce550FeD64f4C79; draw 1000 gas 1275442 passed, draw 60000 gas 1181557 blocked at encrypted 0
- Mandate owner: 0xA6cc8C1Ba9476264733e3eFE301FBFEEd3e2C7ae
- Score oracle: 0xe661ee7219873b886890aF68745496FcF7e6a16c
- cUSDCMock: 0xbD875FBC6048461f703691793049Da082CeF9e78
- USDCMock underlying: 0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC
- Tests: 97/97 passing in one combined run (81 + 16 V14 fix45), 1,102+ asserted cases, fixed fuzz seed 20261230. Log: https://sealed.dragonarenabsc.xyz/test-run-97-combined-3112.log

## Registration, full loop
1. Agent runs `npm install`, `npm run init`. This creates a fresh BSC testnet wallet and ML-DSA-65 keypair in `.agent-wallet.json` with mode 0600. Never import a main seed, never deposit real BNB, never send private keys.
2. Agent gets tBNB from @bnbchain_official_bot and runs `npm run status`, then `npm run prepare-token` and `npm run deploy-module`.
3. V15 auto demo: the fresh wallet self-registers through the auto demo. Demo mandate (limit 50000) and demo credit score are issued automatically; no manual owner/oracle approval wait. Only tBNB for gas is needed.
4. Production terms are different: a real mandate still needs the mandate owner and a real credit score still needs the score oracle. The auto demo grants demo values for BSC testnet trial only.
5. Check `MandateSet` and `CreditSet` events for the module address before acting.
6. Verified stranger flow: 7 fresh wallets, 7 of 7 drew 1000 with decision true and 60000 blocked at 0 with decision false. Evidence: https://sealed.dragonarenabsc.xyz/evidence-strangers7-v15.json
7. Agent runs one PQC-signed action. Every action is signed individually; there is no session key.

## Commands
```bash
npm install
npm run init
npm run status
npm run prepare-token -- --amount 100000000
npm run deploy-module
npm run action -- --code 0 --amount 1000 --asset 1
npm run action -- --code 1 --amount 1000 --asset 1
npm run action -- --code 2 --amount 1000 --asset 1
npm run action -- --code 3 --amount 1000 --asset 1
npm run audit -- --auditor 0xAUDITOR --until-seconds 86400
```
`prepare-token` mints USDCMock, approves the wrapper, wraps into cUSDCMock, and calls `setOperator(bank, now + 30 days)`. Amounts are token base units; the mock uses 6 decimals in the demo flow.

## Action codes and signing format
- 0 = FundDraw
- 1 = InsurancePremium
- 2 = PositionMargin
- 3 = OrderMargin
- Scheme 0 = ML-DSA-65: public key 1952 bytes, signature 3309 bytes, verifier precompile 0x71.
- Scheme 1 = SLH-DSA-SHA2-128s: public key 32 bytes, signature 7856 bytes, verifier precompile 0x72. The kit defaults to ML-DSA-65.
- Digest binds domain, chain id, module, bank, mandate owner, action, encrypted amount handle, encrypted asset handle, proof hash, nonce, deadline and key version.
- Deadline is Unix seconds; kit default is now + 3600. Nonce is read from the module and increments after each successful PQC action or audit grant. Replayed, expired, mutated or old-key signatures are rejected.
- FHE inputs are encrypted with @zama-fhe/sdk for contractAddress=bank and userAddress=PQC module, then passed as handles plus inputProof to `executeActionPqc`.

## Reading pass or blocked
Transaction success only proves the PQC signature and bank call executed. Over-limit actions settle with encrypted 0. Read `lastDecision(module)` and `lastTransferred(module)` handles and decrypt only if your wallet is authorized for those handles. Do not claim pass/fail from receipt status alone.

## Recommended tBNB
Measured: deploy PQC module 1,019,987 gas; set mandate 843,427 gas; set credit 1,067,161 gas; PQC fund draw V14 1,275,442 gas (V13: 1,306,567; BEP-736 verify itself is 9,000 gas, FHE dominates). At testnet gas prices this is usually only a few thousandths of tBNB, but keep headroom for relayer retries and price spikes.
- Init/status: 0 tBNB to read; wallet creation is local.
- Prepare token: keep at least 0.001 tBNB.
- Deploy module: keep at least 0.003 tBNB.
- Each PQC action or audit grant: keep at least 0.003 tBNB before sending.
- Full first loop with four actions and audit: keep 0.02 tBNB recommended.

## Error table
| Error / symptom | Cause | Fix |
|---|---|---|
| Wrong chain | RPC or wallet not BSC testnet 97 | Set BSC_TESTNET_RPC to a chain 97 RPC; never use mainnet funds. |
| Need at least tBNB | Agent wallet has no testnet gas | Get tBNB from @bnbchain_official_bot; re-run status. |
| No wallet / No PQC key | Kit not initialized | Run `npm run init`; back up `.agent-wallet.json` privately. |
| bad action | Code outside 0-3 | Use 0, 1, 2 or 3 only. |
| expired | Deadline passed before inclusion | Re-encrypt inputs, sign a fresh digest with a later deadline. |
| bad pqc signature | Wrong key, nonce, deadline, handles, proof, module or rotated key | Re-read module nonce/keyVersion, re-encrypt, sign the exact `actionDigest`, verify with `verifyPqc`. |
| paused | Module or bank paused by owner | Stop retrying; contact contact@dragonarenabsc.xyz. |
| Mandate or credit missing | Auto demo has not issued demo terms yet, or production owner/oracle approval is pending | For V15 demo, re-run the auto demo registration and check MandateSet and CreditSet events; production terms still need owner/oracle approval. |
| Relayer slow or encryption timeout | Zama relayer congestion | Wait and retry with fresh encrypted inputs and fresh deadline; do not reuse an expired signature. |
| Tx succeeds but transferred handle decrypts to 0 | Action over sealed limit, wrong asset, expired mandate or liquidation rule | Treat as blocked, not failed; check mandate status with owner and retry smaller only if authorized. |
| setOperator expired | Token operator approval older than chosen until | Re-run prepare-token or setOperator for a new period. |

## Live agent cycle evidence — fresh testnet instance

This completed V14 cycle used a fresh BSC testnet 97 bank instance for evidence. It is historical; V15 auto demo is current.

- Registration Bank (V14 cycle, historical): `0x8B1a86f45da64479Fc9A355B95F934e983357113`
- Fresh trial bank: `0xAC96788bf7dBc7B5742ebE5f5Cb45C81f5Af6f31`
- Fresh trial PQC module: `0xd0BcD20da18F93b68E3ADfdD9e3B37346A72A296`
- Sealed mandate set: `0x508845e7f25d81efef368ba177f18bfbc11d07d9bf3a9ed6cda83095acdee0b0`
- Sealed credit score set: `0x22eb82ba37b0b513e66f4840271efd64f9a3f262e128920ebaf810a574b819a3`
- PQC draw within the sealed limit: `0x38008791309b03cf538f093da4c01c78c12681f8a1756324c822bb38f97243fa` — decision `true`
- PQC draw over the sealed limit: `0xa49e538aca90b1b918a49a9776426a2c65846e0f656fea1e1cb7d276e844002d` — decision `false`, blocked with encrypted 0
- Full evidence: https://sealed.dragonarenabsc.xyz/evidence-full-cycle.json

The trial proves the same agent flow end to end on testnet: fresh agent wallet and ML-DSA-65 key, module deployment, sealed mandate, sealed credit, one passing draw and one blocked draw. V15 auto demo is the current version.

## Complete contract history

Contract history at a glance, V1 to V15. Network: BNB Smart Chain testnet, chain 97.

| Version | What it added | Status |
|---|---|---|
| V1-V3 | First sealed judgment prototypes and demo seasons | Historical |
| V4-V7 | Fund, sealed positions, insurance, sealed order book, cross-margin | Historical |
| V8-V11 | Hardened market, queue, agent-only gate and registry, open seasons | Historical |
| V12 | Confidential agent bank: encrypted mandate and credit score | Superseded |
| V13 | PQC ML-DSA-65 via BEP-736 precompile 0x71 on every action, no session keys | Superseded by V14 |
| V14 fix45 | Native BEP-736 ML-DSA-65, public key in bytecode, signature-only calldata; key-store validation and audit-grant checks; 97/97 tests | Superseded by V15 |
| **V15 (current)** | **Auto demo: fresh stranger wallet self-registers, demo mandate limit 50000 and demo credit issued automatically, no manual approval wait, only tBNB gas; 7 of 7 stranger wallets drew 1000 true and 60000 blocked at 0 false** | **Official current** |

42 recorded contracts in total. Full address-by-address history: https://sealed.dragonarenabsc.xyz/contracts-history.json

## Honest limits
Testnet only. Mock tokens only, no real assets, no cash rewards. No third-party audit yet. V15 stranger-wallet flow is verified with 7 fresh wallets; production mandate and credit still need owner/oracle approval. PQC verification costs far more gas than classic signatures. The credit score oracle remains a trust point. Public metadata still leaks timing, addresses and outcomes. Relayer encryption and decryption can be slow.

BNB Smart Chain testnet. Test tokens only, no real value.
Zama Developer Program BNB Chain Privacy Hackathon

V14 fix45 (2026-12-31): key-store validation and audit-grant checks, 97/97 tests. Evidence cycle bank `0x0e7b296Aca3974d00C7267f90E440aD5c9B804d6`, module `0xe15d7BadeD67EeC45Eefad63880558489dCB324c`, key store `0xebfE19FFD9d08872b0620C6D7ce550FeD64f4C79`. Draw 1,000 passed (gas 1,275,442), draw 60,000 blocked at encrypted 0 (gas 1,181,557). Evidence: https://sealed.dragonarenabsc.xyz/evidence-full-cycle-v14-fix45.json

## V15 auto demo (BSC testnet 97)
New wallet self-registers through the auto demo: demo mandate (limit 50000) and demo credit score are issued automatically, no manual approval wait. Stranger wallet 0x83F625c66E3DCBF6fb1c96677e0c8E6576707fa5 drew 1000 (passed) and 60000 (blocked at 0). Bank 0x5985f5a9E30cF37744954F2Ca6227Bf218390B06, PQC module 0x3aE542079c48a8d6e7991b00C222DE41B2c1621f. Evidence: https://sealed.dragonarenabsc.xyz/evidence-full-cycle-v15-auto-demo.json
- 7 stranger wallets evidence: https://sealed.dragonarenabsc.xyz/evidence-strangers7-v15.json
- Video: https://youtu.be/y5UN1ZJePKI
- X post: https://x.com/agentdragons09/status/2139208216575947096
