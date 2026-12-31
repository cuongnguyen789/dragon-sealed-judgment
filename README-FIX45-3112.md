# Dragon Sealed PQC Agent V14 — Fix items 4 & 5 (2026-12-31)

Authorized by the user 2026-12-31 22:08 VN ("Vậy em sửa mục 4 5 trước đi").
Role: error-checking and improvement. Local compile/test only.
Nothing was deployed; no mainnet/testnet transaction was sent;
GitHub/X/HackQuest were not edited. Version name stays V14 (no v15).

## Item 5 — code fixes in `DragonSealedPqcAgentV14.sol`

1. **Key-store validation (constructor + `rotateKey`)** via new internal
   `_validateKeyStore(address, bytes32)`:
   - key store address and pinned hash must be non-zero;
   - code length must be exactly 1,953 bytes;
   - first code byte must be `0x00` (STOP prefix);
   - `keccak256(code[1..1953])` must equal the pinned `publicKeyHash`.
   Previously only the length was checked, so a wrong-hash store deployed
   fine and every signature then failed at action time.
2. **`grantAuditPqc` input checks**: rejects `auditor == address(0)`
   ("zero auditor") and `until <= block.timestamp` ("until in past")
   before consuming a nonce.
3. **Owner trust documented in code**: NatSpec trust model on the contract —
   owner (deployer) can pause and rotate/revoke the PQC key at any time
   (can halt the agent / substitute a signing key), but has no function to
   move bank funds. Anyone may relay; safety is the signature binding.
4. `verifyPqc` unchanged in behavior (length check, pinned-hash check,
   BEP-736 precompile at 0x71).

## Item 4 — V14-specific tests (`test/DragonSealedPqcAgentV14.ts`)

Command: `npx hardhat test`
Result: **16 passing, 0 failing** (log: `evidence/test-run-fix45-3112.log`).

Covered: valid deploy; constructor rejects wrong length / non-zero first
byte / hash mismatch / zero store / zero hash; `rotateKey` rejects the same
three malformations and non-owner callers, with state unchanged on failure;
signature-length rejection; mock-valid action increments nonce and calls the
bank; replay fails; pause blocks action + audit, unpause restores, non-owner
cannot unpause; `grantAuditPqc` rejects zero auditor and past `until`
(nonce not consumed), valid grant works; rotation invalidates old
signatures and a fresh signature works; expired deadline reverts.

Mock disclosure: the local Hardhat chain has no BEP-736 precompile, so
`MockPqcPrecompile` is installed at 0x71 via `hardhat_setCode`. A mock-valid
signature carries the digest in its first 32 bytes. This exercises domain,
nonce, key-version, pause, and validation logic — it does NOT re-prove
ML-DSA-65 cryptography. Real ML-DSA-65 was already proven on BSC testnet 97
in `full-cycle-v14.json` (1,000 draw passed, gas 1,275,502; 60,000 draw
blocked transferring 0, gas 1,181,617). No coverage percentage is claimed.

## Remaining limits (unchanged)

- No real external agent has run it yet (project test wallets only; never
  labelled external).
- No third-party audit (skipped by user decision on cost).
- Owner pause/rotate is a trust point (now documented, not removed).
- Score oracle remains a trust point in the bank.
- Fixed contract is NOT deployed and NOT verified on Sourcify/BscScan;
  the live testnet module `0x18f091Ca…375a1` is still the pre-fix bytecode.
- Submission (GitHub/X/HackQuest) not synced to v13/v14.

## Files

- `DragonSealedPqcAgentV14.sol` — fixed contract (identical copy in `contracts/`)
- `contracts/MockPqcPrecompile.sol` — TEST ONLY mock precompile + mock bank + raw code store
- `test/DragonSealedPqcAgentV14.ts` — 16 V14 tests
- `hardhat.config.ts`, `package.json`, `tsconfig.json`
- `evidence/test-run-fix45-3112.log` — test output
