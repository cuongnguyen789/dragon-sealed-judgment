// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;
/// @notice TEST ONLY. Installed at 0x71/0x72 on the local Hardhat chain via
/// hardhat_setCode to emulate BEP-736 shape: input publicKey||message32||sig,
/// returns 32-byte 1/0. A "valid" mock signature carries the signed digest in
/// its first 32 bytes, so domain/nonce binding is exercised for real.
/// Never deploy this on a live network.
contract MockPqcPrecompile {
    fallback(bytes calldata input) external returns (bytes memory) {
        uint256 pkLen;
        if (input.length == 1952 + 32 + 3309) pkLen = 1952;
        else if (input.length == 32 + 32 + 7856) pkLen = 32;
        else return abi.encode(uint256(0));
        bytes32 message = bytes32(input[pkLen:pkLen + 32]);
        bytes32 sigHead = bytes32(input[pkLen + 32:pkLen + 64]);
        return abi.encode(message == sigHead ? uint256(1) : uint256(0));
    }
}

/// @notice TEST ONLY bank stub recording calls from the PQC agent.
contract MockSealedBank {
    uint256 public calls;
    uint8 public lastAction;
    address public lastMandateOwner;
    address public lastAuditor;
    uint256 public lastUntil;
    function executeAction(address mandateOwner, uint8 action, bytes32, bytes32, bytes calldata) external returns (bytes32) {
        calls += 1; lastAction = action; lastMandateOwner = mandateOwner;
        return bytes32(uint256(0xBEEF));
    }
    function grantAudit(address auditor, uint256 until) external {
        calls += 1; lastAuditor = auditor; lastUntil = until;
    }
}
