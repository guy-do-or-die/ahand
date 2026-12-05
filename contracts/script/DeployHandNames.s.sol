// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {console} from "forge-std/Script.sol";

import {ENSv2HandNameReader, IHandSpawnerNames} from "../src/guard/ENSv2HandNameReader.sol";
import {Create2Once} from "./DeployGuard.s.sol";

/// @notice Deploys the Hand name reader on Ethereum Sepolia over the mod's AHandSpawner and ENSv2's
///         UniversalResolver. Prints its address, the HAND_NAMES of `DeployGuard`, and the Core whose
///         Hands the spawner names, which must be the Core `DeployGuard` deploys over. Refuses a spawner
///         of another chain's Hands: the reader is immutable over it, and so is every guard over the reader.
///
///         MOD_SPAWNER=<AHandSpawner> forge script script/DeployHandNames.s.sol
///           --rpc-url <sepolia> --account default --sender <owner> --broadcast --skip-simulation --slow
///         (--skip-simulation: forge's own gas estimate for a CREATE2 deployment ran out of gas on Sepolia)
contract DeployHandNames is Create2Once {
    bytes32 public constant SALT = keccak256("aHand.guard.names/1");
    /// @notice ENSv2 UniversalResolver on Ethereum Sepolia.
    address public constant UNIVERSAL_RESOLVER = 0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe;

    function run() external returns (ENSv2HandNameReader reader) {
        require(block.chainid == 11155111, "DeployHandNames: ENSv2 is read on Ethereum Sepolia");
        IHandSpawnerNames spawner = IHandSpawnerNames(vm.envAddress("MOD_SPAWNER"));
        address core = check(spawner);
        vm.startBroadcast();
        reader = deploy(spawner, UNIVERSAL_RESOLVER);
        vm.stopBroadcast();
        console.log("HAND_NAMES", address(reader));
        console.log("over the spawner of Core", core);
    }

    /// @notice Refuses a spawner that names another chain's Hands; returns the Core whose Hands it names.
    function check(IHandSpawnerNames spawner) public view returns (address core) {
        uint256 chainId;
        (chainId, core) = spawnerOrigin(address(spawner));
        require(chainId == block.chainid, "DeployHandNames: MOD_SPAWNER names another chain's Hands");
    }

    function deploy(IHandSpawnerNames spawner, address ur) public returns (ENSv2HandNameReader) {
        return ENSv2HandNameReader(
            _once(SALT, abi.encodePacked(type(ENSv2HandNameReader).creationCode, abi.encode(spawner, ur)))
        );
    }
}
