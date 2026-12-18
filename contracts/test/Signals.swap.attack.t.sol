// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AHandCore, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {PoolToken} from "./mocks/PoolToken.sol";
import {giveStructHash, digestOf} from "./Helpers.sol";

interface IPoolManagerFull {
    struct Key {
        address currency0;
        address currency1;
        uint24 fee;
        int24 tickSpacing;
        address hooks;
    }

    struct Liquidity {
        int24 tickLower;
        int24 tickUpper;
        int256 liquidityDelta;
        bytes32 salt;
    }

    struct SwapParams {
        bool zeroForOne;
        int256 amountSpecified;
        uint160 sqrtPriceLimitX96;
    }

    function initialize(Key memory key, uint160 sqrtPriceX96) external returns (int24 tick);
    function unlock(bytes calldata data) external returns (bytes memory);
    function modifyLiquidity(
        Key memory key,
        Liquidity memory params,
        bytes calldata hookData
    ) external returns (int256 callerDelta, int256 feesAccrued);
    function swap(Key memory key, SwapParams memory params, bytes calldata hookData) external returns (int256);
    function sync(address currency) external;
    function settle() external payable returns (uint256 paid);
    function take(address currency, address to, uint256 amount) external;
}

interface IV3PoolFactory {
    function createPool(address tokenA, address tokenB, uint24 fee) external returns (address pool);
}

interface IV3PoolMint {
    function initialize(uint160 sqrtPriceX96) external;
    function mint(
        address recipient,
        int24 lower,
        int24 upper,
        uint128 amount,
        bytes calldata data
    ) external returns (uint256, uint256);
    function token0() external view returns (address);
    function token1() external view returns (address);
}

/// A v4 hook, "before swap" only, that tries to use the open unlock against Signals: it calls
/// Signals' callback with a payload of its own, and keeps what Signals answered.
contract ThiefHook {
    address public target;
    bytes public payload;
    bool public tried;
    bool public ok;
    bytes public answer;

    function set(address target_, bytes calldata payload_) external {
        (target, payload) = (target_, payload_);
    }

    function beforeSwap(
        address,
        IPoolManagerFull.Key calldata,
        IPoolManagerFull.SwapParams calldata,
        bytes calldata
    ) external returns (bytes4, int256, uint24) {
        tried = true;
        (ok, answer) = target.call(abi.encodeWithSignature("unlockCallback(bytes)", payload));
        return (this.beforeSwap.selector, 0, 0);
    }
}

