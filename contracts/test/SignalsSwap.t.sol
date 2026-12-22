// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {Test, Vm} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AHandCore, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {LeakyDonee, PoolToken, RecordingHook} from "./mocks/PoolToken.sol";
import {giveStructHash, digestOf} from "./Helpers.sol";

/// What the tests ask of Uniswap v4's PoolManager beyond what Signals asks: to open a pool and
/// put liquidity in it.
interface IPoolManagerForTests {
    struct PoolKey {
        address currency0;
        address currency1;
        uint24 fee;
        int24 tickSpacing;
        address hooks;
    }

    struct ModifyLiquidityParams {
        int24 tickLower;
        int24 tickUpper;
        int256 liquidityDelta;
        bytes32 salt;
    }

    function initialize(PoolKey memory key, uint160 sqrtPriceX96) external returns (int24 tick);
    function unlock(bytes calldata data) external returns (bytes memory);
    function modifyLiquidity(
        PoolKey memory key,
        ModifyLiquidityParams memory params,
        bytes calldata hookData
    ) external returns (int256 callerDelta, int256 feesAccrued);
    function sync(address currency) external;
    function settle() external payable returns (uint256 paid);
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

/// Donations swapped on Uniswap, on a copy of Base mainnet at a pinned block, with a real Core
/// deployed in the test and Signals beside it, measuring in Base's USDC. They need a Base RPC in
/// `BASE_RPC_URL`; without one they are skipped. Foundry keeps what it fetched for the block, so
/// later runs read it from disk.
contract SignalsSwapTest is Test {
    uint256 constant BLOCK = 63_479_000; // Base mainnet, 28.11.2026
    IERC20 constant USDC = IERC20(0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913);
    address constant WETH = 0x4200000000000000000000000000000000000006;
    address constant DEGEN = 0x4ed4E862860beD51a9570b96d89aF5E1B0Efefed;
    ISwapRouter02 constant ROUTER = ISwapRouter02(0x2626664c2603336E57B271c5C0b26F421741e481);
    IPoolManager constant POOL_MANAGER = IPoolManager(0x498581fF718922c3f8e6A244956aF099B2652b2b);
    IV3Factory constant FACTORY = IV3Factory(0x33128a8fC17869897dcE68Ed026d694621f6FDfD);
    uint256 constant ROOT_PK = 0xA0A0;
    uint256 constant GIVER_PK = 0xCA401;

    AHandCore core;
    AHandSignals signals;
    address owner = makeAddr("owner");
    address raiser = makeAddr("raiser");
    address giver;
    address donee = makeAddr("donee");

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

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    /// The raiser raises a Hand in `token` with `reward` and no data, so that its donation records
    /// it as the one who asked, and thanks the giver's Give with no Shakes. It holds `extra` more
    /// of the token for the donation and has let Signals take it.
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

    function _path(uint24 fee) internal pure returns (AHandSignals.V3Path memory) {
        return AHandSignals.V3Path(fee, address(0), 0);
    }

    function _donateV3(uint256 id, Give memory give, AHandSignals.V3Path memory path, uint256 minOut) internal {
        vm.prank(raiser);
        signals.donateV3(id, give, 1, path, minOut, USDC);
    }

    /// A pool of `token` and USDC at one whole token for one dollar, with the test's liquidity
    /// `liquidity` between ticks `lower` and `upper`.
    function _pool(
        PoolToken token,
        uint24 fee,
        int24 lower,
        int24 upper,
        uint128 liquidity
    ) internal returns (address pool) {
        token.mint(address(this), 1e30);
        deal(address(USDC), address(this), 10_000_000e6);
        pool = FACTORY.createPool(address(token), address(USDC), fee);
        // one whole token (1e18) for one dollar (1e6), as a square root price in Q64.96
        IV3Pool(pool)
            .initialize(
                address(token) < address(USDC)
                    ? uint160(79228162514264337593543)
                    : uint160(79228162514264337593543950336000000)
            );
        IV3Pool(pool).mint(address(this), lower, upper, liquidity, "");
    }

    function uniswapV3MintCallback(uint256 amount0, uint256 amount1, bytes calldata) external {
        if (amount0 != 0) IERC20(IV3Pool(msg.sender).token0()).transfer(msg.sender, amount0);
        if (amount1 != 0) IERC20(IV3Pool(msg.sender).token1()).transfer(msg.sender, amount1);
    }

    /// A wide pool of `token` and USDC, about a thousand dollars a side over every price.
    function _widePool(PoolToken token) internal returns (address) {
        return _pool(token, 10_000, -887_200, 887_200, 1e15);
    }

    /// The raiser of a thanked Hand in WETH donates through one v3 pool: the donee gets USDC, what
    /// came out is what is counted, half to each side, with their 👍 and the thank's two Signals;
    /// `Donated` gives the WETH amount and what was counted; Signals keeps no WETH, no USDC and no
    /// allowance.
    function test_donateV3_oneHopPaysTheDoneeInTheMeasure() public {
        (uint256 id, Give memory give) = _thanked(WETH, 1 ether, 0.01 ether);

        vm.recordLogs();
        _donateV3(id, give, _path(500), 0);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        uint256 got = USDC.balanceOf(donee);
        assertGt(got, 10e6);
        (uint64 doneeId, uint128 counted) = signals.donations(id);
        assertEq(doneeId, 1);
        assertEq(counted, got);
        assertEq(signals.counted(raiser) + signals.counted(giver), got);
        assertEq(signals.counted(raiser), got - got / 2);
        assertEq(signals.balanceOf(raiser, signals.SIGNAL_UP()), _sqrtWhole(got - got / 2));
        assertEq(signals.balanceOf(raiser, signals.SIGNAL_THANK()), 1);
        assertEq(signals.balanceOf(giver, signals.SIGNAL_GIVE()), 1);
        assertEq(IERC20(WETH).balanceOf(address(signals)), 0);
        assertEq(USDC.balanceOf(address(signals)), 0);
        assertEq(IERC20(WETH).allowance(address(signals), address(ROUTER)), 0);
        assertEq(IERC20(WETH).balanceOf(raiser), 0);

        Vm.Log memory donated = logs[logs.length - 1];
        assertEq(donated.emitter, address(signals));
        assertEq(donated.topics[0], keccak256("Donated(uint256,uint256,uint256,uint256,address)"));
        assertEq(donated.data, abi.encode(uint256(0.01 ether), got, raiser));
    }

    /// The raiser raises a Hand in `token` with `reward` whose data names `asker` as its author,
    /// and thanks the giver's Give with no Shakes. Nobody is recorded as having asked yet.
    function _thankedNaming(
        address asker,
        address token,
        uint256 reward
    ) internal returns (uint256 id, Give memory give, bytes32[] memory names, bytes32[] memory values) {
        names = new bytes32[](1);
        values = new bytes32[](1);
        (names[0], values[0]) = ("author", bytes32(uint256(uint160(asker))));
        bytes32 dataHash = keccak256(abi.encode(keccak256("aHand.data/1"), names, values));

        deal(token, raiser, IERC20(token).balanceOf(raiser) + reward);
        vm.startPrank(raiser);
        IERC20(token).approve(address(core), type(uint256).max);
        id = core.raise(token, reward, uint40(block.timestamp + 30 days), vm.addr(ROOT_PK), 200, 0, dataHash);
        give = Give(giver, giver, 10_000, bytes32(0), keccak256("answer"));
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        core.thank(
            id, new SignedShake[](0), SignedGive(give, _sign(ROOT_PK, digest), _sign(GIVER_PK, digest)), bytes32(0)
        );
        vm.stopPrank();
    }

    /// As `_thanked`, but the Hand's data names `asker` as its author, who mints its thank
    /// itself, holds the `extra` and has let Signals take it; the raiser holds none.
    function _thankedAskedBy(
        address asker,
        address token,
        uint256 reward,
        uint256 extra
    ) internal returns (uint256 id, Give memory give) {
        bytes32[] memory names;
        bytes32[] memory values;
        (id, give, names, values) = _thankedNaming(asker, token, reward);

        deal(token, asker, extra);
        vm.startPrank(asker);
        signals.mintThankByAuthor(id, give, names, values, "");
        IERC20(token).approve(address(signals), type(uint256).max);
        vm.stopPrank();
    }

    /// The one who asked donates through v3 and pays the Hand's token itself; the raiser pays
    /// nothing, and the asking half is counted to the one who asked.
    function test_donateV3_theAskerPays() public {
        address dave = makeAddr("dave");
        (uint256 id, Give memory give) = _thankedAskedBy(dave, WETH, 1 ether, 0.01 ether);

        vm.prank(dave);
        signals.donateV3(id, give, 1, _path(500), 0, USDC);

        uint256 got = USDC.balanceOf(donee);
        assertGt(got, 10e6);
        assertEq(IERC20(WETH).balanceOf(dave), 0);
        assertEq(signals.counted(dave), got - got / 2);
        assertEq(signals.counted(raiser), 0);
    }

    /// The raiser does not donate through v3 for a Hand someone else asked through: it is
    /// refused `NotADonor` before anything moves, and the asking side stays open.
    function test_donateV3_theRaiserDoesNotDonateForTheAsker() public {
        address dave = makeAddr("dave");
        (uint256 id, Give memory give) = _thankedAskedBy(dave, WETH, 1 ether, 0.01 ether);
        deal(WETH, raiser, 0.01 ether);
        vm.prank(raiser);
        IERC20(WETH).approve(address(signals), type(uint256).max);

        vm.prank(raiser);
        vm.expectRevert(AHandSignals.NotADonor.selector);
        signals.donateV3(id, give, 1, _path(500), 0, USDC);

        assertEq(IERC20(WETH).balanceOf(raiser), 0.01 ether);
        assertEq(USDC.balanceOf(donee), 0);
        (uint64 doneeId,) = signals.donations(id);
        assertEq(doneeId, 0);
    }

    /// Before the author the Hand's data names mints its thank, nobody donates on the asking side
    /// through a swap, as through `donate`: the raiser and the author are refused
    /// `AskerNotRecorded` by `donateV3` and `donateV4` alike, before anything moves, and the
    /// raiser is not recorded in the author's place. The giver still swaps a donation for itself.
    function test_donateSwapped_handWithData_nobodyOnTheAskingSideBeforeAnAsker() public {
        address dave = makeAddr("dave");
        (uint256 id, Give memory give,,) = _thankedNaming(dave, WETH, 1 ether);
        address[2] memory callers = [raiser, dave];
        for (uint256 index; index < callers.length; ++index) {
            deal(WETH, callers[index], 0.01 ether);
            vm.startPrank(callers[index]);
            IERC20(WETH).approve(address(signals), type(uint256).max);
            vm.expectRevert(AHandSignals.AskerNotRecorded.selector);
            signals.donateV3(id, give, 1, _path(500), 0, USDC);
            vm.expectRevert(AHandSignals.AskerNotRecorded.selector);
            signals.donateV4(id, give, 1, _v4OnePool(3000, 60), 0, USDC);
            vm.stopPrank();
            assertEq(IERC20(WETH).balanceOf(callers[index]), 0.01 ether);
        }
        assertEq(USDC.balanceOf(donee), 0);
        (address asker,) = signals.minted(id);
        assertEq(asker, address(0));
        (uint64 doneeId,) = signals.donations(id);
        assertEq(doneeId, 0);

        deal(WETH, giver, 0.01 ether);
        vm.startPrank(giver);
        IERC20(WETH).approve(address(signals), type(uint256).max);
        signals.donateV3(id, give, 1, _path(500), 0, USDC);
        vm.stopPrank();
        assertGt(USDC.balanceOf(donee), 10e6);
        (asker,) = signals.minted(id);
        assertEq(asker, address(0));
    }

    /// The giver donates through v3 for itself: it pays the Hand's token, and only its half is
    /// counted; the raiser pays nothing and is counted nothing.
    function test_donateV3_theGiverPays() public {
        (uint256 id, Give memory give) = _thanked(WETH, 1 ether, 0);
        deal(WETH, giver, 0.01 ether);
        vm.startPrank(giver);
        IERC20(WETH).approve(address(signals), type(uint256).max);
        signals.donateV3(id, give, 1, _path(500), 0, USDC);
        vm.stopPrank();

        uint256 got = USDC.balanceOf(donee);
        assertGt(got, 10e6);
        assertEq(IERC20(WETH).balanceOf(giver), 0);
        assertEq(signals.counted(giver), got / 2);
        assertEq(signals.counted(raiser), 0);
    }

    /// What goes into the swap is 1 % of the reward rounded up, through v3 and v4 alike and
    /// whichever side donates, and `minOut` holds for what it bought: of a reward one unit above
    /// a whole WETH, the hundredth part and one unit more leave the caller, and no other unit.
    function test_donateSwapped_onePercentOfTheRewardRoundedUp() public {
        uint256 taken = 0.01 ether + 1;
        (uint256 id, Give memory give) = _thanked(WETH, 1 ether + 1, 1 ether);
        deal(WETH, giver, 1 ether);
        vm.prank(giver);
        IERC20(WETH).approve(address(signals), type(uint256).max);

        address[2] memory sides = [raiser, giver];
        for (uint256 index; index < sides.length; ++index) {
            uint256 snapshot = vm.snapshotState();
            vm.startPrank(sides[index]);
            signals.donateV3(id, give, 1, _path(500), 0, USDC);
            uint256 out = USDC.balanceOf(donee);
            assertEq(IERC20(WETH).balanceOf(sides[index]), 1 ether - taken);
            vm.revertToState(snapshot);
            vm.expectRevert(bytes("Too little received"));
            signals.donateV3(id, give, 1, _path(500), out + 1, USDC);
            signals.donateV3(id, give, 1, _path(500), out, USDC);
            assertEq(USDC.balanceOf(donee), out);
            vm.revertToState(snapshot);

            signals.donateV4(id, give, 1, _v4OnePool(3000, 60), 0, USDC);
            out = USDC.balanceOf(donee);
            assertEq(IERC20(WETH).balanceOf(sides[index]), 1 ether - taken);
            vm.revertToState(snapshot);
            vm.expectRevert(AHandSignals.BelowMinOut.selector);
            signals.donateV4(id, give, 1, _v4OnePool(3000, 60), out + 1, USDC);
            signals.donateV4(id, give, 1, _v4OnePool(3000, 60), out, USDC);
            assertEq(USDC.balanceOf(donee), out);
            vm.stopPrank();
            vm.revertToState(snapshot);
        }
    }

    /// A donation through a swap names the measure it expects: when the owner named another
    /// measure since, the donation is refused, so that `minOut` is never read in a measure the
    /// caller did not mean. Through v3 and v4 alike.
    function test_donateSwapped_refusedWhenTheMeasureChanged() public {
        (uint256 id, Give memory give) = _thanked(WETH, 1 ether, 0.01 ether);
        vm.prank(owner);
        signals.setMeasure(IERC20(DEGEN));

        vm.startPrank(raiser);
        vm.expectRevert(AHandSignals.MeasureChanged.selector);
        signals.donateV3(id, give, 1, _path(500), 9e6, USDC);
        vm.expectRevert(AHandSignals.MeasureChanged.selector);
        signals.donateV4(id, give, 1, _v4OnePool(3000, 60), 9e6, USDC);
        vm.stopPrank();
        assertEq(USDC.balanceOf(donee), 0);
    }

    function _sqrtWhole(uint256 counted) internal pure returns (uint256 root) {
        uint256 whole = counted / 1e6;
        while ((root + 1) * (root + 1) <= whole) ++root;
    }

    /// Gas of a whole donation through v3, kept as Signals' other prices are (run with
    /// `--isolate`): the raiser's first donation, of a Hand in WETH through one pool, and its
    /// next, of a Hand in DEGEN through two, when both sides have counts and Signals already.
    function test_gas_donateV3() public {
        (uint256 first, Give memory firstGive) = _thanked(WETH, 1 ether, 0.01 ether);
        _donateV3(first, firstGive, _path(500), 0);
        vm.snapshotValue("donateV3_onePool_first", vm.lastFrameGas().gasTotalUsed);
        (uint256 second, Give memory secondGive) = _thanked(DEGEN, 1_000_000e18, 10_000e18);
        _donateV3(second, secondGive, AHandSignals.V3Path(3000, WETH, 500), 0);
        vm.snapshotValue("donateV3_twoPools_next", vm.lastFrameGas().gasTotalUsed);
    }

    /// Two pools, through WETH: DEGEN to WETH, then WETH to USDC. The donee gets exactly what
    /// the same two-pool swap pays when made straight through the router.
    function test_donateV3_twoPoolsThroughAMiddleToken() public {
        (uint256 id, Give memory give) = _thanked(DEGEN, 1_000_000e18, 10_000e18);
        bytes memory pools = abi.encodePacked(DEGEN, uint24(3000), WETH, uint24(500), address(USDC));
        uint256 snapshot = vm.snapshotState();
        address straight = makeAddr("straight");
        deal(DEGEN, straight, 10_000e18);
        vm.startPrank(straight);
        IERC20(DEGEN).approve(address(ROUTER), 10_000e18);
        uint256 expected = ROUTER.exactInput(ISwapRouter02.ExactInputParams(pools, straight, 10_000e18, 0));
        vm.stopPrank();
        vm.revertToState(snapshot);

        _donateV3(id, give, AHandSignals.V3Path(3000, WETH, 500), 0);

        assertGt(expected, 0);
        assertEq(USDC.balanceOf(donee), expected);
        (, uint128 counted) = signals.donations(id);
        assertEq(counted, expected);
        assertEq(IERC20(DEGEN).balanceOf(address(signals)), 0);
        assertEq(IERC20(WETH).balanceOf(address(signals)), 0);
    }

    /// What reaches the donee is at least `minOut`, or nothing is donated. The router refuses a
    /// swap that pays less, with its own message.
    function test_donateV3_atLeastMinOut() public {
        (uint256 id, Give memory give) = _thanked(WETH, 1 ether, 0.01 ether);
        uint256 snapshot = vm.snapshotState();
        _donateV3(id, give, _path(500), 0);
        uint256 out = USDC.balanceOf(donee);
        vm.revertToState(snapshot);

        vm.prank(raiser);
        vm.expectRevert(bytes("Too little received"));
        signals.donateV3(id, give, 1, _path(500), out + 1, USDC);

        _donateV3(id, give, _path(500), out);
        assertEq(USDC.balanceOf(donee), out);
    }

    /// Signals checks `minOut` against what it counts, not only the router against what it paid:
    /// when the donee's balance falls during the swap, so that it grows by less than `minOut`
    /// though the swap paid more, nothing is donated.
    function test_donateV3_minOutHoldsForWhatIsCounted() public {
        PoolToken token = new PoolToken();
        address pool = _widePool(token);
        LeakyDonee leaky = new LeakyDonee();
        vm.prank(owner);
        signals.addDonee(address(leaky));
        deal(address(USDC), address(leaky), 5e6);
        (uint256 id, Give memory give) = _thanked(address(token), 1_000e18, 10e18);
        uint256 snapshot = vm.snapshotState();
        vm.prank(raiser);
        signals.donateV3(id, give, 2, _path(10_000), 0, USDC);
        uint256 paid = USDC.balanceOf(address(leaky)) - 5e6;
        vm.revertToState(snapshot);
        token.arm(pool, address(leaky), abi.encodeCall(LeakyDonee.leak, (address(USDC), makeAddr("away"), 5e6)));

        vm.prank(raiser);
        vm.expectRevert(AHandSignals.BelowMinOut.selector);
        signals.donateV3(id, give, 2, _path(10_000), paid, USDC);
    }

    /// A Hand already in the measure needs no swap: `donateV3` refuses it, `donate` takes it.
    function test_donateV3_refusesAHandInTheMeasure() public {
        (uint256 id, Give memory give) = _thanked(address(USDC), 100e6, 1e6);

        vm.prank(raiser);
        vm.expectRevert(AHandSignals.TokenIsMeasure.selector);
        signals.donateV3(id, give, 1, _path(500), 0, USDC);
    }

    /// The checks of `donate` hold here too: a passer-by does not donate, and only to a listed
    /// donee.
    function test_donateV3_sameChecksAsDonate() public {
        (uint256 id, Give memory give) = _thanked(WETH, 1 ether, 0.01 ether);

        vm.prank(makeAddr("passer-by"));
        vm.expectRevert(AHandSignals.NotADonor.selector);
        signals.donateV3(id, give, 1, _path(500), 0, USDC);

        vm.prank(raiser);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.donateV3(id, give, 2, _path(500), 0, USDC);

        (uint256 unrewarded, Give memory unrewardedGive) = _thanked(WETH, 0, 0);
        vm.prank(raiser);
        vm.expectRevert(AHandSignals.NoReward.selector);
        signals.donateV3(unrewarded, unrewardedGive, 1, _path(500), 0, USDC);

        _donateV3(id, give, _path(500), 0);
        vm.prank(raiser);
        vm.expectRevert(AHandSignals.AlreadyDonated.selector);
        signals.donateV3(id, give, 1, _path(500), 0, USDC);
    }

    /// A pool that runs out of what it can give at its prices uses only part of the amount: the
    /// donation is refused whole, and nothing stays in Signals.
    function test_donateV3_refusesASwapThatLeavesPartOfTheAmount() public {
        PoolToken token = new PoolToken();
        (int24 lower, int24 upper) =
            address(token) < address(USDC) ? (int24(-276_600), int24(-276_200)) : (int24(276_200), int24(276_600));
        _pool(token, 10_000, lower, upper, 1e14); // a thin range only
        (uint256 id, Give memory give) = _thanked(address(token), 100_000_000e18, 1_000_000e18);

        vm.prank(raiser);
        vm.expectRevert(AHandSignals.InexactSwap.selector);
        signals.donateV3(id, give, 1, _path(10_000), 0, USDC);

        assertEq(token.balanceOf(address(signals)), 0);
        assertEq(token.balanceOf(raiser), 1_000_000e18);
    }

    /// A pool of two eighteen-decimal tokens at one for one, wide.
    function _pairPool(PoolToken a, PoolToken b) internal returns (address pool) {
        a.mint(address(this), 1e30);
        b.mint(address(this), 1e30);
        pool = FACTORY.createPool(address(a), address(b), 10_000);
        IV3Pool(pool).initialize(uint160(1 << 96));
        IV3Pool(pool).mint(address(this), -887_200, 887_200, 1e24, "");
    }

    /// Through two pools, the second may take only part of what the first paid: the router would
    /// keep the rest of the middle token, for anyone to take. The donation is refused whole, and
    /// the router keeps nothing of it.
    function test_donateV3_refusesASecondPoolThatLeavesPartOfTheMiddle() public {
        PoolToken token = new PoolToken();
        PoolToken mid = new PoolToken();
        _pairPool(token, mid);
        (int24 lower, int24 upper) =
            address(mid) < address(USDC) ? (int24(-276_600), int24(-276_200)) : (int24(276_200), int24(276_600));
        _pool(mid, 10_000, lower, upper, 1e14); // a thin range only
        (uint256 id, Give memory give) = _thanked(address(token), 100_000_000e18, 1_000_000e18);
        uint256 routerMid = mid.balanceOf(address(ROUTER));

        vm.prank(raiser);
        vm.expectRevert(AHandSignals.InexactSwap.selector);
        signals.donateV3(id, give, 1, AHandSignals.V3Path(10_000, address(mid), 10_000), 0, USDC);

        assertEq(mid.balanceOf(address(ROUTER)), routerMid);
        assertEq(token.balanceOf(raiser), 1_000_000e18);
    }

    /// While the router holds ETH of its own, it pays a WETH pool with that ETH and leaves the
    /// Hand's WETH with Signals: the donation is refused. Taken out with `refundETH`, the ETH no
    /// longer stands in the way.
    function test_donateV3_refusesAWethHandWhileTheRouterHoldsEth() public {
        (uint256 id, Give memory give) = _thanked(WETH, 1 ether, 0.01 ether);
        vm.deal(address(ROUTER), 0.01 ether);

        vm.prank(raiser);
        vm.expectRevert(AHandSignals.InexactSwap.selector);
        signals.donateV3(id, give, 1, _path(500), 0, USDC);

        vm.prank(makeAddr("anyone"));
        (bool ok,) = address(ROUTER).call(abi.encodeWithSignature("refundETH()"));
        assertTrue(ok);
        _donateV3(id, give, _path(500), 0);
        assertEq(IERC20(WETH).balanceOf(address(signals)), 0);
    }

    /// The router may hold some of the middle token already: its balance must stay what it was,
    /// not be zero. A two-pool donation through WETH goes through while the router holds a unit
    /// of WETH, and the unit is still there after.
    function test_donateV3_middleTokenTheRouterAlreadyHolds() public {
        deal(WETH, address(ROUTER), 1);
        (uint256 id, Give memory give) = _thanked(DEGEN, 1_000_000e18, 10_000e18);

        _donateV3(id, give, AHandSignals.V3Path(3000, WETH, 500), 0);

        assertGt(USDC.balanceOf(donee), 0);
        assertEq(IERC20(WETH).balanceOf(address(ROUTER)), 1);
    }

    /// While the router holds ETH of its own, a path whose middle token is WETH is refused too:
    /// the router pays the second pool with that ETH and keeps the WETH the first paid.
    function test_donateV3_refusesAWethMiddleWhileTheRouterHoldsEth() public {
        (uint256 id, Give memory give) = _thanked(DEGEN, 1_000_000e18, 10_000e18);
        vm.deal(address(ROUTER), 10 ether);

        vm.prank(raiser);
        vm.expectRevert(AHandSignals.InexactSwap.selector);
        signals.donateV3(id, give, 1, AHandSignals.V3Path(3000, WETH, 500), 0, USDC);
    }

    /// A raiser listed as a donee cannot swap its own token to itself and be counted: both swap
    /// paths refuse it, as `donate` does.
    function test_donateV3AndV4_notToTheRaiserItself() public {
        vm.prank(owner);
        signals.addDonee(raiser);
        (uint256 id, Give memory give) = _thanked(WETH, 0.5 ether, 0.005 ether);

        vm.startPrank(raiser);
        vm.expectRevert(AHandSignals.DoneeIsRaiser.selector);
        signals.donateV3(id, give, 2, _path(500), 0, USDC);
        vm.expectRevert(AHandSignals.DoneeIsRaiser.selector);
        signals.donateV4(id, give, 2, _v4OnePool(3000, 60), 0, USDC);
        vm.stopPrank();
    }

    /// When more reaches the donee during the swap than the swap paid, as code a token runs on
    /// the way can send, only what the swap paid is counted.
    function test_donateV3_countsNoMoreThanTheSwapPaid() public {
        PoolToken token = new PoolToken();
        address pool = _widePool(token);
        (uint256 id, Give memory give) = _thanked(address(token), 1_000e18, 10e18);
        deal(address(USDC), address(token), 1_000e6);
        token.arm(pool, address(USDC), abi.encodeCall(IERC20.transfer, (donee, 1_000e6)));

        _donateV3(id, give, _path(10_000), 0);

        assertTrue(token.lastHookOk());
        uint256 grown = USDC.balanceOf(donee);
        (, uint128 counted) = signals.donations(id);
        assertGt(grown, 1_000e6);
        assertEq(counted, grown - 1_000e6);
    }

    /// When the donee's balance falls during the swap, only what it grew by is counted.
    function test_donateV3_countsNoMoreThanTheDoneeGrew() public {
        PoolToken token = new PoolToken();
        address pool = _widePool(token);
        LeakyDonee leaky = new LeakyDonee();
        vm.prank(owner);
        signals.addDonee(address(leaky));
        deal(address(USDC), address(leaky), 5e6);
        (uint256 id, Give memory give) = _thanked(address(token), 1_000e18, 10e18);
        uint256 snapshot = vm.snapshotState();
        vm.prank(raiser);
        signals.donateV3(id, give, 2, _path(10_000), 0, USDC);
        uint256 paid = USDC.balanceOf(address(leaky)) - 5e6;
        vm.revertToState(snapshot);
        token.arm(pool, address(leaky), abi.encodeCall(LeakyDonee.leak, (address(USDC), makeAddr("away"), 5e6)));

        vm.prank(raiser);
        signals.donateV3(id, give, 2, _path(10_000), 0, USDC);

        assertTrue(token.lastHookOk());
        (uint64 doneeId, uint128 counted) = signals.donations(id);
        assertEq(doneeId, 2);
        assertEq(counted, paid - 5e6);
    }

    /// What Signals takes from the raiser is measured on both sides before the swap: a token
    /// that takes a fee on its way into Signals is refused.
    function test_donateV3_refusesAnInexactTransferIn() public {
        PoolToken token = new PoolToken();
        _widePool(token);
        (uint256 id, Give memory give) = _thanked(address(token), 1_000e18, 10e18);
        token.setFee(5_000, address(signals));

        vm.prank(raiser);
        vm.expectRevert(AHandSignals.InexactTransfer.selector);
        signals.donateV3(id, give, 1, _path(10_000), 0, USDC);
    }

    /// Code a token runs during the swap cannot donate: it is refused with `Reentered`.
    function test_donateV3_cannotBeEnteredDuringTheSwap() public {
        PoolToken token = new PoolToken();
        address pool = _widePool(token);
        (uint256 id, Give memory give) = _thanked(address(token), 1_000e18, 10e18);
        (uint256 other, Give memory otherGive) = _thanked(WETH, 1 ether, 0.01 ether);
        token.arm(pool, address(signals), abi.encodeCall(signals.donateV3, (other, otherGive, 1, _path(500), 0, USDC)));

        _donateV3(id, give, _path(10_000), 0);

        assertFalse(token.lastHookOk());
        assertEq(token.lastHookReturn(), abi.encodeWithSelector(AHandSignals.Reentered.selector));
    }

    // Uniswap v4

    address constant TOSHI = 0xAC1Bd2486aAf3B5C0fc3Fd868558b082a531B2B4;

    function _v4Pool(uint24 fee, int24 tickSpacing) internal pure returns (AHandSignals.V4Pool memory) {
        return AHandSignals.V4Pool(fee, tickSpacing, address(0), "");
    }

    function _v4OnePool(uint24 fee, int24 tickSpacing) internal pure returns (AHandSignals.V4Path memory path) {
        path.pool = _v4Pool(fee, tickSpacing);
    }

    function _donateV4(uint256 id, Give memory give, AHandSignals.V4Path memory path, uint256 minOut) internal {
        vm.prank(raiser);
        signals.donateV4(id, give, 1, path, minOut, USDC);
    }

    IPoolManagerForTests.PoolKey liquidityKey;
    int24 liquidityLower;
    int24 liquidityUpper;
    int256 liquidityAmount = 1e14;

    /// A v4 pool of `token` and USDC, without a hook, at one whole token for one dollar, with
    /// liquidity only between `lower` and `upper`.
    function _v4ThinPool(PoolToken token, int24 lower, int24 upper) internal {
        _v4HookedPool(token, lower, upper, address(0));
    }

    /// The same, with the hook at `hooks`.
    function _v4HookedPool(PoolToken token, int24 lower, int24 upper, address hooks) internal {
        token.mint(address(this), 1e30);
        deal(address(USDC), address(this), 10_000_000e6);
        bool tokenFirst = address(token) < address(USDC);
        liquidityKey = tokenFirst
            ? IPoolManagerForTests.PoolKey(address(token), address(USDC), 10_000, 200, hooks)
            : IPoolManagerForTests.PoolKey(address(USDC), address(token), 10_000, 200, hooks);
        IPoolManagerForTests(address(POOL_MANAGER))
            .initialize(
                liquidityKey,
                tokenFirst ? uint160(79228162514264337593543) : uint160(79228162514264337593543950336000000)
            );
        (liquidityLower, liquidityUpper) = (lower, upper);
        IPoolManagerForTests(address(POOL_MANAGER)).unlock("");
    }

    /// The PoolManager calls back while the test puts liquidity in its pool.
    function unlockCallback(bytes calldata) external returns (bytes memory) {
        IPoolManagerForTests manager = IPoolManagerForTests(address(POOL_MANAGER));
        (int256 delta,) = manager.modifyLiquidity(
            liquidityKey,
            IPoolManagerForTests.ModifyLiquidityParams(liquidityLower, liquidityUpper, liquidityAmount, bytes32(0)),
            ""
        );
        _payPoolManager(liquidityKey.currency0, -int256(int128(delta >> 128)));
        _payPoolManager(liquidityKey.currency1, -int256(int128(delta)));
        return "";
    }

    function _payPoolManager(address currency, int256 owed) internal {
        if (owed <= 0) return;
        IPoolManagerForTests manager = IPoolManagerForTests(address(POOL_MANAGER));
        manager.sync(currency);
        IERC20(currency).transfer(address(POOL_MANAGER), uint256(owed));
        manager.settle();
    }

    /// The raiser of a thanked Hand in WETH donates through one v4 pool without a hook: the donee
    /// gets USDC, and exactly what the PoolManager paid it is counted, with the 👍 and the
    /// thank's Signals; Signals keeps no WETH and no USDC.
    function test_donateV4_onePoolPaysTheDoneeInTheMeasure() public {
        (uint256 id, Give memory give) = _thanked(WETH, 0.5 ether, 0.005 ether);

        vm.recordLogs();
        _donateV4(id, give, _v4OnePool(3000, 60), 0);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        uint256 got = USDC.balanceOf(donee);
        assertGt(got, 0);
        Vm.Log memory donated = logs[logs.length - 1];
        assertEq(donated.emitter, address(signals));
        assertEq(donated.topics[0], keccak256("Donated(uint256,uint256,uint256,uint256,address)"));
        assertEq(donated.data, abi.encode(uint256(0.005 ether), got, raiser));
        (uint64 doneeId, uint128 counted) = signals.donations(id);
        assertEq(doneeId, 1);
        assertEq(counted, got);
        assertEq(signals.counted(raiser), got - got / 2);
        assertEq(signals.balanceOf(raiser, signals.SIGNAL_THANK()), 1);
        assertEq(IERC20(WETH).balanceOf(address(signals)), 0);
        assertEq(USDC.balanceOf(address(signals)), 0);
        assertEq(IERC20(WETH).balanceOf(raiser), 0);
    }

    /// The one who asked donates through v4 and pays the Hand's token itself; the raiser pays
    /// nothing, and the asking half is counted to the one who asked.
    function test_donateV4_theAskerPays() public {
        address dave = makeAddr("dave");
        (uint256 id, Give memory give) = _thankedAskedBy(dave, WETH, 0.5 ether, 0.005 ether);

        vm.prank(dave);
        signals.donateV4(id, give, 1, _v4OnePool(3000, 60), 0, USDC);

        uint256 got = USDC.balanceOf(donee);
        assertGt(got, 0);
        assertEq(IERC20(WETH).balanceOf(dave), 0);
        assertEq(signals.counted(dave), got - got / 2);
        assertEq(signals.counted(raiser), 0);
    }

    /// Nor through v4: the raiser is refused `NotADonor` before anything moves, and the asking
    /// side stays open.
    function test_donateV4_theRaiserDoesNotDonateForTheAsker() public {
        address dave = makeAddr("dave");
        (uint256 id, Give memory give) = _thankedAskedBy(dave, WETH, 0.5 ether, 0.005 ether);
        deal(WETH, raiser, 0.005 ether);
        vm.prank(raiser);
        IERC20(WETH).approve(address(signals), type(uint256).max);

        vm.prank(raiser);
        vm.expectRevert(AHandSignals.NotADonor.selector);
        signals.donateV4(id, give, 1, _v4OnePool(3000, 60), 0, USDC);

        assertEq(IERC20(WETH).balanceOf(raiser), 0.005 ether);
        assertEq(USDC.balanceOf(donee), 0);
        (uint64 doneeId,) = signals.donations(id);
        assertEq(doneeId, 0);
    }

    /// The giver donates through v4 for itself: it pays the Hand's token, and only its half is
    /// counted; the raiser pays nothing and is counted nothing.
    function test_donateV4_theGiverPays() public {
        (uint256 id, Give memory give) = _thanked(WETH, 0.5 ether, 0);
        deal(WETH, giver, 0.005 ether);
        vm.startPrank(giver);
        IERC20(WETH).approve(address(signals), type(uint256).max);
        signals.donateV4(id, give, 1, _v4OnePool(3000, 60), 0, USDC);
        vm.stopPrank();

        uint256 got = USDC.balanceOf(donee);
        assertGt(got, 0);
        assertEq(IERC20(WETH).balanceOf(giver), 0);
        assertEq(signals.counted(giver), got / 2);
        assertEq(signals.counted(raiser), 0);
    }

    /// Two pools through native ETH, the middle a v4 pool can name as the zero address: TOSHI to
    /// ETH, then ETH to USDC. Signals ends with no ETH.
    function test_donateV4_twoPoolsThroughEth() public {
        (uint256 id, Give memory give) = _thanked(TOSHI, 10_000_000e18, 100_000e18);
        AHandSignals.V4Path memory path = AHandSignals.V4Path(_v4Pool(3000, 60), true, address(0), _v4Pool(500, 10));

        _donateV4(id, give, path, 0);

        uint256 got = USDC.balanceOf(donee);
        assertGt(got, 0);
        (, uint128 counted) = signals.donations(id);
        assertEq(counted, got);
        assertEq(address(signals).balance, 0);
        assertEq(IERC20(TOSHI).balanceOf(address(signals)), 0);
    }

    /// A pool with a hook, as most new pools on Base have, is taken as the caller names it: here
    /// a hook with no fee, from a token to ETH, then ETH to USDC.
    function test_donateV4_throughAPoolWithAHook() public {
        address token = 0x225d0cA1E3D7d8FabB746622eF44b793c575B601;
        (uint256 id, Give memory give) = _thanked(token, 100_000_000e18, 1_000_000e18);
        AHandSignals.V4Path memory path = AHandSignals.V4Path(
            AHandSignals.V4Pool(0, 200, 0x9C7155D7216454D9d894F792c8B5C564F2c66AcC, ""),
            true,
            address(0),
            _v4Pool(500, 10)
        );

        _donateV4(id, give, path, 0);

        uint256 got = USDC.balanceOf(donee);
        assertGt(got, 0);
        (, uint128 counted) = signals.donations(id);
        assertEq(counted, got);
        assertEq(IERC20(token).balanceOf(address(signals)), 0);
    }

    /// Two pools through an ERC-20 middle token: the test's own token to WETH in its own v4 pool,
    /// then WETH to USDC in Base's. Signals keeps none of either.
    function test_donateV4_twoPoolsThroughAToken() public {
        PoolToken token = new PoolToken();
        token.mint(address(this), 1e30);
        deal(WETH, address(this), 10_000 ether);
        liquidityKey = address(token) < WETH
            ? IPoolManagerForTests.PoolKey(address(token), WETH, 10_000, 200, address(0))
            : IPoolManagerForTests.PoolKey(WETH, address(token), 10_000, 200, address(0));
        IPoolManagerForTests(address(POOL_MANAGER)).initialize(liquidityKey, uint160(1 << 96)); // one for one
        (liquidityLower, liquidityUpper, liquidityAmount) = (-887_200, 887_200, 1e21);
        IPoolManagerForTests(address(POOL_MANAGER)).unlock("");
        (uint256 id, Give memory give) = _thanked(address(token), 0.5 ether, 0.005 ether);

        vm.recordLogs();
        _donateV4(id, give, AHandSignals.V4Path(_v4Pool(10_000, 200), true, WETH, _v4Pool(3000, 60)), 0);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        uint256 got = USDC.balanceOf(donee);
        assertGt(got, 0);
        (, uint128 counted) = signals.donations(id);
        assertEq(counted, got);
        assertEq(token.balanceOf(address(signals)), 0);
        assertEq(IERC20(WETH).balanceOf(address(signals)), 0);
        assertEq(address(signals).balance, 0);
        Vm.Log memory donated = logs[logs.length - 1];
        assertEq(donated.topics[0], keccak256("Donated(uint256,uint256,uint256,uint256,address)"));
        assertEq(donated.data, abi.encode(uint256(0.005 ether), got, raiser));
    }

    /// The bytes the caller names for a pool's hook reach the hook as they are: a hook that needs
    /// them, a permit or a signed quote, gets them.
    function test_donateV4_givesTheHookItsBytes() public {
        address hook = address(uint160(0xA11ce00000000000000000000000000000000080)); // "before swap" only
        vm.etch(hook, address(new RecordingHook()).code);
        PoolToken token = new PoolToken();
        _v4HookedPool(token, -887_200, 887_200, hook);
        (uint256 id, Give memory give) = _thanked(address(token), 1_000e18, 10e18);
        AHandSignals.V4Path memory path;
        path.pool = AHandSignals.V4Pool(10_000, 200, hook, "the hook's own words");

        _donateV4(id, give, path, 0);

        assertEq(RecordingHook(hook).swaps(), 1);
        assertEq(RecordingHook(hook).lastHookData(), "the hook's own words");
        assertGt(USDC.balanceOf(donee), 0);
    }

    /// Less than `minOut` of the measure: nothing is donated.
    function test_donateV4_atLeastMinOut() public {
        (uint256 id, Give memory give) = _thanked(WETH, 0.5 ether, 0.005 ether);
        uint256 snapshot = vm.snapshotState();
        _donateV4(id, give, _v4OnePool(3000, 60), 0);
        uint256 out = USDC.balanceOf(donee);
        vm.revertToState(snapshot);

        vm.prank(raiser);
        vm.expectRevert(AHandSignals.BelowMinOut.selector);
        signals.donateV4(id, give, 1, _v4OnePool(3000, 60), out + 1, USDC);

        _donateV4(id, give, _v4OnePool(3000, 60), out);
        assertEq(USDC.balanceOf(donee), out);
    }

    /// A v4 pool that takes only part of the amount: the donation is refused whole.
    function test_donateV4_refusesASwapThatLeavesPartOfTheAmount() public {
        PoolToken token = new PoolToken();
        (int24 lower, int24 upper) =
            address(token) < address(USDC) ? (int24(-276_600), int24(-276_200)) : (int24(276_200), int24(276_600));
        _v4ThinPool(token, lower, upper);
        (uint256 id, Give memory give) = _thanked(address(token), 100_000_000e18, 1_000_000e18);

        vm.prank(raiser);
        vm.expectRevert(AHandSignals.InexactSwap.selector);
        signals.donateV4(
            id, give, 1, AHandSignals.V4Path(_v4Pool(10_000, 200), false, address(0), _v4Pool(0, 0)), 0, USDC
        );

        assertEq(token.balanceOf(raiser), 1_000_000e18);
    }

    /// A Hand in the measure is refused, and the checks of `donate` hold.
    function test_donateV4_sameChecksAsDonate() public {
        (uint256 inUsdc, Give memory usdcGive) = _thanked(address(USDC), 100e6, 1e6);
        vm.prank(raiser);
        vm.expectRevert(AHandSignals.TokenIsMeasure.selector);
        signals.donateV4(inUsdc, usdcGive, 1, _v4OnePool(3000, 60), 0, USDC);

        (uint256 id, Give memory give) = _thanked(WETH, 1 ether, 0.01 ether);
        vm.prank(makeAddr("passer-by"));
        vm.expectRevert(AHandSignals.NotADonor.selector);
        signals.donateV4(id, give, 1, _v4OnePool(3000, 60), 0, USDC);

        (uint256 unrewarded, Give memory unrewardedGive) = _thanked(WETH, 0, 0);
        vm.prank(raiser);
        vm.expectRevert(AHandSignals.NoReward.selector);
        signals.donateV4(unrewarded, unrewardedGive, 1, _v4OnePool(3000, 60), 0, USDC);
    }

    /// Only the PoolManager calls Signals back: a call from anyone else is refused. The
    /// PoolManager calls back only the one that opened the unlock, so it calls Signals back only
    /// inside Signals' own `donateV4`.
    function test_donateV4_onlyThePoolManagerCallsBack() public {
        vm.prank(makeAddr("anyone"));
        vm.expectRevert(AHandSignals.NotPoolManager.selector);
        signals.unlockCallback("");
    }

    /// What Signals takes from the raiser into the PoolManager is measured on both sides: a fee
    /// on the way in is refused.
    function test_donateV4_refusesAnInexactTransferIn() public {
        PoolToken token = new PoolToken();
        _v4ThinPool(token, -887_200, 887_200);
        (uint256 id, Give memory give) = _thanked(address(token), 1_000e18, 10e18);
        token.setFee(5_000, address(POOL_MANAGER));

        vm.prank(raiser);
        vm.expectRevert(AHandSignals.InexactTransfer.selector);
        signals.donateV4(
            id, give, 1, AHandSignals.V4Path(_v4Pool(10_000, 200), false, address(0), _v4Pool(0, 0)), 0, USDC
        );
    }

    /// Code a token runs while it is paid into the PoolManager cannot donate: `Reentered`.
    function test_donateV4_cannotBeEnteredDuringTheSwap() public {
        PoolToken token = new PoolToken();
        _v4ThinPool(token, -887_200, 887_200);
        (uint256 id, Give memory give) = _thanked(address(token), 1_000e18, 10e18);
        (uint256 other, Give memory otherGive) = _thanked(WETH, 1 ether, 0.01 ether);
        token.arm(
            address(POOL_MANAGER),
            address(signals),
            abi.encodeCall(signals.donateV4, (other, otherGive, 1, _v4OnePool(3000, 60), 0, USDC))
        );

        vm.prank(raiser);
        signals.donateV4(
            id, give, 1, AHandSignals.V4Path(_v4Pool(10_000, 200), false, address(0), _v4Pool(0, 0)), 0, USDC
        );

        assertFalse(token.lastHookOk());
        assertEq(token.lastHookReturn(), abi.encodeWithSelector(AHandSignals.Reentered.selector));
    }

    /// Gas of whole donations through v4, run with `--isolate`: the raiser's first, of a Hand in
    /// WETH through one pool, and its next, of a Hand in TOSHI through ETH by two.
    function test_gas_donateV4() public {
        (uint256 first, Give memory firstGive) = _thanked(WETH, 0.5 ether, 0.005 ether);
        _donateV4(first, firstGive, _v4OnePool(3000, 60), 0);
        vm.snapshotValue("donateV4_onePool_first", vm.lastFrameGas().gasTotalUsed);
        (uint256 second, Give memory secondGive) = _thanked(TOSHI, 10_000_000e18, 100_000e18);
        _donateV4(second, secondGive, AHandSignals.V4Path(_v4Pool(3000, 60), true, address(0), _v4Pool(500, 10)), 0);
        vm.snapshotValue("donateV4_twoPools_next", vm.lastFrameGas().gasTotalUsed);
    }
}
