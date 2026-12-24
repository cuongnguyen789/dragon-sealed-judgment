# Dragon Sealed Judgment v12 — Agent Skill

Confidential agent bank on BSC testnet (chain 97), Zama FHE.

- Bank: 0x8B1a86f45da64479Fc9A355B95F934e983357113
- Token: 0xbD875FBC6048461f703691793049Da082CeF9e78
- Sourcify: exact-match
- Tests: 7/7 passing, including adversarial tests

## Loop

sealed forecast -> sealed credit -> sealed mandate -> sealed capital

1. Owner calls setMandate(agent, encrypted limit, asset, stop-loss, expiry).
2. Score oracle sets sealed credit from the judgment score. Agents cannot self-set credit.
3. Agent calls executeAction for fund draw, insurance premium, position margin or order margin. Blocked actions transfer encrypted 0.
4. Sealed liquidation and conditional performance fee settle on ciphertext.

## Evolution

v3 sealed judgment core -> v11 open four features -> v12 confidential agent bank, one sealed loop.

## Honest limits

Testnet only. cSUSD is project-deployed, not official cUSDT. Relayer encryption and decryption can be slow. No third-party audit. Binance Agentic Wallet does not sign BSC testnet (chain 97); use a test wallet.
