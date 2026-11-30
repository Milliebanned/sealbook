// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {SealbookHouse} from "../src/SealbookHouse.sol";
import {QBond} from "../src/QBond.sol";
import {QoreChainHybridHolderGuard} from "@qorechain/asset-kit/guard/QoreChainHybridHolderGuard.sol";
import {IHolderEligibility} from "@qorechain/asset-kit/interfaces/IHolderEligibility.sol";

import {FakeBridge, FakeKeyStatus} from "./SealbookHouse.t.sol";

abstract contract HouseBase is Test {
    address constant BRIDGE = 0x0000000000000000000000000000000000000901;
    address constant KEYS = 0x0000000000000000000000000000000000000a02;
    string constant ESCROW = "qor1escrowescrowescrowescrowescrowescrowescrowescrowescrowe0";
    string constant PAYOUT = "qor1g3vqyeryyc3dwkw8hzvdxe4c0mmxdhvd7zx36g";
    uint256 constant BONDS = 10_000_000;

    SealbookHouse house;
    QBond bond;
    FakeBridge bridge;
    address issuer = address(0x1551);
    address[4] winners = [address(0xA1), address(0xA2), address(0xA3), address(0xA4)];

    function _deploy() internal {
        vm.warp(1_800_000_000);
        vm.etch(BRIDGE, address(new FakeBridge()).code);
        vm.etch(KEYS, address(new FakeKeyStatus()).code);
        bridge = FakeBridge(BRIDGE);
        FakeKeyStatus(KEYS).set(issuer, true);
        for (uint256 i; i < 4; ++i) FakeKeyStatus(KEYS).set(winners[i], true);
        house = new SealbookHouse();
        house.bindNativeEscrow(ESCROW);
        QoreChainHybridHolderGuard guard = new QoreChainHybridHolderGuard(issuer);
        vm.startPrank(issuer);
        guard.setExempt(address(house), true, "auction house holds bonds during auctions");
        bond = new QBond("Fuzz Bond", "FZB", BONDS, 1, 1_900_000_000, IHolderEligibility(address(guard)));
        bond.approve(address(house), type(uint256).max);
        vm.stopPrank();
    }

    function _reply(uint256 price, uint256 sold, address[] memory w, uint256[] memory q) internal pure returns (bytes memory) {
        return abi.encodePacked(bytes32("SEALBOOK-SETTLEMENT-V1"), abi.encode(price, sold, w, q));
    }

    /// Split `sold` over up to four winners using `seed`.
    function _split(uint256 sold, uint256 seed, uint256 n) internal view returns (address[] memory w, uint256[] memory q) {
        n = sold == 0 ? 0 : 1 + (n % 4);
        w = new address[](n);
        q = new uint256[](n);
        uint256 left = sold;
        for (uint256 i; i < n; ++i) {
            w[i] = winners[i];
            q[i] = i == n - 1 ? left : (left == 0 ? 0 : uint256(keccak256(abi.encode(seed, i))) % (left + 1));
            left -= q[i];
        }
    }
}

