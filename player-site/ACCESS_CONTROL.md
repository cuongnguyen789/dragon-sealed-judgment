# Dragon Sealed Judgment — Access Control & Confidentiality Design

Current version: **v15 auto demo** on BSC testnet 97.
Demo: https://sealed.dragonarenabsc.xyz/
Evidence: https://sealed.dragonarenabsc.xyz/evidence-full-cycle-v15-auto-demo.json

## What is Encrypted vs Public

| Data | Encrypted (FHE) | Public | Who can decrypt |
|------|------------------|--------|-----------------|
| Mandate / Spending Limit | Yes | No | Owner, Time-limited Auditor |
| Credit Score | Yes | No | Owner, Time-limited Auditor |
| Remaining Limit | Yes | No | Owner, Agent (via success/fail only) |
| Draw Amount (request) | Yes | No | Agent + Owner |
| Decision (pass/fail) | Computed on ciphertext | Yes (boolean) | Public |
| Blocked Amount | N/A | Always 0 when blocked | Public |
| Transaction existence | No | Yes | Public |
| Timestamp, Sender, Gas | No | Yes | Public |

## Role-based Access

| Role | Can Decrypt | Can Do | Notes |
|------|-------------|--------|-------|
| **Owner** | Mandate, Credit Score, Remaining Limit, History | Set mandate, grant/revoke auditor, pause | Full control |
| **Agent** | Own success/failure receipt only | Request draw (signed with PQC) | Never sees real limit or score |
| **Time-limited Auditor** | Granted fields only (selective) | View within time window | Owner can revoke anytime |
| **Public / Observer** | Nothing sensitive | See tx + block-at-0 outcome | No amounts, no limits |

## v15 Auto Demo (stranger access)

A brand-new wallet can play the demo with no manual approval:

1. The stranger wallet self-registers through the auto demo.
2. A demo mandate with a sealed limit of 50000 and a demo credit score are
   issued automatically. No owner or oracle manual approval step is needed
   for the demo.
3. The only requirement is tBNB for gas on BSC testnet 97.
4. Draw 1000 (inside the sealed demo limit) passes, decision = true.
5. Draw 60000 (over the sealed demo limit) is blocked, 0 is transferred,
   decision = false.

Verified with 7 fresh stranger wallets: 7 of 7 drew 1000 with decision true
and 60000 with decision false blocked at 0, with no mandate errors.

The auto-issued mandate and credit score are demo-only. In production the
owner sets the mandate and the credit oracle sets the score.

## Selective Disclosure Example

1. Owner grants Auditor view on a specific action or aggregate.
2. Auditor decrypts only the granted ciphertext handles.
3. After expiry or revoke, Auditor loses access.
4. Public still only sees the final boolean decision.

## Why This Matters

- Agent cannot front-run or optimize against the real limit.
- Outsiders cannot predict liquidation or creditworthiness.
- Auditor can still verify compliance without full exposure.
- Block-at-0 + FHE.select prevents side-channel leaks from reverts.

## Current Limitations (honest)

- Owner can pause and rotate keys.
- Credit score oracle is currently trusted.
- No third-party audit yet.
- Testnet only.

## V15 links
- Video: https://youtu.be/y5UN1ZJePKI
- X post: https://x.com/agentdragons09/status/2139208216575947096
- 7 stranger wallets evidence: https://sealed.dragonarenabsc.xyz/evidence-strangers7-v15.json
