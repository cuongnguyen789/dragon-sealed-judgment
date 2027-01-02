# Dragon Sealed Judgment — 3-Minute Pitch Script

**Total: ~3 minutes**
Current version: **v15 auto demo** on BSC testnet 97.

## 0:00 – 0:15 — Problem
"AI agents on-chain need credit and spending limits. But if the limit and credit score are public, anyone can front-run, liquidate, or exploit the agent. Public chains make agent finance transparent by default — which is dangerous."

## 0:15 – 0:45 — Solution
"Dragon Sealed Judgment is a confidential credit bank for AI agents, built with Zama FHE on BNB Chain.
- Mandate and credit score stay encrypted.
- The agent requests a draw, signed per action with PQC ML-DSA-65. No session keys.
- The contract judges on ciphertext.
- If inside limit → funds move. If over → 0 is transferred. No revert leak."

## 0:45 – 2:15 — Live Demo (most important)
"Anyone can try this. A brand-new wallet self-registers through the v15 auto demo: a demo mandate with a sealed limit of 50000 and a demo credit score are issued automatically, with no manual approval. The only requirement is tBNB for gas.

Let me show two real transactions on BSC testnet.

1. Agent draws 1000 (inside sealed limit) → Transaction succeeds, decision = true.
2. Same agent draws 60000 (over sealed limit) → Transaction succeeds, but 0 is transferred, decision = false.

We verified this with 7 fresh stranger wallets: 7 of 7 passed the 1000 draw and were blocked at 0 on the 60000 draw.

Public explorers only see the boolean result. The real limit never appears."

*(Show BscScan + demo site)*

## 2:15 – 2:45 — Confidentiality Design
"Only the owner can decrypt the mandate and credit score.
The agent only sees success or failure.
An auditor can be granted temporary selective access.
Everyone else only sees that a judgment happened."

## 2:45 – 3:00 — Limitations & Close
"This is testnet. The owner can still pause and rotate keys. The score oracle is trusted. We have 97/97 tests and full evidence on-chain. Next steps are external audit and mainnet path."

---

**Tips for recording:**
- Keep it under 3:10.
- Show real tx hashes.
- Speak slowly on the two demo cases.
- End with one clear sentence: "Encrypted credit, public decision."

## V15 links
- Video: https://youtu.be/y5UN1ZJePKI
- X post: https://x.com/agentdragons09/status/2139208216575947096
- 7 stranger wallets evidence: https://sealed.dragonarenabsc.xyz/evidence-strangers7-v15.json
