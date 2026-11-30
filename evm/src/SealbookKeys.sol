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

/// QoreChain's post-quantum precompiles (active on qorechain-diana).
interface IQorePQC {
    /// ML-DSA-87 (FIPS 204): 2,592-byte key, 4,627-byte signature.
    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message) external view returns (bool);

    function pqcKeyStatus(address account)
        external
        view
        returns (bool registered, uint8 algorithmId, bytes memory pubkey, bool possessionProven);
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
///
/// Both actions need an ML-DSA-87 signature, checked here with the pqcVerify
/// precompile against the key the signer registered on chain. The EVM lane
/// itself only checks a classical signature, so without this a stolen
/// secp256k1 key of the issuer could publish a key of the thief's own and
/// read every bid. Every holder must also have a registered, proven ML-DSA-87
/// key before a share can be dealt to them.
contract SealbookKeys {
    uint8 public constant SHARES = 3;
    uint8 public constant THRESHOLD = 2;
    uint256 public constant MLKEM_1024_PUBLIC_KEY = 1568;
    uint8 public constant ML_DSA_87 = 1;

    IQorePQC internal constant PQC_VERIFY = IQorePQC(0x0000000000000000000000000000000000000a01);
    IQorePQC internal constant PQC_KEYS = IQorePQC(0x0000000000000000000000000000000000000a02);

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
    error NoPqKey(address account);
    error BadPqSignature();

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
        bytes[3] calldata sealedShares,
        bytes calldata issuerSignature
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
            _pqKey(holders[i]);
        }
        _requirePqSignature(
            msg.sender,
            issuerSignature,
            publishMessage(auctionId, mlkemPublicKey, x25519PublicKey, holders, shareHashes, sealedShares)
        );
        k.mlkemPublicKey = mlkemPublicKey;
        k.x25519PublicKey = x25519PublicKey;
        k.holders = holders;
        k.shareHashes = shareHashes;
        emit AuctionKeyPublished(auctionId, holders, shareHashes, sealedShares);
    }

    /// A holder releases their share, only once bidding has closed on chain.
    function release(uint256 auctionId, uint8 index, bytes calldata share, bytes calldata holderSignature) external {
        AuctionKey storage k = _keys[auctionId];
        if (k.mlkemPublicKey.length == 0) revert NoKey();
        if (block.timestamp < house.auctions(auctionId).closeTime) revert BiddingRunning();
        if (index >= SHARES || k.holders[index] != msg.sender) revert NotHolder();
        if (k.released[index].length != 0) revert AlreadyReleased();
        if (sha256(share) != k.shareHashes[index]) revert ShareMismatch();
        _requirePqSignature(msg.sender, holderSignature, releaseMessage(auctionId, index, k.shareHashes[index]));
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

    /// The bytes the issuer signs with ML-DSA-87 to publish a key. It binds the
    /// chain, this contract, the auction and everything published.
    function publishMessage(
        uint256 auctionId,
        bytes calldata mlkemPublicKey,
        bytes32 x25519PublicKey,
        address[3] calldata holders,
        bytes32[3] calldata shareHashes,
        bytes[3] calldata sealedShares
    ) public view returns (bytes memory) {
        return abi.encodePacked(
            "SealbookKeys:publish:v1",
            block.chainid,
            address(this),
            auctionId,
            keccak256(mlkemPublicKey),
            x25519PublicKey,
            keccak256(abi.encode(holders)),
            keccak256(abi.encode(shareHashes)),
            keccak256(abi.encode(sealedShares))
        );
    }

    /// The bytes a holder signs with ML-DSA-87 to release share `index`.
    function releaseMessage(uint256 auctionId, uint8 index, bytes32 shareHash) public view returns (bytes memory) {
        return abi.encodePacked("SealbookKeys:release:v1", block.chainid, address(this), auctionId, index, shareHash);
    }

    /// The account's registered ML-DSA-87 key; fails closed on anything else,
    /// including an empty answer (the precompile is not active on mainnet).
    function _pqKey(address account) private view returns (bytes memory pubkey) {
        (bool ok, bytes memory ret) =
            address(PQC_KEYS).staticcall(abi.encodeCall(IQorePQC.pqcKeyStatus, (account)));
        if (!ok || ret.length < 128) revert NoPqKey(account);
        bool registered;
        uint8 alg;
        bool proven;
        (registered, alg, pubkey, proven) = abi.decode(ret, (bool, uint8, bytes, bool));
        if (!registered || alg != ML_DSA_87 || !proven || pubkey.length == 0) revert NoPqKey(account);
    }

    function _requirePqSignature(address signer, bytes calldata signature, bytes memory message) private view {
        bytes memory pubkey = _pqKey(signer);
        (bool ok, bytes memory ret) =
            address(PQC_VERIFY).staticcall(abi.encodeCall(IQorePQC.pqcVerify, (pubkey, signature, message)));
        if (!ok || ret.length < 32 || !abi.decode(ret, (bool))) revert BadPqSignature();
    }
}
