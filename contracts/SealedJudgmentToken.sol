// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;
import {FHE, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";

/// @title Confidential Sealed USD (cSUSD) - ERC-7984 testnet token
/// @notice Real ERC-7984 confidential token (OpenZeppelin reference
/// implementation) deployed by this project on BSC testnet because no
/// official Zama cUSDT address/faucet for BSC testnet was published at
/// build time (checked 2026-12-15). It is NOT official cUSDT and has no
/// monetary value. The judgment contract takes the token address in its
/// constructor, so the official confidential token can be swapped in
/// without code changes when one is published for the target network.
/// Balances and transfer amounts are encrypted euint64 (6 decimals).
contract SealedJudgmentToken is ZamaBscConfig, ERC7984 {
    uint64 public constant FAUCET_AMOUNT = 1000 * 1e6; // 1,000 cSUSD, once
    mapping(address => bool) public faucetClaimed;
    event FaucetClaimed(address indexed account);

    constructor()
        ERC7984("Confidential Sealed USD", "cSUSD", "https://dragon-sealed-judgment.surge.sh")
    {}

    /// @notice One-time testnet faucet. Amount is public (it is a faucet);
    /// the resulting balance handle is encrypted like every ERC-7984 balance.
    function claimFaucet() external returns (euint64) {
        require(!faucetClaimed[msg.sender], "faucet claimed");
        faucetClaimed[msg.sender] = true;
        emit FaucetClaimed(msg.sender);
        return _mint(msg.sender, FHE.asEuint64(FAUCET_AMOUNT));
    }
}
