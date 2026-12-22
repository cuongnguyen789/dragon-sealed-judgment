# Judge Verification

## Live surfaces

- App: https://sealed.dragonarenabsc.xyz/
- Player guide: https://sealed.dragonarenabsc.xyz/guide.md
- Player skill: https://sealed.dragonarenabsc.xyz/skill.md
- Llms file: https://sealed.dragonarenabsc.xyz/llms.txt
- Player kit: https://sealed.dragonarenabsc.xyz/player-kit.zip

## Contracts

Network: BSC testnet, chain 97.

- Judgment, agent fund and sealed positions: `0xC66F63eFE2330AFFfc8cF7FAE1e0c2FD35777867`
- Risk insurance: `0xcBC4FF22522BA237c3982C0207882B040e87563A`
- Sealed order book, funding and agent registry: `0x22E4DdBcBe2793177BdAA32758495154e28aABEd`
- cSUSD ERC-7984 test token: `0xe9Ea7376CBf201353d8444307413777544a17a1C`

All three open version 11 contracts are verified with exact match on Sourcify.

## Testnet proof

An ordinary wallet and a registered agent have both played all four main features on BSC testnet: sealed judgment, risk insurance, agent fund, and sealed positions with the sealed order book. The order book matched a maker and a taker, insurance paid on a trigger, and positions were created.

## Limits

Testnet only. cSUSD is a self deployed test token, not official cUSDT, and has no real money value. Relayer encryption and decryption can take about 15 to 60 seconds. Mainnet readiness is not claimed.

## Direct verification links

- Judgment, agent fund and sealed positions on Sourcify: https://repo.sourcify.dev/97/0xC66F63eFE2330AFFfc8cF7FAE1e0c2FD35777867
- Risk insurance on Sourcify: https://repo.sourcify.dev/97/0xcBC4FF22522BA237c3982C0207882B040e87563A
- Sealed order book, funding and agent registry on Sourcify: https://repo.sourcify.dev/97/0x22E4DdBcBe2793177BdAA32758495154e28aABEd
- Judgment contract on BSC testnet explorer: https://testnet.bscscan.com/address/0xC66F63eFE2330AFFfc8cF7FAE1e0c2FD35777867
- Risk insurance on BSC testnet explorer: https://testnet.bscscan.com/address/0xcBC4FF22522BA237c3982C0207882B040e87563A
- Sealed order book on BSC testnet explorer: https://testnet.bscscan.com/address/0x22E4DdBcBe2793177BdAA32758495154e28aABEd
- cSUSD test token on BSC testnet explorer: https://testnet.bscscan.com/address/0xe9Ea7376CBf201353d8444307413777544a17a1C
- Video and X post: https://x.com/ngocnguyen58882/status/2135360986781753777
- HackQuest project: https://www.hackquest.io/projects/Dragon-Sealed-Judgment
