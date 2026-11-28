// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface ISealbookHouse {
    struct Auction {
        address issuer;
        address bond;
        uint128 supply;
        uint128 minPrice;
        uint64 closeTime;
        uint64 deadline;
        uint8 status;
        uint128 clearingPrice;
        uint128 sold;
        string issuerPayout;
    }

    function auctions(uint256 id) external view returns (Auction memory);
}

/// @title SealbookKeys
/// @notice The key bids are sealed to, and the rule for opening it.
///
/// For each auction the issuer publishes a fresh ML-KEM-1024 + X25519 public
/// key. Its 32-byte seed was split 2-of-3 (Shamir) and each share sealed to a
/// key holder's registered ML-KEM-1024 key; the seed itself is discarded.
/// This contract keeps the public key, the SHA-256 of every share and the
/// sealed shares (in an event).
///
/// A share can only be released after the chain's clock passes the close of
/// bidding, and only if it hashes to its commitment. Once two shares are
/// out, anyone can rebuild the key, open every bid and settle: nobody, the
/// issuer included, can read a bid while bidding is open, unless two of the
/// three holders collude.
contract SealbookKeys {
    uint8 public constant SHARES = 3;
    uint8 public constant THRESHOLD = 2;
    uint256 public constant MLKEM_1024_PUBLIC_KEY = 1568;

    ISealbookHouse public immutable house;

    struct AuctionKey {
        bytes mlkemPublicKey;
        bytes32 x25519PublicKey;
        address[3] holders;
        bytes32[3] shareHashes;
        bytes[3] released;
        uint8 releasedCount;
    }

    mapping(uint256 => AuctionKey) private _keys;

    event AuctionKeyPublished(uint256 indexed auctionId, address[3] holders, bytes32[3] shareHashes, bytes[3] sealedShares);
    event ShareReleased(uint256 indexed auctionId, uint8 indexed index, address indexed holder, bytes share);

    error NotIssuer();
    error AlreadyPublished();
    error AuctionNotOpen();
    error BiddingClosed();
    error BadKey();
    error NoKey();
    error BiddingRunning();
    error NotHolder();
    error AlreadyReleased();
    error ShareMismatch();

    constructor(ISealbookHouse house_) {
        house = house_;
    }

    /// The issuer publishes the auction's sealing key once, before close.
    function publish(
        uint256 auctionId,
        bytes calldata mlkemPublicKey,
        bytes32 x25519PublicKey,
        address[3] calldata holders,
        bytes32[3] calldata shareHashes,
        bytes[3] calldata sealedShares
    ) external {
        ISealbookHouse.Auction memory a = house.auctions(auctionId);
        if (a.issuer != msg.sender) revert NotIssuer();
        if (a.status != 1) revert AuctionNotOpen();
        if (block.timestamp >= a.closeTime) revert BiddingClosed();
        AuctionKey storage k = _keys[auctionId];
        if (k.mlkemPublicKey.length != 0) revert AlreadyPublished();
        if (mlkemPublicKey.length != MLKEM_1024_PUBLIC_KEY || x25519PublicKey == bytes32(0)) revert BadKey();
        for (uint256 i; i < SHARES; ++i) {
            if (holders[i] == address(0) || shareHashes[i] == bytes32(0) || sealedShares[i].length == 0) revert BadKey();
            for (uint256 j; j < i; ++j) {
                if (holders[i] == holders[j]) revert BadKey();
            }
        }
        k.mlkemPublicKey = mlkemPublicKey;
        k.x25519PublicKey = x25519PublicKey;
        k.holders = holders;
        k.shareHashes = shareHashes;
        emit AuctionKeyPublished(auctionId, holders, shareHashes, sealedShares);
    }

    /// A holder releases their share, only once bidding has closed on chain.
    function release(uint256 auctionId, uint8 index, bytes calldata share) external {
        AuctionKey storage k = _keys[auctionId];
        if (k.mlkemPublicKey.length == 0) revert NoKey();
        if (block.timestamp < house.auctions(auctionId).closeTime) revert BiddingRunning();
        if (index >= SHARES || k.holders[index] != msg.sender) revert NotHolder();
        if (k.released[index].length != 0) revert AlreadyReleased();
        if (sha256(share) != k.shareHashes[index]) revert ShareMismatch();
        k.released[index] = share;
        k.releasedCount += 1;
        emit ShareReleased(auctionId, index, msg.sender, share);
    }

    function keyOf(uint256 auctionId)
        external
        view
        returns (
            bytes memory mlkemPublicKey,
            bytes32 x25519PublicKey,
            address[3] memory holders,
            bytes32[3] memory shareHashes,
            bytes[3] memory released,
            uint8 releasedCount
        )
    {
        AuctionKey storage k = _keys[auctionId];
        return (k.mlkemPublicKey, k.x25519PublicKey, k.holders, k.shareHashes, k.released, k.releasedCount);
    }

    /// True once enough shares are out for anyone to open the bids.
    function openable(uint256 auctionId) external view returns (bool) {
        return _keys[auctionId].releasedCount >= THRESHOLD;
    }
}
