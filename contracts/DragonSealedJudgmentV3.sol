// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;
import {FHE, euint32, euint64, externalEuint32, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

interface IERC7984Token {
    function confidentialTransferFrom(address from, address to, euint64 amount) external returns (euint64);
    function confidentialTransfer(address to, euint64 amount) external returns (euint64);
    function confidentialBalanceOf(address account) external view returns (euint64);
    function isOperator(address holder, address spender) external view returns (bool);
}

interface IAggregatorV3 {
    function latestRoundData() external view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound);
    function decimals() external view returns (uint8);
}

/// @title Dragon Sealed Judgment v3
/// @notice v3 upgrades over v2:
/// 1. Stakes/rewards move in a real ERC-7984 confidential token (separate
///    contract, constructor-injected) instead of an in-contract mock
///    balance. Agents authorize this contract as a time-bounded ERC-7984
///    operator; the stake is pulled with confidentialTransferFrom and the
///    reward paid with confidentialTransfer. Amounts stay encrypted.
/// 2. Price events resolve from a Chainlink AggregatorV3 feed (BNB/USD on
///    BSC testnet: 0x2514895c72f50D8bd4B4F9b1110F0D6bD2c97526), callable by
///    anyone after the deadline. The resolved price, round and timestamp
///    are stored on-chain, so the outcome is publicly verifiable and the
///    owner cannot choose it. Predictions close at the deadline, before
///    the resolving price exists.
/// 3. Manual resolution exists only as a labelled fallback: for price
///    events the owner may resolve manually only if the feed has produced
///    no round at/after the deadline for 24h (feed outage), and the event
///    is permanently flagged `manual`. Generic (non-price) events are
///    owner-resolved and flagged `manual` from creation.
/// Scoring is unchanged: score = 10000 - (p - outcome*100)^2 on ciphertext,
/// reward = stake * score / 10000. Predictions/stakes/scores/balances are
/// never revealed; season totals open only after season close.
contract DragonSealedJudgmentV3 is ZamaBscConfig {
    address public owner;
    IERC7984Token public token;
    IAggregatorV3 public priceFeed;
    bool public seasonClosed;
    uint256 public eventCount;
    uint256 public constant MANUAL_FALLBACK_DELAY = 24 hours;

    struct EventInfo {
        bool exists;
        bool closed;
        uint8 outcome;
        bool isPriceEvent;
        bool manual; // outcome was (or will be) chosen by owner, not feed
        int256 threshold; // feed answer units (8 decimals for BNB/USD)
        uint256 resolveAfter; // predictions close here; feed round must be >= this
        int256 resolvedPrice;
        uint80 resolvedRound;
        uint256 resolvedAt;
        string question;
    }
    mapping(uint256 => EventInfo) public events;
    mapping(uint256 => mapping(address => euint32)) private _prediction;
    mapping(uint256 => mapping(address => euint64)) private _stake;
    mapping(uint256 => mapping(address => bool)) public hasPredicted;
    mapping(uint256 => mapping(address => bool)) public hasClaimed;
    mapping(address => euint32) private _seasonTotal;
    mapping(address => bool) public hasTotal;
    address[] public agents;
    mapping(address => bool) private _isAgent;

    event EventCreated(uint256 indexed eventId, string question, bool isPriceEvent, int256 threshold, uint256 resolveAfter);
    event PredictionSubmitted(uint256 indexed eventId, address indexed agent);
    event EventResolvedByFeed(uint256 indexed eventId, uint8 outcome, int256 price, uint80 roundId, uint256 feedUpdatedAt);
    event EventResolvedManually(uint256 indexed eventId, uint8 outcome);
    event ScoreClaimed(uint256 indexed eventId, address indexed agent);
    event SeasonClosed();
    event TotalRevealed(address indexed agent);

    modifier onlyOwner() { require(msg.sender == owner, "not owner"); _; }

    constructor(address token_, address priceFeed_) {
        owner = msg.sender;
        token = IERC7984Token(token_);
        priceFeed = IAggregatorV3(priceFeed_);
    }

    function _register(address agent) internal {
        if (!_isAgent[agent]) { _isAgent[agent] = true; agents.push(agent); }
    }

    /// @notice Price event: outcome 1 iff feed answer at/after resolveAfter
    /// is >= threshold. Question text is for humans; the threshold and
    /// deadline on-chain are the binding terms.
    function createPriceEvent(string calldata question, int256 threshold, uint256 resolveAfter)
        external onlyOwner returns (uint256 eventId)
    {
        require(!seasonClosed, "season closed");
        require(resolveAfter > block.timestamp, "deadline in past");
        require(threshold > 0, "threshold > 0");
        eventId = ++eventCount;
        events[eventId] = EventInfo(true, false, 0, true, false, threshold, resolveAfter, 0, 0, 0, question);
        emit EventCreated(eventId, question, true, threshold, resolveAfter);
    }

    /// @notice Generic event with owner resolution, flagged manual forever.
    /// Prefer price events; this exists for outcomes no feed can settle.
    function createManualEvent(string calldata question, uint256 predictionsCloseAt)
        external onlyOwner returns (uint256 eventId)
    {
        require(!seasonClosed, "season closed");
        require(predictionsCloseAt > block.timestamp, "deadline in past");
        eventId = ++eventCount;
        events[eventId] = EventInfo(true, false, 0, false, true, 0, predictionsCloseAt, 0, 0, 0, question);
        emit EventCreated(eventId, question, false, 0, predictionsCloseAt);
    }

    /// @notice Submit encrypted probability + encrypted ERC-7984 stake.
    /// Caller must first setOperator(this, until) on the token. Per
    /// ERC-7984 semantics an over-stake transfers 0 (no revert, nothing
    /// leaks); the actually-transferred handle is what gets scored, so
    /// stake within your balance or the reward will be 0.
    function submitPrediction(
        uint256 eventId,
        externalEuint32 encPrediction,
        externalEuint64 encStake,
        bytes calldata inputProof
    ) external {
        EventInfo storage ev = events[eventId];
        require(ev.exists && !ev.closed, "event not open");
        require(block.timestamp < ev.resolveAfter, "predictions closed");
        require(!hasPredicted[eventId][msg.sender], "already predicted");

        euint32 p = FHE.min(FHE.fromExternal(encPrediction, inputProof), FHE.asEuint32(100));
        FHE.allowThis(p);
        FHE.allow(p, msg.sender);
        _prediction[eventId][msg.sender] = p;

        // Input proof binds (this contract, user), so verify the stake here
        // and pull it via the euint64 overload (operator + ACL checked by token).
        euint64 stakeIn = FHE.fromExternal(encStake, inputProof);
        FHE.allowThis(stakeIn);
        FHE.allow(stakeIn, address(token));
        euint64 stake = token.confidentialTransferFrom(msg.sender, address(this), stakeIn);
        FHE.allowThis(stake);
        FHE.allow(stake, msg.sender);
        _stake[eventId][msg.sender] = stake;

        hasPredicted[eventId][msg.sender] = true;
        _register(msg.sender);
        emit PredictionSubmitted(eventId, msg.sender);
    }

    /// @notice Anyone can settle a price event from the feed after the
    /// deadline. Requires a feed round updated at/after the deadline, so
    /// the settling price did not exist while predictions were open.
    function resolvePriceEvent(uint256 eventId) external {
        EventInfo storage ev = events[eventId];
        require(ev.exists && ev.isPriceEvent && !ev.closed, "not an open price event");
        require(block.timestamp >= ev.resolveAfter, "too early");
        (uint80 roundId, int256 answer, , uint256 updatedAt, ) = priceFeed.latestRoundData();
        require(answer > 0, "feed answer <= 0");
        require(updatedAt >= ev.resolveAfter, "no feed round after deadline yet");
        ev.closed = true;
        ev.outcome = answer >= ev.threshold ? 1 : 0;
        ev.resolvedPrice = answer;
        ev.resolvedRound = roundId;
        ev.resolvedAt = updatedAt;
        emit EventResolvedByFeed(eventId, ev.outcome, answer, roundId, updatedAt);
    }

    /// @notice Labelled fallback. Manual events: owner resolves after
    /// predictions close. Price events: owner may resolve only after
    /// deadline + 24h AND the feed still has no round at/after the
    /// deadline (feed outage); the event is flagged manual permanently.
    function resolveManually(uint256 eventId, uint8 outcome) external onlyOwner {
        EventInfo storage ev = events[eventId];
        require(ev.exists && !ev.closed, "event not open");
        require(outcome <= 1, "outcome 0/1");
        require(block.timestamp >= ev.resolveAfter, "predictions still open");
        if (ev.isPriceEvent) {
            require(block.timestamp >= ev.resolveAfter + MANUAL_FALLBACK_DELAY, "fallback delay");
            (, , , uint256 updatedAt, ) = priceFeed.latestRoundData();
            require(updatedAt < ev.resolveAfter, "feed is live, use resolvePriceEvent");
            ev.manual = true;
        }
        ev.closed = true;
        ev.outcome = outcome;
        emit EventResolvedManually(eventId, outcome);
    }

    /// @notice Claim encrypted Brier score; reward (stake * score / 10000)
    /// is paid back in the ERC-7984 token. Reward <= stake always, so the
    /// contract's pooled stakes cover payouts.
    function claimScore(uint256 eventId) external {
        EventInfo storage ev = events[eventId];
        require(ev.exists && ev.closed, "event not closed");
        require(hasPredicted[eventId][msg.sender], "no prediction");
        require(!hasClaimed[eventId][msg.sender], "already claimed");
        hasClaimed[eventId][msg.sender] = true;

        euint32 target = FHE.asEuint32(uint32(ev.outcome) * 100);
        euint32 diff = FHE.sub(_prediction[eventId][msg.sender], target);
        euint32 score = FHE.sub(FHE.asEuint32(10000), FHE.mul(diff, diff));
        euint32 total = hasTotal[msg.sender] ? FHE.add(_seasonTotal[msg.sender], score) : score;
        FHE.allowThis(total);
        FHE.allow(total, msg.sender);
        _seasonTotal[msg.sender] = total;
        hasTotal[msg.sender] = true;

        euint64 reward = FHE.div(FHE.mul(_stake[eventId][msg.sender], FHE.asEuint64(score)), 10000);
        FHE.allowThis(reward);
        FHE.allow(reward, address(token));
        token.confidentialTransfer(msg.sender, reward);

        emit ScoreClaimed(eventId, msg.sender);
    }

    function myPrediction(uint256 eventId) external view returns (euint32) { return _prediction[eventId][msg.sender]; }
    function myStake(uint256 eventId) external view returns (euint64) { return _stake[eventId][msg.sender]; }
    function seasonTotal(address agent) external view returns (euint32) { return _seasonTotal[agent]; }
    function agentCount() external view returns (uint256) { return agents.length; }

    function closeSeason() external onlyOwner {
        require(!seasonClosed, "already closed");
        seasonClosed = true;
        emit SeasonClosed();
    }

    function revealTotal(address agent) external {
        require(seasonClosed, "season open");
        require(hasTotal[agent], "no total");
        FHE.makePubliclyDecryptable(_seasonTotal[agent]);
        emit TotalRevealed(agent);
    }
}
