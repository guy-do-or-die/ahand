// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandTip} from "../src/AHandTip.sol";
import {HookToken, IHookRecipient} from "./mocks/HookToken.sol";
import {shakeStructHash, giveStructHash, digestOf} from "./Helpers.sol";

interface IFiatToken is IERC20 {
    function blacklister() external view returns (address);
    function blacklist(address account) external;
    function isBlacklisted(address account) external view returns (bool);
}

/// Keys and a one-Shake route for the tests of Tip below.
abstract contract TipRoutes is Test {
    uint256 constant ROOT_PK = 0xA0A0;
    uint256 constant NEXT_PK = 0xB0B0;
    uint256 constant GIVER_PK = 0xCA401;

    AHandCore core;
    AHandTip tip;
    address raiser = makeAddr("raiser");
    address tipper = makeAddr("tipper");
    address shaker = makeAddr("shaker");
    address payee = makeAddr("giver payee");

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    /// One Shake keeping 10 % for `shakePayee`, and the Give for `givePayee` at its end.
    function _route(
        uint256 id,
        address shakePayee,
        address givePayee
    ) internal view returns (SignedShake[] memory shakes, SignedGive memory signedGive) {
        shakes = new SignedShake[](1);
        shakes[0].shake = Shake(vm.addr(NEXT_PK), shakePayee, 10_000, 9_000, bytes32(0));
        shakes[0].keySig = _sign(ROOT_PK, digestOf(address(core), shakeStructHash(core, id, shakes[0].shake)));
        (, uint16 claimBps, bytes32 routeHash) = core.checkRoute(id, shakes);
        Give memory give = Give(vm.addr(GIVER_PK), givePayee, claimBps, routeHash, bytes32(0));
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        signedGive = SignedGive(give, _sign(NEXT_PK, digest), _sign(GIVER_PK, digest));
    }
}

/// A shaker payee that, when Core pays it during a thank, tips the same route with its own money.
contract TippingPayee is IHookRecipient {
    AHandTip immutable tip;
    bytes public call_;
    bool public done;
    bool public ok;

    constructor(AHandTip tip_, IERC20 token) {
        tip = tip_;
        token.approve(address(tip_), type(uint256).max);
    }

    function arm(bytes calldata data) external {
        call_ = data;
    }

    function onTokenReceived(address, uint256) external {
        if (done || call_.length == 0) return;
        done = true;
        (ok,) = address(tip).call(call_);
    }
}

/// Tip next to a thank in progress, and Tip after the raiser changed the Hand: what a tip pays
/// stays what its calldata says.
contract TipEdgesTest is TipRoutes {
    HookToken usd;

    function setUp() public {
        core = new AHandCore();
        tip = new AHandTip(core);
        usd = new HookToken();
        usd.mint(raiser, 1_000e6);
        vm.prank(raiser);
        usd.approve(address(core), type(uint256).max);
    }

    /// A tip started from inside Core's thank (Core's lock is set, Tip's is not): Core still gives
    /// out exactly the reward, and the nested tip takes from its caller exactly what it pays.
    function test_aTipFromInsideAThankChangesNothingOfTheThank() public {
        TippingPayee hook = new TippingPayee(tip, IERC20(address(usd)));
        usd.setHooked(address(hook), true);
        usd.mint(address(hook), 0); // nothing yet: it tips with the margin Core has just paid it

        vm.prank(raiser);
        uint256 id = core.raise(address(usd), 100e6, uint40(block.timestamp + 1 days), vm.addr(ROOT_PK), 5_000, 0, 0);
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _route(id, address(hook), payee);
        // The hook tips 10e6: its own 10 % stays with it, 9e6 goes to the giver's payee.
        hook.arm(abi.encodeCall(tip.tip, (id, shakes, signedGive, 10e6)));

        vm.prank(raiser);
        core.thank(id, shakes, signedGive, bytes32(0));

        assertTrue(hook.done() && hook.ok(), "the nested tip ran");
        assertEq(usd.balanceOf(address(core)), 0, "Core gave out the reward and no more");
        assertEq(core.pending(address(usd), address(hook)), 0);
        assertEq(usd.balanceOf(address(hook)), 10e6 - 9e6, "the shaker paid only its own tip");
        assertEq(usd.balanceOf(payee), 90e6 + 9e6);
        assertEq(usd.balanceOf(address(tip)), 0);
        assertEq(usd.allowance(address(core), address(tip)), 0);
    }

    /// The same calldata, sent after the raiser funded, extended and thanked another Give, pays the
    /// same payees the same sums: nothing a third party can change in Core changes what a signed
    /// tip transaction pays. A refund cannot come in between here, as the Hand is short of its
    /// expiry and, once thanked, closed; a tip after a refund is in
    /// `test_holds_coreIsUntouchedAndThankRefundWork` of Tip.attack.t.sol.
    function test_frontRunningCoreStateDoesNotMoveATip() public {
        usd.mint(tipper, 100e6);
        vm.prank(tipper);
        usd.approve(address(tip), 10e6);

        vm.prank(raiser);
        uint256 id = core.raise(address(usd), 100e6, uint40(block.timestamp + 1 days), vm.addr(ROOT_PK), 200, 0, 0);
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _route(id, shaker, payee);
        bytes memory data = abi.encodeCall(tip.tip, (id, shakes, signedGive, 10e6));

        // The raiser front-runs: tops up, extends, and thanks a Give of its own second address
        // on a branch of its own from the root key.
        vm.startPrank(raiser);
        core.fund(id, 1e6);
        core.extend(id, uint40(block.timestamp + 2 days));
        SignedShake[] memory none = new SignedShake[](0);
        Give memory own = Give(vm.addr(0xBEEF), makeAddr("raiser's second"), 10_000, bytes32(0), bytes32(0));
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, own));
        core.thank(id, none, SignedGive(own, _sign(ROOT_PK, digest), _sign(0xBEEF, digest)), bytes32(0));
        vm.stopPrank();

        vm.prank(tipper);
        (bool ok,) = address(tip).call(data);
        assertTrue(ok);
        assertEq(usd.balanceOf(shaker), 1e6);
        assertEq(usd.balanceOf(payee), 9e6);
        assertEq(usd.balanceOf(tipper), 90e6);
        assertEq(usd.allowance(tipper, address(tip)), 0, "an exact allowance is used up");
    }
}

