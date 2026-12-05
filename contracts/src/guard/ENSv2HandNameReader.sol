// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {IHandNameReader} from "./IAHandGuard.sol";

/// @notice The one call the reader makes on the spawner (periphery/src/AHandSpawner.sol).
interface IHandSpawnerNames {
    function dnsNameOf(uint256 handId) external view returns (bytes memory);
}

/// @title  ENSv2HandNameReader
/// @notice Reads a Hand's name on the chain where ENSv2 lives (Ethereum Sepolia): the spawner gives
///         the name in DNS wire format, the UniversalResolver its `addr(node)`. Anything but a
///         plain on-chain answer of one address reads as address(0): a name that expired or was
///         unregistered, an offchain lookup (`OffchainLookup` revert), a resolver that is down or
///         answers garbage. So the guard's award fails closed whenever the name cannot vouch for K.
contract ENSv2HandNameReader is IHandNameReader {
    IHandSpawnerNames public immutable SPAWNER;
    /// @notice ENSv2 UniversalResolver: `resolve(bytes name, bytes data) returns (bytes, address)`.
    address public immutable UNIVERSAL_RESOLVER;

    error ZeroAddress();

    constructor(IHandSpawnerNames spawner, address universalResolver) {
        if (address(spawner) == address(0) || universalResolver == address(0)) revert ZeroAddress();
        SPAWNER = spawner;
        UNIVERSAL_RESOLVER = universalResolver;
    }

    function keyOf(uint256 handId) external view returns (address) {
        bytes memory name;
        try SPAWNER.dnsNameOf(handId) returns (bytes memory n) {
            name = n;
        } catch {
            return address(0);
        }
        (bool wellFormed, bytes32 node) = namehash(name);
        if (!wellFormed) return address(0);

        (bool ok, bytes memory ret) = UNIVERSAL_RESOLVER.staticcall(
            abi.encodeWithSignature("resolve(bytes,bytes)", name, abi.encodeWithSelector(0x3b3b57de, node))
        );
        if (!ok) return address(0);
        return _addressFrom(ret);
    }

    /// @notice The ENS namehash of a name in DNS wire format; `wellFormed` is false if the labels
    ///         run past its end or it does not end with the empty root label.
    function namehash(bytes memory name) public pure returns (bool wellFormed, bytes32 node) {
        return _namehash(name, 0);
    }

    function _namehash(bytes memory name, uint256 at) private pure returns (bool, bytes32) {
        if (at >= name.length) return (false, bytes32(0));
        uint256 len = uint8(name[at]);
        if (len == 0) return (at + 1 == name.length, bytes32(0));
        if (at + 1 + len > name.length) return (false, bytes32(0));
        (bool ok, bytes32 parent) = _namehash(name, at + 1 + len);
        if (!ok) return (false, bytes32(0));
        bytes32 label;
        assembly ("memory-safe") {
            label := keccak256(add(add(name, 33), at), len)
        }
        return (true, keccak256(abi.encodePacked(parent, label)));
    }

    /// @dev `ret` is the ABI encoding of (bytes answer, address resolver); the answer must be one
    ///      32-byte word holding an address. Read by hand, so malformed data gives address(0), not a revert.
    function _addressFrom(bytes memory ret) private pure returns (address) {
        if (ret.length < 128) return address(0);
        uint256 offset;
        uint256 len;
        uint256 word;
        assembly ("memory-safe") {
            offset := mload(add(ret, 32))
        }
        if (offset != 64) return address(0);
        assembly ("memory-safe") {
            len := mload(add(ret, 96))
        }
        if (len != 32) return address(0);
        assembly ("memory-safe") {
            word := mload(add(ret, 128))
        }
        if (word >> 160 != 0) return address(0);
        return address(uint160(word));
    }
}
