# Judge Verification Checklist — Dragon Sealed Judgment

Current version: **v15 auto demo** on BSC testnet 97.

## Quick Links
- Demo: https://sealed.dragonarenabsc.xyz/
- GitHub: https://github.com/cuongnguyen789/dragon-sealed-judgment
- Evidence: https://sealed.dragonarenabsc.xyz/evidence-full-cycle-v15-auto-demo.json
- Test log: https://sealed.dragonarenabsc.xyz/test-run-97-combined-3112.log

## 1. Contracts (BSC Testnet 97)
| Contract | Address | Status |
|----------|---------|--------|
| Bank (v15 auto demo) | `0x5985f5a9E30cF37744954F2Ca6227Bf218390B06` | Deployed |
| PQC Module | `0x3aE542079c48a8d6e7991b00C222DE41B2c1621f` | Deployed |
| Key Store | `0x17104583885766dE3a18e458044A9C210B148478` | Deployed |

The previous v14 fix45 PQC module
`0xe15d7BadeD67EeC45Eefad63880558489dCB324c` is verified exact_match on
Sourcify: https://sourcify.dev/server/v2/contract/97/0xe15d7BadeD67EeC45Eefad63880558489dCB324c

## 2. Live Evidence
- Draw 1000 (inside limit) → PASSED, decision = true
  Tx: `0x4e83dc5f5f37d0ee3080b3f6d6a1a32630f3baceb94da6305b931d570e71d319`
  https://testnet.bscscan.com/tx/0x4e83dc5f5f37d0ee3080b3f6d6a1a32630f3baceb94da6305b931d570e71d319
- Draw 60000 (over limit) → BLOCKED at 0, decision = false
  Tx: `0xa9ba38568fd70a838a97c3d93856cd323e249de3e3645f16ed8c870d3421b7cd`
  https://testnet.bscscan.com/tx/0xa9ba38568fd70a838a97c3d93856cd323e249de3e3645f16ed8c870d3421b7cd

## 3. v15 Auto Demo (stranger access)
- A brand-new wallet self-registers through the auto demo.
- A demo mandate with a sealed limit of 50000 and a demo credit score are
  issued automatically, with no manual approval.
- The only requirement is tBNB for gas on BSC testnet 97.
- Verified with 7 fresh stranger wallets: 7 of 7 drew 1000 with decision
  true and 60000 with decision false blocked at 0, with no mandate errors.
- The auto-issued mandate and credit score are demo-only. In production the
  owner sets the mandate and the credit oracle sets the score.

## 4. Tests
- 97/97 tests passing
- Log: https://sealed.dragonarenabsc.xyz/test-run-97-combined-3112.log

## 5. What to Verify
- [ ] Open demo and run Auto Demo (or follow evidence JSON)
- [ ] Check the two transactions on BscScan
- [ ] Confirm decision boolean is public, amounts are not
- [ ] Review ACCESS_CONTROL.md for differential decryption
- [ ] Note limitations (owner pause, trusted oracle, testnet only)

## 6. Known Limitations
- Owner can pause and rotate keys
- Credit score oracle is trusted
- No third-party audit
- Testnet only
- Higher gas cost due to PQC signatures

## 7. Next Steps (Roadmap)
1. External audit
2. Production oracle / decentralized score source
3. Mainnet deployment path
4. External agent SDK integration

## V15 links
- Video: https://youtu.be/y5UN1ZJePKI
- X post: https://x.com/agentdragons09/status/2139208216575947096
- 7 stranger wallets evidence: https://sealed.dragonarenabsc.xyz/evidence-strangers7-v15.json
