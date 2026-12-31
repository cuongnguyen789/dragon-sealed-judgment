// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

/// @title Dragon Sealed PQC Agent V14 — BEP-736 native ML-DSA-65, lean calldata
/// @notice V13 already verified ML-DSA-65 through the BSC BEP-736 precompile
/// at 0x71 (9,000 gas). The measured 1,306,567-gas fund draw is dominated by
/// the Zama FHE bank action, not signature verification. V14 therefore cuts
/// the remaining PQC overhead: the 1,952-byte public key is stored once as
/// contract code (SSTORE2 pattern) instead of being sent as calldata on
/// every action (~31k gas saved per action). Only the 3,309-byte signature
/// travels per action. Every action is still signed individually; there are
/// no session keys. BSC testnet 97 only for this deployment.
/// @dev Precompile input is raw `publicKey || message32 || signature`
/// (no selector/padding), returns one 32-byte word: 1 valid, 0 invalid.
interface IDragonSealedBankV14 {
    function executeAction(address mandateOwner, uint8 action, bytes32 amount, bytes32 asset, bytes calldata proof) external returns (bytes32);
    function grantAudit(address auditor, uint256 until) external;
}

/// @notice Stores the ML-DSA-65 public key as its own bytecode (STOP prefix
/// + key). Read back with EXTCODECOPY; never callable as logic.
contract PqcPublicKeyStore {
    constructor(bytes memory publicKey) {
        require(publicKey.length == 1952, "bad pk len");
        bytes memory code = abi.encodePacked(bytes1(0x00), publicKey);
        assembly { return(add(code, 0x20), mload(code)) }
    }
}

