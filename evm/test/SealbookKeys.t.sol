// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {SealbookHouse} from "../src/SealbookHouse.sol";
import {SealbookKeys, ISealbookHouse} from "../src/SealbookKeys.sol";
import {QBond} from "../src/QBond.sol";
import {QoreChainHybridHolderGuard} from "@qorechain/asset-kit/guard/QoreChainHybridHolderGuard.sol";
import {IHolderEligibility} from "@qorechain/asset-kit/interfaces/IHolderEligibility.sol";

import {FakeBridge} from "./SealbookHouse.t.sol";

/// Stand-in for pqcKeyStatus (0x…0a02): per-account keys.
contract FakePqcKeys {
    mapping(address => bytes) public key;
    mapping(address => bool) public proven;

    function set(address a, bytes calldata k, bool p) external {
        key[a] = k;
        proven[a] = p;
    }

    function pqcKeyStatus(address a) external view returns (bool, uint8, bytes memory, bool) {
        bool has = key[a].length != 0;
        return (has, has ? 1 : 0, key[a], proven[a]);
    }
}

/// Stand-in for pqcVerify (0x…0a01). A "signature" is valid when it is the
/// hash of key and message, so only whoever knows the key's owner can make it.
contract FakePqcVerify {
    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message) external pure returns (bool) {
        return keccak256(signature) == keccak256(abi.encodePacked(keccak256(abi.encodePacked(pubkey, message))));
    }
}

/// A precompile that is not active answers with no data (as on mainnet).
contract Silent {
    fallback() external {}
}

