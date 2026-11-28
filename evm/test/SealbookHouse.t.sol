// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {SealbookHouse} from "../src/SealbookHouse.sol";
import {QBond} from "../src/QBond.sol";
import {QoreChainHybridHolderGuard} from "@qorechain/asset-kit/guard/QoreChainHybridHolderGuard.sol";
import {IHolderEligibility} from "@qorechain/asset-kit/interfaces/IHolderEligibility.sol";


/// Stand-in for the CrossVM bridge (Foundry has no QoreChain precompiles).
/// It records each call and answers with the reply the test queued, or
/// refuses, like the Native escrow would.
contract FakeBridge {
    bytes[] public payloads;
    string public lastTarget;
    bytes public nextReply;
    bool public refuse;
    bool public wrapAbi;

    function setReply(bytes calldata r, bool wrap) external {
        nextReply = r;
        wrapAbi = wrap;
    }

    function setRefuse(bool r) external {
        refuse = r;
    }

    function count() external view returns (uint256) {
        return payloads.length;
    }

    function executeCrossVMCall(uint8 vm_, string calldata target, bytes calldata payload) external returns (bytes memory) {
        require(vm_ == 1, "native only");
        if (refuse) revert("refused by the Native escrow");
        payloads.push(payload);
        lastTarget = target;
        bytes memory r = nextReply.length == 0 ? bytes("null") : nextReply;
        delete nextReply;
        // The published interface: the reply ABI-encoded as `bytes`, which is
        // what a normal Solidity return produces. Older nodes returned it raw.
        if (wrapAbi) return r;
        assembly {
            return(add(r, 32), mload(r))
        }
    }
}

/// Stand-in for pqcKeyStatus (0x...0a02).
contract FakeKeyStatus {
    mapping(address => bool) public has;

    function set(address a, bool v) external {
        has[a] = v;
    }

    function pqcKeyStatus(address a) external view returns (bool, uint8, bytes memory, bool) {
        return (has[a], has[a] ? 1 : 0, has[a] ? new bytes(2592) : new bytes(0), has[a]);
    }
}

