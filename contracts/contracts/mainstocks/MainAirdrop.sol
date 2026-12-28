// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";

/**
 * @title MainAirdrop
 * @notice Airdrops $MAIN to holders and users of MainStocks on Ink, in rounds.
 *
 *  - Claim rounds: the owner publishes a Merkle root of (address, amount) pairs built with
 *    OpenZeppelin merkle-tree (see scripts/mainstocks/airdrop-build.ts). Each listed address claims
 *    once per round; anyone may submit the claim for them, tokens always go to the listed address.
 *  - Direct pushes: the owner can send $MAIN from the unreserved balance to a batch of addresses.
 *
 *  Tokens promised to a round are reserved the moment it is created and can't be withdrawn
 *  until the round's claim window has ended. Rounds can't be cut short once published.
 */
contract MainAirdrop is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct Round {
        bytes32 merkleRoot;
        uint64 start;
        uint64 end;
        bool closed;
        uint256 total;
        uint256 claimed;
        string uri; // where the full list / proofs are published
    }

    IERC20 public immutable token;

    Round[] private _rounds;
    mapping(uint256 => mapping(address => bool)) public hasClaimed;

    /// @notice Tokens promised to open rounds and not yet claimed.
    uint256 public reserved;
    uint256 public totalDistributed;

    event RoundCreated(uint256 indexed roundId, bytes32 merkleRoot, uint256 total, uint64 start, uint64 end, string uri);
    event Claimed(uint256 indexed roundId, address indexed account, uint256 amount);
    event RoundClosed(uint256 indexed roundId, uint256 released);
    event Pushed(address indexed account, uint256 amount);
    event Withdrawn(address indexed to, uint256 amount);

    error ZeroAddress();
    error BadWindow();
    error InsufficientUnreserved(uint256 available, uint256 needed);
    error UnknownRound();
    error NotOpen();
    error AlreadyClaimed();
    error InvalidProof();
    error RoundExhausted();
    error StillOpen();
    error AlreadyClosed();
    error LengthMismatch();

    constructor(address token_, address owner_) Ownable(owner_) {
        if (token_ == address(0) || owner_ == address(0)) revert ZeroAddress();
        token = IERC20(token_);
    }

    // ───────────────────────────── views ─────────────────────────────

    function roundCount() external view returns (uint256) {
        return _rounds.length;
    }

    function getRound(uint256 roundId) external view returns (Round memory) {
        if (roundId >= _rounds.length) revert UnknownRound();
        return _rounds[roundId];
    }

    /// @notice $MAIN held here that isn't promised to any round.
    function unreserved() public view returns (uint256) {
        uint256 bal = token.balanceOf(address(this));
        return bal > reserved ? bal - reserved : 0;
    }

    function isOpen(uint256 roundId) public view returns (bool) {
        if (roundId >= _rounds.length) return false;
        Round storage r = _rounds[roundId];
        return !r.closed && block.timestamp >= r.start && block.timestamp <= r.end;
    }

    function verify(uint256 roundId, address account, uint256 amount, bytes32[] calldata proof)
        public
        view
        returns (bool)
    {
        if (roundId >= _rounds.length) return false;
        return MerkleProof.verifyCalldata(proof, _rounds[roundId].merkleRoot, _leaf(account, amount));
    }

    // ─────────────────────────── claiming ───────────────────────────

    function claim(uint256 roundId, address account, uint256 amount, bytes32[] calldata proof)
        public
        nonReentrant
    {
        _claim(roundId, account, amount, proof);
    }

    function claimMany(
        uint256[] calldata roundIds,
        address account,
        uint256[] calldata amounts,
        bytes32[][] calldata proofs
    ) external nonReentrant {
        if (roundIds.length != amounts.length || roundIds.length != proofs.length) revert LengthMismatch();
        for (uint256 i; i < roundIds.length; ++i) {
            _claim(roundIds[i], account, amounts[i], proofs[i]);
        }
    }

    function _claim(uint256 roundId, address account, uint256 amount, bytes32[] calldata proof) internal {
        if (roundId >= _rounds.length) revert UnknownRound();
        if (!isOpen(roundId)) revert NotOpen();
        if (hasClaimed[roundId][account]) revert AlreadyClaimed();
        Round storage r = _rounds[roundId];
        if (!MerkleProof.verifyCalldata(proof, r.merkleRoot, _leaf(account, amount))) revert InvalidProof();
        if (r.claimed + amount > r.total) revert RoundExhausted();

        hasClaimed[roundId][account] = true;
        r.claimed += amount;
        reserved -= amount;
        totalDistributed += amount;
        token.safeTransfer(account, amount);
        emit Claimed(roundId, account, amount);
    }

    /// @dev OpenZeppelin StandardMerkleTree leaf for ["address", "uint256"].
    function _leaf(address account, uint256 amount) internal pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(account, amount))));
    }

    // ──────────────────────────── admin ────────────────────────────

    /**
     * @notice Publishes a claim round. Fund the contract with at least `total` unreserved $MAIN first.
     * @param start Unix time claims open (0 = now)
     * @param end   Unix time claims close
     */
    function createRound(bytes32 merkleRoot, uint256 total, uint64 start, uint64 end, string calldata uri)
        external
        onlyOwner
        returns (uint256 roundId)
    {
        if (start == 0) start = uint64(block.timestamp);
        if (end <= start || end <= block.timestamp || merkleRoot == bytes32(0) || total == 0) revert BadWindow();
        uint256 avail = unreserved();
        if (avail < total) revert InsufficientUnreserved(avail, total);

        reserved += total;
        roundId = _rounds.length;
        _rounds.push(Round(merkleRoot, start, end, false, total, 0, uri));
        emit RoundCreated(roundId, merkleRoot, total, start, end, uri);
    }

    /// @notice After a round's window ends, releases what wasn't claimed back to the unreserved balance.
    function closeRound(uint256 roundId) external onlyOwner {
        if (roundId >= _rounds.length) revert UnknownRound();
        Round storage r = _rounds[roundId];
        if (r.closed) revert AlreadyClosed();
        if (block.timestamp <= r.end) revert StillOpen();
        r.closed = true;
        uint256 released = r.total - r.claimed;
        reserved -= released;
        emit RoundClosed(roundId, released);
    }

    /// @notice Sends $MAIN directly from the unreserved balance.
    function push(address[] calldata accounts, uint256[] calldata amounts) external onlyOwner nonReentrant {
        if (accounts.length != amounts.length) revert LengthMismatch();
        uint256 sum;
        for (uint256 i; i < amounts.length; ++i) sum += amounts[i];
        uint256 avail = unreserved();
        if (avail < sum) revert InsufficientUnreserved(avail, sum);
        for (uint256 i; i < accounts.length; ++i) {
            if (accounts[i] == address(0)) revert ZeroAddress();
            token.safeTransfer(accounts[i], amounts[i]);
            emit Pushed(accounts[i], amounts[i]);
        }
        totalDistributed += sum;
    }

    /// @notice Withdraws unreserved $MAIN (or any other token sent here by mistake).
    function withdraw(address token_, address to, uint256 amount) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        if (token_ == address(token)) {
            uint256 avail = unreserved();
            if (avail < amount) revert InsufficientUnreserved(avail, amount);
        }
        IERC20(token_).safeTransfer(to, amount);
        emit Withdrawn(to, amount);
    }
}
