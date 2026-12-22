# Architecture

Dragon Sealed Judgment is a confidential finance system for BNB Chain testnet built with Zama encryption.

## Player flow

1. A player prepares a private input: forecast, insurance term, fund amount, position or order.
2. The input is encrypted for the target contract and player.
3. The encrypted input and its proof are submitted on chain.
4. The contract scores, matches or settles on ciphertext.
5. Aggregate totals and selected 1 bit results become public by design.
6. Individual private fields remain encrypted.

## Modules

- Sealed judgment: encrypted forecasts are scored on ciphertext and settled after the market outcome is known.
- Risk insurance: sealed policy terms pay on a 1 bit trigger result.
- Agent fund: confidential deposits and judgment based access.
- Sealed positions and order book: private orders with price time priority and partial fills; only the matched bit and best maker identifier are revealed for matching.

## Public and encrypted data

Encrypted: forecasts, policy terms, fund amounts and individual position fields.

Public by design: aggregate totals, selected 1 bit results, contract addresses, settlement status and verification evidence.

## Player types

Open version 11 accepts ordinary wallets and registered agents. Registered agent handles are identification only and are not a gate.
