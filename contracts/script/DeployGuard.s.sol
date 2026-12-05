// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Script, console} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";

import {AHandCore} from "../src/AHandCore.sol";
import {AHandGuardFactory} from "../src/guard/AHandGuardFactory.sol";
import {IHandNameReader} from "../src/guard/IAHandGuard.sol";
import {ENSv2HandNameReader, IHandSpawnerNames} from "../src/guard/ENSv2HandNameReader.sol";
import {StandHandNameReader} from "../src/guard/StandHandNameReader.sol";

/// @notice What the deploy scripts ask the mod's AHandSpawner (periphery/src/AHandSpawner.sol): the
///         chain and the Core whose Hands it names. A name it spawns is h<HANDS_CHAIN_ID>-<core8>-<id>.
interface IHandSpawnerOrigin {
    function HANDS_CHAIN_ID() external view returns (uint256);
    function CORE() external view returns (address);
}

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

    /// @notice The chain and the Core whose Hands `spawner` names; reverts if it does not say.
    function spawnerOrigin(address spawner) public view returns (uint256 chainId, address spawnerCore) {
        require(spawner.code.length != 0, "no spawner at that address on this chain");
        try IHandSpawnerOrigin(spawner).HANDS_CHAIN_ID() returns (uint256 c) {
            chainId = c;
        } catch {
            revert("the spawner does not say its HANDS_CHAIN_ID");
        }
        try IHandSpawnerOrigin(spawner).CORE() returns (address c) {
            spawnerCore = c;
        } catch {
            revert("the spawner does not say its CORE");
        }
    }

    function _writes() internal view returns (bool) {
        return vm.isContext(VmSafe.ForgeContext.ScriptBroadcast) || vm.isContext(VmSafe.ForgeContext.ScriptResume);
    }
}

/// @notice Deploys AHandGuardFactory (and with it the guard implementation) over the chain's Core,
///         Circle's USDC and the Hand name reader HAND_NAMES, if the chain has one. Core is read from
///         deployments/<chainId>.json if there is one, else its CREATE2 address, the same on every
///         chain; GUARD_CORE / GUARD_USDC override. Writes deployments/<chainId>-guard.json on
///         --broadcast; its "names" is the reader, the zero address when there is none.
///         HAND_NAMES must be set on every chain but two, to a reader or to the zero address for
///         none (with none the mod's award checks no name on that chain). The two: on the local
///         stand (31337) an unset HAND_NAMES deploys a StandHandNameReader whose namer is STAND_NAMER
///         (default: the sender) and uses that, and on Base Sepolia (84532) it means no reader, as
///         the factory there was deployed.
///         A HAND_NAMES that names a reader must, off the local chain, be an ENSv2HandNameReader over
///         a spawner that names this Core's Hands (`checkNames`): a reader over another Core's spawner
///         would read names the mod never spawns, and every award would revert NameGone, for good.
///
///         The record is written while forge runs the script, before it broadcasts: off the local
///         chain deploy it with script/deploy-guard.sh, which puts back what stood there if the
///         broadcast fails, so the record never names a factory with no code:
///         [HAND_NAMES=<reader>] bash script/deploy-guard.sh <rpc-url> --account default --sender <owner>
contract DeployGuard is Create2Once {
    /// @notice The salt of the factory's CREATE2 deployment.
    bytes32 public constant SALT = keccak256("aHand.guard/1");
    /// @notice Core's CREATE2 address as this tree builds it (script/Deploy.s.sol), where no deployment
    ///         record names one: Ethereum Sepolia.
    address public constant CORE = 0xA04fBac5B6e3DB6f4a2e077A79452C8C460eb9A7;
    /// @notice The salt of the stand reader's CREATE2 deployment.
    bytes32 public constant STAND_NAMES_SALT = keccak256("aHand.guard.names.stand/1");
    uint256 constant LOCAL_CHAIN_ID = 31337;
    /// @dev Base Sepolia, whose factory was deployed with no reader before HAND_NAMES was required.
    uint256 constant BASE_SEPOLIA_CHAIN_ID = 84532;

    function run() external returns (AHandGuardFactory factory) {
        string memory chain = vm.toString(block.chainid);
        string memory record = string.concat("deployments/", chain, ".json");
        address coreDefault = vm.isFile(record) ? vm.parseJsonAddress(vm.readFile(record), ".core") : CORE;
        AHandCore core = AHandCore(vm.envOr("GUARD_CORE", coreDefault));
        address usdc = vm.envOr("GUARD_USDC", circleUsdc(block.chainid));
        (bool stand, IHandNameReader names) = chosenNames(vm.envOr("HAND_NAMES", string("")));
        require(address(core).code.length != 0, "DeployGuard: no Core at that address on this chain");
        require(usdc.code.length != 0, "DeployGuard: no USDC at that address on this chain");
        checkNames(core, names);
        if (!stand && address(names) == address(0)) {
            console.log("no Hand name reader on chain %s: the mod's award will check no name", chain);
        }

        uint256 startBlock = block.number;
        vm.startBroadcast();
        if (stand) names = deployStandNames(vm.envOr("STAND_NAMER", msg.sender));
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

    /// @notice What HAND_NAMES chooses. Unset or empty: the stand reader on chain 31337 (`stand`,
    ///         which `run` then deploys), no reader on Base Sepolia (84532), and a refusal on any other
    ///         chain, where leaving it out must not quietly deploy a factory that checks no name. Set:
    ///         the reader at that address, and the zero address is no reader on any chain, 31337 too.
    function chosenNames(string memory handNames) public view returns (bool stand, IHandNameReader names) {
        if (bytes(handNames).length == 0) {
            require(
                block.chainid == LOCAL_CHAIN_ID || block.chainid == BASE_SEPOLIA_CHAIN_ID,
                "DeployGuard: set HAND_NAMES on this chain: a reader, or the zero address for none"
            );
            return (block.chainid == LOCAL_CHAIN_ID, IHandNameReader(address(0)));
        }
        names = IHandNameReader(vm.parseAddress(handNames));
    }

    /// @notice Passes no reader, the zero address. Refuses a reader with no code, and off the local
    ///         chain one that is not an ENSv2HandNameReader over a spawner of `core`'s Hands on this chain.
    function checkNames(AHandCore core, IHandNameReader names) public view {
        if (address(names) == address(0)) return;
        require(address(names).code.length != 0, "DeployGuard: no reader at HAND_NAMES on this chain");
        if (block.chainid == LOCAL_CHAIN_ID) return;
        address spawner;
        try ENSv2HandNameReader(address(names)).SPAWNER() returns (IHandSpawnerNames s) {
            spawner = address(s);
        } catch {
            revert("DeployGuard: HAND_NAMES is not an ENSv2HandNameReader");
        }
        (uint256 chainId, address spawnerCore) = spawnerOrigin(spawner);
        require(chainId == block.chainid, "DeployGuard: HAND_NAMES reads a spawner of another chain's Hands");
        require(spawnerCore == address(core), "DeployGuard: HAND_NAMES reads a spawner of another Core's Hands");
    }

    /// @notice The local stand's reader for `namer`, deployed if it is not there yet. Chain 31337 only.
    function deployStandNames(address namer) public returns (StandHandNameReader) {
        require(block.chainid == LOCAL_CHAIN_ID, "DeployGuard: the stand reader is for chain 31337 only");
        return StandHandNameReader(
            _once(STAND_NAMES_SALT, abi.encodePacked(type(StandHandNameReader).creationCode, abi.encode(namer)))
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
