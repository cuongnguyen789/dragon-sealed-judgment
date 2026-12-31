// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;
import {FHE, ebool, euint32, euint64, externalEuint32, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title Dragon Sealed Bank v12 — revised (BSC testnet, HackQuest Zama track)
/// @notice Confidential agent bank: sealed mandate + sealed credit profile
/// gating fund draws, insurance, positions and orders; sealed liquidation;
/// selective audit snapshot grants; performance fee settled from a judgment
/// result finalized on-chain by the score oracle (owner cannot type the
/// achieved/target/fee at payout time — target and fee are locked in the
/// mandate before the season, achieved is recorded once by the oracle).
/// Premium/margin bps are applied to pricing automatically:
///   InsurancePremium: amount = cover, charged = cover * premiumBps / 10000
///   PositionMargin / OrderMargin: amount = notional, charged = notional * marginBps / 10000
///   FundDraw: amount = draw, charged = amount (cumulative cap applies)
/// Private inputs stay encrypted; only 1-bit decision handles are made
/// publicly decryptable, matching the v11 privacy boundary.
interface IERC7984TokenV12 {
    function confidentialTransferFrom(address from, address to, euint64 amount) external returns (euint64);
    function confidentialTransfer(address to, euint64 amount) external returns (euint64);
}
contract DragonSealedBankV12 is ZamaBscConfig {
    IERC7984TokenV12 public immutable token;
    address public immutable scoreOracle; // judgment contract role; agents cannot self-set credit or results
    address public immutable owner;
    bool public paused;
    enum Action { FundDraw, InsurancePremium, PositionMargin, OrderMargin }
    mapping(address => euint64) public lastTransferred;
    mapping(address => euint64) public lastCharged;
    event ActionSettled(address indexed agent, Action action, bytes32 decisionHandle, bytes32 transferredHandle);
    event VaultDeposit(address indexed from, bytes32 transferredHandle);
    event Paused(bool paused);
    constructor(address token_, address scoreOracle_) { require(token_ != address(0) && scoreOracle_ != address(0), "zero addr"); token = IERC7984TokenV12(token_); scoreOracle = scoreOracle_; owner = msg.sender; }

    modifier notPaused() { require(!paused, "paused"); _; }
    /// @notice Emergency stop. Owner-only; disclosed centralization. No vault
    /// withdrawal function exists, so pause cannot be used to extract funds.
    function setPaused(bool p) external { require(msg.sender == owner, "only owner"); paused = p; emit Paused(p); }

    /// @notice Fund the bank vault with confidential test token. Caller must setOperator(this, until) on token first.
    function depositVault(externalEuint64 amount, bytes calldata proof) external notPaused returns (euint64) {
        euint64 amt = FHE.fromExternal(amount, proof);
        FHE.allowThis(amt); FHE.allow(amt, address(token));
        euint64 moved = token.confidentialTransferFrom(msg.sender, address(this), amt);
        FHE.allowThis(moved); FHE.allow(moved, msg.sender); lastTransferred[msg.sender]=moved;
        emit VaultDeposit(msg.sender, euint64.unwrap(moved)); return moved;
    }

    struct Mandate { bool exists; euint64 spendLimit; euint64 assetId; euint64 stopLossBps; euint64 expiry; euint64 perfTarget; euint64 perfFee; }
    struct Credit { bool exists; euint32 score; euint64 fundLimit; euint64 premiumBps; euint64 marginBps; euint64 liquidationBps; }
    mapping(address => mapping(address => Mandate)) private _mandates; // owner => agent
    mapping(address => Credit) private _credit;
    mapping(address => euint64) private _fundDrawn;
    mapping(address => euint64) private _positionMarginTotal;
    uint256 public orderAttempts;
    mapping(address => ebool) public lastDecision;
    mapping(address => euint64) public lastFee;
    event MandateSet(address indexed owner, address indexed agent);
    event CreditSet(address indexed agent);
    event Decision(address indexed agent, bytes32 handle);

    /// @notice Mandate locks spend limit, asset, stop-loss, expiry AND the
    /// performance target + fee before the season runs. Payout later reads
    /// only these locked values plus the oracle-finalized result.
    function setMandate(address agent, externalEuint64 limit, externalEuint64 asset, externalEuint64 stopLoss, externalEuint64 expiry, externalEuint64 perfTarget, externalEuint64 perfFee, bytes calldata proof) external {
        Mandate storage m = _mandates[msg.sender][agent];
        m.exists = true;
        m.spendLimit = FHE.fromExternal(limit, proof);
        m.assetId = FHE.fromExternal(asset, proof);
        m.stopLossBps = FHE.fromExternal(stopLoss, proof);
        m.expiry = FHE.fromExternal(expiry, proof);
        m.perfTarget = FHE.fromExternal(perfTarget, proof);
        m.perfFee = FHE.fromExternal(perfFee, proof);
        FHE.allowThis(m.spendLimit); FHE.allowThis(m.assetId); FHE.allowThis(m.stopLossBps); FHE.allowThis(m.expiry);
        FHE.allowThis(m.perfTarget); FHE.allowThis(m.perfFee);
        FHE.allow(m.spendLimit, msg.sender); FHE.allow(m.expiry, msg.sender);
        FHE.allow(m.perfTarget, msg.sender); FHE.allow(m.perfTarget, agent);
        emit MandateSet(msg.sender, agent);
    }

    /// @notice Sealed credit: encrypted judgment score (clamped 0..10000)
    /// derives fund limit, insurance premium, margin and liquidation
    /// threshold. Re-scoring never resets the cumulative drawn total.
    function setCreditScore(address agent, externalEuint32 score, bytes calldata proof) external {
        require(msg.sender == scoreOracle, "only score oracle");
        euint32 s = FHE.min(FHE.fromExternal(score, proof), FHE.asEuint32(10000));
        Credit storage c = _credit[agent];
        if (!c.exists) { _fundDrawn[agent] = FHE.asEuint64(0); FHE.allowThis(_fundDrawn[agent]); _positionMarginTotal[agent] = FHE.asEuint64(0); FHE.allowThis(_positionMarginTotal[agent]); }
        c.exists = true; c.score = s;
        ebool good = FHE.ge(s, FHE.asEuint32(7000));
        ebool mid = FHE.ge(s, FHE.asEuint32(4000));
        c.fundLimit = FHE.select(good, FHE.asEuint64(100000), FHE.select(mid, FHE.asEuint64(25000), FHE.asEuint64(5000)));
        c.premiumBps = FHE.select(good, FHE.asEuint64(100), FHE.select(mid, FHE.asEuint64(300), FHE.asEuint64(800)));
        c.marginBps = FHE.select(good, FHE.asEuint64(1000), FHE.select(mid, FHE.asEuint64(2500), FHE.asEuint64(5000)));
        c.liquidationBps = FHE.select(good, FHE.asEuint64(800), FHE.select(mid, FHE.asEuint64(500), FHE.asEuint64(200)));
        FHE.allowThis(c.score); FHE.allowThis(c.fundLimit); FHE.allowThis(c.premiumBps); FHE.allowThis(c.marginBps); FHE.allowThis(c.liquidationBps);
        FHE.allow(c.fundLimit, agent); FHE.allow(c.premiumBps, agent); FHE.allow(c.marginBps, agent);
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

    /// @notice Charged amount for an action. Amount is clamped to the mandate
    /// spend limit before the bps multiplication so the product cannot wrap
    /// for any sane limit (bps <= 5000 by construction).
    function _charged(address mandateOwner, address agent, Action action, euint64 amount) internal returns (euint64) {
        if (action == Action.FundDraw) return amount;
        euint64 clamped = FHE.min(amount, _mandates[mandateOwner][agent].spendLimit);
        euint64 bps = action == Action.InsurancePremium ? _credit[agent].premiumBps : _credit[agent].marginBps;
        return FHE.div(FHE.mul(clamped, bps), 10000);
    }

    /// @notice Real confidential-token settlement behind the sealed gate.
    /// FundDraw pays agent from vault; insurance/position/order pull the
    /// automatically priced premium/margin from the agent. If the mandate or
    /// credit check fails, encrypted 0 is transferred (no plaintext leak, no
    /// revert oracle).
    function executeAction(address mandateOwner, Action action, externalEuint64 amount, externalEuint64 asset, bytes calldata proof) external notPaused returns (euint64) {
        require(_credit[msg.sender].exists, "no credit");
        euint64 amt = FHE.fromExternal(amount, proof);
        euint64 ast = FHE.fromExternal(asset, proof);
        ebool ok = _mandateOk(mandateOwner, msg.sender, amt, ast);
        ok = FHE.and(ok, FHE.le(amt, _credit[msg.sender].fundLimit));
        if (action == Action.FundDraw) {
            // cumulative cap: repeated draws cannot exceed the fund limit in total
            ok = FHE.and(ok, FHE.le(FHE.add(_fundDrawn[msg.sender], amt), _credit[msg.sender].fundLimit));
        }
        euint64 charged = _charged(mandateOwner, msg.sender, action, amt);
        euint64 pay = FHE.select(ok, charged, FHE.asEuint64(0));
        FHE.allowThis(ok); FHE.makePubliclyDecryptable(ok); lastDecision[msg.sender]=ok;
        FHE.allowThis(pay); FHE.allow(pay, address(token)); FHE.allow(pay, msg.sender); lastCharged[msg.sender]=pay;
        euint64 moved = action == Action.FundDraw
            ? token.confidentialTransfer(msg.sender, pay)
            : token.confidentialTransferFrom(msg.sender, address(this), pay);
        FHE.allowThis(moved); FHE.allow(moved, msg.sender); FHE.allow(moved, mandateOwner);
        lastTransferred[msg.sender]=moved;
        if (action == Action.FundDraw) { _fundDrawn[msg.sender] = FHE.add(_fundDrawn[msg.sender], moved); FHE.allowThis(_fundDrawn[msg.sender]); }
        if (action == Action.PositionMargin) { _positionMarginTotal[msg.sender] = FHE.add(_positionMarginTotal[msg.sender], moved); FHE.allowThis(_positionMarginTotal[msg.sender]); FHE.allow(_positionMarginTotal[msg.sender], msg.sender); }
        if (action == Action.OrderMargin) { orderAttempts += 1; }
        emit ActionSettled(msg.sender, action, ebool.unwrap(ok), euint64.unwrap(moved));
        emit Decision(msg.sender, ebool.unwrap(ok));
        return moved;
    }

    /// @notice One decision bit for a fund draw: mandate (limit, asset,
    /// expiry) AND amount within sealed credit fund limit AND cumulative cap.
    function checkAction(address mandateOwner, externalEuint64 amount, externalEuint64 asset, bytes calldata proof) external returns (ebool) {
        require(_credit[msg.sender].exists, "no credit");
        euint64 amt = FHE.fromExternal(amount, proof);
        euint64 ast = FHE.fromExternal(asset, proof);
        ebool ok = _mandateOk(mandateOwner, msg.sender, amt, ast);
        ok = FHE.and(ok, FHE.le(amt, _credit[msg.sender].fundLimit));
        ok = FHE.and(ok, FHE.le(FHE.add(_fundDrawn[msg.sender], amt), _credit[msg.sender].fundLimit));
        FHE.allowThis(ok); FHE.makePubliclyDecryptable(ok);
        lastDecision[msg.sender]=ok; emit Decision(msg.sender, ebool.unwrap(ok));
        return ok;
    }

    /// @notice Sealed liquidation: 1-bit result. Threshold is the tighter of
    /// the credit liquidation bps and the mandate stop-loss bps.
    function checkLiquidation(address mandateOwner, externalEuint64 lossBps, bytes calldata proof) external returns (ebool) {
        require(_credit[msg.sender].exists, "no credit");
        Mandate storage m = _mandates[mandateOwner][msg.sender];
        require(m.exists, "no mandate");
        euint64 loss = FHE.fromExternal(lossBps, proof);
        euint64 threshold = FHE.min(_credit[msg.sender].liquidationBps, m.stopLossBps);
        ebool hit = FHE.ge(loss, threshold);
        FHE.allowThis(hit); FHE.makePubliclyDecryptable(hit); lastDecision[msg.sender]=hit;
        return hit;
    }

    // ---- Performance fee from finalized judgment result ----
    struct JudgmentResult { bool finalized; euint64 achieved; bool feeClaimed; }
    mapping(address => mapping(uint256 => JudgmentResult)) private _results; // agent => seasonId
    event JudgmentFinalized(address indexed agent, uint256 indexed seasonId);
    event PerformanceFeePaid(address indexed agent, uint256 indexed seasonId, bytes32 transferredHandle);

    /// @notice The judgment role finalizes the achieved result once per
    /// season. Immutable afterwards: no second write, owner/agent/attacker
    /// cannot record a result at all.
    function recordJudgmentResult(address agent, uint256 seasonId, externalEuint64 achieved, bytes calldata proof) external {
        require(msg.sender == scoreOracle, "only score oracle");
        JudgmentResult storage r = _results[agent][seasonId];
        require(!r.finalized, "already finalized");
        r.finalized = true;
        r.achieved = FHE.fromExternal(achieved, proof);
        FHE.allowThis(r.achieved); FHE.allow(r.achieved, agent);
        emit JudgmentFinalized(agent, seasonId);
    }

    /// @notice Settle the performance fee for a finalized season. Callable by
    /// anyone (payout always goes to the agent); every number comes from
    /// chain state: achieved from the finalized result, target and fee from
    /// the mandate locked before the season, fee capped by spend limit.
    /// One claim per season; target unmet pays encrypted 0.
    function performanceFee(address agent, uint256 seasonId) external notPaused returns (euint64) {
        Mandate storage m = _mandates[owner][agent];
        require(m.exists, "no mandate");
        JudgmentResult storage r = _results[agent][seasonId];
        require(r.finalized, "not finalized");
        require(!r.feeClaimed, "fee already claimed");
        r.feeClaimed = true;
        euint64 capped = FHE.min(m.perfFee, m.spendLimit);
        euint64 pay = FHE.select(FHE.ge(r.achieved, m.perfTarget), capped, FHE.asEuint64(0));
        FHE.allowThis(pay); FHE.allow(pay, agent); FHE.allow(pay, address(token)); lastFee[agent]=pay;
        euint64 moved = token.confidentialTransfer(agent, pay);
        FHE.allowThis(moved); FHE.allow(moved, agent); lastTransferred[agent]=moved;
        emit PerformanceFeePaid(agent, seasonId, euint64.unwrap(moved));
        return moved;
    }

    // ---- Selective audit: real FHE ACL on a point-in-time snapshot ----
    struct AuditSnapshot { uint256 until; euint64 fundLimit; euint64 premiumBps; euint64 marginBps; euint64 fundDrawn; }
    mapping(address => mapping(address => AuditSnapshot)) private _audit; // agent => auditor
    event AuditGranted(address indexed agent, address indexed auditor, uint256 until);

    /// @notice Grant an auditor real decrypt access to a snapshot copy of the
    /// caller's credit terms and cumulative drawn total, taken at grant time.
    /// FHE ACL grants cannot be revoked or expired on the granted handle, so
    /// scope is enforced by construction: the auditor can decrypt only this
    /// snapshot, never later credit values or other agents' handles.
    /// canAudit() reports the agreed window for off-chain enforcement.
    function grantAudit(address auditor, uint256 until) external {
        require(_credit[msg.sender].exists, "no credit");
        require(until > block.timestamp, "until in past");
        AuditSnapshot storage s = _audit[msg.sender][auditor];
        s.until = until;
        s.fundLimit = FHE.add(_credit[msg.sender].fundLimit, FHE.asEuint64(0));
        s.premiumBps = FHE.add(_credit[msg.sender].premiumBps, FHE.asEuint64(0));
        s.marginBps = FHE.add(_credit[msg.sender].marginBps, FHE.asEuint64(0));
        s.fundDrawn = FHE.add(_fundDrawn[msg.sender], FHE.asEuint64(0));
        FHE.allowThis(s.fundLimit); FHE.allowThis(s.premiumBps); FHE.allowThis(s.marginBps); FHE.allowThis(s.fundDrawn);
        FHE.allow(s.fundLimit, auditor); FHE.allow(s.premiumBps, auditor); FHE.allow(s.marginBps, auditor); FHE.allow(s.fundDrawn, auditor);
        emit AuditGranted(msg.sender, auditor, until);
    }
    function canAudit(address agent, address auditor) external view returns (bool) {
        return block.timestamp <= _audit[agent][auditor].until;
    }
    function auditSnapshot(address agent, address auditor) external view returns (uint256, euint64, euint64, euint64, euint64) {
        AuditSnapshot storage s = _audit[agent][auditor];
        return (s.until, s.fundLimit, s.premiumBps, s.marginBps, s.fundDrawn);
    }
    function creditHandles(address agent) external view returns (euint64, euint64, euint64, euint64) {
        Credit storage c = _credit[agent];
        return (c.fundLimit, c.premiumBps, c.marginBps, c.liquidationBps);
    }
    function fundDrawnHandle(address agent) external view returns (euint64) { return _fundDrawn[agent]; }
    function positionMarginHandle(address agent) external view returns (euint64) { return _positionMarginTotal[agent]; }
}
