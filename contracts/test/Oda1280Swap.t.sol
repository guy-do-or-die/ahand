// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {AHandCore, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {PoolToken} from "./mocks/PoolToken.sol";
import {giveStructHash, digestOf} from "./Helpers.sol";

/// What the tests ask of Uniswap v4's PoolManager beyond what Signals asks.
interface IManager {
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

    function initialize(Key memory key, uint160 sqrtPriceX96) external returns (int24 tick);
    function unlock(bytes calldata data) external returns (bytes memory);
    function modifyLiquidity(
        Key memory key,
        Liquidity memory params,
        bytes calldata hookData
    ) external returns (int256 callerDelta, int256 feesAccrued);
    function sync(address currency) external;
    function settle() external payable returns (uint256 paid);
    function take(address currency, address to, uint256 amount) external;
}

interface IV3Factory {
    function createPool(address tokenA, address tokenB, uint24 fee) external returns (address pool);
}

interface IV3Pool {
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

/// A raiser that is a contract: inside one unlock of the PoolManager it donates to the PoolManager
/// listed as a donee, then takes its money back out of the PoolManager.
contract Recycler {
    IManager immutable manager;
    AHandSignals immutable signals;
    address immutable usdc;

    constructor(IManager manager_, AHandSignals signals_, address usdc_) {
        (manager, signals, usdc) = (manager_, signals_, usdc_);
    }

    function cycle(uint256 handId, Give calldata give, uint256 doneeId, uint256 amount) external {
        manager.unlock(abi.encode(handId, give, doneeId, amount));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (uint256 handId, Give memory give, uint256 doneeId, uint256 amount) =
            abi.decode(data, (uint256, Give, uint256, uint256));
        manager.sync(usdc);
        signals.donate(handId, give, doneeId, amount);
        manager.settle();
        manager.take(usdc, address(this), amount);
        return "";
    }
}

/// A contract that opens an unlock of its own and, called back, calls Signals' callback as if it
/// were the PoolManager, naming someone else who let Signals take its tokens as the payer.
contract FakeCaller {
    IManager immutable manager;
    AHandSignals immutable signals;
    bytes public refusal;

    constructor(IManager manager_, AHandSignals signals_) {
        (manager, signals) = (manager_, signals_);
    }

    function go(bytes calldata data) external {
        manager.unlock(data);
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        try signals.unlockCallback(data) {}
        catch (bytes memory reason) {
            refusal = reason;
        }
        return "";
    }
}

/// Claims of an outside review of AHandSignals about swapped donations, on a copy of Base mainnet,
/// as `SignalsSwapTest` runs them. They need `BASE_RPC_URL`; without it they are skipped.
contract Oda1280SwapTest is Test {
    uint256 constant BLOCK = 63_479_000;
    IERC20 constant USDC = IERC20(0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913);
    address constant WETH = 0x4200000000000000000000000000000000000006;
    ISwapRouter02 constant ROUTER = ISwapRouter02(0x2626664c2603336E57B271c5C0b26F421741e481);
    IPoolManager constant POOL_MANAGER = IPoolManager(0x498581fF718922c3f8e6A244956aF099B2652b2b);
    IManager constant MANAGER = IManager(0x498581fF718922c3f8e6A244956aF099B2652b2b);
    IV3Factory constant FACTORY = IV3Factory(0x33128a8fC17869897dcE68Ed026d694621f6FDfD);
    uint256 constant ROOT_PK = 0xA0A0;
    uint256 constant GIVER_PK = 0xCA401;

    AHandCore core;
    AHandSignals signals;
    address owner = makeAddr("owner");
    address raiser = makeAddr("raiser");
    address giver;
    address dave = makeAddr("dave");
    address donee = makeAddr("donee");

    IManager.Key key;
    IManager.Liquidity liquidity;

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
    }

