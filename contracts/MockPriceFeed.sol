// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;
/// @notice Test-only AggregatorV3 stand-in. Never deployed to testnet demo;
/// the live demo reads the real Chainlink BNB/USD feed.
contract MockPriceFeed {
    int256 public answer;
    uint256 public updatedAt;
    uint80 public roundId;
    function set(int256 answer_, uint256 updatedAt_) external {
        answer = answer_; updatedAt = updatedAt_; roundId++;
    }
    function decimals() external pure returns (uint8) { return 8; }
    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return (roundId, answer, updatedAt, updatedAt, roundId);
    }
}
