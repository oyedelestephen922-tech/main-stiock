// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @dev Uniswap v4 pool key, as used by Montra (montramarkets.xyz) on Elysium.
///      Montra pools use fee = 0x800000 (dynamic) and tickSpacing = 200.
struct PoolKey {
    address currency0; // lower address; native HYPE is address(0)
    address currency1;
    uint24 fee;
    int24 tickSpacing;
    address hooks;
}

/// @dev Subset of Montra's LaunchRouter (see montramarkets.xyz/docs/abis/LaunchRouter.json).
interface IMontraRouter {
    struct ExactIn {
        PoolKey key;
        bool zeroForOne;
        uint128 amountIn;
        uint128 minAmountOut;
        address recipient;
        uint256 deadline;
    }

    function swapExactIn(ExactIn calldata s) external payable returns (uint256 amountOut);
}

/// @dev Subset of Montra's LaunchHook (see montramarkets.xyz/docs/abis/LaunchHook.json).
interface IMontraHook {
    function claim(bytes32 poolId, address to) external returns (uint256 amount);
    function updateRecipient(bytes32 poolId, address newRecipient) external;
    function recipientOf(bytes32 poolId) external view returns (address);
    function pendingCreator(bytes32 poolId) external view returns (uint256);
}