    function _sign(uint256 pk, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    /// `who` raises a Hand in `token` with `reward` and `dataHash`, and thanks the giver's Give.
    function _thanked(
        address who,
        address token,
        uint256 reward,
        bytes32 dataHash
    ) internal returns (uint256 id, Give memory give) {
        deal(token, who, IERC20(token).balanceOf(who) + reward);
        vm.startPrank(who);
        IERC20(token).approve(address(core), type(uint256).max);
        id = core.raise(token, reward, uint40(block.timestamp + 30 days), vm.addr(ROOT_PK), 200, 0, dataHash);
        give = Give(giver, giver, 10_000, bytes32(0), keccak256("answer"));
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        core.thank(
            id, new SignedShake[](0), SignedGive(give, _sign(ROOT_PK, digest), _sign(GIVER_PK, digest)), bytes32(0)
        );
        vm.stopPrank();
    }

    /// A Hand of the raiser in `token` whose data names dave as author; dave mints its thank, so
    /// dave is the one who asked. Dave and the raiser each hold `extra` and let Signals take it.
    function _askedByDave(
        address token,
        uint256 reward,
        uint256 extra
    ) internal returns (uint256 id, Give memory give) {
        bytes32[] memory names = new bytes32[](1);
        bytes32[] memory values = new bytes32[](1);
        (names[0], values[0]) = ("author", bytes32(uint256(uint160(dave))));
        (id, give) = _thanked(raiser, token, reward, keccak256(abi.encode(keccak256("aHand.data/1"), names, values)));
        vm.prank(dave);
        signals.mintThankByAuthor(id, give, names, values, "");
        address[2] memory both = [raiser, dave];
        for (uint256 index; index < 2; ++index) {
            deal(token, both[index], extra);
            vm.prank(both[index]);
            IERC20(token).approve(address(signals), type(uint256).max);
        }
    }

    function _v4Path(uint24 fee, int24 tickSpacing) internal pure returns (AHandSignals.V4Path memory path) {
        path.pool = AHandSignals.V4Pool(fee, tickSpacing, address(0), "");
    }

    /// The PoolManager calls the test back while it changes liquidity in `key`.
    function unlockCallback(bytes calldata) external returns (bytes memory) {
        (int256 delta,) = MANAGER.modifyLiquidity(key, liquidity, "");
        _settle(key.currency0, int256(int128(delta >> 128)));
        _settle(key.currency1, int256(int128(delta)));
        return "";
    }

    function _settle(address currency, int256 delta) internal {
        if (delta < 0) {
            MANAGER.sync(currency);
            IERC20(currency).transfer(address(MANAGER), uint256(-delta));
            MANAGER.settle();
        } else if (delta > 0) {
            MANAGER.take(currency, address(this), uint256(delta));
        }
    }

    function _modify(int24 lower, int24 upper, int256 amount) internal {
        liquidity = IManager.Liquidity(lower, upper, amount, bytes32(0));
        MANAGER.unlock("");
    }

    // ---------------------------------------------------------------------------------------
    // M-1 (1278 M-1): a swapped donation that counts nothing closes the asking side

    /// The raiser opens a v4 pool of WETH and USDC that nobody else uses, at the price of `tick`,
    /// with liquidity `amount` of its own below it, and donates 1 % of the reward through it with
    /// `minOut` zero: the 1 % floor holds on what goes in, and what reaches the donee is what the
    /// raiser's pool lets out. When Signals takes the donation, it costs the raiser at most
    /// `usdcCost` units of USDC, and the raiser takes nearly all its WETH back out of the pool.
    /// Returns what was counted, or none when the donation was refused.
    function _raiserDonatesThroughItsOwnPool(
        uint256 id,
        Give memory give,
        int24 tick,
        int256 amount,
        uint256 usdcCost
    ) internal returns (bool recorded, uint256 counted) {
        deal(WETH, address(this), 1 ether);
        deal(address(USDC), address(this), 1e6);
        key = IManager.Key(WETH, address(USDC), 4321, 200, address(0)); // WETH sorts first
        MANAGER.initialize(key, TickMath.getSqrtPriceAtTick(tick));
        uint256 usdcBefore = USDC.balanceOf(address(this));
        _modify(-887_200, tick, amount);
        try this.donateAs(raiser, id, give, _v4Path(4321, 200)) {
            uint64 doneeId;
            (doneeId, counted) = signals.donations(id);
            recorded = doneeId == 1;
            assertEq(USDC.balanceOf(donee), counted, "what reached the donee is what is counted");
            uint256 wethBefore = IERC20(WETH).balanceOf(address(this));
            _modify(-887_200, tick, -amount);
            assertLe(usdcBefore - USDC.balanceOf(address(this)), usdcCost, "the pool cost the raiser next to nothing");
            assertGe(IERC20(WETH).balanceOf(address(this)) - wethBefore, 0.0099 ether, "and gave its WETH back");
        } catch {}
    }

    function _daveDonates(uint256 id, Give memory give) internal {
        vm.prank(dave);
        signals.donateV4(id, give, 1, 0.01 ether, _v4Path(3000, 60), 0, USDC);
        assertGt(signals.counted(dave), 0, "the one who asked donates and is counted");
    }

    /// The raiser's pool prices WETH at nothing: the donee gets nothing, and the donation is
    /// recorded, counting nothing. Dave, the one who asked, can no longer donate for the Hand:
    /// that should not be so.
    function test_oda1280_M1_zeroSwapClosesTheSlot() public {
        (uint256 id, Give memory give) = _askedByDave(WETH, 1 ether, 0.01 ether);
        (bool recorded, uint256 counted) = _raiserDonatesThroughItsOwnPool(id, give, -600_000, 1e12, 1);
        if (recorded) assertEq(counted, 0);

        _daveDonates(id, give);
    }

    /// The same with a pool that lets two units of USDC out: refusing a donation that counts
    /// nothing is not enough, a donation of two millionths of a dollar closes the slot as well.
    function test_oda1280_M1_dustSwapClosesTheSlot() public {
        (uint256 id, Give memory give) = _askedByDave(WETH, 1 ether, 0.01 ether);
        (bool recorded, uint256 counted) = _raiserDonatesThroughItsOwnPool(id, give, -360_000, 1e10, 1_000);
        if (recorded) assertLe(counted, 10);

        _daveDonates(id, give);
    }

    function donateAs(address who, uint256 id, Give memory give, AHandSignals.V4Path memory path) external {
        vm.prank(who);
        signals.donateV4(id, give, 1, 0.01 ether, path, 0, USDC);
    }

    // ---------------------------------------------------------------------------------------
    // L-5 (1278 L-6): swapped donations carry no deadline

    /// The raiser quotes a v3 donation and sets `minOut` 5 % under the quote. The transaction is
    /// held for a week; meanwhile someone pushes the pool's price down. The donation still goes
    /// through, a week late, at less than the quote: `minOut` is the only bound, and the side's
    /// one donation is spent.
    function test_oda1280_L5_aSwappedDonationHasNoDeadline_pinned() public {
        PoolToken token = new PoolToken();
        token.mint(address(this), 1e30);
        deal(address(USDC), address(this), 10_000_000e6);
        address pool = FACTORY.createPool(address(token), address(USDC), 10_000);
        IV3Pool(pool)
            .initialize(
                address(token) < address(USDC)
                    ? uint160(79228162514264337593543)
                    : uint160(79228162514264337593543950336000000)
            );
        IV3Pool(pool).mint(address(this), -887_200, 887_200, 1e15, "");
        (uint256 id, Give memory give) = _thanked(raiser, address(token), 1_000e18, bytes32(0));
        token.mint(raiser, 10e18);
        vm.prank(raiser);
        token.approve(address(signals), type(uint256).max);
        bytes memory path = abi.encodePacked(address(token), uint24(10_000), address(USDC));

        uint256 snapshot = vm.snapshotState();
        vm.prank(raiser);
        signals.donateV3(id, give, 1, 10e18, AHandSignals.V3Path(10_000, address(0), 0), 0, USDC);
        uint256 quote = USDC.balanceOf(donee);
        vm.revertToState(snapshot);

        vm.warp(block.timestamp + 7 days);
        token.approve(address(ROUTER), type(uint256).max);
        ROUTER.exactInput(ISwapRouter02.ExactInputParams(path, address(this), 15e18, 0));
        vm.prank(raiser);
        signals.donateV3(id, give, 1, 10e18, AHandSignals.V3Path(10_000, address(0), 0), quote * 95 / 100, USDC);

        (, uint128 counted) = signals.donations(id);
        assertLt(counted, quote);
        assertGe(counted, quote * 95 / 100);
    }

    function uniswapV3MintCallback(uint256 amount0, uint256 amount1, bytes calldata) external {
        if (amount0 != 0) IERC20(IV3Pool(msg.sender).token0()).transfer(msg.sender, amount0);
        if (amount1 != 0) IERC20(IV3Pool(msg.sender).token1()).transfer(msg.sender, amount1);
    }

    // ---------------------------------------------------------------------------------------
    // L-6: addDonee takes addresses a donor can take the donation back from

    /// If the owner lists the PoolManager as a donee, a raiser that is a contract donates to it
    /// inside an unlock and takes the same amount back before the unlock ends: it is counted
    /// for a donation that cost it nothing. The listing should be refused, or the donation
    /// should count nothing.
    function test_oda1280_L6_aPoolManagerDoneeGivesFreeUps() public {
        Recycler recycler = new Recycler(MANAGER, signals, address(USDC));
        vm.prank(owner);
        try signals.addDonee(address(POOL_MANAGER)) returns (uint256 managers) {
            (uint256 id, Give memory give) = _thanked(address(recycler), address(USDC), 100e6, bytes32(0));
            deal(address(USDC), address(recycler), 1_000e6);
            vm.prank(address(recycler));
            USDC.approve(address(signals), type(uint256).max);

            recycler.cycle(id, give, managers, 1_000e6);

            assertEq(USDC.balanceOf(address(recycler)), 1_000e6, "the raiser has its money back");
            assertEq(signals.counted(address(recycler)), 0, "and should be counted nothing");
        } catch {}
    }

    // ---------------------------------------------------------------------------------------
    // L-8 (1278 L-7): donateV4 counts what it asks the PoolManager to send

    /// With a measure that takes a fee from what reaches the donee, v4 counts the amount it asked
    /// the PoolManager to pay, not what reached the donee. It should count no more than the donee
    /// got, as v3 does.
    function test_oda1280_L8_v4CountsWhatItAsked() public {
        PoolToken hand = new PoolToken();
        PoolToken measure = new PoolToken();
        hand.mint(address(this), 1e30);
        measure.mint(address(this), 1e30);
        key = address(hand) < address(measure)
            ? IManager.Key(address(hand), address(measure), 10_000, 200, address(0))
            : IManager.Key(address(measure), address(hand), 10_000, 200, address(0));
        MANAGER.initialize(key, uint160(1 << 96));
        _modify(-887_200, 887_200, 1e21);
        vm.prank(owner);
        signals.setMeasure(IERC20(address(measure)));
        (uint256 id, Give memory give) = _thanked(raiser, address(hand), 0, bytes32(0));
        hand.mint(raiser, 10e18);
        vm.prank(raiser);
        hand.approve(address(signals), type(uint256).max);
        measure.setFee(1_000, donee); // a tenth of what reaches the donee is burned

        vm.prank(raiser);
        signals.donateV4(id, give, 1, 10e18, _v4Path(10_000, 200), 0, IERC20(address(measure)));

        (, uint128 counted) = signals.donations(id);
        assertGt(counted, 0);
        assertEq(counted, measure.balanceOf(donee) / 1e12, "counted no more than reached the donee");
    }

    // ---------------------------------------------------------------------------------------
    // 1278 I-3: unlockCallback is tied to the PoolManager's address only

    /// The PoolManager calls back only the one that opened the unlock: a contract that opens its
    /// own and calls Signals' callback, naming a payer who let Signals take its WETH, is refused
    /// `NotPoolManager`, and the payer keeps its WETH.
    function test_oda1278_I3_nobodyElseReachesTheCallback() public {
        address victim = makeAddr("victim");
        deal(WETH, victim, 1 ether);
        vm.prank(victim);
        IERC20(WETH).approve(address(signals), type(uint256).max);
        FakeCaller fake = new FakeCaller(MANAGER, signals);

        fake.go(abi.encode(WETH, victim, 1 ether, _v4Path(3000, 60), address(fake), address(USDC)));

        assertEq(fake.refusal(), abi.encodeWithSelector(AHandSignals.NotPoolManager.selector));
        assertEq(IERC20(WETH).balanceOf(victim), 1 ether);
    }
}