contract SealbookKeysTest is Test {
    address constant BRIDGE = 0x0000000000000000000000000000000000000901;
    address constant VERIFY = 0x0000000000000000000000000000000000000a01;
    address constant KEYS = 0x0000000000000000000000000000000000000a02;

    SealbookHouse house;
    SealbookKeys keys;
    QBond bond;
    address issuer = address(0x1551);
    address thief = address(0x7EEF);
    address[3] holders = [address(0xA1), address(0xB2), address(0xC3)];
    bytes[3] shares = [bytes("share-one"), bytes("share-two"), bytes("share-three")];
    uint256 id;
    bytes32[3] h;
    bytes mlkem = new bytes(1568);
    bytes32 x = bytes32(uint256(7));

    function pk(address a) internal pure returns (bytes memory) {
        return abi.encodePacked("mldsa87-pubkey", a);
    }

    function sign(address a, bytes memory message) internal pure returns (bytes memory) {
        return abi.encodePacked(keccak256(abi.encodePacked(pk(a), message)));
    }

    function setUp() public {
        vm.warp(1_800_000_000);
        vm.etch(BRIDGE, address(new FakeBridge()).code);
        vm.etch(KEYS, address(new FakePqcKeys()).code);
        vm.etch(VERIFY, address(new FakePqcVerify()).code);
        FakePqcKeys(KEYS).set(issuer, pk(issuer), true);
        FakePqcKeys(KEYS).set(thief, pk(thief), true);
        for (uint256 i; i < 3; ++i) FakePqcKeys(KEYS).set(holders[i], pk(holders[i]), true);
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

    function _issuerSig() internal view returns (bytes memory) {
        return sign(issuer, keys.publishMessage(id, mlkem, x, holders, h, _sealed()));
    }

    function _publish() internal {
        bytes memory sig = _issuerSig();
        vm.prank(issuer);
        keys.publish(id, mlkem, x, holders, h, _sealed(), sig);
    }

    function _release(uint8 i) internal {
        bytes memory sig = sign(holders[i], keys.releaseMessage(id, i, h[i]));
        vm.prank(holders[i]);
        keys.release(id, i, shares[i], sig);
    }

    function test_issuerPublishesTheKeyOnce() public {
        _publish();
        (bytes memory pub, bytes32 xk, address[3] memory hs,,, uint8 n) = keys.keyOf(id);
        assertEq(pub.length, 1568);
        assertEq(xk, x);
        assertEq(hs[2], holders[2]);
        assertEq(n, 0);
        bytes memory sig = _issuerSig();
        vm.prank(issuer);
        vm.expectRevert(SealbookKeys.AlreadyPublished.selector);
        keys.publish(id, mlkem, x, holders, h, _sealed(), sig);
    }

    function test_onlyTheIssuerPublishes() public {
        bytes memory sig = sign(holders[0], keys.publishMessage(id, mlkem, x, holders, h, _sealed()));
        vm.prank(holders[0]);
        vm.expectRevert(SealbookKeys.NotIssuer.selector);
        keys.publish(id, mlkem, x, holders, h, _sealed(), sig);
    }

    /// Q-Day: the thief holds the issuer's secp256k1 key, so the EVM lane lets
    /// them send as the issuer. They cannot make the issuer's ML-DSA-87
    /// signature, so they cannot swap in a key they can open.
    function test_stolenClassicalKeyCannotPublishAKey() public {
        bytes memory msg_ = keys.publishMessage(id, mlkem, x, holders, h, _sealed());
        bytes memory own = sign(thief, msg_);
        vm.startPrank(issuer);
        vm.expectRevert(SealbookKeys.BadPqSignature.selector);
        keys.publish(id, mlkem, x, holders, h, _sealed(), own);
        vm.expectRevert(SealbookKeys.BadPqSignature.selector);
        keys.publish(id, mlkem, x, holders, h, _sealed(), new bytes(4627));
        vm.stopPrank();
    }

    function test_signatureBindsEverythingPublished() public {
        bytes memory sig = _issuerSig();
        bytes32 otherX = bytes32(uint256(8));
        vm.prank(issuer);
        vm.expectRevert(SealbookKeys.BadPqSignature.selector);
        keys.publish(id, mlkem, otherX, holders, h, _sealed(), sig);
        address[3] memory otherHolders = [holders[0], holders[1], thief];
        vm.prank(issuer);
        vm.expectRevert(SealbookKeys.BadPqSignature.selector);
        keys.publish(id, mlkem, x, otherHolders, h, _sealed(), sig);
        bytes[3] memory otherSealed = _sealed();
        otherSealed[1] = "sealed-to-the-thief";
        vm.prank(issuer);
        vm.expectRevert(SealbookKeys.BadPqSignature.selector);
        keys.publish(id, mlkem, x, holders, h, otherSealed, sig);
    }

    function test_signatureIsBoundToThisContractAndChain() public {
        bytes memory here = keys.publishMessage(id, mlkem, x, holders, h, _sealed());
        SealbookKeys other = new SealbookKeys(ISealbookHouse(address(house)));
        assertTrue(keccak256(here) != keccak256(other.publishMessage(id, mlkem, x, holders, h, _sealed())));
        vm.chainId(1);
        assertTrue(keccak256(here) != keccak256(keys.publishMessage(id, mlkem, x, holders, h, _sealed())));
    }

    function test_issuerWithoutAProvenKeyIsRefused() public {
        FakePqcKeys(KEYS).set(issuer, pk(issuer), false);
        bytes memory sig = _issuerSig();
        vm.prank(issuer);
        vm.expectRevert(abi.encodeWithSelector(SealbookKeys.NoPqKey.selector, issuer));
        keys.publish(id, mlkem, x, holders, h, _sealed(), sig);
    }

    function test_everyHolderNeedsAPqKey() public {
        FakePqcKeys(KEYS).set(holders[1], "", false);
        bytes memory sig = _issuerSig();
        vm.prank(issuer);
        vm.expectRevert(abi.encodeWithSelector(SealbookKeys.NoPqKey.selector, holders[1]));
        keys.publish(id, mlkem, x, holders, h, _sealed(), sig);
    }

    function test_failsClosedWhenThePrecompilesAreOff() public {
        bytes memory sig = _issuerSig();
        vm.etch(VERIFY, address(new Silent()).code);
        vm.prank(issuer);
        vm.expectRevert(SealbookKeys.BadPqSignature.selector);
        keys.publish(id, mlkem, x, holders, h, _sealed(), sig);
        vm.etch(KEYS, address(new Silent()).code);
        vm.prank(issuer);
        vm.expectRevert(abi.encodeWithSelector(SealbookKeys.NoPqKey.selector, holders[0]));
        keys.publish(id, mlkem, x, holders, h, _sealed(), sig);
    }

    function test_keyMustBePublishedBeforeClose() public {
        bytes memory sig = _issuerSig();
        vm.warp(block.timestamp + 3600);
        vm.prank(issuer);
        vm.expectRevert(SealbookKeys.BiddingClosed.selector);
        keys.publish(id, mlkem, x, holders, h, _sealed(), sig);
    }

    function test_badKeysAreRefused() public {
        bytes memory sig = _issuerSig();
        vm.startPrank(issuer);
        vm.expectRevert(SealbookKeys.BadKey.selector);
        keys.publish(id, new bytes(1567), x, holders, h, _sealed(), sig);
        vm.expectRevert(SealbookKeys.BadKey.selector);
        keys.publish(id, mlkem, bytes32(0), holders, h, _sealed(), sig);
        address[3] memory dup = [holders[0], holders[0], holders[2]];
        vm.expectRevert(SealbookKeys.BadKey.selector);
        keys.publish(id, mlkem, x, dup, h, _sealed(), sig);
        vm.stopPrank();
    }

    function test_noShareComesOutWhileBiddingIsOpen() public {
        _publish();
        bytes memory sig = sign(holders[0], keys.releaseMessage(id, 0, h[0]));
        vm.prank(holders[0]);
        vm.expectRevert(SealbookKeys.BiddingRunning.selector);
        keys.release(id, 0, shares[0], sig);
    }

    function test_afterCloseTwoSharesMakeItOpenable() public {
        _publish();
        vm.warp(block.timestamp + 3600);
        _release(0);
        assertFalse(keys.openable(id));
        _release(2);
        assertTrue(keys.openable(id));
        (,,,, bytes[3] memory released, uint8 n) = keys.keyOf(id);
        assertEq(n, 2);
        assertEq(released[0], shares[0]);
        assertEq(released[1].length, 0);
    }

    function test_releaseNeedsTheHoldersOwnPqSignature() public {
        _publish();
        vm.warp(block.timestamp + 3600);
        // Signed by someone else's key, or for another share index.
        bytes memory wrongKey = sign(thief, keys.releaseMessage(id, 0, h[0]));
        bytes memory wrongIndex = sign(holders[0], keys.releaseMessage(id, 1, h[0]));
        vm.startPrank(holders[0]);
        vm.expectRevert(SealbookKeys.BadPqSignature.selector);
        keys.release(id, 0, shares[0], wrongKey);
        vm.expectRevert(SealbookKeys.BadPqSignature.selector);
        keys.release(id, 0, shares[0], wrongIndex);
        vm.stopPrank();
        _release(0);
    }

    function test_onlyTheRightHolderWithTheRightShare() public {
        _publish();
        vm.warp(block.timestamp + 3600);
        bytes memory sig0 = sign(holders[0], keys.releaseMessage(id, 0, h[0]));
        vm.prank(holders[1]);
        vm.expectRevert(SealbookKeys.NotHolder.selector);
        keys.release(id, 0, shares[0], sig0);
        vm.prank(holders[0]);
        vm.expectRevert(SealbookKeys.ShareMismatch.selector);
        keys.release(id, 0, bytes("forged"), sig0);
        _release(0);
        vm.prank(holders[0]);
        vm.expectRevert(SealbookKeys.AlreadyReleased.selector);
        keys.release(id, 0, shares[0], sig0);
        vm.prank(holders[0]);
        vm.expectRevert(SealbookKeys.NotHolder.selector);
        keys.release(id, 5, shares[0], sig0);
    }

    function test_noKeyNoRelease() public {
        vm.warp(block.timestamp + 3600);
        vm.prank(holders[0]);
        vm.expectRevert(SealbookKeys.NoKey.selector);
        keys.release(id, 0, shares[0], "");
    }
}
