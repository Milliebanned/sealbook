// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Reads QoreChain's pqcKeyStatus precompile (0x...0a02): whether an
/// account has a post-quantum (ML-DSA) key registered on chain.
library PqcKeys {
    /// Written in lowercase: solc rejects the mixed-case form as a bad checksum.
    address internal constant KEY_STATUS = 0x0000000000000000000000000000000000000a02;

    struct Status {
        bool registered;
        uint8 algorithmId;
        bool possessionProven;
    }

    /// An inactive precompile answers with empty data; that reads as "no key",
    /// so every check fails closed.
    function status(address account) internal view returns (Status memory s) {
        (bool ok, bytes memory ret) = KEY_STATUS.staticcall(abi.encodeWithSignature("pqcKeyStatus(address)", account));
        if (!ok || ret.length < 128) return s;
        (bool registered, uint8 algorithmId,, bool possessionProven) = abi.decode(ret, (bool, uint8, bytes, bool));
        s = Status(registered, algorithmId, possessionProven);
    }

    function hasKey(address account) internal view returns (bool) {
        return status(account).registered;
    }
}
