// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {SealbookHouse} from "../src/SealbookHouse.sol";
import {QBond} from "../src/QBond.sol";
import {QoreChainHybridHolderGuard} from "@qorechain/asset-kit/guard/QoreChainHybridHolderGuard.sol";
import {IHolderEligibility} from "@qorechain/asset-kit/interfaces/IHolderEligibility.sol";

import {FakeBridge, FakeKeyStatus} from "./SealbookHouse.t.sol";

/// Conformance with the Native escrow. The same strings and bytes appear in
/// native/src/conformance.rs, so a change on either side breaks a test.
contract ConformanceTest is Test {
    address constant BRIDGE = 0x0000000000000000000000000000000000000901;
    address constant KEYS = 0x0000000000000000000000000000000000000a02;
    string constant PAYOUT = "qor1g3vqyeryyc3dwkw8hzvdxe4c0mmxdhvd7zx36g";

    bytes constant OPEN_JSON =
        '{"open_auction":{"auction_id":1,"issuer_payout":"qor1g3vqyeryyc3dwkw8hzvdxe4c0mmxdhvd7zx36g","supply":"100","min_price":"90","close_time":1800003600,"finalize_deadline":1800007200}}';
    bytes constant FINALIZE_JSON =
        '{"finalize":{"auction_id":1,"openings":[{"bid_id":1,"opening":{"price":"103","qty":"60","salt":"00000000000000000000000000000000000000000000000000000000000000ab"}},{"bid_id":2,"opening":{"price":"101","qty":"30","salt":"ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"}},{"bid_id":3,"opening":null}]}}';
    /// Produced by sealbook-escrow's encode_settlement (see conformance.rs).
    bytes constant SETTLEMENT =
        hex"5345414c424f4f4b2d534554544c454d454e542d5631000000000000000000000000000000000000000000000000000000000000000000000000000000000064000000000000000000000000000000000000000000000000000000000000005a000000000000000000000000000000000000000000000000000000000000008000000000000000000000000000000000000000000000000000000000000000e0000000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000a10000000000000000000000000000000000000000000000000000000000000b0b0000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000003c000000000000000000000000000000000000000000000000000000000000001e";

    function test_evmSendsExactlyWhatTheEscrowParsesAndDecodesWhatItReplies() public {
        vm.warp(1_800_000_000);
        vm.etch(BRIDGE, address(new FakeBridge()).code);
        vm.etch(KEYS, address(new FakeKeyStatus()).code);
        FakeBridge bridge = FakeBridge(BRIDGE);
        FakeKeyStatus keys = FakeKeyStatus(KEYS);
        address issuer = address(0x1551);
        address alice = address(0xa1);
        address bob = address(0x0b0b);
        keys.set(issuer, true);
        keys.set(alice, true);
        keys.set(bob, true);

        SealbookHouse house = new SealbookHouse();
        house.bindNativeEscrow("qor1escrowescrowescrowescrowescrowescrowescrowescrowescrowe0");
        QoreChainHybridHolderGuard guard = new QoreChainHybridHolderGuard(issuer);
        vm.prank(issuer);
        guard.setExempt(address(house), true, "auction house holds bonds during auctions");
        vm.startPrank(issuer);
        QBond bond = new QBond("Bond", "B", 1_000, 1, 1, IHolderEligibility(address(guard)));
        bond.approve(address(house), 100);
        house.createAuction(address(bond), 100, 90, 1_800_003_600, 1_800_007_200, PAYOUT);
        vm.stopPrank();
        assertEq(bridge.payloads(0), OPEN_JSON);

        vm.warp(1_800_003_600);
        bridge.setReply(SETTLEMENT, true);
        SealbookHouse.Opening[] memory o = new SealbookHouse.Opening[](3);
        o[0] = SealbookHouse.Opening(1, true, 103, 60, bytes32(uint256(0xab)));
        o[1] = SealbookHouse.Opening(2, true, 101, 30, bytes32(type(uint256).max));
        o[2] = SealbookHouse.Opening(3, false, 0, 0, bytes32(0));
        house.finalize(1, o);
        assertEq(bridge.payloads(1), FINALIZE_JSON);

        assertEq(bond.balanceOf(alice), 60);
        assertEq(bond.balanceOf(bob), 30);
        assertEq(bond.balanceOf(issuer), 910);
        assertEq(house.auctions(1).clearingPrice, 100);
    }
}
