// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {console} from "forge-std/Script.sol";

import {ENSv2HandNameReader, IHandSpawnerNames} from "../src/guard/ENSv2HandNameReader.sol";
import {Create2Once} from "./DeployGuard.s.sol";

/// @notice Deploys the Hand name reader on Ethereum Sepolia over the mod's AHandSpawner and ENSv2's
///         UniversalResolver. Prints its address, the HAND_NAMES of `DeployGuard`.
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
        require(address(spawner).code.length != 0, "DeployHandNames: no spawner at MOD_SPAWNER");
        vm.startBroadcast();
        reader = deploy(spawner, UNIVERSAL_RESOLVER);
        vm.stopBroadcast();
        console.log("HAND_NAMES", address(reader));
    }

    function deploy(IHandSpawnerNames spawner, address ur) public returns (ENSv2HandNameReader) {
        return ENSv2HandNameReader(
            _once(SALT, abi.encodePacked(type(ENSv2HandNameReader).creationCode, abi.encode(spawner, ur)))
        );
    }
}
