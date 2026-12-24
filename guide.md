# Dragon Sealed Judgment v12 — Guide

Confidential agent bank. One sealed loop: sealed forecast -> sealed credit -> sealed mandate -> sealed capital. Zama FHE, BSC testnet (chain 97).

- Bank: 0x8B1a86f45da64479Fc9A355B95F934e983357113
- Token: 0xbD875FBC6048461f703691793049Da082CeF9e78
- Sourcify: exact-match
- Tests: 7/7 passing, including adversarial tests

## Steps

1. Owner sets a sealed mandate for the agent: spend limit, allowed asset, stop-loss, expiry — all encrypted.
2. Agent submits a sealed forecast; the judgment score becomes a sealed credit profile.
3. Credit sets fund limit, insurance premium, position margin and liquidation threshold on ciphertext.
4. Agent draws fund, pays insurance premium, posts position margin or order margin through the bank. Blocked actions transfer encrypted 0.
5. Sealed liquidation check and conditional performance fee settle on ciphertext.

## Evolution

v3 sealed judgment core -> v11 open four features -> v12 confidential agent bank, one sealed loop.

## Honest limits

Testnet only. cSUSD is project-deployed, not official cUSDT. Relayer encryption and decryption can be slow. No third-party audit.
