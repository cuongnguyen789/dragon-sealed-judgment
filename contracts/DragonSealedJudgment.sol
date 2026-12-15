// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;
import {FHE, euint32, externalEuint32} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title Dragon Sealed Judgment (prototype)
/// @notice Agents submit an encrypted probability (0-100). After the public
/// outcome is known, each agent claims a score computed on ciphertext:
/// score = 10000 - (p - outcome*100)^2  (scaled Brier, higher is better).
/// Season totals stay encrypted; only the owner can user-decrypt their own
/// total during the season, and totals become publicly decryptable only
/// after the season is closed. Individual predictions are never revealed.
/// @dev Metadata (who participated, when) is public. Outcome oracle is the
/// owner in this prototype; production needs a trustless outcome source.
contract DragonSealedJudgment is ZamaBscConfig {
    address public owner;
    bool public seasonClosed;
    uint256 public eventCount;

    struct EventInfo { bool exists; bool closed; uint8 outcome; }
    mapping(uint256 => EventInfo) public events;
    mapping(uint256 => mapping(address => euint32)) private _prediction;
    mapping(uint256 => mapping(address => bool)) public hasPredicted;
    mapping(uint256 => mapping(address => bool)) public hasClaimed;
    mapping(address => euint32) private _seasonTotal;
    mapping(address => bool) public hasTotal;
    address[] public agents;
    mapping(address => bool) private _isAgent;

    event EventCreated(uint256 indexed eventId);
    event PredictionSubmitted(uint256 indexed eventId, address indexed agent);
    event EventClosed(uint256 indexed eventId, uint8 outcome);
    event ScoreClaimed(uint256 indexed eventId, address indexed agent);
    event SeasonClosed();
    event TotalRevealed(address indexed agent);

    modifier onlyOwner() { require(msg.sender == owner, "not owner"); _; }

    constructor() { owner = msg.sender; }

    function createEvent() external onlyOwner returns (uint256 eventId) {
        require(!seasonClosed, "season closed");
        eventId = ++eventCount;
        events[eventId] = EventInfo(true, false, 0);
        emit EventCreated(eventId);
    }

    function submitPrediction(uint256 eventId, externalEuint32 encPrediction, bytes calldata inputProof) external {
        EventInfo storage ev = events[eventId];
        require(ev.exists && !ev.closed, "event not open");
        require(!hasPredicted[eventId][msg.sender], "already predicted");
        euint32 p = FHE.fromExternal(encPrediction, inputProof);
        FHE.allowThis(p);
        FHE.allow(p, msg.sender);
        _prediction[eventId][msg.sender] = p;
        hasPredicted[eventId][msg.sender] = true;
        if (!_isAgent[msg.sender]) { _isAgent[msg.sender] = true; agents.push(msg.sender); }
        emit PredictionSubmitted(eventId, msg.sender);
    }

    function closeEvent(uint256 eventId, uint8 outcome) external onlyOwner {
        EventInfo storage ev = events[eventId];
        require(ev.exists && !ev.closed, "event not open");
        require(outcome <= 1, "outcome 0/1");
        ev.closed = true; ev.outcome = outcome;
        emit EventClosed(eventId, outcome);
    }

    function claimScore(uint256 eventId) external {
        EventInfo storage ev = events[eventId];
        require(ev.exists && ev.closed, "event not closed");
        require(hasPredicted[eventId][msg.sender], "no prediction");
        require(!hasClaimed[eventId][msg.sender], "already claimed");
        hasClaimed[eventId][msg.sender] = true;
        euint32 target = FHE.asEuint32(uint32(ev.outcome) * 100);
        euint32 diff = FHE.sub(_prediction[eventId][msg.sender], target);
        euint32 brier = FHE.mul(diff, diff); // wrap-around square is exact mod 2^32
        euint32 score = FHE.sub(FHE.asEuint32(10000), brier);
        euint32 total = hasTotal[msg.sender] ? FHE.add(_seasonTotal[msg.sender], score) : score;
        FHE.allowThis(total);
        FHE.allow(total, msg.sender);
        _seasonTotal[msg.sender] = total;
        hasTotal[msg.sender] = true;
        emit ScoreClaimed(eventId, msg.sender);
    }

    function myPrediction(uint256 eventId) external view returns (euint32) { return _prediction[eventId][msg.sender]; }
    function seasonTotal(address agent) external view returns (euint32) { return _seasonTotal[agent]; }
    function agentCount() external view returns (uint256) { return agents.length; }

    function closeSeason() external onlyOwner {
        require(!seasonClosed, "already closed");
        seasonClosed = true;
        emit SeasonClosed();
    }

    /// @notice After season close, anyone can mark a total publicly decryptable.
    function revealTotal(address agent) external {
        require(seasonClosed, "season open");
        require(hasTotal[agent], "no total");
        FHE.makePubliclyDecryptable(_seasonTotal[agent]);
        emit TotalRevealed(agent);
    }
}
