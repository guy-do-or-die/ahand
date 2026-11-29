// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test} from "forge-std/Test.sol";

import {AHandCore} from "../src/AHandCore.sol";
import {AHandSignals, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {AHandSignalsMeta} from "../src/AHandSignalsMeta.sol";
import {DeploySignals} from "../script/DeploySignals.s.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MockUSD} from "./mocks/MockUSD.sol";

/// The deploy script of Signals, run as a deploy runs it, and what its JSON says.
contract DeploySignalsTest is Test, DeploySignals {
    AHandCore core;
    address owner;
    IERC20 measure;
    Uniswap swaps;

    function setUp() public {
        core = new AHandCore();
        owner = makeAddr("owner");
        measure = IERC20(address(new MockUSD()));
        swaps = Uniswap(ISwapRouter02(makeAddr("swap router")), IPoolManager(makeAddr("pool manager")));
        vm.etch(address(swaps.swapRouter), hex"00");
        vm.etch(address(swaps.poolManager), hex"00");
    }

    function _deploy(AHandCore core_, address owner_) internal returns (SignalsDeployment memory d) {
        vm.startBroadcast(vm.deriveKey(ANVIL_MNEMONIC, 0));
        d = deploy(core_, owner_, measure, swaps);
        vm.stopBroadcast();
    }

    /// The metadata contract's address follows from its initcode, Signals' from its initcode and
    /// its six arguments; Signals reads the Core, has the owner, measures donations in the token,
    /// swaps through the two Uniswap contracts and asks the metadata contract it was given.
    function test_bothSitAtTheirCreate2Addresses() public {
        SignalsDeployment memory d = _deploy(core, owner);

        assertEq(META_SALT, keccak256("aHand.signals.meta/1"));
        assertEq(SIGNALS_SALT, keccak256("aHand.signals/1"));
        assertEq(d.metaInitcodeHash, keccak256(type(AHandSignalsMeta).creationCode));
        assertEq(address(d.meta), vm.computeCreate2Address(META_SALT, d.metaInitcodeHash, CREATE2_FACTORY));
        assertEq(
            d.signalsInitcodeHash,
            keccak256(
                abi.encodePacked(
                    type(AHandSignals).creationCode,
                    abi.encode(core, owner, measure, swaps.swapRouter, swaps.poolManager, d.meta)
                )
            )
        );
        assertEq(address(d.signals), vm.computeCreate2Address(SIGNALS_SALT, d.signalsInitcodeHash, CREATE2_FACTORY));
        assertEq(d.metaRuntimeHash, keccak256(address(d.meta).code));
        assertEq(d.signalsRuntimeHash, keccak256(address(d.signals).code));
        assertEq(d.deployBlock, block.number + 1);

        assertEq(address(d.signals.core()), address(core));
        assertEq(address(d.signals.measure()), address(measure));
        assertEq(address(d.measure), address(measure));
        assertEq(address(d.signals.swapRouter()), address(swaps.swapRouter));
        assertEq(address(d.signals.poolManager()), address(swaps.poolManager));
        assertEq(address(d.swapRouter), address(swaps.swapRouter));
        assertEq(address(d.poolManager), address(swaps.poolManager));
        assertEq(d.signals.owner(), owner);
        assertEq(address(d.signals.meta()), address(d.meta));
        assertEq(d.signals.name(), "aHand Signals");
        assertTrue(d.signals.defaultLocked());
    }

    /// A second run with the same Core and owner deploys nothing and gives no deploy block.
    function test_secondRunKeepsWhatIsThere() public {
        SignalsDeployment memory first = _deploy(core, owner);
        SignalsDeployment memory second = _deploy(core, owner);

        assertEq(address(second.meta), address(first.meta));
        assertEq(address(second.signals), address(first.signals));
        assertEq(second.deployBlock, 0);
    }

    /// Another owner or another Core gives another Signals, with the same metadata contract.
    function test_anotherOwnerOrCoreIsAnotherSignals() public {
        SignalsDeployment memory first = _deploy(core, owner);
        SignalsDeployment memory otherOwner = _deploy(core, makeAddr("another owner"));
        SignalsDeployment memory otherCore = _deploy(new AHandCore(), owner);

        assertEq(address(otherOwner.meta), address(first.meta));
        assertEq(address(otherCore.meta), address(first.meta));
        assertTrue(address(otherOwner.signals) != address(first.signals));
        assertTrue(address(otherCore.signals) != address(first.signals));
        assertEq(otherOwner.signals.owner(), makeAddr("another owner"));
    }

    /// With no Core at the address, nothing is deployed.
    function test_refusesAnAddressWithNoCore() public {
        vm.startBroadcast(vm.deriveKey(ANVIL_MNEMONIC, 0));
        vm.expectRevert("DeploySignals: no Core at the address given");
        this.deploy(AHandCore(makeAddr("no Core here")), owner, measure, swaps);
        vm.stopBroadcast();
    }

    /// With no token at the measure address, nothing is deployed.
    function test_refusesAMeasureAddressWithNoToken() public {
        vm.startBroadcast(vm.deriveKey(ANVIL_MNEMONIC, 0));
        vm.expectRevert("DeploySignals: no token at the measure address given; set SIGNALS_MEASURE");
        this.deploy(core, owner, IERC20(makeAddr("no token here")), swaps);
        vm.stopBroadcast();
    }

    /// On a chain where Circle's USDC is known, no other token is taken for the measure, even
    /// one with code; Circle's is.
    function test_onAKnownChainOnlyCirclesUsdc() public {
        address circle = circleUsdc(84532);
        vm.chainId(84532);
        vm.etch(circle, address(measure).code);
        Uniswap memory known = _knownUniswapWithCode(84532);

        vm.startBroadcast(vm.deriveKey(ANVIL_MNEMONIC, 0));
        vm.expectRevert("DeploySignals: on this chain the measure is Circle's USDC, at the address circleUsdc gives");
        this.deploy(core, owner, measure, known);
        SignalsDeployment memory d = deploy(core, owner, IERC20(circle), known);
        vm.stopBroadcast();

        assertEq(address(d.signals.measure()), circle);
    }

    /// The chain's two Uniswap contracts from `uniswap`, with code put at them.
    function _knownUniswapWithCode(uint256 chainId) internal returns (Uniswap memory known) {
        known = uniswap(chainId);
        vm.etch(address(known.swapRouter), hex"00");
        vm.etch(address(known.poolManager), hex"00");
    }

    /// On a chain whose Uniswap contracts are known, no others are taken, even ones with code,
    /// neither the router nor the PoolManager; the known ones are.
    function test_onAKnownChainOnlyItsUniswap() public {
        vm.chainId(84532);
        vm.etch(circleUsdc(84532), address(measure).code);
        Uniswap memory known = _knownUniswapWithCode(84532);
        IERC20 circle = IERC20(circleUsdc(84532));

        vm.startBroadcast(vm.deriveKey(ANVIL_MNEMONIC, 0));
        vm.expectRevert("DeploySignals: on this chain the two Uniswap contracts are the ones uniswap gives");
        this.deploy(core, owner, circle, Uniswap(swaps.swapRouter, known.poolManager));
        vm.expectRevert("DeploySignals: on this chain the two Uniswap contracts are the ones uniswap gives");
        this.deploy(core, owner, circle, Uniswap(known.swapRouter, swaps.poolManager));
        SignalsDeployment memory d = deploy(core, owner, circle, known);
        vm.stopBroadcast();

        assertEq(address(d.signals.swapRouter()), address(known.swapRouter));
        assertEq(address(d.signals.poolManager()), address(known.poolManager));
    }

    /// With no code at either Uniswap address, nothing is deployed.
    function test_refusesUniswapAddressesWithNoCode() public {
        vm.startBroadcast(vm.deriveKey(ANVIL_MNEMONIC, 0));
        vm.expectRevert(
            "DeploySignals: no Uniswap contract at an address given; set SIGNALS_SWAP_ROUTER and SIGNALS_POOL_MANAGER"
        );
        this.deploy(core, owner, measure, Uniswap(ISwapRouter02(makeAddr("none")), swaps.poolManager));
        vm.expectRevert(
            "DeploySignals: no Uniswap contract at an address given; set SIGNALS_SWAP_ROUTER and SIGNALS_POOL_MANAGER"
        );
        this.deploy(core, owner, measure, Uniswap(swaps.swapRouter, IPoolManager(makeAddr("none"))));
        vm.stopBroadcast();
    }

    /// Uniswap's two contracts on the four chains, and none on another.
    function test_uniswap_theFourChains() public pure {
        _assertUniswap(8453, 0x2626664c2603336E57B271c5C0b26F421741e481, 0x498581fF718922c3f8e6A244956aF099B2652b2b);
        _assertUniswap(84532, 0x94cC0AaC535CCDB3C01d6787D6413C739ae12bc4, 0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408);
        _assertUniswap(1, 0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45, 0x000000000004444c5dc75cB358380D2e3dE08A90);
        _assertUniswap(11155111, 0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E, 0xE03A1074c86CFeDd5C142C4F04F1a1536e203543);
        _assertUniswap(31337, address(0), address(0));
        _assertUniswap(10, address(0), address(0));
    }

    function _assertUniswap(uint256 chainId, address swapRouter, address poolManager) internal pure {
        Uniswap memory known = uniswap(chainId);
        assertEq(address(known.swapRouter), swapRouter);
        assertEq(address(known.poolManager), poolManager);
    }

    /// Circle's USDC on the four chains, and none on another.
    function test_circleUsdc_theFourChains() public pure {
        assertEq(circleUsdc(8453), 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913);
        assertEq(circleUsdc(84532), 0x036CbD53842c5426634e7929541eC2318f3dCF7e);
        assertEq(circleUsdc(1), 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48);
        assertEq(circleUsdc(11155111), 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238);
        assertEq(circleUsdc(31337), address(0));
        assertEq(circleUsdc(10), address(0));
    }

    /// The JSON holds every field script/check-signals-deployment.sh reads, with what was deployed.
    function test_jsonHoldsEveryField() public {
        SignalsDeployment memory d = _deploy(core, owner);
        string memory json = toJson(d, "0123456789abcdef0123456789abcdef01234567", "false");

        assertEq(vm.parseJsonKeys(json, "$").length, 23);
        assertEq(vm.parseJsonUint(json, ".chainId"), block.chainid);
        assertEq(vm.parseJsonAddress(json, ".core"), address(core));
        assertEq(vm.parseJsonAddress(json, ".owner"), owner);
        assertEq(vm.parseJsonAddress(json, ".measure"), address(measure));
        assertEq(vm.parseJsonAddress(json, ".swapRouter"), address(swaps.swapRouter));
        assertEq(vm.parseJsonAddress(json, ".poolManager"), address(swaps.poolManager));
        assertEq(vm.parseJsonAddress(json, ".factory"), CREATE2_FACTORY);
        assertEq(vm.parseJsonAddress(json, ".meta"), address(d.meta));
        assertEq(vm.parseJsonBytes32(json, ".metaSalt"), META_SALT);
        assertEq(vm.parseJsonBytes32(json, ".metaInitcodeHash"), d.metaInitcodeHash);
        assertEq(vm.parseJsonBytes32(json, ".metaRuntimeHash"), d.metaRuntimeHash);
        assertEq(vm.parseJsonAddress(json, ".signals"), address(d.signals));
        assertEq(vm.parseJsonBytes32(json, ".signalsSalt"), SIGNALS_SALT);
        assertEq(vm.parseJsonBytes32(json, ".signalsInitcodeHash"), d.signalsInitcodeHash);
        assertEq(vm.parseJsonBytes32(json, ".signalsRuntimeHash"), d.signalsRuntimeHash);
        assertEq(vm.parseJsonUint(json, ".deployBlock"), d.deployBlock);
        assertEq(vm.parseJsonString(json, ".commit"), "0123456789abcdef0123456789abcdef01234567");
        assertEq(vm.parseJsonBool(json, ".dirty"), false);
        assertEq(vm.parseJsonString(json, ".solc"), "0.8.35");
        assertEq(vm.parseJsonUint(json, ".optimizerRuns"), 200);
        assertEq(vm.parseJsonString(json, ".evmVersion"), "prague");
        assertEq(vm.parseJsonString(json, ".oz"), "5.6.1");
        assertEq(vm.parseJsonString(json, ".v4Core"), "v4.0.0");
    }
}
