// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AHandCore, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {PoolToken} from "./mocks/PoolToken.sol";
import {giveStructHash, digestOf} from "./Helpers.sol";

interface IPoolManagerLiquidity {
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
}

/// What a donation swapped through Uniswap v4 counts, on a copy of Base mainnet at the block
/// `SignalsSwapTest` pins. It needs a Base RPC in `BASE_RPC_URL`; without one it is skipped.
contract SignalsSwapCountTest is Test {
    uint256 constant BLOCK = 63_479_000;
    IERC20 constant USDC = IERC20(0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913);
    ISwapRouter02 constant ROUTER = ISwapRouter02(0x2626664c2603336E57B271c5C0b26F421741e481);
    IPoolManager constant POOL_MANAGER = IPoolManager(0x498581fF718922c3f8e6A244956aF099B2652b2b);
    IPoolManagerLiquidity constant MANAGER = IPoolManagerLiquidity(0x498581fF718922c3f8e6A244956aF099B2652b2b);
    uint256 constant ROOT_PK = 0xA0A0;
    uint256 constant GIVER_PK = 0xCA401;

    AHandCore core;
    AHandSignals signals;
    address owner = makeAddr("owner");
    address raiser = makeAddr("raiser");
    address giver;
    address donee = makeAddr("donee");

    IPoolManagerLiquidity.Key key;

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

    /// A Hand of `reward` in `token`, thanked to the giver as a whole; the raiser has `extra` of
    /// the token left and lets Core and Signals take it.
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

    /// A v4 pool of the test's own, `token` against USDC, one token for one dollar, about a
    /// thousand a side over every price.
    function _v4Pool(PoolToken token, address hooks) internal {
        token.mint(address(this), 1e30);
        deal(address(USDC), address(this), 10_000_000e6);
        bool tokenFirst = address(token) < address(USDC);
        key = tokenFirst
            ? IPoolManagerLiquidity.Key(address(token), address(USDC), 10_000, 200, hooks)
            : IPoolManagerLiquidity.Key(address(USDC), address(token), 10_000, 200, hooks);
        MANAGER.initialize(
            key, tokenFirst ? uint160(79228162514264337593543) : uint160(79228162514264337593543950336000000)
        );
        MANAGER.unlock("");
    }

    function unlockCallback(bytes calldata) external returns (bytes memory) {
        (int256 delta,) =
            MANAGER.modifyLiquidity(key, IPoolManagerLiquidity.Liquidity(-887_200, 887_200, 1e14, bytes32(0)), "");
        _pay(key.currency0, -int256(int128(delta >> 128)));
        _pay(key.currency1, -int256(int128(delta)));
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

    /// A v4 donation counts the smaller of what the swap paid and what the donee's balance grew
    /// by. `test_oda1280_L8_v4CountsWhatReachedTheDonee` holds the growth half (growth below
    /// the swap's number); this one holds the swap half. Here the Hand's token, while Signals
    /// pays it into the PoolManager, sends five dollars of its own to the donee: the donee grows
    /// by the swap and by the gift, and only the swap is counted. Were the growth alone counted,
    /// a donor would buy any count it likes on one Hand, past the 1 % that is the one measure
    /// for everybody.
    function test_v4_countsNoMoreThanTheSwapPaid() public {
        PoolToken token = new PoolToken();
        _v4Pool(token, address(0));
        (uint256 id, Give memory give) = _thanked(address(token), 1_000e18, 10e18);

        // what the same donation counts with nothing on the side
        uint256 snapshot = vm.snapshotState();
        vm.prank(raiser);
        signals.donateV4(id, give, 1, _onePool(address(0), ""), 0, USDC);
        uint256 swapPays = USDC.balanceOf(donee);
        assertGt(swapPays, 0);
        vm.revertToState(snapshot);

        uint256 gift = 5e6;
        deal(address(USDC), address(token), gift);
        token.arm(address(POOL_MANAGER), address(USDC), abi.encodeCall(IERC20.transfer, (donee, gift)));

        vm.prank(raiser);
        signals.donateV4(id, give, 1, _onePool(address(0), ""), 0, USDC);

        assertTrue(token.lastHookOk(), "the gift was sent inside the donation");
        assertEq(USDC.balanceOf(donee), swapPays + gift, "the donee grew by both");
        (, uint128 counted) = signals.donations(id);
        assertEq(counted, swapPays, "only what the swap paid is counted");
        assertEq(signals.counted(raiser) + signals.counted(giver), swapPays);

        // and minOut holds for what is counted, not for the growth
        vm.revertToState(snapshot);
        deal(address(USDC), address(token), gift);
        token.arm(address(POOL_MANAGER), address(USDC), abi.encodeCall(IERC20.transfer, (donee, gift)));
        vm.prank(raiser);
        vm.expectRevert(AHandSignals.BelowMinOut.selector);
        signals.donateV4(id, give, 1, _onePool(address(0), ""), swapPays + 1, USDC);
    }
}
