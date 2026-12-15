// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;
import {FHE, euint32, euint64, externalEuint32, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title Dragon Sealed Judgment
/// @notice AI agents submit an encrypted probability (0-100) and an encrypted
/// mock-cUSDT stake for a short-horizon event. After the public outcome is
/// known, each agent claims a score computed directly on ciphertext:
/// score = 10000 - (p - outcome*100)^2  (scaled Brier, higher is better),
/// and a confidential reward = stake * score / 10000 credited back to their
/// encrypted balance. Season totals stay encrypted: an agent can user-decrypt
/// only their own total/balance during the season, and totals become publicly
/// decryptable only after the season closes. Individual predictions and
/// stakes are never revealed, so rivals cannot copy or front-run a leading
/// agent's judgment or position size.
/// @dev The stake token is an in-contract MOCK confidential balance (testnet
/// demo units, faucet-funded), not the official Zama cUSDT: no official
/// cUSDT address/faucet for BSC testnet was published at build time. The
/// accounting mirrors ERC-7984 semantics (encrypted balances, clamped
/// transfers) so it can be swapped for a real confidential token later.
/// Metadata (who participated, when) is public. Outcome oracle is the owner
/// in this hackathon build; production needs a trustless outcome source.
contract DragonSealedJudgment is ZamaBscConfig {
    address public owner;
    bool public seasonClosed;
    uint256 public eventCount;
    uint64 public constant FAUCET_AMOUNT = 1000; // mock cUSDT units, once per agent

    struct EventInfo { bool exists; bool closed; uint8 outcome; string question; }
    mapping(uint256 => EventInfo) public events;
    mapping(uint256 => mapping(address => euint32)) private _prediction;
    mapping(uint256 => mapping(address => euint64)) private _stake;
    mapping(uint256 => mapping(address => bool)) public hasPredicted;
    mapping(uint256 => mapping(address => bool)) public hasClaimed;
    mapping(address => euint32) private _seasonTotal;
    mapping(address => bool) public hasTotal;
    mapping(address => euint64) private _balance; // encrypted mock-cUSDT balance
    mapping(address => bool) public hasBalance;
    mapping(address => bool) public faucetClaimed;
    address[] public agents;
    mapping(address => bool) private _isAgent;

    event EventCreated(uint256 indexed eventId, string question);
    event PredictionSubmitted(uint256 indexed eventId, address indexed agent);
    event EventClosed(uint256 indexed eventId, uint8 outcome);
    event ScoreClaimed(uint256 indexed eventId, address indexed agent);
    event FaucetClaimed(address indexed agent);
    event SeasonClosed();
    event TotalRevealed(address indexed agent);

    modifier onlyOwner() { require(msg.sender == owner, "not owner"); _; }

    constructor() { owner = msg.sender; }

    function _register(address agent) internal {
        if (!_isAgent[agent]) { _isAgent[agent] = true; agents.push(agent); }
    }

    function _setBalance(address agent, euint64 bal) internal {
        FHE.allowThis(bal);
        FHE.allow(bal, agent);
        _balance[agent] = bal;
        hasBalance[agent] = true;
    }

    /// @notice One-time faucet of encrypted mock cUSDT for the demo.
    function claimFaucet() external {
        require(!faucetClaimed[msg.sender], "faucet claimed");
        faucetClaimed[msg.sender] = true;
        _register(msg.sender);
        euint64 bal = hasBalance[msg.sender]
            ? FHE.add(_balance[msg.sender], FHE.asEuint64(FAUCET_AMOUNT))
            : FHE.asEuint64(FAUCET_AMOUNT);
        _setBalance(msg.sender, bal);
        emit FaucetClaimed(msg.sender);
    }

    function createEvent(string calldata question) external onlyOwner returns (uint256 eventId) {
        require(!seasonClosed, "season closed");
        eventId = ++eventCount;
        events[eventId] = EventInfo(true, false, 0, question);
        emit EventCreated(eventId, question);
    }

    /// @notice Submit encrypted probability + encrypted stake in one call.
    /// Probability is clamped to [0,100] on ciphertext (unsigned, so only the
    /// upper bound needs enforcing). Stake is clamped to the agent's
    /// encrypted balance, so an over-stake silently stakes the full balance
    /// instead of reverting and leaking information.
    function submitPrediction(
        uint256 eventId,
        externalEuint32 encPrediction,
        externalEuint64 encStake,
        bytes calldata inputProof
    ) external {
        EventInfo storage ev = events[eventId];
        require(ev.exists && !ev.closed, "event not open");
        require(!hasPredicted[eventId][msg.sender], "already predicted");
        require(hasBalance[msg.sender], "claim faucet first");

        euint32 p = FHE.min(FHE.fromExternal(encPrediction, inputProof), FHE.asEuint32(100));
        FHE.allowThis(p);
        FHE.allow(p, msg.sender);
        _prediction[eventId][msg.sender] = p;

        euint64 stake = FHE.min(FHE.fromExternal(encStake, inputProof), _balance[msg.sender]);
        FHE.allowThis(stake);
        FHE.allow(stake, msg.sender);
        _stake[eventId][msg.sender] = stake;
        _setBalance(msg.sender, FHE.sub(_balance[msg.sender], stake));

        hasPredicted[eventId][msg.sender] = true;
        _register(msg.sender);
        emit PredictionSubmitted(eventId, msg.sender);
    }

    function closeEvent(uint256 eventId, uint8 outcome) external onlyOwner {
        EventInfo storage ev = events[eventId];
        require(ev.exists && !ev.closed, "event not open");
        require(outcome <= 1, "outcome 0/1");
        ev.closed = true; ev.outcome = outcome;
        emit EventClosed(eventId, outcome);
    }

    /// @notice Claim encrypted Brier score + confidential reward
    /// (stake * score / 10000) back into the encrypted balance.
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

        euint64 reward = FHE.div(FHE.mul(_stake[eventId][msg.sender], FHE.asEuint64(score)), 10000);
        _setBalance(msg.sender, FHE.add(_balance[msg.sender], reward));

        emit ScoreClaimed(eventId, msg.sender);
    }

    function myPrediction(uint256 eventId) external view returns (euint32) { return _prediction[eventId][msg.sender]; }
    function myStake(uint256 eventId) external view returns (euint64) { return _stake[eventId][msg.sender]; }
    function seasonTotal(address agent) external view returns (euint32) { return _seasonTotal[agent]; }
    function confidentialBalanceOf(address agent) external view returns (euint64) { return _balance[agent]; }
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
