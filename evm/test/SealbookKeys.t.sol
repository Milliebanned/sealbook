// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {SealbookHouse} from "../src/SealbookHouse.sol";
import {SealbookKeys, ISealbookHouse} from "../src/SealbookKeys.sol";
import {QBond} from "../src/QBond.sol";
import {QoreChainHybridHolderGuard} from "@qorechain/asset-kit/guard/QoreChainHybridHolderGuard.sol";
import {IHolderEligibility} from "@qorechain/asset-kit/interfaces/IHolderEligibility.sol";

import {FakeBridge, FakeKeyStatus} from "./SealbookHouse.t.sol";

contract SealbookKeysTest is Test {
    address constant BRIDGE = 0x0000000000000000000000000000000000000901;
    address constant KEYS = 0x0000000000000000000000000000000000000a02;

    SealbookHouse house;
    SealbookKeys keys;
    QBond bond;
    address issuer = address(0x1551);
    address[3] holders = [address(0xA1), address(0xB2), address(0xC3)];
    bytes[3] shares = [bytes("share-one"), bytes("share-two"), bytes("share-three")];
    uint256 id;
    bytes32[3] h;

    function setUp() public {
        vm.warp(1_800_000_000);
        vm.etch(BRIDGE, address(new FakeBridge()).code);
        vm.etch(KEYS, address(new FakeKeyStatus()).code);
        FakeKeyStatus(KEYS).set(issuer, true);
        house = new SealbookHouse();
        house.bindNativeEscrow("qor1escrowescrowescrowescrowescrowescrowescrowescrowescrowe0");
        keys = new SealbookKeys(ISealbookHouse(address(house)));
        QoreChainHybridHolderGuard guard = new QoreChainHybridHolderGuard(issuer);
        vm.prank(issuer);
        guard.setExempt(address(house), true, "auction house holds bonds during auctions");
        vm.startPrank(issuer);
        bond = new QBond("Bond", "B", 100, 1, 1, IHolderEligibility(address(guard)));
        bond.approve(address(house), 100);
        id = house.createAuction(address(bond), 100, 1, uint64(block.timestamp + 3600), uint64(block.timestamp + 7200), "qor1g3vqyeryyc3dwkw8hzvdxe4c0mmxdhvd7zx36g");
        vm.stopPrank();
        for (uint256 i; i < 3; ++i) h[i] = sha256(shares[i]);
    }

    function _sealed() internal pure returns (bytes[3] memory s) {
        s[0] = "sealed-a";
        s[1] = "sealed-b";
        s[2] = "sealed-c";
    }

    function _publish() internal {
        vm.prank(issuer);
        keys.publish(id, new bytes(1568), bytes32(uint256(7)), holders, h, _sealed());
    }

    function test_issuerPublishesTheKeyOnce() public {
        _publish();
        (bytes memory pk, bytes32 x, address[3] memory hs,,, uint8 n) = keys.keyOf(id);
        assertEq(pk.length, 1568);
        assertEq(x, bytes32(uint256(7)));
        assertEq(hs[2], holders[2]);
        assertEq(n, 0);
        vm.prank(issuer);
        vm.expectRevert(SealbookKeys.AlreadyPublished.selector);
        keys.publish(id, new bytes(1568), bytes32(uint256(7)), holders, h, _sealed());
    }

    function test_onlyTheIssuerPublishes() public {
        vm.prank(holders[0]);
        vm.expectRevert(SealbookKeys.NotIssuer.selector);
        keys.publish(id, new bytes(1568), bytes32(uint256(7)), holders, h, _sealed());
    }

    function test_keyMustBePublishedBeforeClose() public {
        vm.warp(block.timestamp + 3600);
        vm.prank(issuer);
        vm.expectRevert(SealbookKeys.BiddingClosed.selector);
        keys.publish(id, new bytes(1568), bytes32(uint256(7)), holders, h, _sealed());
    }

    function test_badKeysAreRefused() public {
        vm.startPrank(issuer);
        vm.expectRevert(SealbookKeys.BadKey.selector);
        keys.publish(id, new bytes(1567), bytes32(uint256(7)), holders, h, _sealed());
        vm.expectRevert(SealbookKeys.BadKey.selector);
        keys.publish(id, new bytes(1568), bytes32(0), holders, h, _sealed());
        address[3] memory dup = [holders[0], holders[0], holders[2]];
        vm.expectRevert(SealbookKeys.BadKey.selector);
        keys.publish(id, new bytes(1568), bytes32(uint256(7)), dup, h, _sealed());
        vm.stopPrank();
    }

    function test_noShareComesOutWhileBiddingIsOpen() public {
        _publish();
        vm.prank(holders[0]);
        vm.expectRevert(SealbookKeys.BiddingRunning.selector);
        keys.release(id, 0, shares[0]);
    }

    function test_afterCloseTwoSharesMakeItOpenable() public {
        _publish();
        vm.warp(block.timestamp + 3600);
        vm.prank(holders[0]);
        keys.release(id, 0, shares[0]);
        assertFalse(keys.openable(id));
        vm.prank(holders[2]);
        keys.release(id, 2, shares[2]);
        assertTrue(keys.openable(id));
        (,,,, bytes[3] memory released, uint8 n) = keys.keyOf(id);
        assertEq(n, 2);
        assertEq(released[0], shares[0]);
        assertEq(released[1].length, 0);
    }

    function test_onlyTheRightHolderWithTheRightShare() public {
        _publish();
        vm.warp(block.timestamp + 3600);
        vm.prank(holders[1]);
        vm.expectRevert(SealbookKeys.NotHolder.selector);
        keys.release(id, 0, shares[0]);
        vm.prank(holders[0]);
        vm.expectRevert(SealbookKeys.ShareMismatch.selector);
        keys.release(id, 0, bytes("forged"));
        vm.prank(holders[0]);
        keys.release(id, 0, shares[0]);
        vm.prank(holders[0]);
        vm.expectRevert(SealbookKeys.AlreadyReleased.selector);
        keys.release(id, 0, shares[0]);
        vm.prank(holders[0]);
        vm.expectRevert(SealbookKeys.NotHolder.selector);
        keys.release(id, 5, shares[0]);
    }

    function test_noKeyNoRelease() public {
        vm.warp(block.timestamp + 3600);
        vm.prank(holders[0]);
        vm.expectRevert(SealbookKeys.NoKey.selector);
        keys.release(id, 0, shares[0]);
    }
}
