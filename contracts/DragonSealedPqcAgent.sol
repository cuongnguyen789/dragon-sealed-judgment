// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

/// @title Dragon Sealed PQC Agent — optional post-quantum authorization layer
/// @notice Sits in front of the already-deployed DragonSealedBankV12 revised
/// (BSC testnet 97). The bank is unchanged: this contract is the "agent"
/// address that holds the sealed mandate/credit in the bank, and every
/// bank action must carry a valid post-quantum signature (BNB Chain
/// BEP-736 precompiles: ML-DSA-65 at 0x71, SLH-DSA-SHA2-128s at 0x72)
/// over a domain-bound digest. Zama FHE remains the confidentiality core;
/// PQC only authenticates who may trigger the agent.
/// @dev Precompile input is raw `publicKey || message32 || signature`
/// (no selector/padding), returns one 32-byte word: 1 valid, 0 invalid.
/// The authorized public key itself is never stored; only its keccak256
/// hash is pinned, so a signature from any other key is rejected even if
/// cryptographically valid.
interface IDragonSealedBankV12 {
    function executeAction(address mandateOwner, uint8 action, bytes32 amount, bytes32 asset, bytes calldata proof) external returns (bytes32);
    function grantAudit(address auditor, uint256 until) external;
}

contract DragonSealedPqcAgent {
    enum Scheme { MLDSA65, SLHDSA128S }

    address public immutable bank;
    address public immutable mandateOwner;
    address public immutable owner; // key rotation / pause only; cannot move bank funds
    Scheme public scheme;
    bytes32 public publicKeyHash;
    uint256 public keyVersion;
    uint256 public nonce;
    bool public paused;

    bytes32 private constant DOMAIN = keccak256("DragonSealedPqcAgent.v1");
    bytes32 private constant ACTION_TYPE = keccak256("ExecuteAction(uint8 action,bytes32 amount,bytes32 asset,bytes32 proofHash)");
    bytes32 private constant AUDIT_TYPE = keccak256("GrantAudit(address auditor,uint256 until)");

    event PqcActionExecuted(uint256 indexed nonce, uint8 action, bytes32 movedHandle);
    event PqcAuditGranted(uint256 indexed nonce, address indexed auditor, uint256 until);
    event KeyRotated(uint256 indexed keyVersion, Scheme scheme, bytes32 publicKeyHash);
    event Paused(bool paused);

    constructor(address bank_, address mandateOwner_, Scheme scheme_, bytes32 publicKeyHash_) {
        require(bank_ != address(0) && mandateOwner_ != address(0), "zero addr");
        require(publicKeyHash_ != bytes32(0), "zero key hash");
        bank = bank_;
        mandateOwner = mandateOwner_;
        owner = msg.sender;
        scheme = scheme_;
        publicKeyHash = publicKeyHash_;
        keyVersion = 1;
    }

    modifier onlyOwner() { require(msg.sender == owner, "only owner"); _; }
    modifier notPaused() { require(!paused, "paused"); _; }

    function setPaused(bool p) external onlyOwner { paused = p; emit Paused(p); }

    /// @notice Rotate/revoke the authorized PQC key. Bumping keyVersion and
    /// nonce invalidates every outstanding signature from the old key.
    function rotateKey(Scheme scheme_, bytes32 publicKeyHash_) external onlyOwner {
        require(publicKeyHash_ != bytes32(0), "zero key hash");
        scheme = scheme_;
        publicKeyHash = publicKeyHash_;
        keyVersion += 1;
        nonce += 1;
        emit KeyRotated(keyVersion, scheme_, publicKeyHash_);
    }

    function _lengths() internal view returns (uint256 pkLen, uint256 sigLen, address verifier) {
        if (scheme == Scheme.MLDSA65) return (1952, 3309, address(0x71));
        return (32, 7856, address(0x72));
    }

    /// @notice Verify a PQC signature over `digest` with the pinned key.
    /// Returns false (never reverts) on wrong key, wrong lengths, or a
    /// precompile result other than exactly 1.
    function verifyPqc(bytes32 digest, bytes calldata publicKey, bytes calldata signature) public view returns (bool) {
        (uint256 pkLen, uint256 sigLen, address verifier) = _lengths();
        if (publicKey.length != pkLen || signature.length != sigLen) return false;
        if (keccak256(publicKey) != publicKeyHash) return false;
        (bool ok, bytes memory result) = verifier.staticcall(abi.encodePacked(publicKey, digest, signature));
        return ok && result.length == 32 && abi.decode(result, (uint256)) == 1;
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

    /// @notice Execute one sealed bank action authorized by PQC signature.
    /// Anyone may relay; the signature binds action, encrypted handles,
    /// proof, nonce, deadline, chain, this contract and the bank, so a
    /// relayed signature cannot be replayed or redirected.
    function executeActionPqc(
        uint8 action, bytes32 amount, bytes32 asset, bytes calldata proof,
        uint256 deadline, bytes calldata publicKey, bytes calldata signature
    ) external notPaused returns (bytes32 moved) {
        require(action <= 3, "bad action");
        require(block.timestamp <= deadline, "expired");
        bytes32 digest = actionDigest(action, amount, asset, proof, deadline);
        require(verifyPqc(digest, publicKey, signature), "bad pqc signature");
        uint256 usedNonce = nonce;
        nonce = usedNonce + 1;
        moved = IDragonSealedBankV12(bank).executeAction(mandateOwner, action, amount, asset, proof);
        emit PqcActionExecuted(usedNonce, action, moved);
    }

    /// @notice Grant a selective audit snapshot (bank-side FHE ACL) with the
    /// same PQC authorization; the auditor scope is enforced by the bank.
    function grantAuditPqc(
        address auditor, uint256 until, uint256 deadline,
        bytes calldata publicKey, bytes calldata signature
    ) external notPaused {
        require(block.timestamp <= deadline, "expired");
        bytes32 digest = auditDigest(auditor, until, deadline);
        require(verifyPqc(digest, publicKey, signature), "bad pqc signature");
        uint256 usedNonce = nonce;
        nonce = usedNonce + 1;
        IDragonSealedBankV12(bank).grantAudit(auditor, until);
        emit PqcAuditGranted(usedNonce, auditor, until);
    }
}
