// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Script, console} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";

import {AHandCore} from "../src/AHandCore.sol";
import {AHandGuardFactory} from "../src/guard/AHandGuardFactory.sol";
import {IHandNameReader} from "../src/guard/IAHandGuard.sol";
import {ENSv2HandNameReader, IHandSpawnerNames} from "../src/guard/ENSv2HandNameReader.sol";

/// @dev Both deployments go by CREATE2 through the deterministic deployer, so an address follows
///      from its constructor arguments and this commit's code, not from who sends it, and running
///      again changes nothing.
abstract contract Create2Once is Script {
    /// @dev Deploys `initcode` with `salt`, or returns what is already at its address.
    function _once(bytes32 salt, bytes memory initcode) internal returns (address deployed) {
        require(CREATE2_FACTORY.code.length != 0, "no CREATE2 deployer at 0x4e59...956C on this chain");
        deployed = vm.computeCreate2Address(salt, keccak256(initcode), CREATE2_FACTORY);
        if (deployed.code.length != 0) return deployed;
        (bool ok,) = CREATE2_FACTORY.call(abi.encodePacked(salt, initcode));
        require(ok && deployed.code.length != 0, "the contract did not deploy");
    }

    function _writes() internal view returns (bool) {
        return vm.isContext(VmSafe.ForgeContext.ScriptBroadcast) || vm.isContext(VmSafe.ForgeContext.ScriptResume);
    }
}

/// @notice Deploys the Hand name reader on Ethereum Sepolia over the mod's AHandSpawner and ENSv2's
///         UniversalResolver. Prints its address, the HAND_NAMES of `DeployGuard`.
///
///         MOD_SPAWNER=<AHandSpawner> forge script script/DeployGuard.s.sol:DeployHandNames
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

/// @notice Deploys AHandGuardFactory (and with it the guard implementation) over the chain's Core,
///         Circle's USDC and the Hand name reader HAND_NAMES (no default: the award must check the
///         Hand's name). Core is read from deployments/<chainId>.json if there is one, else its
///         CREATE2 address, the same on every chain; GUARD_CORE / GUARD_USDC override. Writes
///         deployments/<chainId>-guard.json on --broadcast.
///
///         HAND_NAMES=<reader> forge script script/DeployGuard.s.sol:DeployGuard
///           --rpc-url <sepolia> --account default --sender <owner> --broadcast --skip-simulation --slow
contract DeployGuard is Create2Once {
    /// @notice The salt of the factory's CREATE2 deployment.
    bytes32 public constant SALT = keccak256("aHand.guard/1");
    /// @notice Core's CREATE2 address as this tree builds it (script/Deploy.s.sol), where no deployment
    ///         record names one: Ethereum Sepolia.
    address public constant CORE = 0xA04fBac5B6e3DB6f4a2e077A79452C8C460eb9A7;

    function run() external returns (AHandGuardFactory factory) {
        string memory chain = vm.toString(block.chainid);
        string memory record = string.concat("deployments/", chain, ".json");
        address coreDefault = vm.isFile(record) ? vm.parseJsonAddress(vm.readFile(record), ".core") : CORE;
        AHandCore core = AHandCore(vm.envOr("GUARD_CORE", coreDefault));
        address usdc = vm.envOr("GUARD_USDC", circleUsdc(block.chainid));
        IHandNameReader names = IHandNameReader(vm.envAddress("HAND_NAMES"));
        require(address(core).code.length != 0, "DeployGuard: no Core at that address on this chain");
        require(usdc.code.length != 0, "DeployGuard: no USDC at that address on this chain");
        require(address(names).code.length != 0, "DeployGuard: no reader at HAND_NAMES on this chain");

        uint256 startBlock = block.number;
        vm.startBroadcast();
        factory = deploy(core, usdc, names);
        vm.stopBroadcast();

        string memory json = _json(chain, factory, core, usdc, names, startBlock);
        if (!_writes()) {
            console.log("dry run: nothing written; with --broadcast deployments/%s-guard.json would hold:", chain);
            console.log(json);
            return factory;
        }
        vm.writeJson(json, string.concat("deployments/", chain, "-guard.json"));
    }

    function _json(
        string memory chain,
        AHandGuardFactory factory,
        AHandCore core,
        address usdc,
        IHandNameReader names,
        uint256 startBlock
    ) internal view returns (string memory) {
        string memory head = string.concat(
            '{"chainId":',
            chain,
            ',"factory":"',
            vm.toString(address(factory)),
            '","impl":"',
            vm.toString(factory.IMPL()),
            '","core":"',
            vm.toString(address(core)),
            '","usdc":"',
            vm.toString(usdc)
        );
        return string.concat(
            head,
            '","names":"',
            vm.toString(address(names)),
            '","salt":"',
            vm.toString(SALT),
            '","implCodeHash":"',
            vm.toString(factory.IMPL().codehash),
            '","deployBlock":',
            vm.toString(startBlock),
            "}"
        );
    }

    /// @notice Where `deploy(core, usdc, names)` puts the factory.
    function predict(AHandCore core, address usdc, IHandNameReader names) public pure returns (address) {
        return vm.computeCreate2Address(SALT, keccak256(_initcode(core, usdc, names)), CREATE2_FACTORY);
    }

    /// @notice Deploys the factory over `core`, `usdc` and `names`, or returns it if it is already there.
    function deploy(AHandCore core, address usdc, IHandNameReader names) public returns (AHandGuardFactory) {
        return AHandGuardFactory(_once(SALT, _initcode(core, usdc, names)));
    }

    /// @notice Circle's USDC on Base, Base Sepolia and Ethereum Sepolia; the zero address elsewhere.
    function circleUsdc(uint256 chainId) public pure returns (address) {
        if (chainId == 8453) return 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
        if (chainId == 84532) return 0x036CbD53842c5426634e7929541eC2318f3dCF7e;
        if (chainId == 11155111) return 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238;
        return address(0);
    }

    function _initcode(AHandCore core, address usdc, IHandNameReader names) private pure returns (bytes memory) {
        return abi.encodePacked(type(AHandGuardFactory).creationCode, abi.encode(core, usdc, names));
    }
}