contract SealbookHouseTest is Test {
    address constant BRIDGE = 0x0000000000000000000000000000000000000901;
    address constant KEYS = 0x0000000000000000000000000000000000000a02;
    string constant ESCROW = "qor1escrowescrowescrowescrowescrowescrowescrowescrowescrowe0";
    string constant PAYOUT = "qor1g3vqyeryyc3dwkw8hzvdxe4c0mmxdhvd7zx36g";

    SealbookHouse house;
    QBond bond;
    FakeBridge bridge;
    FakeKeyStatus keys;
    address issuer = address(0x1551);
    address alice = address(0xA1);
    address bob = address(0xB0B);

    function setUp() public {
        vm.warp(1_800_000_000);
        vm.etch(BRIDGE, address(new FakeBridge()).code);
        vm.etch(KEYS, address(new FakeKeyStatus()).code);
        bridge = FakeBridge(BRIDGE);
        keys = FakeKeyStatus(KEYS);
        keys.set(issuer, true);
        keys.set(alice, true);
        keys.set(bob, true);

        house = new SealbookHouse();
        house.bindNativeEscrow(ESCROW);
        QoreChainHybridHolderGuard guard = new QoreChainHybridHolderGuard(issuer);
        vm.prank(issuer);
        guard.setExempt(address(house), true, "auction house holds bonds during auctions");
        vm.prank(issuer);
        bond = new QBond("Sealbook Test Bond 2027", "TTB27", 1_000, 100_000_000, 1_830_000_000, IHolderEligibility(address(guard)));
        vm.prank(issuer);
        bond.approve(address(house), type(uint256).max);
    }

    function _create(uint128 supply) internal returns (uint256 id) {
        vm.prank(issuer);
        id = house.createAuction(address(bond), supply, 90, uint64(block.timestamp + 3600), uint64(block.timestamp + 7200), PAYOUT);
    }

    function _settlement(uint256 price, uint256 sold, address[] memory w, uint256[] memory q) internal pure returns (bytes memory) {
        return abi.encodePacked(bytes32("SEALBOOK-SETTLEMENT-V1"), abi.encode(price, sold, w, q));
    }

    function _opening(uint64 id, uint128 price, uint128 qty, bytes32 salt) internal pure returns (SealbookHouse.Opening memory) {
        return SealbookHouse.Opening(id, true, price, qty, salt);
    }

    // -------------------------------------------------------------- create

    function test_createAuctionLocksBondsAndOpensTheEscrowAuction() public {
        uint256 id = _create(100);
        assertEq(id, 1);
        assertEq(bond.balanceOf(address(house)), 100);
        assertEq(bond.balanceOf(issuer), 900);
        assertEq(bridge.lastTarget(), ESCROW);
        assertEq(
            bridge.payloads(0),
            abi.encodePacked(
                '{"open_auction":{"auction_id":1,"issuer_payout":"', PAYOUT,
                '","supply":"100","min_price":"90","close_time":1800003600,"finalize_deadline":1800007200}}'
            )
        );
        SealbookHouse.Auction memory a = house.auctions(1);
        assertEq(uint8(a.status), uint8(SealbookHouse.Status.Open));
        assertEq(a.issuer, issuer);
    }

    function test_createAuctionIsUndoneWhenTheEscrowRefuses() public {
        bridge.setRefuse(true);
        vm.prank(issuer);
        vm.expectRevert();
        house.createAuction(address(bond), 100, 90, uint64(block.timestamp + 3600), uint64(block.timestamp + 7200), PAYOUT);
        assertEq(bond.balanceOf(issuer), 1_000);
        assertEq(house.auctionCount(), 0);
    }

    function test_payoutAddressCannotInjectJson() public {
        vm.startPrank(issuer);
        vm.expectRevert(SealbookHouse.BadPayoutAddress.selector);
        house.createAuction(address(bond), 1, 1, uint64(block.timestamp + 1), uint64(block.timestamp + 2), 'qor1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","x":"');
        vm.expectRevert(SealbookHouse.BadPayoutAddress.selector);
        house.createAuction(address(bond), 1, 1, uint64(block.timestamp + 1), uint64(block.timestamp + 2), "cosmos1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
        vm.expectRevert(SealbookHouse.BadPayoutAddress.selector);
        house.createAuction(address(bond), 1, 1, uint64(block.timestamp + 1), uint64(block.timestamp + 2), "qor1AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
        vm.stopPrank();
    }

    function test_badParametersAreRefused() public {
        vm.startPrank(issuer);
        vm.expectRevert(SealbookHouse.BadAuction.selector);
        house.createAuction(address(bond), 0, 1, uint64(block.timestamp + 1), uint64(block.timestamp + 2), PAYOUT);
        vm.expectRevert(SealbookHouse.BadAuction.selector);
        house.createAuction(address(bond), 1, 0, uint64(block.timestamp + 1), uint64(block.timestamp + 2), PAYOUT);
        vm.expectRevert(SealbookHouse.BadAuction.selector);
        house.createAuction(address(bond), 1, 1, uint64(block.timestamp), uint64(block.timestamp + 2), PAYOUT);
        vm.expectRevert(SealbookHouse.BadAuction.selector);
        house.createAuction(address(bond), 1, 1, uint64(block.timestamp + 2), uint64(block.timestamp + 2), PAYOUT);
        vm.stopPrank();
    }

    function test_escrowCanOnlyBeBoundOnceByTheDeployer() public {
        vm.expectRevert(SealbookHouse.AlreadyBound.selector);
        house.bindNativeEscrow(ESCROW);
        SealbookHouse fresh = new SealbookHouse();
        vm.prank(alice);
        vm.expectRevert(SealbookHouse.NotDeployer.selector);
        fresh.bindNativeEscrow(ESCROW);
        vm.prank(issuer);
        vm.expectRevert(SealbookHouse.EscrowNotBound.selector);
        fresh.createAuction(address(bond), 1, 1, uint64(block.timestamp + 1), uint64(block.timestamp + 2), PAYOUT);
    }

    // ------------------------------------------------------------ finalize

    function test_finalizeSendsEveryOpeningAndDeliversTheBonds() public {
        uint256 id = _create(100);
        vm.warp(block.timestamp + 3600);

        address[] memory w = new address[](2);
        (w[0], w[1]) = (alice, bob);
        uint256[] memory q = new uint256[](2);
        (q[0], q[1]) = (60, 30);
        bridge.setReply(_settlement(100, 90, w, q), true);

        SealbookHouse.Opening[] memory o = new SealbookHouse.Opening[](3);
        o[0] = _opening(1, 103, 60, bytes32(uint256(0xab)));
        o[1] = _opening(2, 101, 30, bytes32(type(uint256).max));
        o[2] = SealbookHouse.Opening(3, false, 0, 0, bytes32(0));
        vm.prank(alice); // anyone may settle
        house.finalize(id, o);

        assertEq(
            bridge.payloads(1),
            abi.encodePacked(
                '{"finalize":{"auction_id":1,"openings":[',
                '{"bid_id":1,"opening":{"price":"103","qty":"60","salt":"00000000000000000000000000000000000000000000000000000000000000ab"}},',
                '{"bid_id":2,"opening":{"price":"101","qty":"30","salt":"ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"}},',
                '{"bid_id":3,"opening":null}]}}'
            )
        );
        assertEq(bond.balanceOf(alice), 60);
        assertEq(bond.balanceOf(bob), 30);
        assertEq(bond.balanceOf(issuer), 910); // 900 + 10 unsold
        assertEq(bond.balanceOf(address(house)), 0);
        SealbookHouse.Auction memory a = house.auctions(id);
        assertEq(uint8(a.status), uint8(SealbookHouse.Status.Settled));
        assertEq(a.clearingPrice, 100);
        assertEq(a.sold, 90);
    }

    function test_finalizeAcceptsARawReplyToo() public {
        uint256 id = _create(10);
        vm.warp(block.timestamp + 3600);
        address[] memory w = new address[](1);
        w[0] = alice;
        uint256[] memory q = new uint256[](1);
        q[0] = 10;
        bridge.setReply(_settlement(95, 10, w, q), false);
        house.finalize(id, new SealbookHouse.Opening[](0));
        assertEq(bond.balanceOf(alice), 10);
    }

    function test_whenTheEscrowRefusesNoBondMoves() public {
        uint256 id = _create(100);
        vm.warp(block.timestamp + 3600);
        bridge.setRefuse(true);
        vm.expectRevert();
        house.finalize(id, new SealbookHouse.Opening[](0));
        assertEq(bond.balanceOf(address(house)), 100);
        assertEq(uint8(house.auctions(id).status), uint8(SealbookHouse.Status.Open));
    }

    function test_whenABondTransferFailsTheEscrowSideIsUndoneToo() public {
        // A winner without a post-quantum key cannot hold the bond: the
        // transfer reverts, and with it the Native payment in the same tx.
        address carol = address(0xCA201);
        uint256 id = _create(10);
        vm.warp(block.timestamp + 3600);
        address[] memory w = new address[](1);
        w[0] = carol;
        uint256[] memory q = new uint256[](1);
        q[0] = 10;
        bridge.setReply(_settlement(95, 10, w, q), true);
        vm.expectRevert(abi.encodeWithSelector(QBond.NoPostQuantumKey.selector, carol));
        house.finalize(id, new SealbookHouse.Opening[](0));
        assertEq(bond.balanceOf(address(house)), 10);
    }

    function test_replyWithoutTheMagicWordIsRefused() public {
        uint256 id = _create(10);
        vm.warp(block.timestamp + 3600);
        bridge.setReply(abi.encode(uint256(1), uint256(0), new address[](0), new uint256[](0)), true);
        vm.expectRevert(SealbookHouse.BadSettlementReply.selector);
        house.finalize(id, new SealbookHouse.Opening[](0));
    }

    function test_replyThatSellsMoreThanTheSupplyIsRefused() public {
        uint256 id = _create(10);
        vm.warp(block.timestamp + 3600);
        address[] memory w = new address[](1);
        w[0] = alice;
        uint256[] memory q = new uint256[](1);
        q[0] = 11;
        bridge.setReply(_settlement(95, 11, w, q), true);
        vm.expectRevert(SealbookHouse.BadSettlementReply.selector);
        house.finalize(id, new SealbookHouse.Opening[](0));
    }

    function test_replyWhoseFillsDoNotAddUpIsRefused() public {
        uint256 id = _create(10);
        vm.warp(block.timestamp + 3600);
        address[] memory w = new address[](1);
        w[0] = alice;
        uint256[] memory q = new uint256[](1);
        q[0] = 5;
        bridge.setReply(_settlement(95, 6, w, q), true);
        vm.expectRevert(SealbookHouse.BadSettlementReply.selector);
        house.finalize(id, new SealbookHouse.Opening[](0));
    }

    function test_finalizeTimeWindow() public {
        uint256 id = _create(10);
        vm.expectRevert(SealbookHouse.BiddingRunning.selector);
        house.finalize(id, new SealbookHouse.Opening[](0));
        vm.warp(block.timestamp + 7200);
        vm.expectRevert(SealbookHouse.DeadlinePassed.selector);
        house.finalize(id, new SealbookHouse.Opening[](0));
        vm.expectRevert(SealbookHouse.NotOpen.selector);
        house.finalize(99, new SealbookHouse.Opening[](0));
    }

    function test_settledAuctionCannotBeSettledAgain() public {
        uint256 id = _create(10);
        vm.warp(block.timestamp + 3600);
        bridge.setReply(_settlement(0, 0, new address[](0), new uint256[](0)), true);
        house.finalize(id, new SealbookHouse.Opening[](0));
        assertEq(bond.balanceOf(issuer), 1_000); // nothing sold, all back
        vm.expectRevert(SealbookHouse.NotOpen.selector);
        house.finalize(id, new SealbookHouse.Opening[](0));
    }

    // ------------------------------------------------------------- reclaim

    function test_issuerGetsBondsBackAfterAMissedDeadline() public {
        uint256 id = _create(100);
        vm.expectRevert(SealbookHouse.DeadlineNotReached.selector);
        house.reclaimBonds(id);
        vm.warp(block.timestamp + 7200);
        house.reclaimBonds(id);
        assertEq(bond.balanceOf(issuer), 1_000);
        assertEq(uint8(house.auctions(id).status), uint8(SealbookHouse.Status.Expired));
        vm.expectRevert(SealbookHouse.NotOpen.selector);
        house.reclaimBonds(id);
    }

    // ---------------------------------------------------------------- bond

    function test_bondsOnlyGoToAccountsWithAPostQuantumKey() public {
        address noKey = address(0xDEAD);
        vm.prank(issuer);
        vm.expectRevert(abi.encodeWithSelector(QBond.NoPostQuantumKey.selector, noKey));
        bond.transfer(noKey, 1);
        vm.prank(issuer);
        bond.transfer(alice, 1);
        assertEq(bond.balanceOf(alice), 1);
        assertTrue(bond.canHold(address(house)));
        assertFalse(bond.canHold(noKey));
    }

    function test_bondFailsClosedWhenTheKeyPrecompileIsInactive() public {
        vm.etch(KEYS, hex"");
        assertFalse(bond.canHold(alice));
        vm.prank(issuer);
        vm.expectRevert(abi.encodeWithSelector(QBond.NoPostQuantumKey.selector, alice));
        bond.transfer(alice, 1);
    }

    function test_issuerWithoutAKeyCannotIssue() public {
        IHolderEligibility g = IHolderEligibility(address(new QoreChainHybridHolderGuard(address(this))));
        vm.prank(address(0xBAD));
        vm.expectRevert(abi.encodeWithSelector(QBond.NoPostQuantumKey.selector, address(0xBAD)));
        new QBond("x", "x", 1, 1, 1, g);
    }

    function testFuzz_jsonNumbersRoundTrip(uint128 supply, uint128 minPrice) public {
        vm.assume(supply > 0 && supply <= 1_000 && minPrice > 0);
        vm.prank(issuer);
        house.createAuction(address(bond), supply, minPrice, uint64(block.timestamp + 1), uint64(block.timestamp + 2), PAYOUT);
        assertEq(
            bridge.payloads(0),
            abi.encodePacked(
                '{"open_auction":{"auction_id":1,"issuer_payout":"', PAYOUT,
                '","supply":"', vm.toString(uint256(supply)),
                '","min_price":"', vm.toString(uint256(minPrice)),
                '","close_time":', vm.toString(block.timestamp + 1),
                ',"finalize_deadline":', vm.toString(block.timestamp + 2), "}}"
            )
        );
    }
}
