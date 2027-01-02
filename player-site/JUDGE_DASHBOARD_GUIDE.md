# Judge Dashboard Guide — Dragon Sealed Judgment

Current version: **v15 auto demo** on BSC testnet 97.
Demo: https://sealed.dragonarenabsc.xyz/
Evidence: https://sealed.dragonarenabsc.xyz/evidence-full-cycle-v15-auto-demo.json

## Section 1: One-Click Auto Demo
- A brand-new wallet self-registers through the auto demo.
- A demo mandate with a sealed limit of 50000 and a demo credit score are
  issued automatically, with no manual approval.
- The only requirement is tBNB for gas on BSC testnet 97.
- Progress: Register → Draw 1000 → Draw 60000
- Verified with 7 fresh stranger wallets: 7 of 7 drew 1000 with decision
  true and 60000 with decision false blocked at 0, with no mandate errors.

## Section 2: What Happened
| Action | Amount | Result | Public sees |
|--------|--------|--------|-------------|
| Draw inside limit | 1000 | PASSED | true |
| Draw over limit | 60000 | BLOCKED | false + 0 transferred |

- Draw 1000 tx: https://testnet.bscscan.com/tx/0x4e83dc5f5f37d0ee3080b3f6d6a1a32630f3baceb94da6305b931d570e71d319
- Draw 60000 tx: https://testnet.bscscan.com/tx/0xa9ba38568fd70a838a97c3d93856cd323e249de3e3645f16ed8c870d3421b7cd

## Section 3: Encrypted vs Public
- Visual table (see ACCESS_CONTROL.md)
- Highlight: "Agent never sees the real limit"

## Section 4: Selective Audit Demo
- Button: "Grant temporary auditor view"
- Show that auditor can decrypt one field
- Then show revoke

## Section 5: Limitations Banner
Clear, honest box at the bottom:
- Testnet only
- Owner can pause/rotate
- Trusted score oracle
- No audit yet
- Auto-issued mandate and credit score are demo-only

## V15 links
- Video: https://youtu.be/y5UN1ZJePKI
- X post: https://x.com/agentdragons09/status/2139208216575947096
- 7 stranger wallets evidence: https://sealed.dragonarenabsc.xyz/evidence-strangers7-v15.json