/// Fuzzing one settlement at a time.
contract SealbookHouseFuzzTest is HouseBase {
    function setUp() public {
        _deploy();
    }

    function _open(uint128 supply) internal returns (uint256 id) {
        vm.prank(issuer);
        id = house.createAuction(address(bond), supply, 1, uint64(block.timestamp + 3600), uint64(block.timestamp + 7200), PAYOUT);
        vm.warp(block.timestamp + 3600);
    }

    /// Whatever the Native lane reports (within the supply), the EVM lane
    /// delivers exactly that and returns every unsold bond to the issuer.
    function testFuzz_settlementDeliversExactlyWhatTheEscrowReported(uint128 supply, uint256 soldSeed, uint256 seed, uint256 n, uint256 price)
        public
    {
        supply = uint128(bound(supply, 1, BONDS));
        uint256 sold = bound(soldSeed, 0, supply);
        price = bound(price, 1, type(uint128).max);
        uint256 id = _open(supply);
        (address[] memory w, uint256[] memory q) = _split(sold, seed, n);
        uint256 issuerBefore = bond.balanceOf(issuer);
        uint256[] memory before = new uint256[](w.length);
        for (uint256 i; i < w.length; ++i) before[i] = bond.balanceOf(w[i]);

        bridge.setReply(_reply(price, sold, w, q), true);
        house.finalize(id, new SealbookHouse.Opening[](0));

        for (uint256 i; i < w.length; ++i) assertEq(bond.balanceOf(w[i]) - before[i], q[i]);
        assertEq(bond.balanceOf(issuer) - issuerBefore, supply - sold);
        assertEq(bond.balanceOf(address(house)), 0);
        SealbookHouse.Auction memory a = house.auctions(id);
        assertEq(uint8(a.status), uint8(SealbookHouse.Status.Settled));
        assertEq(a.sold, sold);
        assertEq(a.clearingPrice, price);
    }

    /// A reply that claims more than the supply, or whose fills do not add up
    /// to what it says was sold, moves nothing on either lane.
    function testFuzz_inconsistentRepliesMoveNothing(uint128 supply, uint256 sold, uint256 seed, uint256 n, uint256 skew) public {
        supply = uint128(bound(supply, 1, BONDS));
        uint256 id = _open(supply);
        bool oversold = skew % 2 == 0;
        uint256 claimed;
        address[] memory w;
        uint256[] memory q;
        if (oversold) {
            claimed = bound(sold, uint256(supply) + 1, uint256(supply) * 2 + 1);
            (w, q) = _split(claimed, seed, n);
        } else {
            claimed = bound(sold, 1, supply);
            (w, q) = _split(claimed, seed, n);
            q[0] += bound(skew, 1, 1_000); // fills now exceed `sold`
        }
        bridge.setReply(_reply(1, claimed, w, q), true);
        // Oversold is caught before any transfer. Fills that overrun `sold`
        // are caught after the loop (or by the token running dry first);
        // either way the whole transaction reverts.
        if (oversold) vm.expectRevert(SealbookHouse.BadSettlementReply.selector);
        else vm.expectRevert();
        house.finalize(id, new SealbookHouse.Opening[](0));
        assertEq(bond.balanceOf(address(house)), supply);
        assertEq(uint8(house.auctions(id).status), uint8(SealbookHouse.Status.Open));
    }

    /// The house also holds the bonds of other open auctions. A reply whose
    /// fills overrun `sold` must not be able to pay winners out of them.
    function testFuzz_aBadReplyCannotSpendAnotherAuctionsBonds(uint128 supply, uint128 other, uint256 extra) public {
        supply = uint128(bound(supply, 1, 1_000_000));
        other = uint128(bound(other, 1, 1_000_000));
        extra = bound(extra, 1, other);
        vm.startPrank(issuer);
        uint256 victim = house.createAuction(address(bond), other, 1, uint64(block.timestamp + 3600), uint64(block.timestamp + 7200), PAYOUT);
        uint256 id = house.createAuction(address(bond), supply, 1, uint64(block.timestamp + 3600), uint64(block.timestamp + 7200), PAYOUT);
        vm.stopPrank();
        vm.warp(block.timestamp + 3600);
        address[] memory w = new address[](1);
        uint256[] memory q = new uint256[](1);
        (w[0], q[0]) = (winners[0], uint256(supply) + extra); // more than this auction holds
        bridge.setReply(_reply(1, supply, w, q), true);
        vm.expectRevert(SealbookHouse.BadSettlementReply.selector);
        house.finalize(id, new SealbookHouse.Opening[](0));
        assertEq(bond.balanceOf(address(house)), uint256(supply) + other);
        assertEq(bond.balanceOf(winners[0]), 0);
        assertEq(uint8(house.auctions(victim).status), uint8(SealbookHouse.Status.Open));
    }

    /// Random bytes from the bridge never settle an auction.
    function testFuzz_garbageRepliesNeverSettle(bytes memory junk, bool wrap) public {
        vm.assume(junk.length < 32 || bytes32(junk) != bytes32("SEALBOOK-SETTLEMENT-V1"));
        uint256 id = _open(100);
        bridge.setReply(junk, wrap);
        vm.expectRevert();
        house.finalize(id, new SealbookHouse.Opening[](0));
        assertEq(bond.balanceOf(address(house)), 100);
    }

    /// Settlement is only possible between close and deadline, exactly once.
    function testFuzz_settlementWindow(uint256 t) public {
        vm.prank(issuer);
        uint256 id = house.createAuction(address(bond), 10, 1, uint64(block.timestamp + 3600), uint64(block.timestamp + 7200), PAYOUT);
        uint256 close = block.timestamp + 3600;
        uint256 deadline = block.timestamp + 7200;
        t = bound(t, block.timestamp, deadline + 3600);
        vm.warp(t);
        (address[] memory w, uint256[] memory q) = _split(10, t, 1);
        bridge.setReply(_reply(1, 10, w, q), true);
        if (t < close) vm.expectRevert(SealbookHouse.BiddingRunning.selector);
        else if (t >= deadline) vm.expectRevert(SealbookHouse.DeadlinePassed.selector);
        house.finalize(id, new SealbookHouse.Opening[](0));
        if (t >= close && t < deadline) {
            vm.expectRevert(SealbookHouse.NotOpen.selector);
            house.finalize(id, new SealbookHouse.Opening[](0));
        }
    }
}

