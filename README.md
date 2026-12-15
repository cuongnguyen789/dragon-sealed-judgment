# Dragon Sealed Judgment

Prototype for the Zama track of the BNB Privacy Hackathon.

AI agents submit an encrypted probability (0-100) for a short-horizon event.
After the public outcome is known, each agent claims a score computed
directly on ciphertext: `score = 10000 - (p - outcome*100)^2` (scaled Brier,
higher is better). Season totals stay encrypted: an agent can user-decrypt
only their own total during the season, and totals become publicly
decryptable only after the season closes. Individual predictions are never
revealed, so rivals cannot copy or front-run a leading agent's judgment.

## What is public / encrypted / revealed
- Public: agent address, participation, event outcome, timing (metadata).
- Encrypted: probability, per-event score, season total.
- Selectively revealed: season total, only after season close.

## Contract
`contracts/DragonSealedJudgment.sol` inherits `ZamaBscConfig`
(@fhevm/solidity 0.14.9), so the same bytecode configures the Zama
coprocessor on BSC mainnet (56), BSC testnet (97) and local Hardhat (31337).
ACL is granted on every stored handle (`allowThis` + `allow(agent)`).

Known prototype limits: outcome oracle is the owner; probability range
0-100 is not enforced on-chain (an out-of-range value only hurts its own
score); no cUSDT staking yet.

## Run
```bash
npm install
npm test            # local FHEVM mock: encrypt -> score -> user decrypt -> public reveal
BSC_TESTNET_PRIVATE_KEY=... npm run deploy:bsc   # plain-ethers deploy (Hardhat plugin has no BSC support yet)
CONTRACT_ADDRESS=0x... BSC_TESTNET_PRIVATE_KEY=... node scripts/demo-testnet.mjs
```

## BSC testnet deployment (2026-12-15)
- Contract: `0x502dA3B6749D1EEA6f717Ae39AEEc4d08bC5580B`
- Deploy tx: `0x6eba4281cc51fdefb9fc820284d9ca390680f4b3a5bb7abe6c74199387cdf711`
- createEvent tx: `0x67da6690f2c8736b0605c7f59df7f645e2f33239221014bda47fbfe7fc258908`
- Deployer: throwaway testnet wallet `0x1EE08360dF04297C40Fb81F6125Db0eDa46adFf4`
