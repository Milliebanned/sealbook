// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IHolderEligibility} from "@qorechain/asset-kit/interfaces/IHolderEligibility.sol";

/// @title QBond
/// @notice A tokenized bond: one token is one bond (no decimals). Who may
/// hold it is decided by the QoreChain Asset Kit's QoreChainHybridHolderGuard:
/// only accounts with a registered ML-DSA-87 key and a proof of possession,
/// checked live through the pqcKeyStatus precompile and failing closed.
/// Contracts that must hold bonds (the auction house) are exempted in the
/// guard by its owner, the issuer, with a recorded reason.
contract QBond {
    string public name;
    string public symbol;
    uint8 public constant decimals = 0;
    uint256 public totalSupply;

    /// Face value per bond and maturity, for display (in uqor and unix time).
    uint256 public immutable faceValue;
    uint64 public immutable maturity;
    address public immutable issuer;
    IHolderEligibility public immutable guard;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    error NoPostQuantumKey(address holder);
    error InsufficientBalance();
    error InsufficientAllowance();

    constructor(string memory name_, string memory symbol_, uint256 supply, uint256 faceValue_, uint64 maturity_, IHolderEligibility guard_) {
        name = name_;
        symbol = symbol_;
        faceValue = faceValue_;
        maturity = maturity_;
        issuer = msg.sender;
        guard = guard_;
        _requireHolder(msg.sender);
        totalSupply = supply;
        balanceOf[msg.sender] = supply;
        emit Transfer(address(0), msg.sender, supply);
    }

    function transfer(address to, uint256 value) external returns (bool) {
        _transfer(msg.sender, to, value);
        return true;
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        if (allowed != type(uint256).max) {
            if (allowed < value) revert InsufficientAllowance();
            allowance[from][msg.sender] = allowed - value;
        }
        _transfer(from, to, value);
        return true;
    }

    /// Whether `account` may hold bonds, as the Asset Kit guard decides.
    function canHold(address account) public view returns (bool) {
        return guard.isEligible(account);
    }

    function _transfer(address from, address to, uint256 value) private {
        _requireHolder(to);
        uint256 bal = balanceOf[from];
        if (bal < value) revert InsufficientBalance();
        unchecked {
            balanceOf[from] = bal - value;
        }
        balanceOf[to] += value;
        emit Transfer(from, to, value);
    }

    function _requireHolder(address account) private view {
        if (!canHold(account)) revert NoPostQuantumKey(account);
    }
}