/// Drives the house through random sequences of auctions, settlements and
/// expiries for the invariant run.
contract HouseHandler is HouseBase {
    uint256[] public ids;
    uint256 public settledSold;

    constructor() {
        _deploy();
    }

    function create(uint128 supply, uint32 closeIn) external {
        supply = uint128(bound(supply, 1, 10_000));
        if (bond.balanceOf(issuer) < supply) return;
        closeIn = uint32(bound(closeIn, 1, 7 days));
        vm.prank(issuer);
        ids.push(house.createAuction(address(bond), supply, 1, uint64(block.timestamp + closeIn), uint64(block.timestamp + closeIn + 3600), PAYOUT));
    }

    function settle(uint256 pick, uint256 soldSeed, uint256 seed, uint256 n) external {
        if (ids.length == 0) return;
        uint256 id = ids[pick % ids.length];
        SealbookHouse.Auction memory a = house.auctions(id);
        if (a.status != SealbookHouse.Status.Open) return;
        if (block.timestamp < a.closeTime) vm.warp(a.closeTime);
        if (block.timestamp >= a.deadline) return;
        uint256 sold = bound(soldSeed, 0, a.supply);
        (address[] memory w, uint256[] memory q) = _split(sold, seed, n);
        bridge.setReply(_reply(1, sold, w, q), true);
        house.finalize(id, new SealbookHouse.Opening[](0));
        settledSold += sold;
    }

    function expire(uint256 pick) external {
        if (ids.length == 0) return;
        uint256 id = ids[pick % ids.length];
        SealbookHouse.Auction memory a = house.auctions(id);
        if (a.status != SealbookHouse.Status.Open) return;
        if (block.timestamp < a.deadline) vm.warp(a.deadline);
        house.reclaimBonds(id);
    }

    function count() external view returns (uint256) {
        return ids.length;
    }

    function held() external view returns (uint256) {
        return bond.balanceOf(address(house));
    }

    function delivered() external view returns (uint256 sum) {
        for (uint256 i; i < 4; ++i) sum += bond.balanceOf(winners[i]);
    }

    function issuerBalance() external view returns (uint256) {
        return bond.balanceOf(issuer);
    }

    function openSupply() external view returns (uint256 sum) {
        for (uint256 i; i < ids.length; ++i) {
            SealbookHouse.Auction memory a = house.auctions(ids[i]);
            if (a.status == SealbookHouse.Status.Open) sum += a.supply;
            else if (a.status == SealbookHouse.Status.Settled) assert(a.sold <= a.supply);
        }
    }
}

contract SealbookHouseInvariantTest is StdInvariant, Test {
    HouseHandler h;

    function setUp() public {
        h = new HouseHandler();
        targetContract(address(h));
    }

    /// The house holds exactly the bonds of auctions still open: nothing is
    /// stranded after a settlement or an expiry.
    function invariant_houseHoldsExactlyTheOpenSupply() public view {
        assertEq(h.held(), h.openSupply());
    }

    /// Bonds are never created or lost: issuer + winners + house = issued.
    function invariant_bondsAreConserved() public view {
        assertEq(h.issuerBalance() + h.delivered() + h.held(), 10_000_000);
    }

    /// Winners hold exactly what settlements reported as sold.
    function invariant_winnersHoldExactlyWhatWasSold() public view {
        assertEq(h.delivered(), h.settledSold());
    }
}
