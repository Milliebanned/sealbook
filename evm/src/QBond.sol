// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PqcKeys} from "./PqcKeys.sol";

/// @title QBond
/// @notice A tokenized bond: one token is one bond (no decimals). It can only
/// be held by accounts with a post-quantum key registered on QoreChain, so no
/// bond ever sits in an account that a classical key alone controls.
/// Contracts that must hold bonds (the auction house) are listed at deploy.
contract QBond {
    string public name;
    string public symbol;
    uint8 public constant decimals = 0;
    uint256 public totalSupply;

    /// Face value per bond and maturity, for display (in uqor and unix time).
    uint256 public immutable faceValue;
    uint64 public immutable maturity;
    address public immutable issuer;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    /// Contracts allowed to hold bonds without a post-quantum key.
    mapping(address => bool) public custodian;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    error NoPostQuantumKey(address holder);
    error InsufficientBalance();
    error InsufficientAllowance();

    constructor(
        string memory name_,
        string memory symbol_,
        uint256 supply,
        uint256 faceValue_,
        uint64 maturity_,
        address[] memory custodians
    ) {
        name = name_;
        symbol = symbol_;
        faceValue = faceValue_;
        maturity = maturity_;
        issuer = msg.sender;
        for (uint256 i; i < custodians.length; ++i) {
            custodian[custodians[i]] = true;
        }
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

    /// Whether `account` may hold bonds.
    function canHold(address account) public view returns (bool) {
        return custodian[account] || PqcKeys.hasKey(account);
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