/// @notice Trust model (read before relying on this module):
/// - `owner` (the deployer) can pause the module and rotate/revoke the
///   authorized PQC key at any time. A compromised or malicious owner can
///   therefore halt the agent and substitute a new signing key.
/// - `owner` has NO function here to move, withdraw, or redirect bank funds;
///   fund movement stays inside the bank under its own mandate rules.
/// - Anyone may relay a signed action; safety comes from the ML-DSA-65
///   signature binding action, handles, proof, nonce, deadline, chain,
///   this contract, the bank, and the key version.
contract DragonSealedPqcAgentV14 {
    address public immutable bank;
    address public immutable mandateOwner;
    /// @notice Pause + key-rotation authority only; cannot move bank funds.
    /// @dev This is a real trust point: see the trust model above.
    address public immutable owner;
    address public keyStore;
    bytes32 public publicKeyHash;
    uint256 public keyVersion;
    uint256 public nonce;
    bool public paused;

    bytes32 private constant DOMAIN = keccak256("DragonSealedPqcAgent.v14");
    bytes32 private constant ACTION_TYPE = keccak256("ExecuteAction(uint8 action,bytes32 amount,bytes32 asset,bytes32 proofHash)");
    bytes32 private constant AUDIT_TYPE = keccak256("GrantAudit(address auditor,uint256 until)");
    address private constant MLDSA65VERIFY = address(0x71); // BEP-736

    event PqcActionExecuted(uint256 indexed nonce, uint8 action, bytes32 movedHandle);
    event PqcAuditGranted(uint256 indexed nonce, address indexed auditor, uint256 until);
    event KeyRotated(uint256 indexed keyVersion, address keyStore, bytes32 publicKeyHash);
    event Paused(bool paused);

    /// @dev A valid key store is exactly 1,953 bytes of code: a 0x00 STOP
    /// prefix followed by the 1,952-byte ML-DSA-65 public key, and the key
    /// bytes must hash to the pinned `publicKeyHash_`. Checking all three
    /// here (and on rotation) prevents deploying/rotating to a store whose
    /// key can never verify, which previously failed only at action time.
    function _validateKeyStore(address keyStore_, bytes32 publicKeyHash_) internal view {
        require(keyStore_ != address(0) && publicKeyHash_ != bytes32(0), "zero");
        require(keyStore_.code.length == 1953, "bad key store len");
        bytes32 storedHash;
        uint256 firstByte;
        assembly {
            let ptr := mload(0x40)
            extcodecopy(keyStore_, ptr, 0, 1953)
            firstByte := byte(0, mload(ptr))
            storedHash := keccak256(add(ptr, 1), 1952)
            mstore(0x40, add(ptr, 1984))
        }
        require(firstByte == 0, "bad key store prefix");
        require(storedHash == publicKeyHash_, "key hash mismatch");
    }

    constructor(address bank_, address mandateOwner_, address keyStore_, bytes32 publicKeyHash_) {
        require(bank_ != address(0) && mandateOwner_ != address(0), "zero addr");
        _validateKeyStore(keyStore_, publicKeyHash_);
        bank = bank_;
        mandateOwner = mandateOwner_;
        owner = msg.sender;
        keyStore = keyStore_;
        publicKeyHash = publicKeyHash_;
        keyVersion = 1;
    }

    modifier onlyOwner() { require(msg.sender == owner, "only owner"); _; }
    modifier notPaused() { require(!paused, "paused"); _; }

    function setPaused(bool p) external onlyOwner { paused = p; emit Paused(p); }

    /// @notice Rotate/revoke the authorized PQC key. Bumping keyVersion and
    /// nonce invalidates every outstanding signature from the old key.
    function rotateKey(address keyStore_, bytes32 publicKeyHash_) external onlyOwner {
        _validateKeyStore(keyStore_, publicKeyHash_);
        keyStore = keyStore_;
        publicKeyHash = publicKeyHash_;
        keyVersion += 1;
        nonce += 1;
        emit KeyRotated(keyVersion, keyStore_, publicKeyHash_);
    }

    /// @notice Verify an ML-DSA-65 signature over `digest` with the pinned
    /// key via the BEP-736 precompile at 0x71. The public key is read from
    /// keyStore bytecode, so callers send only the signature.
    function verifyPqc(bytes32 digest, bytes calldata signature) public view returns (bool) {
        if (signature.length != 3309) return false;
        address store = keyStore;
        bytes32 pinned = publicKeyHash;
        bool ok;
        uint256 result;
        assembly {
            let ptr := mload(0x40)
            // publicKey (1952) || digest (32) || signature (3309) = 5293
            extcodecopy(store, ptr, 1, 1952)
            mstore(add(ptr, 1952), digest)
            calldatacopy(add(ptr, 1984), signature.offset, 3309)
            // pin check: stored key must hash to the authorized hash
            let keyHash := keccak256(ptr, 1952)
            if eq(keyHash, pinned) {
                ok := staticcall(gas(), 0x71, ptr, 5293, add(ptr, 5293), 32)
                result := mload(add(ptr, 5293))
            }
            mstore(0x40, add(ptr, 5344))
        }
        return ok && result == 1;
    }

    function actionDigest(uint8 action, bytes32 amount, bytes32 asset, bytes calldata proof, uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(
            DOMAIN, block.chainid, address(this), bank, mandateOwner,
            ACTION_TYPE, action, amount, asset, keccak256(proof),
            nonce, deadline, keyVersion
        ));
    }

    function auditDigest(address auditor, uint256 until, uint256 deadline) public view returns (bytes32) {
        return keccak256(abi.encode(
            DOMAIN, block.chainid, address(this), bank, mandateOwner,
            AUDIT_TYPE, auditor, until,
            nonce, deadline, keyVersion
        ));
    }

    /// @notice Execute one sealed bank action authorized by an ML-DSA-65
    /// signature. Anyone may relay; the signature binds action, encrypted
    /// handles, proof, nonce, deadline, chain, this contract and the bank.
    function executeActionPqc(
        uint8 action, bytes32 amount, bytes32 asset, bytes calldata proof,
        uint256 deadline, bytes calldata signature
    ) external notPaused returns (bytes32 moved) {
        require(action <= 3, "bad action");
        require(block.timestamp <= deadline, "expired");
        bytes32 digest = actionDigest(action, amount, asset, proof, deadline);
        require(verifyPqc(digest, signature), "bad pqc signature");
        uint256 usedNonce = nonce;
        nonce = usedNonce + 1;
        moved = IDragonSealedBankV14(bank).executeAction(mandateOwner, action, amount, asset, proof);
        emit PqcActionExecuted(usedNonce, action, moved);
    }

    function grantAuditPqc(
        address auditor, uint256 until, uint256 deadline, bytes calldata signature
    ) external notPaused {
        require(auditor != address(0), "zero auditor");
        require(until > block.timestamp, "until in past");
        require(block.timestamp <= deadline, "expired");
        bytes32 digest = auditDigest(auditor, until, deadline);
        require(verifyPqc(digest, signature), "bad pqc signature");
        uint256 usedNonce = nonce;
        nonce = usedNonce + 1;
        IDragonSealedBankV14(bank).grantAudit(auditor, until);
        emit PqcAuditGranted(usedNonce, auditor, until);
    }
}
