// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {IHandNameReader} from "./IAHandGuard.sol";

/// @title  StandHandNameReader
/// @notice The local stand's Hand names (chain 31337, no ENS): one account, the namer, points a
///         Hand's name at a key until an expiry, as the mod's spawner does on Ethereum Sepolia.
///         The guard checks it exactly as it checks a real name, so the stand's award goes through
///         the same gate. `DeployGuard` deploys it only on chain 31337; it vouches for nothing anywhere else.
contract StandHandNameReader is IHandNameReader {
    struct Name {
        address key;
        uint64 expiry;
    }

    address public immutable NAMER;
    mapping(uint256 handId => Name) public names;

    event Named(uint256 indexed handId, address key, uint64 expiry);

    error NotNamer();

    constructor(address namer) {
        NAMER = namer;
    }

    /// @notice Points the name of Hand `handId` at `key` until `expiry`. Only the namer.
    function name(uint256 handId, address key, uint64 expiry) external {
        if (msg.sender != NAMER) revert NotNamer();
        names[handId] = Name(key, expiry);
        emit Named(handId, key, expiry);
    }

    function keyOf(uint256 handId) external view returns (address) {
        Name memory n = names[handId];
        return block.timestamp < n.expiry ? n.key : address(0);
    }
}
