// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20 {
    function transfer(address to, uint256 value) external returns (bool);
    function transferFrom(address from, address to, uint256 value) external returns (bool);
}

/// @title SealbookHouse
/// @notice The EVM half of Sealbook. It holds the bonds of each auction and
/// settles it in one transaction with the Native escrow (sealbook-escrow)
/// through the CrossVM bridge: the escrow opens the sealed bids, pays the
/// issuer, refunds the rest and replies with the winners; this contract then
/// delivers their bonds. If either side fails, neither changes.
///
/// Nobody can redirect value: bonds only go to the bidders' own accounts or
/// back to the issuer, and cash only goes to the payout address fixed when
/// the auction was created. So anyone may call finalize.
contract SealbookHouse {
    address public constant BRIDGE = 0x0000000000000000000000000000000000000901;
    uint8 public constant NATIVE = 1;
    /// First word of a settlement reply from the escrow.
    bytes32 public constant SETTLEMENT_MAGIC = "SEALBOOK-SETTLEMENT-V1";

    enum Status {
        None,
        Open,
        Settled,
        Expired
    }

    struct Auction {
        address issuer;
        address bond;
        uint128 supply;
        uint128 minPrice;
        uint64 closeTime;
        uint64 deadline;
        Status status;
        uint128 clearingPrice;
        uint128 sold;
        string issuerPayout;
    }

    /// One bid as the issuer opened it. `opened = false` means the envelope
    /// could not be read; the escrow then refunds that bid in full, unless
    /// the bidder revealed it themselves.
    struct Opening {
        uint64 bidId;
        bool opened;
        uint128 price;
        uint128 qty;
        bytes32 salt;
    }

    address public immutable deployer;
    /// The escrow's qor1 address. Set once, then fixed.
    string public nativeEscrow;
    uint256 public auctionCount;
    mapping(uint256 => Auction) private _auctions;

    event NativeEscrowBound(string escrow);
    event AuctionCreated(uint256 indexed id, address indexed issuer, address indexed bond, uint128 supply, uint128 minPrice, uint64 closeTime, uint64 deadline, string issuerPayout);
    event BondsDelivered(uint256 indexed id, address indexed winner, uint256 qty);
    event AuctionSettled(uint256 indexed id, uint128 clearingPrice, uint128 sold, uint256 winners);
    event AuctionExpired(uint256 indexed id);

    error AlreadyBound();
    error NotDeployer();
    error EscrowNotBound();
    error BadAuction();
    error BadPayoutAddress();
    error NotOpen();
    error BiddingRunning();
    error DeadlinePassed();
    error DeadlineNotReached();
    error TransferFailed();
    error BridgeCallFailed(bytes reason);
    error BridgeNotActive();
    error BadSettlementReply();

    constructor() {
        deployer = msg.sender;
    }

    /// One-time link to the Native escrow. The escrow is instantiated with
    /// this contract as its only controller, so the link cannot be changed.
    function bindNativeEscrow(string calldata escrow) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (bytes(nativeEscrow).length != 0) revert AlreadyBound();
        _checkQorAddress(bytes(escrow));
        nativeEscrow = escrow;
        emit NativeEscrowBound(escrow);
    }

    function auctions(uint256 id) external view returns (Auction memory) {
        return _auctions[id];
    }

    /// The issuer puts `supply` bonds up for a sealed-bid auction. The bonds
    /// move into this contract and the escrow opens the auction for bids,
    /// in the same transaction.
    function createAuction(
        address bond,
        uint128 supply,
        uint128 minPrice,
        uint64 closeTime,
        uint64 deadline,
        string calldata issuerPayout
    ) external returns (uint256 id) {
        if (bytes(nativeEscrow).length == 0) revert EscrowNotBound();
        if (supply == 0 || minPrice == 0 || closeTime <= block.timestamp || deadline <= closeTime) revert BadAuction();
        _checkQorAddress(bytes(issuerPayout));

        id = ++auctionCount;
        _auctions[id] = Auction({
            issuer: msg.sender,
            bond: bond,
            supply: supply,
            minPrice: minPrice,
            closeTime: closeTime,
            deadline: deadline,
            status: Status.Open,
            clearingPrice: 0,
            sold: 0,
            issuerPayout: issuerPayout
        });
        if (!IERC20(bond).transferFrom(msg.sender, address(this), supply)) revert TransferFailed();

        _callNative(
            abi.encodePacked(
                '{"open_auction":{"auction_id":', _u(id),
                ',"issuer_payout":"', issuerPayout,
                '","supply":"', _u(supply),
                '","min_price":"', _u(minPrice),
                '","close_time":', _u(closeTime),
                ',"finalize_deadline":', _u(deadline),
                "}}"
            )
        );
        emit AuctionCreated(id, msg.sender, bond, supply, minPrice, closeTime, deadline, issuerPayout);
    }

    /// Settles an auction after bidding closed: the escrow checks every
    /// opening against its sealed commitment, computes the uniform-price
    /// allocation and moves the cash; this contract delivers the bonds and
    /// returns the unsold ones to the issuer. One transaction, both lanes.
    function finalize(uint256 id, Opening[] calldata openings) external {
        Auction storage a = _auctions[id];
        if (a.status != Status.Open) revert NotOpen();
        if (block.timestamp < a.closeTime) revert BiddingRunning();
        if (block.timestamp >= a.deadline) revert DeadlinePassed();

        bytes memory reply = _callNative(_finalizeMessage(id, openings));
        (uint256 clearingPrice, uint256 sold, address[] memory winners, uint256[] memory qtys) = _decodeSettlement(reply);
        if (sold > a.supply || winners.length != qtys.length) revert BadSettlementReply();

        a.status = Status.Settled;
        a.clearingPrice = uint128(clearingPrice);
        a.sold = uint128(sold);

        uint256 delivered;
        for (uint256 i; i < winners.length; ++i) {
            delivered += qtys[i];
            if (!IERC20(a.bond).transfer(winners[i], qtys[i])) revert TransferFailed();
            emit BondsDelivered(id, winners[i], qtys[i]);
        }
        if (delivered != sold) revert BadSettlementReply();
        uint256 unsold = a.supply - sold;
        if (unsold != 0 && !IERC20(a.bond).transfer(a.issuer, unsold)) revert TransferFailed();
        emit AuctionSettled(id, uint128(clearingPrice), uint128(sold), winners.length);
    }

    /// If nobody settled the auction before its deadline, the bonds go back
    /// to the issuer. The escrow lets every bidder reclaim their cash.
    function reclaimBonds(uint256 id) external {
        Auction storage a = _auctions[id];
        if (a.status != Status.Open) revert NotOpen();
        if (block.timestamp < a.deadline) revert DeadlineNotReached();
        a.status = Status.Expired;
        if (!IERC20(a.bond).transfer(a.issuer, a.supply)) revert TransferFailed();
        emit AuctionExpired(id);
    }

    // ---------------------------------------------------------------- bridge

    function _callNative(bytes memory payload) private returns (bytes memory) {
        (bool ok, bytes memory ret) =
            BRIDGE.call(abi.encodeWithSignature("executeCrossVMCall(uint8,string,bytes)", NATIVE, nativeEscrow, payload));
        if (!ok) revert BridgeCallFailed(ret);
        // An inactive precompile "succeeds" with no data.
        if (ret.length == 0) revert BridgeNotActive();
        return _unwrapReply(ret);
    }

    /// The bridge returns the Native reply ABI-encoded as `bytes`; older
    /// nodes returned the raw bytes. A settlement reply starts with
    /// SETTLEMENT_MAGIC, never with the word 32, so the two cannot be confused.
    function _unwrapReply(bytes memory ret) private pure returns (bytes memory) {
        if (ret.length >= 64 && uint256(bytes32(ret)) == 32) {
            uint256 len;
            assembly {
                len := mload(add(ret, 64))
            }
            if (ret.length == 64 + ((len + 31) / 32) * 32) return abi.decode(ret, (bytes));
        }
        return ret;
    }

    function _decodeSettlement(bytes memory reply)
        private
        pure
        returns (uint256, uint256, address[] memory, uint256[] memory)
    {
        if (reply.length < 32 + 6 * 32 || bytes32(reply) != SETTLEMENT_MAGIC) revert BadSettlementReply();
        bytes memory body = new bytes(reply.length - 32);
        for (uint256 i; i < body.length; ++i) {
            body[i] = reply[i + 32];
        }
        return abi.decode(body, (uint256, uint256, address[], uint256[]));
    }

    // ------------------------------------------------------------------ JSON

    function _finalizeMessage(uint256 id, Opening[] calldata openings) private pure returns (bytes memory m) {
        m = abi.encodePacked('{"finalize":{"auction_id":', _u(id), ',"openings":[');
        for (uint256 i; i < openings.length; ++i) {
            Opening calldata o = openings[i];
            if (i != 0) m = abi.encodePacked(m, ",");
            m = abi.encodePacked(m, '{"bid_id":', _u(o.bidId), ',"opening":');
            if (o.opened) {
                m = abi.encodePacked(
                    m, '{"price":"', _u(o.price), '","qty":"', _u(o.qty), '","salt":"', _hex(o.salt), '"}}'
                );
            } else {
                m = abi.encodePacked(m, "null}");
            }
        }
        m = abi.encodePacked(m, "]}}");
    }

    /// qor1 addresses go inside a JSON string: only "qor1" followed by
    /// lowercase bech32 characters, so they cannot change the message.
    function _checkQorAddress(bytes memory a) private pure {
        if (a.length < 39 || a.length > 90 || a[0] != "q" || a[1] != "o" || a[2] != "r" || a[3] != "1") {
            revert BadPayoutAddress();
        }
        for (uint256 i = 4; i < a.length; ++i) {
            bytes1 c = a[i];
            if (!((c >= "0" && c <= "9") || (c >= "a" && c <= "z"))) revert BadPayoutAddress();
        }
    }

    function _u(uint256 v) private pure returns (bytes memory s) {
        if (v == 0) return "0";
        uint256 len;
        for (uint256 t = v; t != 0; t /= 10) ++len;
        s = new bytes(len);
        while (v != 0) {
            s[--len] = bytes1(uint8(48 + (v % 10)));
            v /= 10;
        }
    }

    function _hex(bytes32 v) private pure returns (bytes memory s) {
        bytes16 digits = "0123456789abcdef";
        s = new bytes(64);
        for (uint256 i; i < 32; ++i) {
            s[2 * i] = digits[uint8(v[i]) >> 4];
            s[2 * i + 1] = digits[uint8(v[i]) & 0x0f];
        }
    }
}
