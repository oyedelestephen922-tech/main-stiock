// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ISwapRouter02} from "../MainBuybackBurn.sol";

/// @dev Test-only stand-ins for Uniswap's SwapRouter02 / V2 Router02 / QuoterV2 / factories.
///      Pays `rate` tokens per 1e18 wei in.
contract MockSwapRouter02 {
    IERC20 public immutable token;
    address public immutable weth;
    uint256 public rate;
    uint24 public lastFee;

    constructor(address token_, address weth_, uint256 rate_) {
        token = IERC20(token_);
        weth = weth_;
        rate = rate_;
    }

    function exactInputSingle(ISwapRouter02.ExactInputSingleParams calldata p) external payable returns (uint256 out) {
        require(p.tokenIn == weth && p.tokenOut == address(token), "path");
        if (msg.value == 0) {
            // ERC-20 input (as the trade router sends it): pull tokenIn like SwapRouter02 does
            IERC20(p.tokenIn).transferFrom(msg.sender, address(this), p.amountIn);
        } else {
            require(msg.value == p.amountIn, "value");
        }
        lastFee = p.fee;
        out = (p.amountIn * rate) / 1e18;
        require(out >= p.amountOutMinimum, "Too little received");
        token.transfer(p.recipient, out);
    }
}

contract MockV2Router {
    IERC20 public immutable token;
    address public immutable weth;
    uint256 public rate;

    constructor(address token_, address weth_, uint256 rate_) {
        token = IERC20(token_);
        weth = weth_;
        rate = rate_;
    }

    function getAmountsOut(uint256 amountIn, address[] calldata path) external view returns (uint256[] memory a) {
        require(path.length == 2 && path[0] == weth && path[1] == address(token), "path");
        a = new uint256[](2);
        a[0] = amountIn;
        a[1] = (amountIn * rate) / 1e18;
    }

    function swapExactETHForTokensSupportingFeeOnTransferTokens(
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external payable {
        require(block.timestamp <= deadline, "EXPIRED");
        require(path.length == 2 && path[0] == weth && path[1] == address(token), "path");
        uint256 out = (msg.value * rate) / 1e18;
        require(out >= amountOutMin, "INSUFFICIENT_OUTPUT_AMOUNT");
        token.transfer(to, out);
    }
}

contract MockQuoterV2 {
    uint256 public rate;

    constructor(uint256 rate_) {
        rate = rate_;
    }

    struct QuoteExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint256 amountIn;
        uint24 fee;
        uint160 sqrtPriceLimitX96;
    }

    function quoteExactInputSingle(QuoteExactInputSingleParams memory p)
        external
        view
        returns (uint256 amountOut, uint160, uint32, uint256)
    {
        amountOut = (p.amountIn * rate) / 1e18;
        return (amountOut, 0, 0, 0);
    }
}

contract MockFactory {
    mapping(bytes32 => address) internal pools;

    function set(address a, address b, uint24 fee, address pool) external {
        pools[keccak256(abi.encode(a, b, fee))] = pool;
        pools[keccak256(abi.encode(b, a, fee))] = pool;
    }

    function getPool(address a, address b, uint24 fee) external view returns (address) {
        return pools[keccak256(abi.encode(a, b, fee))];
    }

    function getPair(address a, address b) external view returns (address) {
        return pools[keccak256(abi.encode(a, b, uint24(0)))];
    }
}
