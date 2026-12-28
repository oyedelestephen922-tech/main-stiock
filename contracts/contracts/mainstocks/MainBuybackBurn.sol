// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @dev Uniswap V3 SwapRouter02 (Ink: 0x177778F19E89dD1012BdBe603F144088A95C4B53).
interface ISwapRouter02 {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }

    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256 amountOut);
}

/// @dev Uniswap V2 Router02 (Ink: 0xB3FB126ACDd5AdCA2f50Ac644a7a2303745f18b4).
interface IUniswapV2Router02 {
    function swapExactETHForTokensSupportingFeeOnTransferTokens(
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external payable;
}

/**
 * @title MainBuybackBurn
 * @notice MainStocks buyback-and-burn for $MAIN on Ink.
 *
 *         Send ETH to this contract (platform revenue, launchpad creator fees, treasury top-ups).
 *         The owner or a keeper spends it buying $MAIN on Uniswap (V3 or V2 pool, fixed at deploy),
 *         and every token bought goes straight to the dead address.
 *
 *         The route (router, pool fee, WETH, $MAIN) can't be changed after deployment, ETH can only
 *         leave through a buyback, and every buy needs a caller-supplied minimum output.
 */
contract MainBuybackBurn is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum Route {
        UniswapV3,
        UniswapV2
    }

    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;

    IERC20 public immutable main;
    address public immutable weth;
    Route public immutable route;
    address public immutable router;
    /// @notice Uniswap V3 pool fee tier (e.g. 3000 = 0.3%, 10000 = 1%). 0 for V2.
    uint24 public immutable v3Fee;

    mapping(address => bool) public isKeeper;

    uint256 public totalEthSpent;
    uint256 public totalBurned;
    uint256 public buybackCount;

    event KeeperSet(address indexed keeper, bool allowed);
    event Funded(address indexed from, uint256 amount);
    event BuybackAndBurn(address indexed caller, uint256 ethSpent, uint256 mainBurned);
    event HeldMainBurned(uint256 amount);
    event TokenRescued(address indexed token, address indexed to, uint256 amount);

    error ZeroAddress();
    error SameToken();
    error BadFee();
    error NotKeeper();
    error NothingToSpend();
    error MinOutRequired();
    error Expired();
    error InsufficientBurn(uint256 burned, uint256 minOut);
    error ProtectedToken();

    modifier onlyKeeperOrOwner() {
        if (msg.sender != owner() && !isKeeper[msg.sender]) revert NotKeeper();
        _;
    }

    constructor(address main_, address weth_, Route route_, address router_, uint24 v3Fee_, address owner_)
        Ownable(owner_)
    {
        if (main_ == address(0) || weth_ == address(0) || router_ == address(0) || owner_ == address(0)) {
            revert ZeroAddress();
        }
        if (main_ == weth_) revert SameToken();
        if (route_ == Route.UniswapV3 ? v3Fee_ == 0 : v3Fee_ != 0) revert BadFee();

        main = IERC20(main_);
        weth = weth_;
        route = route_;
        router = router_;
        v3Fee = v3Fee_;
    }

    // ───────────────────────────── actions ─────────────────────────────

    /**
     * @notice Spends `amountIn` ETH (0 = everything held) buying $MAIN, delivered to the dead address.
     * @param minOut   Minimum $MAIN that must reach the dead address (required, > 0)
     * @param deadline Unix time after which the buy reverts
     */
    function buyback(uint256 amountIn, uint256 minOut, uint256 deadline)
        external
        onlyKeeperOrOwner
        nonReentrant
        returns (uint256 burned)
    {
        if (block.timestamp > deadline) revert Expired();
        if (minOut == 0) revert MinOutRequired();
        if (amountIn == 0) amountIn = address(this).balance;
        if (amountIn == 0 || amountIn > address(this).balance) revert NothingToSpend();

        uint256 before = main.balanceOf(DEAD);

        if (route == Route.UniswapV3) {
            ISwapRouter02(router).exactInputSingle{value: amountIn}(
                ISwapRouter02.ExactInputSingleParams({
                    tokenIn: weth,
                    tokenOut: address(main),
                    fee: v3Fee,
                    recipient: DEAD,
                    amountIn: amountIn,
                    amountOutMinimum: minOut,
                    sqrtPriceLimitX96: 0
                })
            );
        } else {
            address[] memory path = new address[](2);
            path[0] = weth;
            path[1] = address(main);
            IUniswapV2Router02(router).swapExactETHForTokensSupportingFeeOnTransferTokens{value: amountIn}(
                minOut, path, DEAD, deadline
            );
        }

        burned = main.balanceOf(DEAD) - before;
        if (burned < minOut) revert InsufficientBurn(burned, minOut);

        totalEthSpent += amountIn;
        totalBurned += burned;
        buybackCount += 1;
        emit BuybackAndBurn(msg.sender, amountIn, burned);
    }

    /// @notice Burns any $MAIN sent to this contract. Anyone can call.
    function burnHeldMain() external nonReentrant {
        uint256 bal = main.balanceOf(address(this));
        if (bal == 0) return;
        main.safeTransfer(DEAD, bal);
        totalBurned += bal;
        emit HeldMainBurned(bal);
    }

    // ───────────────────────────── admin ─────────────────────────────

    function setKeeper(address keeper, bool allowed) external onlyOwner {
        if (keeper == address(0)) revert ZeroAddress();
        isKeeper[keeper] = allowed;
        emit KeeperSet(keeper, allowed);
    }

    /// @notice Recovers ERC-20s sent here by mistake. Never $MAIN; ETH has no exit but a buyback.
    function rescueToken(address token, address to, uint256 amount) external onlyOwner {
        if (token == address(main)) revert ProtectedToken();
        if (token == address(0) || to == address(0)) revert ZeroAddress();
        IERC20(token).safeTransfer(to, amount);
        emit TokenRescued(token, to, amount);
    }

    receive() external payable {
        emit Funded(msg.sender, msg.value);
    }
}