/// Tip over the real USDC of Base, on a copy of Base mainnet at a pinned block. They need a Base
/// RPC in `BASE_RPC_URL`; without one they are skipped.
contract TipUsdcTest is TipRoutes {
    uint256 constant BLOCK = 71_798_000; // Base mainnet, 17.12.2026
    IFiatToken constant USDC = IFiatToken(0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913);

    function setUp() public {
        string memory rpc = vm.envOr("BASE_RPC_URL", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc, BLOCK);
        core = new AHandCore();
        tip = new AHandTip(core);
        deal(address(USDC), raiser, 100e6);
        deal(address(USDC), tipper, 100e6);
        vm.prank(raiser);
        USDC.approve(address(core), type(uint256).max);
    }

    function _raise() internal returns (uint256) {
        vm.prank(raiser);
        return core.raise(address(USDC), 100e6, uint40(block.timestamp + 1 days), vm.addr(ROOT_PK), 200, 0, 0);
    }

    /// Real USDC: the tip takes exactly the amount, pays the split, and an exact allowance is used up.
    function test_realUsdc_exactSplitAndNoAllowanceLeft() public {
        uint256 id = _raise();
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _route(id, shaker, payee);
        vm.startPrank(tipper);
        USDC.approve(address(tip), 10e6 + 1);
        tip.tip(id, shakes, signedGive, 10e6 + 1);
        vm.stopPrank();
        assertEq(USDC.balanceOf(shaker), 1e6);
        assertEq(USDC.balanceOf(payee), 9e6 + 1);
        assertEq(USDC.balanceOf(tipper), 100e6 - 10e6 - 1);
        assertEq(USDC.allowance(tipper, address(tip)), 0);
        assertEq(USDC.balanceOf(address(tip)), 0);
    }

    /// Real USDC: a blocked shaker payee stops the tip, but a tip small enough for that
    /// margin to round to zero still reaches the giver, and nothing of the tipper's is lost.
    function test_realUsdc_aBlockedShakerStopsTheTipAndTheTipperKeepsAll() public {
        uint256 id = _raise();
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _route(id, shaker, payee);
        vm.prank(USDC.blacklister());
        USDC.blacklist(shaker);

        vm.startPrank(tipper);
        USDC.approve(address(tip), type(uint256).max);
        vm.expectRevert();
        tip.tip(id, shakes, signedGive, 10e6);
        assertEq(USDC.balanceOf(tipper), 100e6);
        tip.tip(id, shakes, signedGive, 9); // 10 % of 9 units rounds to zero: the blocked payee is not touched
        vm.stopPrank();
        assertEq(USDC.balanceOf(payee), 9);
    }

    /// Real USDC as a payee of itself: USDC keeps its own address on its block list, so a share
    /// named for the token's address stops the tip as a blocked payee does, and the tipper keeps
    /// everything.
    function test_realUsdc_aShareNamedForTheTokenItselfStopsTheTip() public {
        uint256 id = _raise();
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _route(id, address(USDC), payee);
        assertTrue(USDC.isBlacklisted(address(USDC)));
        vm.startPrank(tipper);
        USDC.approve(address(tip), type(uint256).max);
        vm.expectRevert("Blacklistable: account is blacklisted");
        tip.tip(id, shakes, signedGive, 10e6);
        vm.stopPrank();
        assertEq(USDC.balanceOf(tipper), 100e6);
        assertEq(USDC.balanceOf(payee), 0);
    }
}
