// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {PoolKey, IMontraRouter, IMontraHook} from "./MontraInterfaces.sol";

/**
 * @title MainBuybackBurn
 * @notice Buys $MAIN on its Montra pool with the quote asset it holds (native HYPE by default)
 *         and sends every token bought straight to the dead address.
 *
 *         Funding: make this contract the recipient of the $MAIN pool's creator fees on Montra
 *         (LaunchHook.updateRecipient), and/or send HYPE to it directly. Anyone can pull the
 *         accrued creator fees in with {claimFees}. Buys are run by the owner or a keeper,
 *         always with a caller-supplied minimum output so they can't be sandwiched freely.
 *
 *         Nothing bought can leave except to the dead address. The quote asset can only be
 *         spent on buybacks. The owner's only exit is handing the fee stream to a new address.
 */
contract MainBuybackBurn is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;

    IERC20 public immutable main;
    /// @notice Quote asset of the $MAIN pool. address(0) = native HYPE.
    address public immutable quote;
    IMontraRouter public immutable router;
    IMontraHook public immutable hook;
    bytes32 public immutable poolId;
    /// @notice Swap direction for quote -> $MAIN.
    bool public immutable buyZeroForOne;

    address private immutable _currency0;
    address private immutable _currency1;
    uint24 private immutable _fee;
    int24 private immutable _tickSpacing;

    mapping(address => bool) public isKeeper;

    uint256 public totalQuoteSpent;
    uint256 public totalBurned;
    uint256 public totalFeesClaimed;
    uint256 public buybackCount;

    event KeeperSet(address indexed keeper, bool allowed);
    event FeesClaimed(address indexed caller, uint256 amount);
    event BuybackAndBurn(address indexed caller, uint256 quoteSpent, uint256 mainBurned);
    event HeldMainBurned(uint256 amount);
    event FeeStreamHandedOff(address indexed newRecipient);
    event TokenRescued(address indexed token, address indexed to, uint256 amount);

    error ZeroAddress();
    error SameToken();
    error NotKeeper();
    error NothingToSpend();
    error AmountTooLarge();
    error MinOutRequired();
    error InsufficientBurn(uint256 burned, uint256 minOut);
    error ProtectedToken();
    error Expired();

    modifier onlyKeeperOrOwner() {
        if (msg.sender != owner() && !isKeeper[msg.sender]) revert NotKeeper();
        _;
    }

    /**
     * @param main_        $MAIN token address (from Montra after launch)
     * @param quote_       Pool quote asset; address(0) for native HYPE
     * @param router_      Montra LaunchRouter
     * @param hook_        Montra LaunchHook (the pool's hooks address)
     * @param fee_         Pool key fee (Montra: 0x800000)
     * @param tickSpacing_ Pool key tick spacing (Montra: 200)
     * @param owner_       Owner (use a multisig if you can)
     */
    constructor(
        address main_,
        address quote_,
        address router_,
        address hook_,
        uint24 fee_,
        int24 tickSpacing_,
        address owner_
    ) Ownable(owner_) {
        if (main_ == address(0) || router_ == address(0) || hook_ == address(0) || owner_ == address(0)) {
            revert ZeroAddress();
        }
        if (main_ == quote_) revert SameToken();

        main = IERC20(main_);
        quote = quote_;
        router = IMontraRouter(router_);
        hook = IMontraHook(hook_);

        (address c0, address c1) = quote_ < main_ ? (quote_, main_) : (main_, quote_);
        _currency0 = c0;
        _currency1 = c1;
        _fee = fee_;
        _tickSpacing = tickSpacing_;
        buyZeroForOne = (quote_ == c0);
        poolId = keccak256(abi.encode(c0, c1, fee_, tickSpacing_, hook_));
    }

    // ───────────────────────────── views ─────────────────────────────

    function poolKey() public view returns (PoolKey memory) {
        return PoolKey(_currency0, _currency1, _fee, _tickSpacing, address(hook));
    }

    function quoteBalance() public view returns (uint256) {
        return quote == address(0) ? address(this).balance : IERC20(quote).balanceOf(address(this));
    }

    /// @notice Creator fees waiting in the Montra hook (0 if the view reverts).
    function pendingFees() external view returns (uint256) {
        try hook.pendingCreator(poolId) returns (uint256 v) {
            return v;
        } catch {
            return 0;
        }
    }

    /// @notice True when this contract currently receives the pool's creator fees.
    function isFeeRecipient() external view returns (bool) {
        try hook.recipientOf(poolId) returns (address r) {
            return r == address(this);
        } catch {
            return false;
        }
    }

    // ─────────────────────────── actions ───────────────────────────

    /// @notice Pulls accrued creator fees from the Montra hook into this contract. Anyone can call.
    function claimFees() public nonReentrant returns (uint256 amount) {
        amount = hook.claim(poolId, address(this));
        totalFeesClaimed += amount;
        emit FeesClaimed(msg.sender, amount);
    }

    /**
     * @notice Spends `amountIn` of the quote asset (0 = everything held) buying $MAIN,
     *         delivered straight to the dead address.
     * @param minOut   Minimum $MAIN that must reach the dead address (required, > 0)
     * @param deadline Unix time after which the swap reverts
     */
    function buyback(uint256 amountIn, uint256 minOut, uint256 deadline)
        public
        onlyKeeperOrOwner
        nonReentrant
        returns (uint256 burned)
    {
        burned = _buyback(amountIn, minOut, deadline);
    }

    /// @notice Claims fees from the hook, then spends the whole balance on a buyback.
    function claimAndBuyback(uint256 minOut, uint256 deadline)
        external
        onlyKeeperOrOwner
        nonReentrant
        returns (uint256 burned)
    {
        uint256 claimed = hook.claim(poolId, address(this));
        totalFeesClaimed += claimed;
        emit FeesClaimed(msg.sender, claimed);
        burned = _buyback(0, minOut, deadline);
    }

    /// @notice Burns any $MAIN that was sent to this contract. Anyone can call.
    function burnHeldMain() external nonReentrant {
        uint256 bal = main.balanceOf(address(this));
        if (bal == 0) return;
        main.safeTransfer(DEAD, bal);
        totalBurned += bal;
        emit HeldMainBurned(bal);
    }

    function _buyback(uint256 amountIn, uint256 minOut, uint256 deadline) internal returns (uint256 burned) {
        if (block.timestamp > deadline) revert Expired();
        if (minOut == 0) revert MinOutRequired();
        if (amountIn == 0) amountIn = quoteBalance();
        if (amountIn == 0) revert NothingToSpend();
        if (amountIn > type(uint128).max || minOut > type(uint128).max) revert AmountTooLarge();

        IMontraRouter.ExactIn memory s = IMontraRouter.ExactIn({
            key: poolKey(),
            zeroForOne: buyZeroForOne,
            amountIn: uint128(amountIn),
            minAmountOut: uint128(minOut),
            recipient: DEAD,
            deadline: deadline
        });

        uint256 before = main.balanceOf(DEAD);
        if (quote == address(0)) {
            router.swapExactIn{value: amountIn}(s);
        } else {
            IERC20(quote).forceApprove(address(router), amountIn);
            router.swapExactIn(s);
            IERC20(quote).forceApprove(address(router), 0);
        }
        burned = main.balanceOf(DEAD) - before;
        if (burned < minOut) revert InsufficientBurn(burned, minOut);

        totalQuoteSpent += amountIn;
        totalBurned += burned;
        buybackCount += 1;
        emit BuybackAndBurn(msg.sender, amountIn, burned);
    }

    // ──────────────────────────── admin ────────────────────────────

    function setKeeper(address keeper, bool allowed) external onlyOwner {
        if (keeper == address(0)) revert ZeroAddress();
        isKeeper[keeper] = allowed;
        emit KeeperSet(keeper, allowed);
    }

    /// @notice Hands the pool's creator-fee stream to another address (e.g. a newer buyback contract).
    ///         Fees already claimed into this contract stay here and can only be used for buybacks.
    function handFeeStreamTo(address newRecipient) external onlyOwner {
        if (newRecipient == address(0)) revert ZeroAddress();
        hook.updateRecipient(poolId, newRecipient);
        emit FeeStreamHandedOff(newRecipient);
    }

    /// @notice Recovers tokens sent here by mistake. Never $MAIN or the quote asset.
    function rescueToken(address token, address to, uint256 amount) external onlyOwner {
        if (token == address(main) || token == quote || token == address(0)) revert ProtectedToken();
        if (to == address(0)) revert ZeroAddress();
        IERC20(token).safeTransfer(to, amount);
        emit TokenRescued(token, to, amount);
    }

    receive() external payable {}
}
