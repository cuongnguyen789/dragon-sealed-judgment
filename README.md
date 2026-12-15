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
- Encrypted prediction (p=80, agent `0x4Eb6D9bF867190F4482Df55f8efe7FE948441fb3`): tx `0x9c1ab5fe937160917f343fae48df9502cba8e305d69b58c7d361dfa45c4c0e89`
- closeEvent(outcome=1): tx `0x1e811cb65e05df83ae8f714fc6add77fc2c9d3416804701c2189dceb806031a3`
- claimScore (encrypted Brier): tx `0x5cd21eeda9a62dfbe6a8b379ab5540bed55e5aade547ecacc195b4cae41589a2`
