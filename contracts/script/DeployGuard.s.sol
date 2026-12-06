// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Script, console} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";

import {AHandCore} from "../src/AHandCore.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {AHandGuardFactory} from "../src/guard/AHandGuardFactory.sol";

/// @dev A deployment goes by CREATE2 through the deterministic deployer, so its address follows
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

/// @notice Deploys AHandGuardFactory (and with it the guard implementation) over the chain's Core
///         and a measure, Circle's USDC where the chain has it. Core is read from deployments/<chainId>.json
///         if there is one, else its CREATE2 address, the same on every chain; GUARD_CORE / GUARD_MEASURE override. Writes
///         deployments/<chainId>-guard.json on --broadcast.
///
///         The record is written while forge runs the script, before it broadcasts: off the local
///         chain deploy it with script/deploy-guard.sh, which puts back what stood there if the
///         broadcast fails, so the record never names a factory with no code:
///         bash script/deploy-guard.sh <rpc-url> --account default --sender <owner>
contract DeployGuard is Create2Once {
    /// @notice The salt of the factory's CREATE2 deployment.
    bytes32 public constant SALT = keccak256("aHand.guard/1");
    /// @notice Core's CREATE2 address as this tree builds it (script/Deploy.s.sol), where no deployment
    ///         record names one.
    address public constant CORE = 0xA04fBac5B6e3DB6f4a2e077A79452C8C460eb9A7;

    function run() external returns (AHandGuardFactory factory) {
        string memory chain = vm.toString(block.chainid);
        string memory record = string.concat("deployments/", chain, ".json");
        address coreDefault = vm.isFile(record) ? vm.parseJsonAddress(vm.readFile(record), ".core") : CORE;
        AHandCore core = AHandCore(vm.envOr("GUARD_CORE", coreDefault));
        address measure = vm.envOr("GUARD_MEASURE", circleUsdc(block.chainid));
        require(address(core).code.length != 0, "DeployGuard: no Core at that address on this chain");
        require(measure.code.length != 0, "DeployGuard: no measure at that address on this chain");

        uint256 startBlock = block.number;
        vm.startBroadcast();
        factory = deploy(core, measure);
        vm.stopBroadcast();

        string memory json = _json(chain, factory, core, measure, startBlock);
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
        address measure,
        uint256 startBlock
    ) internal view returns (string memory) {
        string memory head = string.concat(
            '{"chainId":',
            chain,
            ',"factory":"',
            vm.toString(address(factory)),
            '","implementation":"',
            vm.toString(factory.implementation()),
            '","core":"',
            vm.toString(address(core)),
            '","measure":"',
            vm.toString(measure)
        );
        return string.concat(
            head,
            '","salt":"',
            vm.toString(SALT),
            '","implementationCodeHash":"',
            vm.toString(factory.implementation().codehash),
            '","deployBlock":',
            vm.toString(startBlock),
            "}"
        );
    }

    /// @notice Where `deploy(core, measure)` puts the factory.
    function predict(AHandCore core, address measure) public pure returns (address) {
        return vm.computeCreate2Address(SALT, keccak256(_initcode(core, measure)), CREATE2_FACTORY);
    }

    /// @notice Deploys the factory over `core` and `measure`, or returns it if it is already there.
    function deploy(AHandCore core, address measure) public returns (AHandGuardFactory) {
        return AHandGuardFactory(_once(SALT, _initcode(core, measure)));
    }

    /// @notice Circle's USDC on Base, Base Sepolia and Ethereum Sepolia; the zero address elsewhere.
    function circleUsdc(uint256 chainId) public pure returns (address) {
        if (chainId == 8453) return 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
        if (chainId == 84532) return 0x036CbD53842c5426634e7929541eC2318f3dCF7e;
        if (chainId == 11155111) return 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238;
        return address(0);
    }

    function _initcode(AHandCore core, address measure) private pure returns (bytes memory) {
        return abi.encodePacked(type(AHandGuardFactory).creationCode, abi.encode(core, IERC20(measure)));
    }
}
