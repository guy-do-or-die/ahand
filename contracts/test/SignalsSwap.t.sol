// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test, Vm} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AHandCore, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {LeakyDonee, PoolToken} from "./mocks/PoolToken.sol";
import {giveStructHash, digestOf} from "./Helpers.sol";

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

    /// The raiser raises a Hand in `token` with `reward` and thanks the giver's Give with no
    /// Shakes. It holds `extra` more of the token for the donation and has let Signals take it.
    function _thanked(address token, uint256 reward, uint256 extra) internal returns (uint256 id, Give memory give) {
        deal(token, raiser, IERC20(token).balanceOf(raiser) + reward + extra);
        vm.startPrank(raiser);
        IERC20(token).approve(address(core), type(uint256).max);
        IERC20(token).approve(address(signals), type(uint256).max);
        id = core.raise(token, reward, uint40(block.timestamp + 30 days), vm.addr(ROOT_PK), 200, 0, keccak256("ask"));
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

    function _donateV3(
        uint256 id,
        Give memory give,
        uint256 amount,
        AHandSignals.V3Path memory path,
        uint256 minOut
    ) internal {
        vm.prank(raiser);
        signals.donateV3(id, give, 1, amount, path, minOut);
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
        _donateV3(id, give, 0.01 ether, _path(500), 0);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        uint256 got = USDC.balanceOf(donee);
        assertGt(got, 10e6);
        (uint64 doneeId, uint192 counted) = signals.donations(id);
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
        assertEq(donated.topics[0], keccak256("Donated(uint256,uint256,uint256,uint256)"));
        assertEq(donated.data, abi.encode(uint256(0.01 ether), got));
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
        _donateV3(first, firstGive, 0.01 ether, _path(500), 0);
        vm.snapshotValue("donateV3_onePool_first", vm.lastFrameGas().gasTotalUsed);
        (uint256 second, Give memory secondGive) = _thanked(DEGEN, 1_000_000e18, 10_000e18);
        _donateV3(second, secondGive, 10_000e18, AHandSignals.V3Path(3000, WETH, 500), 0);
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

        _donateV3(id, give, 10_000e18, AHandSignals.V3Path(3000, WETH, 500), 0);

        assertGt(expected, 0);
        assertEq(USDC.balanceOf(donee), expected);
        (, uint192 counted) = signals.donations(id);
        assertEq(counted, expected);
        assertEq(IERC20(DEGEN).balanceOf(address(signals)), 0);
        assertEq(IERC20(WETH).balanceOf(address(signals)), 0);
    }

    /// What reaches the donee is at least `minOut`, or nothing is donated. The router refuses a
    /// swap that pays less, with its own message.
    function test_donateV3_atLeastMinOut() public {
        (uint256 id, Give memory give) = _thanked(WETH, 1 ether, 0.01 ether);
        uint256 snapshot = vm.snapshotState();
        _donateV3(id, give, 0.01 ether, _path(500), 0);
        uint256 out = USDC.balanceOf(donee);
        vm.revertToState(snapshot);

        vm.prank(raiser);
        vm.expectRevert(bytes("Too little received"));
        signals.donateV3(id, give, 1, 0.01 ether, _path(500), out + 1);

        _donateV3(id, give, 0.01 ether, _path(500), out);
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
        signals.donateV3(id, give, 2, 10e18, _path(10_000), 0);
        uint256 paid = USDC.balanceOf(address(leaky)) - 5e6;
        vm.revertToState(snapshot);
        token.arm(pool, address(leaky), abi.encodeCall(LeakyDonee.leak, (address(USDC), makeAddr("away"), 5e6)));

        vm.prank(raiser);
        vm.expectRevert(AHandSignals.BelowMinOut.selector);
        signals.donateV3(id, give, 2, 10e18, _path(10_000), paid);
    }

    /// A Hand already in the measure needs no swap: `donateV3` refuses it, `donate` takes it.
    function test_donateV3_refusesAHandInTheMeasure() public {
        (uint256 id, Give memory give) = _thanked(address(USDC), 100e6, 1e6);

        vm.prank(raiser);
        vm.expectRevert(AHandSignals.TokenIsMeasure.selector);
        signals.donateV3(id, give, 1, 1e6, _path(500), 0);
    }

    /// The checks of `donate` hold here too: only the raiser donates, and only to a listed donee.
    function test_donateV3_sameChecksAsDonate() public {
        (uint256 id, Give memory give) = _thanked(WETH, 1 ether, 0.01 ether);

        vm.prank(giver);
        vm.expectRevert(AHandSignals.NotRaiser.selector);
        signals.donateV3(id, give, 1, 0.01 ether, _path(500), 0);

        vm.prank(raiser);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.donateV3(id, give, 2, 0.01 ether, _path(500), 0);

        vm.prank(raiser);
        vm.expectRevert(AHandSignals.BelowMinDonation.selector);
        signals.donateV3(id, give, 1, 0.01 ether - 1, _path(500), 0);

        (uint256 unrewarded, Give memory unrewardedGive) = _thanked(WETH, 0, 0);
        vm.prank(raiser);
        vm.expectRevert(AHandSignals.ZeroDonation.selector);
        signals.donateV3(unrewarded, unrewardedGive, 1, 0, _path(500), 0);

        _donateV3(id, give, 0.01 ether, _path(500), 0);
        vm.prank(raiser);
        vm.expectRevert(AHandSignals.AlreadyDonated.selector);
        signals.donateV3(id, give, 1, 0.01 ether, _path(500), 0);
    }

    /// A pool that runs out of what it can give at its prices uses only part of the amount: the
    /// donation is refused whole, and nothing stays in Signals.
    function test_donateV3_refusesASwapThatLeavesPartOfTheAmount() public {
        PoolToken token = new PoolToken();
        (int24 lower, int24 upper) =
            address(token) < address(USDC) ? (int24(-276_600), int24(-276_200)) : (int24(276_200), int24(276_600));
        _pool(token, 10_000, lower, upper, 1e14); // a thin range only
        (uint256 id, Give memory give) = _thanked(address(token), 0, 1_000_000e18);

        vm.prank(raiser);
        vm.expectRevert(AHandSignals.InexactSwap.selector);
        signals.donateV3(id, give, 1, 1_000_000e18, _path(10_000), 0);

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
        (uint256 id, Give memory give) = _thanked(address(token), 0, 1_000_000e18);
        uint256 routerMid = mid.balanceOf(address(ROUTER));

        vm.prank(raiser);
        vm.expectRevert(AHandSignals.InexactSwap.selector);
        signals.donateV3(id, give, 1, 1_000_000e18, AHandSignals.V3Path(10_000, address(mid), 10_000), 0);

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
        signals.donateV3(id, give, 1, 0.01 ether, _path(500), 0);

        vm.prank(makeAddr("anyone"));
        (bool ok,) = address(ROUTER).call(abi.encodeWithSignature("refundETH()"));
        assertTrue(ok);
        _donateV3(id, give, 0.01 ether, _path(500), 0);
        assertEq(IERC20(WETH).balanceOf(address(signals)), 0);
    }

    /// When more reaches the donee during the swap than the swap paid, as code a token runs on
    /// the way can send, only what the swap paid is counted.
    function test_donateV3_countsNoMoreThanTheSwapPaid() public {
        PoolToken token = new PoolToken();
        address pool = _widePool(token);
        (uint256 id, Give memory give) = _thanked(address(token), 1_000e18, 10e18);
        deal(address(USDC), address(token), 1_000e6);
        token.arm(pool, address(USDC), abi.encodeCall(IERC20.transfer, (donee, 1_000e6)));

        _donateV3(id, give, 10e18, _path(10_000), 0);

        assertTrue(token.lastHookOk());
        uint256 grown = USDC.balanceOf(donee);
        (, uint192 counted) = signals.donations(id);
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
        signals.donateV3(id, give, 2, 10e18, _path(10_000), 0);
        uint256 paid = USDC.balanceOf(address(leaky)) - 5e6;
        vm.revertToState(snapshot);
        token.arm(pool, address(leaky), abi.encodeCall(LeakyDonee.leak, (address(USDC), makeAddr("away"), 5e6)));

        vm.prank(raiser);
        signals.donateV3(id, give, 2, 10e18, _path(10_000), 0);

        assertTrue(token.lastHookOk());
        (uint64 doneeId, uint192 counted) = signals.donations(id);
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
        signals.donateV3(id, give, 1, 10e18, _path(10_000), 0);
    }

    /// Code a token runs during the swap cannot donate: it is refused with `Reentered`.
    function test_donateV3_cannotBeEnteredDuringTheSwap() public {
        PoolToken token = new PoolToken();
        address pool = _widePool(token);
        (uint256 id, Give memory give) = _thanked(address(token), 1_000e18, 10e18);
        (uint256 other, Give memory otherGive) = _thanked(WETH, 1 ether, 0.01 ether);
        token.arm(
            pool, address(signals), abi.encodeCall(signals.donateV3, (other, otherGive, 1, 0.01 ether, _path(500), 0))
        );

        _donateV3(id, give, 10e18, _path(10_000), 0);

        assertFalse(token.lastHookOk());
        assertEq(token.lastHookReturn(), abi.encodeWithSelector(AHandSignals.Reentered.selector));
    }
}