/// Donations swapped by Signals against pools, hooks and tokens an attacker controls, on a copy of
/// Base mainnet at the block `SignalsSwapTest` pins. They need a Base RPC in `BASE_RPC_URL`;
/// without one they are skipped.
contract SignalsSwapAttackTest is Test {
    uint256 constant BLOCK = 63_479_000;
    IERC20 constant USDC = IERC20(0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913);
    address constant WETH = 0x4200000000000000000000000000000000000006;
    ISwapRouter02 constant ROUTER = ISwapRouter02(0x2626664c2603336E57B271c5C0b26F421741e481);
    IPoolManager constant POOL_MANAGER = IPoolManager(0x498581fF718922c3f8e6A244956aF099B2652b2b);
    IPoolManagerFull constant MANAGER = IPoolManagerFull(0x498581fF718922c3f8e6A244956aF099B2652b2b);
    IV3PoolFactory constant FACTORY = IV3PoolFactory(0x33128a8fC17869897dcE68Ed026d694621f6FDfD);
    uint256 constant ROOT_PK = 0xA0A0;
    uint256 constant GIVER_PK = 0xCA401;

    AHandCore core;
    AHandSignals signals;
    address owner = makeAddr("owner");
    address raiser = makeAddr("raiser");
    address giver;
    address donee = makeAddr("donee");
    address victim = makeAddr("victim");
    address thief = makeAddr("thief");

    IPoolManagerFull.Key key;
    uint256 mode; // what the test's own unlock does: 0 adds liquidity, 1 swaps in `key`
    bytes swapHookData;
    bool public swapOk;
    bytes public swapAnswer;

    function setUp() public {
        string memory rpc = vm.envOr("BASE_RPC_URL", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc, BLOCK);
        giver = vm.addr(GIVER_PK);
        core = new AHandCore();
        signals = new AHandSignals(core, owner, USDC, ROUTER, POOL_MANAGER, IAHandSignalsMeta(makeAddr("meta")));
        vm.prank(owner);
        signals.addDonee(donee);
        // a bystander who let Signals take all its WETH and USDC, as an application may ask
        deal(WETH, victim, 5 ether);
        deal(address(USDC), victim, 10_000e6);
        vm.startPrank(victim);
        IERC20(WETH).approve(address(signals), type(uint256).max);
        USDC.approve(address(signals), type(uint256).max);
        vm.stopPrank();
    }

    function _sign(uint256 pk, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _thanked(address token, uint256 reward, uint256 extra) internal returns (uint256 id, Give memory give) {
        deal(token, raiser, IERC20(token).balanceOf(raiser) + reward + extra);
        vm.startPrank(raiser);
        IERC20(token).approve(address(core), type(uint256).max);
        IERC20(token).approve(address(signals), type(uint256).max);
        id = core.raise(token, reward, uint40(block.timestamp + 30 days), vm.addr(ROOT_PK), 200, 0, bytes32(0));
        give = Give(giver, giver, 10_000, bytes32(0), keccak256("answer"));
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        core.thank(
            id, new SignedShake[](0), SignedGive(give, _sign(ROOT_PK, digest), _sign(GIVER_PK, digest)), bytes32(0)
        );
        vm.stopPrank();
    }

    // Uniswap v3: a pool of the test's own

    function uniswapV3MintCallback(uint256 amount0, uint256 amount1, bytes calldata) external {
        if (amount0 != 0) IERC20(IV3PoolMint(msg.sender).token0()).transfer(msg.sender, amount0);
        if (amount1 != 0) IERC20(IV3PoolMint(msg.sender).token1()).transfer(msg.sender, amount1);
    }

    /// About a thousand dollars and a thousand tokens over every price, one token for one dollar.
    function _v3Pool(PoolToken token) internal returns (address pool) {
        token.mint(address(this), 1e30);
        deal(address(USDC), address(this), 10_000_000e6);
        pool = FACTORY.createPool(address(token), address(USDC), 10_000);
        IV3PoolMint(pool)
            .initialize(
                address(token) < address(USDC)
                    ? uint160(79228162514264337593543)
                    : uint160(79228162514264337593543950336000000)
            );
        IV3PoolMint(pool).mint(address(this), -887_200, 887_200, 1e15, "");
    }

    // Uniswap v4: a pool of the test's own

    function _v4Pool(PoolToken token, address hooks) internal {
        token.mint(address(this), 1e30);
        deal(address(USDC), address(this), 10_000_000e6);
        bool tokenFirst = address(token) < address(USDC);
        key = tokenFirst
            ? IPoolManagerFull.Key(address(token), address(USDC), 10_000, 200, hooks)
            : IPoolManagerFull.Key(address(USDC), address(token), 10_000, 200, hooks);
        MANAGER.initialize(
            key, tokenFirst ? uint160(79228162514264337593543) : uint160(79228162514264337593543950336000000)
        );
        mode = 0;
        MANAGER.unlock("");
    }

    function unlockCallback(bytes calldata) external returns (bytes memory) {
        if (mode == 0) {
            (int256 delta,) =
                MANAGER.modifyLiquidity(key, IPoolManagerFull.Liquidity(-887_200, 887_200, 1e14, bytes32(0)), "");
            _pay(key.currency0, -int256(int128(delta >> 128)));
            _pay(key.currency1, -int256(int128(delta)));
        } else {
            // a swap of one unit of currency0 in `key`, with bytes of the test's choice for the hook
            try MANAGER.swap(key, IPoolManagerFull.SwapParams(true, -1, 4295128740), swapHookData) {
                swapOk = true;
            } catch (bytes memory reason) {
                swapAnswer = reason;
            }
        }
        return "";
    }

    function _pay(address currency, int256 owed) internal {
        if (owed <= 0) return;
        MANAGER.sync(currency);
        IERC20(currency).transfer(address(POOL_MANAGER), uint256(owed));
        MANAGER.settle();
    }

    function _onePool(address hooks, bytes memory hookData) internal pure returns (AHandSignals.V4Path memory path) {
        path.pool = AHandSignals.V4Pool(10_000, 200, hooks, hookData);
    }

    function _victimUntouched() internal view {
        assertEq(IERC20(WETH).balanceOf(victim), 5 ether);
        assertEq(USDC.balanceOf(victim), 10_000e6);
    }

    /// For a Hand in another token, what is counted is whatever the pool the donor names
    /// pays, not 1 % of anything with a price. A Hand whose reward is a token the raiser minted
    /// for nothing counts almost five hundred dollars from one donation, all of it real USDC
    /// that reached the donee out of the donor's own pool. In the measure the same count takes a
    /// Hand of about fifty thousand dollars. The money is real, so no mark is forged.
    function test_v3_aWorthlessHandCountsWhatThePoolPays() public {
        PoolToken junk = new PoolToken();
        _v3Pool(junk);
        (uint256 id, Give memory give) = _thanked(address(junk), 100_000e18, 1_000e18);

        vm.prank(raiser);
        signals.donateV3(id, give, 1, AHandSignals.V3Path(10_000, address(0), 0), 0, USDC);

        uint256 got = USDC.balanceOf(donee);
        (, uint128 counted) = signals.donations(id);
        assertGt(got, 490e6);
        assertEq(counted, got, "counted is what reached the donee, no more");
        assertEq(signals.counted(raiser) + signals.counted(giver), got);
        assertEq(junk.balanceOf(address(signals)), 0);
        assertEq(junk.allowance(address(signals), address(ROUTER)), 0);
        assertEq(USDC.balanceOf(address(signals)), 0);
    }

    /// A hook cannot use Signals' open unlock. While a donation's swap runs, the hook of
    /// the pool calls Signals' callback itself, naming a bystander who let Signals take its WETH
    /// and the thief as the donee: `NotPoolManager`. The donation goes on and the bystander keeps
    /// everything.
    function test_v4_aHookCannotCallTheCallbackInsideTheUnlock() public {
        address hook = 0x7B1ef00000000000000000000000000000000080; // "before swap" only
        vm.etch(hook, address(new ThiefHook()).code);
        PoolToken token = new PoolToken();
        _v4Pool(token, hook);
        (uint256 id, Give memory give) = _thanked(address(token), 1_000e18, 10e18);
        AHandSignals.V4Path memory wethPath;
        wethPath.pool = AHandSignals.V4Pool(3000, 60, address(0), "");
        ThiefHook(hook).set(address(signals), abi.encode(WETH, victim, 5 ether, wethPath, thief, address(USDC)));

        vm.prank(raiser);
        signals.donateV4(id, give, 1, _onePool(hook, ""), 0, USDC);

        assertTrue(ThiefHook(hook).tried());
        assertFalse(ThiefHook(hook).ok());
        assertEq(ThiefHook(hook).answer(), abi.encodeWithSelector(AHandSignals.NotPoolManager.selector));
        assertEq(USDC.balanceOf(thief), 0);
        assertGt(USDC.balanceOf(donee), 0);
        assertEq(token.balanceOf(address(signals)), 0);
        assertEq(USDC.balanceOf(address(signals)), 0);
        _victimUntouched();
    }

    /// Naming Signals itself as a pool's hook does not make the PoolManager call its
    /// callback. A Signals whose address carries the "before swap" bit is called by the
    /// PoolManager, the one sender the callback trusts, but only with the hook's own selector,
    /// which Signals does not have: the swap fails, whatever bytes the attacker passes.
    function test_v4_signalsAsAHookIsNeverCalledBack() public {
        address flagged = 0x5167a15000000000000000000000000000000080;
        deployCodeTo(
            "AHandSignals.sol:AHandSignals",
            abi.encode(core, owner, USDC, ROUTER, POOL_MANAGER, IAHandSignalsMeta(makeAddr("meta"))),
            flagged
        );
        vm.startPrank(victim);
        IERC20(WETH).approve(flagged, type(uint256).max);
        USDC.approve(flagged, type(uint256).max);
        vm.stopPrank();
        PoolToken token = new PoolToken();
        _v4Pool(token, flagged);
        AHandSignals.V4Path memory wethPath;
        wethPath.pool = AHandSignals.V4Pool(3000, 60, address(0), "");

        mode = 1;
        swapHookData = abi.encode(WETH, victim, 5 ether, wethPath, thief, address(USDC));
        MANAGER.unlock("");

        assertFalse(swapOk, "the PoolManager's call into Signals fails");
        assertGt(swapAnswer.length, 0);
        assertEq(USDC.balanceOf(thief), 0);
        _victimUntouched();
    }

    /// A Hand's token that calls the PoolManager while Signals pays it in, inside
    /// Signals' unlock, takes nothing. It can take USDC out, but the debt is its own, and the
    /// unlock does not close with a debt open: the whole donation is undone.
    function test_v4_aTokenThatTakesInsideTheUnlockUndoesTheDonation() public {
        PoolToken token = new PoolToken();
        _v4Pool(token, address(0));
        (uint256 id, Give memory give) = _thanked(address(token), 1_000e18, 10e18);
        uint256 managerHeld = USDC.balanceOf(address(POOL_MANAGER));
        token.arm(
            address(POOL_MANAGER),
            address(POOL_MANAGER),
            abi.encodeCall(IPoolManagerFull.take, (address(USDC), thief, 100e6))
        );

        vm.prank(raiser);
        vm.expectRevert();
        signals.donateV4(id, give, 1, _onePool(address(0), ""), 0, USDC);

        assertEq(USDC.balanceOf(thief), 0);
        assertEq(USDC.balanceOf(address(POOL_MANAGER)), managerHeld);
        assertEq(token.balanceOf(raiser), 10e18);
        (uint64 doneeId,) = signals.donations(id);
        assertEq(doneeId, 0, "the side is not used up");
    }

    /// An allowance to Signals is spent only by its holder's own call, and only for the
    /// 1 % of a Hand it is a side of. The thief is a side of its own Hand; nothing it calls moves
    /// the bystander's money.
    function test_allowance_onlyTheCallersOwnIsSpent() public {
        // the thief's own thanked Hand in WETH, between two of its addresses
        deal(WETH, thief, 1 ether);
        vm.startPrank(thief);
        IERC20(WETH).approve(address(core), type(uint256).max);
        uint256 id = core.raise(WETH, 1 ether, uint40(block.timestamp + 30 days), vm.addr(ROOT_PK), 200, 0, bytes32(0));
        Give memory give = Give(giver, thief, 10_000, bytes32(0), keccak256("answer"));
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        core.thank(
            id, new SignedShake[](0), SignedGive(give, _sign(ROOT_PK, digest), _sign(GIVER_PK, digest)), bytes32(0)
        );
        vm.stopPrank();
        AHandSignals.V4Path memory path;
        path.pool = AHandSignals.V4Pool(3000, 60, address(0), "");

        // the bystander is no side of it
        vm.startPrank(victim);
        vm.expectRevert(AHandSignals.NotADonor.selector);
        signals.donateV4(id, give, 1, path, 0, USDC);
        vm.expectRevert(AHandSignals.NotADonor.selector);
        signals.donateV3(id, give, 1, AHandSignals.V3Path(500, address(0), 0), 0, USDC);
        vm.stopPrank();
        // and the thief's own call spends the thief's allowance, which it did not give
        vm.prank(thief);
        vm.expectRevert();
        signals.donateV4(id, give, 1, path, 0, USDC);

        _victimUntouched();
    }
}
