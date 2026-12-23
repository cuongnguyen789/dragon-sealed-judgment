// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;
import {FHE, ebool, euint32, euint64, externalEuint32, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title Dragon Sealed Bank v12 (BSC testnet, HackQuest Zama track)
/// @notice Confidential agent bank: sealed mandate + sealed credit profile
/// gating fund draws, insurance, positions and orders; sealed liquidation;
/// selective audit grants; conditional performance fee (0 when unmet).
/// Private inputs stay encrypted; only 1-bit decision handles are made
/// publicly decryptable, matching the v11 privacy boundary.
interface IERC7984TokenV12 {
    function confidentialTransferFrom(address from, address to, euint64 amount) external returns (euint64);
    function confidentialTransfer(address to, euint64 amount) external returns (euint64);
}
contract DragonSealedBankV12 is ZamaBscConfig {
    IERC7984TokenV12 public immutable token;
    address public immutable scoreOracle; // judgment contract that earned the score; agents cannot self-set credit
    address public immutable owner;
    enum Action { FundDraw, InsurancePremium, PositionMargin, OrderMargin }
    mapping(address => euint64) public lastTransferred;
    event ActionSettled(address indexed agent, Action action, bytes32 decisionHandle, bytes32 transferredHandle);
    event VaultDeposit(address indexed from, bytes32 transferredHandle);
    constructor(address token_, address scoreOracle_) { require(token_ != address(0) && scoreOracle_ != address(0), "zero addr"); token = IERC7984TokenV12(token_); scoreOracle = scoreOracle_; owner = msg.sender; }
    /// @notice Fund the bank vault with confidential test token. Caller must setOperator(this, until) on token first.
    function depositVault(externalEuint64 amount, bytes calldata proof) external returns (euint64) {
        euint64 amt = FHE.fromExternal(amount, proof);
        FHE.allowThis(amt); FHE.allow(amt, address(token));
        euint64 moved = token.confidentialTransferFrom(msg.sender, address(this), amt);
        FHE.allowThis(moved); FHE.allow(moved, msg.sender); lastTransferred[msg.sender]=moved;
        emit VaultDeposit(msg.sender, euint64.unwrap(moved)); return moved;
    }
    /// @notice Real confidential-token settlement behind the sealed gate.
    /// FundDraw pays agent from vault; insurance/position/order pull margin/premium from agent.
    /// If mandate/credit check fails, encrypted 0 is transferred (no plaintext leak, no revert oracle).
    function executeAction(address mandateOwner, Action action, externalEuint64 amount, externalEuint64 asset, bytes calldata proof) external returns (euint64) {
        euint64 amt = FHE.fromExternal(amount, proof);
        euint64 ast = FHE.fromExternal(asset, proof);
        ebool ok = _mandateOk(mandateOwner, msg.sender, amt, ast);
        require(_credit[msg.sender].exists, "no credit");
        ok = FHE.and(ok, FHE.le(amt, _credit[msg.sender].fundLimit));
        if (action == Action.FundDraw) {
            // cumulative cap: repeated draws cannot exceed the fund limit in total
            ok = FHE.and(ok, FHE.le(FHE.add(_fundDrawn[msg.sender], amt), _credit[msg.sender].fundLimit));
        }
        euint64 pay = FHE.select(ok, amt, FHE.asEuint64(0));
        FHE.allowThis(ok); FHE.makePubliclyDecryptable(ok); lastDecision[msg.sender]=ok;
        FHE.allowThis(pay); FHE.allow(pay, address(token));
        euint64 moved = action == Action.FundDraw
            ? token.confidentialTransfer(msg.sender, pay)
            : token.confidentialTransferFrom(msg.sender, address(this), pay);
        FHE.allowThis(moved); FHE.allow(moved, msg.sender); FHE.allow(moved, mandateOwner);
        lastTransferred[msg.sender]=moved;
        if (action == Action.FundDraw) { _fundDrawn[msg.sender] = FHE.add(_fundDrawn[msg.sender], moved); FHE.allowThis(_fundDrawn[msg.sender]); }
        emit ActionSettled(msg.sender, action, ebool.unwrap(ok), euint64.unwrap(moved));
        emit Decision(msg.sender, ebool.unwrap(ok));
        return moved;
    }

    struct Mandate { bool exists; euint64 spendLimit; euint64 assetId; euint64 stopLossBps; euint64 expiry; }
    struct Credit { bool exists; euint32 score; euint64 fundLimit; euint64 premiumBps; euint64 marginBps; euint64 liquidationBps; }
    mapping(address => mapping(address => Mandate)) private _mandates; // owner => agent
    mapping(address => Credit) private _credit;
    mapping(address => mapping(address => uint256)) public auditUntil; // owner => auditor => expiry (plaintext grant window)
    mapping(address => euint64) private _fundDrawn;
    mapping(address => euint64) private _positionSize;
    uint256 public orderCount;
    mapping(address => ebool) public lastDecision;
    mapping(address => euint64) public lastFee;
    event MandateSet(address indexed owner, address indexed agent);
    event CreditSet(address indexed agent);
    event Decision(address indexed agent, bytes32 handle);
    event AuditGranted(address indexed owner, address indexed auditor, uint256 until);

    function setMandate(address agent, externalEuint64 limit, externalEuint64 asset, externalEuint64 stopLoss, externalEuint64 expiry, bytes calldata proof) external {
        Mandate storage m = _mandates[msg.sender][agent];
        m.exists = true;
        m.spendLimit = FHE.fromExternal(limit, proof);
        m.assetId = FHE.fromExternal(asset, proof);
        m.stopLossBps = FHE.fromExternal(stopLoss, proof);
        m.expiry = FHE.fromExternal(expiry, proof);
        FHE.allowThis(m.spendLimit); FHE.allowThis(m.assetId); FHE.allowThis(m.stopLossBps); FHE.allowThis(m.expiry);
        FHE.allow(m.spendLimit, msg.sender); FHE.allow(m.expiry, msg.sender);
        emit MandateSet(msg.sender, agent);
    }

    /// @notice Sealed credit: encrypted judgment score (0..10000) derives
    /// fund limit, insurance premium, margin and liquidation threshold.
    /// Low score => tight limits; high score => wider limits, cheaper cover.
    function setCreditScore(address agent, externalEuint32 score, bytes calldata proof) external {
        require(msg.sender == scoreOracle, "only score oracle");
        euint32 s = FHE.fromExternal(score, proof);
        Credit storage c = _credit[agent];
        if (!c.exists) { _fundDrawn[agent] = FHE.asEuint64(0); FHE.allowThis(_fundDrawn[agent]); }
        c.exists = true; c.score = s;
        ebool good = FHE.ge(s, FHE.asEuint32(7000));
        ebool mid = FHE.ge(s, FHE.asEuint32(4000));
        c.fundLimit = FHE.select(good, FHE.asEuint64(100000), FHE.select(mid, FHE.asEuint64(25000), FHE.asEuint64(5000)));
        c.premiumBps = FHE.select(good, FHE.asEuint64(100), FHE.select(mid, FHE.asEuint64(300), FHE.asEuint64(800)));
        c.marginBps = FHE.select(good, FHE.asEuint64(1000), FHE.select(mid, FHE.asEuint64(2500), FHE.asEuint64(5000)));
        c.liquidationBps = FHE.select(good, FHE.asEuint64(800), FHE.select(mid, FHE.asEuint64(500), FHE.asEuint64(200)));
        FHE.allowThis(c.score); FHE.allowThis(c.fundLimit); FHE.allowThis(c.premiumBps); FHE.allowThis(c.marginBps); FHE.allowThis(c.liquidationBps);
        FHE.allow(c.fundLimit, agent); FHE.allow(c.premiumBps, agent);
        emit CreditSet(agent);
    }

    function _mandateOk(address mandateOwner, address agent, euint64 amount, euint64 asset) internal returns (ebool) {
        Mandate storage m = _mandates[mandateOwner][agent];
        require(m.exists, "no mandate");
        ebool ok = FHE.le(amount, m.spendLimit);
        ok = FHE.and(ok, FHE.eq(asset, m.assetId));
        ok = FHE.and(ok, FHE.le(FHE.asEuint64(uint64(block.timestamp)), m.expiry));
        return ok;
    }

    /// @notice One decision bit for fund draw / insurance / position / order:
    /// mandate (limit, asset, expiry) AND amount within sealed credit fund limit.
    function checkAction(address mandateOwner, externalEuint64 amount, externalEuint64 asset, bytes calldata proof) external returns (ebool) {
        euint64 amt = FHE.fromExternal(amount, proof);
        euint64 ast = FHE.fromExternal(asset, proof);
        ebool ok = _mandateOk(mandateOwner, msg.sender, amt, ast);
        require(_credit[msg.sender].exists, "no credit");
        ok = FHE.and(ok, FHE.le(amt, _credit[msg.sender].fundLimit));
        FHE.allowThis(ok); FHE.makePubliclyDecryptable(ok);
        lastDecision[msg.sender]=ok; emit Decision(msg.sender, ebool.unwrap(ok));
        return ok;
    }

    /// @notice Sealed liquidation: 1-bit result, threshold from credit profile.
    function checkLiquidation(externalEuint64 lossBps, bytes calldata proof) external returns (ebool) {
        require(_credit[msg.sender].exists, "no credit");
        euint64 loss = FHE.fromExternal(lossBps, proof);
        ebool hit = FHE.ge(loss, _credit[msg.sender].liquidationBps);
        FHE.allowThis(hit); FHE.makePubliclyDecryptable(hit); lastDecision[msg.sender]=hit;
        return hit;
    }

    /// @notice Conditional performance fee: encrypted fee if target met, else encrypted 0.
    function performanceFee(address agent, externalEuint64 achieved, externalEuint64 target, externalEuint64 fee, bytes calldata proof) external returns (euint64) {
        require(msg.sender == owner, "only owner");
        require(_mandates[owner][agent].exists, "no mandate");
        euint64 a = FHE.fromExternal(achieved, proof);
        euint64 t = FHE.fromExternal(target, proof);
        euint64 f = FHE.fromExternal(fee, proof);
        euint64 capped = FHE.min(f, _mandates[owner][agent].spendLimit);
        euint64 pay = FHE.select(FHE.ge(a, t), capped, FHE.asEuint64(0));
        FHE.allowThis(pay); FHE.allow(pay, agent); FHE.allow(pay, address(token)); lastFee[agent]=pay;
        euint64 moved = token.confidentialTransfer(agent, pay);
        FHE.allowThis(moved); FHE.allow(moved, agent); lastTransferred[agent]=moved;
        return moved;
    }

    function grantAudit(address auditor, uint256 until) external {
        auditUntil[msg.sender][auditor] = until;
        emit AuditGranted(msg.sender, auditor, until);
    }
    function canAudit(address mandateOwner, address auditor) external view returns (bool) {
        return block.timestamp <= auditUntil[mandateOwner][auditor];
    }
    function creditHandles(address agent) external view returns (euint64, euint64, euint64, euint64) {
        Credit storage c = _credit[agent];
        return (c.fundLimit, c.premiumBps, c.marginBps, c.liquidationBps);
    }
}
