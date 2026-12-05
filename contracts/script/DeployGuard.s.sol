// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Script, console} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";

import {AHandCore} from "../src/AHandCore.sol";
import {AHandGuardFactory} from "../src/guard/AHandGuardFactory.sol";

/// @notice Deploys AHandGuardFactory (and with it the guard implementation) over the chain's Core
///         and Circle's USDC, by CREATE2 through the deterministic deployer
///         (0x4e59b44847b379578588920cA78FbF26c0B4956C): the address follows from Core, USDC and
///         this commit's code, not from who sends it. Idempotent: an existing factory is kept.
///         Core is read from deployments/<chainId>.json, USDC from `circleUsdc`; either can be
///         overridden with GUARD_CORE / GUARD_USDC. Writes deployments/<chainId>-guard.json on
///         --broadcast. Sign with a test key (`--private-key`), never an owner's keystore:
///
///         forge script script/DeployGuard.s.sol --rpc-url <base sepolia> --private-key <judge-admin> --broadcast
contract DeployGuard is Script {
    /// @notice The salt of the factory's CREATE2 deployment.
    bytes32 public constant SALT = keccak256("aHand.guard/1");

    function run() external returns (AHandGuardFactory factory) {
        string memory chain = vm.toString(block.chainid);
        AHandCore core = AHandCore(
            vm.envOr(
                "GUARD_CORE", vm.parseJsonAddress(vm.readFile(string.concat("deployments/", chain, ".json")), ".core")
            )
        );
        address usdc = vm.envOr("GUARD_USDC", circleUsdc(block.chainid));
        require(address(core).code.length != 0, "DeployGuard: no Core at that address on this chain");
        require(usdc.code.length != 0, "DeployGuard: no USDC at that address on this chain");

        uint256 startBlock = block.number;
        vm.startBroadcast();
        factory = deploy(core, usdc);
        vm.stopBroadcast();

        string memory json = string.concat(
            '{"chainId":',
            chain,
            ',"factory":"',
            vm.toString(address(factory)),
            '","impl":"',
            vm.toString(factory.IMPL()),
            '","core":"',
            vm.toString(address(core)),
            '","usdc":"',
            vm.toString(usdc),
            '","salt":"',
            vm.toString(SALT),
            '","implCodeHash":"',
            vm.toString(factory.IMPL().codehash),
            '","deployBlock":',
            vm.toString(startBlock),
            "}"
        );
        bool writes =
            vm.isContext(VmSafe.ForgeContext.ScriptBroadcast) || vm.isContext(VmSafe.ForgeContext.ScriptResume);
        if (!writes) {
            console.log("dry run: nothing written; with --broadcast deployments/%s-guard.json would hold:", chain);
            console.log(json);
            return factory;
        }
        vm.writeJson(json, string.concat("deployments/", chain, "-guard.json"));
    }

    /// @notice Where `deploy(core, usdc)` puts the factory.
    function predict(AHandCore core, address usdc) public pure returns (address) {
        return vm.computeCreate2Address(SALT, keccak256(_initcode(core, usdc)), CREATE2_FACTORY);
    }

    /// @notice Deploys the factory over `core` and `usdc`, or returns it if it is already there.
    function deploy(AHandCore core, address usdc) public returns (AHandGuardFactory) {
        require(CREATE2_FACTORY.code.length != 0, "DeployGuard: no CREATE2 deployer at 0x4e59...956C on this chain");
        address predicted = predict(core, usdc);
        if (predicted.code.length == 0) {
            (bool ok,) = CREATE2_FACTORY.call(abi.encodePacked(SALT, _initcode(core, usdc)));
            require(ok && predicted.code.length != 0, "DeployGuard: the factory did not deploy");
        }
        return AHandGuardFactory(predicted);
    }

    /// @notice Circle's USDC on Base and Base Sepolia; the zero address elsewhere.
    function circleUsdc(uint256 chainId) public pure returns (address) {
        if (chainId == 8453) return 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
        if (chainId == 84532) return 0x036CbD53842c5426634e7929541eC2318f3dCF7e;
        return address(0);
    }

    function _initcode(AHandCore core, address usdc) private pure returns (bytes memory) {
        return abi.encodePacked(type(AHandGuardFactory).creationCode, abi.encode(core, usdc));
    }
}
