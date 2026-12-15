// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test} from "forge-std/Test.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandTip} from "../src/AHandTip.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {shakeStructHash, giveStructHash, digestOf, handOf} from "./Helpers.sol";

/// Symbolic checks of AHandTip for Halmos; `forge test` skips them. Every argument of a `check_`
/// function stands for all of its values at once. Run with the deploy cheat code off:
///     FOUNDRY_DYNAMIC_TEST_LINKING=false halmos --contract TipSymbolic
/// Halmos treats signatures as given: `vm.sign` and `ecrecover` agree with each other and with
/// nothing else, and where a check asks whether a tip goes through it first asks Core's
/// `checkGive` whether the route passes. So these checks say what Tip does with a route Core
/// accepts. That a route or Give changed after signing is refused rests on ECDSA and is only tested (Tip.attack.t.sol,
/// Tip.invariant.t.sol). The real Core checks every route here; only its signatures are modelled.
/// As in Core's own symbolic checks, `mulDiv` gets one unknown at a time: with the amount and
/// the margin both unknown the solver does not finish. Routes have one Shake: with two, or with
/// the tipper, both payees and a watcher all unknown, the paths do not finish within an hour.
contract TipSymbolic is Test {
    uint16 constant BPS = 10_000;
    AHandCore core;
    AHandTip tip;
    MockUSD token;
    address constant RAISER = address(0xA11CE);
    address constant TIPPER = address(0xD0D0);
    address constant SHAKER1 = address(0x5A1);
    address constant GIVER_PAYEE = address(0x6B);
    uint256 constant ROOT_PK = 0xA0A0;
    uint256 constant NEXT_PK = 0xB0B0;
    uint256 constant GIVER_PK = 0xCA401;

    function setUp() public {
        core = new AHandCore();
        tip = new AHandTip(core);
        token = new MockUSD();
    }

    /// Halmos knows nothing of the addresses `vm.addr` gives for the keys: left alone, the giver's
    /// could be the raiser's (Core refuses the Give) or a contract's, and a key's could be zero
    /// (no signature recovers to it). Each check rules that out first, as the real keys are.
    function _assumeKeys() internal view {
        address giver = vm.addr(GIVER_PK);
        vm.assume(giver != address(0) && giver != RAISER);
        vm.assume(giver != address(core) && giver != address(tip) && giver != address(token) && giver != address(this));
        vm.assume(vm.addr(ROOT_PK) != address(0) && vm.addr(NEXT_PK) != address(0));
    }

    /// Whether Core accepts the route and the Give, as `checkGive` says. Halmos's `vm.sign` does not
    /// promise a signature OpenZeppelin's ECDSA reads (s in the lower half, v of 27 or 28), so a
    /// check that asks whether a tip goes through first asks Core whether the route passes.
    function _accepted(
        uint256 id,
        SignedShake[] memory shakes,
        SignedGive memory signedGive
    ) internal view returns (bool) {
        try core.checkGive(id, shakes, signedGive) returns (bytes32) {
            return true;
        } catch {
            return false;
        }
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    /// The raiser raises a Hand with `reward`, minimum 0 for the giver, root key ROOT_PK.
    function _raise(uint256 reward) internal returns (uint256 id) {
        token.mint(RAISER, reward);
        vm.startPrank(RAISER);
        token.approve(address(core), reward);
        id = core.raise(address(token), reward, uint40(block.timestamp + 1 days), vm.addr(ROOT_PK), 200, 0, bytes32(0));
        vm.stopPrank();
    }

    /// One Shake, 10 000 -> `next`, paid to `p0`, and the Give of claim `next` paid to `gp`, all
    /// signed as Core wants them. One Shake, as in Core's own symbolic checks: with two the
    /// paths do not finish in an hour.
    function _route(
        uint256 id,
        uint16 next,
        address p0,
        address gp
    ) internal view returns (SignedShake[] memory shakes, SignedGive memory signedGive) {
        shakes = new SignedShake[](1);
        Shake memory shake = Shake(vm.addr(NEXT_PK), p0, BPS, next, bytes32(0));
        bytes32 shakeHash = shakeStructHash(core, id, shake);
        shakes[0] = SignedShake(shake, _sign(ROOT_PK, digestOf(address(core), shakeHash)));
        Give memory give = Give(vm.addr(GIVER_PK), gp, next, keccak256(abi.encode(bytes32(0), shakeHash)), bytes32(0));
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        signedGive = SignedGive(give, _sign(NEXT_PK, digest), _sign(GIVER_PK, digest));
    }

    function _fundTipper(address who, uint256 amount) internal {
        token.mint(who, amount);
        vm.prank(who);
        token.approve(address(tip), amount);
    }

    /// Tips `amount` along a route, then the raiser thanks the same route and Give for a reward
    /// of the same amount: the shaker and the Give's payee each get from the tip exactly what
    /// the thank pays them, exactly the amount leaves the tipper, Tip ends with nothing, the
    /// Hand and Core's balance do not move with the tip, and the tip returns the hash the thank
    /// keeps.
    function _tipThenThank(uint256 amount, uint16 next) internal {
        uint256 id = _raise(amount);
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _route(id, next, SHAKER1, GIVER_PAYEE);
        _fundTipper(TIPPER, amount);
        bytes32 handBefore = keccak256(abi.encode(handOf(core, id)));

        vm.prank(TIPPER);
        bytes32 giveHash = tip.tip(id, shakes, signedGive, amount);

        uint256 s = token.balanceOf(SHAKER1);
        uint256 g = token.balanceOf(GIVER_PAYEE);
        assert(token.balanceOf(TIPPER) == 0);
        assert(s + g == amount);
        assert(s == amount * (BPS - next) / BPS);
        assert(token.balanceOf(address(tip)) == 0);
        assert(token.balanceOf(address(core)) == amount);
        assert(keccak256(abi.encode(handOf(core, id))) == handBefore);
        assert(giveHash == giveStructHash(core, id, signedGive.give));

        vm.prank(RAISER);
        core.thank(id, shakes, signedGive, bytes32(0));
        assert(token.balanceOf(SHAKER1) == 2 * s);
        assert(token.balanceOf(GIVER_PAYEE) == 2 * g);
        (bytes32 thanked,,,,) = core.thanks(id);
        assert(thanked == giveHash);
    }

    /// Any amount below 2^128 at a margin of one half, the claim Core's
    /// `check_thank_anyRewardHalfClaim` proves the thank at: the shaker gets its half rounded
    /// down, the Give's payee the rest, exactly the amount leaves the tipper, Tip ends with
    /// nothing. (At 15 %, or with the thank run after the tip, the solver does not finish in five
    /// minutes a query; those are covered by the fuzz and invariant runs.)
    function check_tip_anyAmount_splitsExactly_halfClaim(uint128 amount) public {
        _assumeKeys();
        _tipOnly(amount, 5_000);
    }

    function _tipOnly(uint256 amount, uint16 next) internal {
        vm.assume(amount > 0);
        uint256 id = _raise(1);
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _route(id, next, SHAKER1, GIVER_PAYEE);
        _fundTipper(TIPPER, amount);
        vm.prank(TIPPER);
        tip.tip(id, shakes, signedGive, amount);
        uint256 s = token.balanceOf(SHAKER1);
        assert(s == amount * (BPS - next) / BPS);
        assert(s + token.balanceOf(GIVER_PAYEE) == amount);
        assert(token.balanceOf(TIPPER) == 0);
        assert(token.balanceOf(address(tip)) == 0);
    }

    /// Any claim, an amount where rounding shows.
    function check_tip_anyClaim_splitsAsThank_smallAmount(uint16 next) public {
        _assumeKeys();
        vm.assume(next <= BPS);
        _tipThenThank(10_007, next);
    }

    /// Any claim, a huge amount: nothing overflows and no unit is lost.
    function check_tip_anyClaim_splitsAsThank_hugeAmount(uint16 next) public {
        _assumeKeys();
        vm.assume(next <= BPS);
        _tipThenThank(type(uint128).max, next);
    }

    /// The two payees are any addresses, alike or not, the tipper, Tip, Core and the zero address
    /// among them; `watcher` is any address but the tipper. Core accepts the route only with a
    /// payee for the kept margin and for the Give; the tip goes through exactly when Core accepts
    /// it and something reaches someone other than the tipper, Tip and Core. Then the tipper loses
    /// exactly what moves, and its allowance to Tip falls by that; `watcher` gains exactly the
    /// shares named for it that are moved; Tip and Core hold what they held and Tip lets nobody
    /// move anything. A refused tip moves nothing. (With the tipper unknown too the solver does
    /// not finish; `check_tip_anyTipper` takes that half.)
    function check_tip_anyPayees(address p0, address gp, address watcher) public {
        _assumeKeys();
        _tipAndWatch(p0, gp, TIPPER, watcher);
    }

    /// The same with any tipper but Tip, Core and the raiser, the payees fixed.
    function check_tip_anyTipper(address tipper, address watcher) public {
        _assumeKeys();
        vm.assume(tipper != address(tip) && tipper != address(core) && tipper != RAISER);
        _tipAndWatch(SHAKER1, GIVER_PAYEE, tipper, watcher);
    }

    function _tipAndWatch(address p0, address gp, address tipper, address watcher) internal {
        vm.assume(watcher != tipper);
        uint256 id = _raise(AMOUNT);
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _route(id, 8_500, p0, gp);
        _fundTipper(tipper, AMOUNT);
        Expected memory expected = _expect(p0, gp, tipper, watcher);
        bool accepted = _accepted(id, shakes, signedGive);
        assert(!accepted || expected.payeesNamed);

        uint256 tipperBefore = token.balanceOf(tipper);
        uint256 watcherBefore = token.balanceOf(watcher);
        uint256 coreBefore = token.balanceOf(address(core));
        vm.prank(tipper);
        try tip.tip(id, shakes, signedGive, AMOUNT) {
            assert(accepted && expected.paid > 0);
            assert(token.balanceOf(tipper) == tipperBefore - expected.paid);
            assert(token.allowance(tipper, address(tip)) == AMOUNT - expected.paid);
            assert(token.balanceOf(watcher) == watcherBefore + expected.credit);
        } catch {
            assert(!accepted || expected.paid == 0);
            assert(token.balanceOf(tipper) == tipperBefore);
            assert(token.balanceOf(watcher) == watcherBefore);
        }
        assert(token.balanceOf(address(tip)) == 0);
        assert(token.balanceOf(address(core)) == coreBefore);
        assert(token.allowance(address(tip), watcher) == 0);
    }

    uint256 constant AMOUNT = 1_000_003;

    struct Expected {
        bool payeesNamed; // a payee for the kept margin and for the Give, which Core asks for
        uint256 paid; // what leaves the tipper
        uint256 credit; // what reaches the watcher
    }

    /// The model, written apart from Tip: a share of 15 % of AMOUNT rounded down, the rest to the
    /// Give's payee, nothing moved for the tipper, Tip or Core.
    function _expect(
        address p0,
        address gp,
        address tipper,
        address watcher
    ) internal view returns (Expected memory e) {
        uint256 share = AMOUNT * 1_500 / BPS;
        uint256 rest = AMOUNT - share;
        if (_moves(p0, tipper)) {
            e.paid += share;
            if (p0 == watcher) e.credit += share;
        }
        if (_moves(gp, tipper)) {
            e.paid += rest;
            if (gp == watcher) e.credit += rest;
        }
        e.payeesNamed = p0 != address(0) && gp != address(0);
    }

    function _moves(address payee, address tipper) internal view returns (bool) {
        return payee != tipper && payee != address(tip) && payee != address(core);
    }

    /// Whoever calls, with whatever balance and allowance of its own, `victim`'s allowance to Tip
    /// is never spent and its balance never falls: Tip only moves money of the caller.
    function check_tip_spendsOnlyTheCallersMoney(address caller, address victim, uint128 has, uint128 lets) public {
        _assumeKeys();
        vm.assume(caller != victim);
        vm.assume(caller != address(tip) && caller != address(core) && caller != RAISER);
        uint256 id = _raise(AMOUNT);
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _route(id, 8_500, SHAKER1, GIVER_PAYEE);
        vm.assume(_accepted(id, shakes, signedGive));
        token.mint(victim, AMOUNT);
        vm.prank(victim);
        token.approve(address(tip), type(uint256).max);
        token.mint(caller, has);
        vm.prank(caller);
        token.approve(address(tip), lets);

        uint256 paid = _expect(SHAKER1, GIVER_PAYEE, caller, address(0)).paid; // the caller's own share stays
        uint256 victimBefore = token.balanceOf(victim);
        uint256 callerBefore = token.balanceOf(caller);
        vm.prank(caller);
        try tip.tip(id, shakes, signedGive, AMOUNT) {
            assert(has >= paid && lets >= paid);
            assert(token.balanceOf(caller) == callerBefore - paid);
        } catch {
            assert(token.balanceOf(caller) == callerBefore);
        }
        assert(token.allowance(victim, address(tip)) == type(uint256).max);
        assert(token.balanceOf(victim) >= victimBefore);
    }

    /// A tip of zero is refused, whoever tips and whatever the claim: there is nothing to pay.
    function check_tip_zeroIsRefused(address tipper, uint16 next) public {
        _assumeKeys();
        vm.assume(next <= BPS);
        uint256 id = _raise(1);
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _route(id, next, SHAKER1, GIVER_PAYEE);
        vm.assume(_accepted(id, shakes, signedGive));
        vm.prank(tipper);
        try tip.tip(id, shakes, signedGive, 0) {
            assert(false);
        } catch (bytes memory reason) {
            assert(keccak256(reason) == keccak256(abi.encodeWithSelector(AHandTip.NothingPaid.selector)));
        }
    }
}
