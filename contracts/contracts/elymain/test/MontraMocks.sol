// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PoolKey, IMontraRouter} from "../MontraInterfaces.sol";

/// @dev Test-only stand-in for Montra's LaunchRouter: pays `rate` tokens per 1e18 native in.
contract MockMontraRouter {
    IERC20 public immutable token;
    uint256 public rate;
    PoolKey public lastKey;
    bool public lastZeroForOne;

    constructor(address token_, uint256 rate_) {
        token = IERC20(token_);
        rate = rate_;
    }

    function setRate(uint256 r) external {
        rate = r;
    }

    function quoteExactIn(PoolKey calldata, bool, uint128 amountIn) external view returns (uint256) {
        return (uint256(amountIn) * rate) / 1e18;
    }

    function swapExactIn(IMontraRouter.ExactIn calldata s) external payable returns (uint256 out) {
        require(block.timestamp <= s.deadline, "deadline");
        require(msg.value == s.amountIn, "value");
        lastKey = s.key;
        lastZeroForOne = s.zeroForOne;
        out = (uint256(s.amountIn) * rate) / 1e18;
        require(out >= s.minAmountOut, "slippage");
        token.transfer(s.recipient, out);
    }
}

/// @dev Test-only stand-in for Montra's LaunchHook creator-fee accounting.
contract MockMontraHook {
    mapping(bytes32 => address) public recipientOf;
    mapping(bytes32 => uint256) public pendingCreator;

    function setRecipient(bytes32 id, address r) external {
        recipientOf[id] = r;
    }

    function accrue(bytes32 id) external payable {
        pendingCreator[id] += msg.value;
    }

    function claim(bytes32 id, address to) external returns (uint256 amount) {
        require(msg.sender == recipientOf[id], "not recipient");
        amount = pendingCreator[id];
        pendingCreator[id] = 0;
        (bool ok, ) = to.call{value: amount}("");
        require(ok, "send");
    }

    function updateRecipient(bytes32 id, address r) external {
        require(msg.sender == recipientOf[id], "not recipient");
        recipientOf[id] = r;
    }
}
