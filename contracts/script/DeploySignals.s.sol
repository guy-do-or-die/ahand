// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Script} from "forge-std/Script.sol";
import {console} from "forge-std/console.sol";
import {VmSafe} from "forge-std/Vm.sol";

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {AHandCore} from "../src/AHandCore.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {AHandSignalsMeta} from "../src/AHandSignalsMeta.sol";

/// @notice Deploys AHandSignalsMeta and then AHandSignals beside a Core that is already there,
///         both by CREATE2 through the deterministic deployer
///         (0x4e59b44847b379578588920cA78FbF26c0B4956C) with named salts. The address of the
///         metadata contract follows from its initcode alone. The address of Signals follows
///         from its initcode and its six constructor arguments: the Core it reads, its owner,
///         the measure, the token donations are measured in, Uniswap's SwapRouter02 and
///         PoolManager, and the metadata contract. Running it again with the same six is
///         harmless: what is already there is kept.
///
///         Core is the one recorded for this chain in `deployments/<chainId>.json`, or the
///         address in `SIGNALS_CORE`. The owner is the address in `SIGNALS_OWNER`, or the
///         sender. The measure is Circle's USDC of the chain (`circleUsdc`), or the address in
///         `SIGNALS_MEASURE` on a chain it does not know. The two Uniswap contracts are the
///         chain's (`uniswap`), or `SIGNALS_SWAP_ROUTER` and `SIGNALS_POOL_MANAGER` on a chain it
///         does not know. Signals is not finished: this deployment
///         is for a test network.
///
///         With --broadcast (or --resume) it writes the deployment JSON (described in
///         deployments/README.md) to `DEPLOY_OUT`, default `deployments/<chainId>-signals.json`;
///         a dry run writes nothing and prints it. Off the local chain an existing file is never
///         overwritten unless `DEPLOY_OVERWRITE=true`. `DEPLOY_COMMIT` and `DEPLOY_DIRTY` fill
///         `commit` and `dirty` (script/deploy-signals.sh sets them from git).
///
///         bash script/deploy-signals.sh <rpc-url> --account <name> --sender <address>
contract DeploySignals is Script {
    bytes32 public constant META_SALT = keccak256("aHand.signals.meta/1");
    bytes32 public constant SIGNALS_SALT = keccak256("aHand.signals/1");

    uint256 internal constant LOCAL_CHAIN_ID = 31337;
    string internal constant ANVIL_MNEMONIC = "test test test test test test test test test test test junk";

    /// @dev The compiler settings both contracts are built with, written into the JSON and
    ///      compared with foundry.toml by script/check-signals-deployment.sh.
    string internal constant SOLC = "0.8.35";
    uint256 internal constant OPTIMIZER_RUNS = 200;
    string internal constant EVM_VERSION = "prague";
    string internal constant OZ_VERSION = "5.6.1";
    /// @dev The Uniswap v4-core release AHandSignals imports its v4 types from, and its commit.
    string internal constant V4_CORE_VERSION = "v4.0.0";

    /// @notice The two Uniswap contracts Signals swaps through.
    struct Uniswap {
        ISwapRouter02 swapRouter;
        IPoolManager poolManager;
    }

    struct SignalsDeployment {
        AHandCore core;
        address owner;
        IERC20 measure;
        ISwapRouter02 swapRouter;
        IPoolManager poolManager;
        AHandSignalsMeta meta;
        bytes32 metaInitcodeHash;
        bytes32 metaRuntimeHash;
        AHandSignals signals;
        /// @dev Of the creation code followed by the six constructor arguments.
        bytes32 signalsInitcodeHash;
        bytes32 signalsRuntimeHash;
        /// @dev A block at or before the one holding the deployment of Signals: the next block
        ///      when this run deploys it; when Signals was already there, what an earlier run
        ///      wrote to the same file, else 0.
        uint256 deployBlock;
    }

    function run() external returns (SignalsDeployment memory d) {
        string memory chain = vm.toString(block.chainid);
        string memory out = vm.envOr("DEPLOY_OUT", string.concat("deployments/", chain, "-signals.json"));
        bool local = block.chainid == LOCAL_CHAIN_ID;
        bool writes =
            vm.isContext(VmSafe.ForgeContext.ScriptBroadcast) || vm.isContext(VmSafe.ForgeContext.ScriptResume);
        // Checked before any transaction, so that a refused write leaves the chain untouched too.
        require(
            local || !writes || !vm.isFile(out) || vm.envOr("DEPLOY_OVERWRITE", false),
            "DeploySignals: the deployment file exists; set DEPLOY_OVERWRITE=true to write it again, or DEPLOY_OUT elsewhere"
        );

        AHandCore core =
            AHandCore(vm.envOr("SIGNALS_CORE", _recordedCore(string.concat("deployments/", chain, ".json"))));

        IERC20 measure = IERC20(vm.envOr("SIGNALS_MEASURE", circleUsdc(block.chainid)));
        Uniswap memory known = uniswap(block.chainid);
        Uniswap memory swaps = Uniswap(
            ISwapRouter02(vm.envOr("SIGNALS_SWAP_ROUTER", address(known.swapRouter))),
            IPoolManager(vm.envOr("SIGNALS_POOL_MANAGER", address(known.poolManager)))
        );

        if (local && msg.sender == DEFAULT_SENDER) vm.startBroadcast(vm.deriveKey(ANVIL_MNEMONIC, 0));
        else vm.startBroadcast();
        (, address sender,) = vm.readCallers();
        d = deploy(core, vm.envOr("SIGNALS_OWNER", sender), measure, swaps);
        vm.stopBroadcast();

        if (d.deployBlock == 0) d.deployBlock = _previousDeployBlock(out, address(d.signals));
        string memory json = toJson(d, vm.envOr("DEPLOY_COMMIT", string("")), vm.envOr("DEPLOY_DIRTY", string("")));
        if (!writes) {
            console.log("dry run: nothing written to %s; with --broadcast it would hold:", out);
            console.log(json);
            return d;
        }
        vm.createDir("deployments", true);
        vm.writeJson(json, out);
    }

    /// @notice Deploys what is missing and returns where everything is. Called inside a broadcast.
    function deploy(
        AHandCore core,
        address owner,
        IERC20 measure,
        Uniswap memory swaps
    ) public returns (SignalsDeployment memory d) {
        require(CREATE2_FACTORY.code.length != 0, "DeploySignals: no CREATE2 deployer at 0x4e59...956C on this chain");
        require(address(core).code.length != 0, "DeploySignals: no Core at the address given");
        address known = circleUsdc(block.chainid);
        require(
            known == address(0) || address(measure) == known,
            "DeploySignals: on this chain the measure is Circle's USDC, at the address circleUsdc gives"
        );
        require(
            address(measure).code.length != 0,
            "DeploySignals: no token at the measure address given; set SIGNALS_MEASURE"
        );
        Uniswap memory knownSwaps = uniswap(block.chainid);
        require(
            address(knownSwaps.swapRouter) == address(0)
                || (swaps.swapRouter == knownSwaps.swapRouter && swaps.poolManager == knownSwaps.poolManager),
            "DeploySignals: on this chain the two Uniswap contracts are the ones uniswap gives"
        );
        require(
            address(swaps.swapRouter).code.length != 0 && address(swaps.poolManager).code.length != 0,
            "DeploySignals: no Uniswap contract at an address given; set SIGNALS_SWAP_ROUTER and SIGNALS_POOL_MANAGER"
        );

        d.core = core;
        d.owner = owner;
        d.measure = measure;
        d.swapRouter = swaps.swapRouter;
        d.poolManager = swaps.poolManager;

        d.metaInitcodeHash = keccak256(type(AHandSignalsMeta).creationCode);
        address meta = vm.computeCreate2Address(META_SALT, d.metaInitcodeHash, CREATE2_FACTORY);
        if (meta.code.length == 0) {
            require(
                address(new AHandSignalsMeta{salt: META_SALT}()) == meta,
                "DeploySignals: the metadata contract is not at its CREATE2 address"
            );
        }
        d.meta = AHandSignalsMeta(meta);
        d.metaRuntimeHash = keccak256(meta.code);

        d.signalsInitcodeHash = keccak256(
            abi.encodePacked(
                type(AHandSignals).creationCode,
                abi.encode(core, owner, measure, swaps.swapRouter, swaps.poolManager, d.meta)
            )
        );
        address signals = vm.computeCreate2Address(SIGNALS_SALT, d.signalsInitcodeHash, CREATE2_FACTORY);
        if (signals.code.length == 0) {
            d.deployBlock = block.number + 1;
            require(
                address(
                    new AHandSignals{salt: SIGNALS_SALT}(
                        core, owner, measure, swaps.swapRouter, swaps.poolManager, IAHandSignalsMeta(meta)
                    )
                ) == signals,
                "DeploySignals: Signals is not at its CREATE2 address"
            );
        }
        d.signals = AHandSignals(signals);
        d.signalsRuntimeHash = keccak256(signals.code);
    }

    /// @notice The deployment JSON (deployments/README.md), as text. `commit` is a 40-digit
    ///         lowercase hex commit or empty, `dirty` is "true", "false" or empty; empty writes null.
    function toJson(
        SignalsDeployment memory d,
        string memory commit,
        string memory dirty
    ) public view returns (string memory) {
        string memory head = string.concat(
            '{"chainId":',
            vm.toString(block.chainid),
            ',"core":"',
            vm.toString(address(d.core)),
            '","owner":"',
            vm.toString(d.owner),
            '","measure":"',
            vm.toString(address(d.measure)),
            _uniswapJson(d),
            '","factory":"',
            vm.toString(CREATE2_FACTORY),
            '","meta":"',
            vm.toString(address(d.meta)),
            '","metaSalt":"',
            vm.toString(META_SALT),
            '","metaInitcodeHash":"',
            vm.toString(d.metaInitcodeHash),
            '","metaRuntimeHash":"',
            vm.toString(d.metaRuntimeHash)
        );
        string memory middle = string.concat(
            '","signals":"',
            vm.toString(address(d.signals)),
            '","signalsSalt":"',
            vm.toString(SIGNALS_SALT),
            '","signalsInitcodeHash":"',
            vm.toString(d.signalsInitcodeHash),
            '","signalsRuntimeHash":"',
            vm.toString(d.signalsRuntimeHash),
            '","deployBlock":',
            vm.toString(d.deployBlock),
            ',"commit":',
            _commit(commit),
            ',"dirty":',
            _dirty(dirty)
        );
        string memory tail = string.concat(
            ',"solc":"',
            SOLC,
            '","optimizerRuns":',
            vm.toString(OPTIMIZER_RUNS),
            ',"evmVersion":"',
            EVM_VERSION,
            '","oz":"',
            OZ_VERSION,
            '","v4Core":"',
            V4_CORE_VERSION,
            '"}'
        );
        return string.concat(head, middle, tail);
    }

    /// @dev The two Uniswap fields of the deployment JSON, between `measure` and `factory`.
    function _uniswapJson(SignalsDeployment memory d) internal pure returns (string memory) {
        return string.concat(
            '","swapRouter":"',
            vm.toString(address(d.swapRouter)),
            '","poolManager":"',
            vm.toString(address(d.poolManager))
        );
    }

    /// @notice Circle's USDC on the chains Signals may be deployed on: Base, Base Sepolia,
    ///         Ethereum and Ethereum Sepolia; the zero address on any other chain. Each address
    ///         was checked against its chain: the token there names itself USDC, with 6 decimals.
    function circleUsdc(uint256 chainId) public pure returns (address) {
        if (chainId == 8453) return 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
        if (chainId == 84532) return 0x036CbD53842c5426634e7929541eC2318f3dCF7e;
        if (chainId == 1) return 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
        if (chainId == 11155111) return 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238;
        return address(0);
    }

    /// @notice Uniswap's SwapRouter02 (v3) and PoolManager (v4) on the chains Signals may be
    ///         deployed on: Base, Base Sepolia, Ethereum and Ethereum Sepolia; zero addresses on
    ///         any other chain. Each was checked against its chain: the router's code is the
    ///         same on all four and names the chain's Uniswap v3 factory and WETH, and each
    ///         PoolManager answers with its owner.
    function uniswap(uint256 chainId) public pure returns (Uniswap memory) {
        if (chainId == 8453) {
            return Uniswap(
                ISwapRouter02(0x2626664c2603336E57B271c5C0b26F421741e481),
                IPoolManager(0x498581fF718922c3f8e6A244956aF099B2652b2b)
            );
        }
        if (chainId == 84532) {
            return Uniswap(
                ISwapRouter02(0x94cC0AaC535CCDB3C01d6787D6413C739ae12bc4),
                IPoolManager(0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408)
            );
        }
        if (chainId == 1) {
            return Uniswap(
                ISwapRouter02(0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45),
                IPoolManager(0x000000000004444c5dc75cB358380D2e3dE08A90)
            );
        }
        if (chainId == 11155111) {
            return Uniswap(
                ISwapRouter02(0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E),
                IPoolManager(0xE03A1074c86CFeDd5C142C4F04F1a1536e203543)
            );
        }
        return Uniswap(ISwapRouter02(address(0)), IPoolManager(address(0)));
    }

    /// @dev The Core recorded for this chain; the zero address when there is no record.
    function _recordedCore(string memory path) internal view returns (address) {
        if (!vm.isFile(path)) return address(0);
        string memory json = vm.readFile(path);
        if (!vm.keyExistsJson(json, ".core")) return address(0);
        return vm.parseJsonAddress(json, ".core");
    }

    /// @dev The deploy block an earlier run wrote to `path` for the same Signals, so that running
    ///      again does not lose it; 0 when there is no such file or it names another Signals.
    function _previousDeployBlock(string memory path, address signals) internal view returns (uint256) {
        if (!vm.isFile(path)) return 0;
        string memory json = vm.readFile(path);
        if (!vm.keyExistsJson(json, ".signals") || !vm.keyExistsJson(json, ".deployBlock")) return 0;
        if (vm.parseJsonAddress(json, ".signals") != signals) return 0;
        return vm.parseJsonUint(json, ".deployBlock");
    }

    /// @dev A 40-digit hex commit, or null when empty; anything else is refused.
    function _commit(string memory commit) internal pure returns (string memory) {
        bytes memory commitBytes = bytes(commit);
        if (commitBytes.length == 0) return "null";
        require(commitBytes.length == 40, "DeploySignals: DEPLOY_COMMIT must be a 40-digit commit");
        for (uint256 position; position < 40; ++position) {
            bytes1 digit = commitBytes[position];
            require(
                (digit >= "0" && digit <= "9") || (digit >= "a" && digit <= "f"),
                "DeploySignals: DEPLOY_COMMIT must be lowercase hex"
            );
        }
        return string.concat('"', commit, '"');
    }

    /// @dev "true" or "false", or null when empty.
    function _dirty(string memory dirty) internal pure returns (string memory) {
        if (bytes(dirty).length == 0) return "null";
        bytes32 hash = keccak256(bytes(dirty));
        require(
            hash == keccak256("true") || hash == keccak256("false"), "DeploySignals: DEPLOY_DIRTY must be true or false"
        );
        return dirty;
    }
}
