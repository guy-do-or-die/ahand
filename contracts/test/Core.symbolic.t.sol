// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {BlacklistToken} from "./mocks/BlacklistToken.sol";
import {shakeStructHash, giveStructHash, digestOf, handOf, HandView} from "./Helpers.sol";

/// Symbolic checks for Halmos; `forge test` skips them. Every argument of a `check_`
/// function stands for all of its values at once. Halmos cannot follow the deploy cheat
/// code forge 1.8 puts in tests, so run with that off:
///     FOUNDRY_DYNAMIC_TEST_LINKING=false halmos --contract CoreSymbolic
contract CoreSymbolic is Test {
    AHandCore core;
    BlacklistToken token;
    address constant RAISER = address(0xA11CE);
    address constant OTHER = address(0xB0B);
    address constant NO_KEY = address(0xDEAD); // the root key where no route is followed
    uint256 constant ROOT_PK = 0xA0A0; // the root key in the route checks
    uint256 constant NEXT_PK = 0xB0B0; // the key their Shake passes the Hand to
    uint256 constant GIVER_PK = 0xCA401;
    uint40 clock; // the time these checks move to, kept here so it is read once

    function setUp() public {
        core = new AHandCore();
        token = new BlacklistToken();
        clock = uint40(block.timestamp);
    }

    /// Raises `reward` as `who` and refunds it while the token refuses `who`: the reward
    /// is left pending.
    function _leavePending(address who, uint256 reward) internal {
        token.mint(who, reward);
        vm.startPrank(who);
        token.approve(address(core), reward);
        uint256 id = core.raise(address(token), reward, ++clock, NO_KEY, 200, 0, bytes32(0));
        vm.stopPrank();
        token.setBlocked(who, true);
        vm.warp(clock);
        core.refund(id);
        token.setBlocked(who, false);
    }

    /// `withdraw` moves exactly `amount` of what is pending for the payee to `to`, or all of it when
    /// `amount` is more, and lowers only that; a destination other than the payee needs the payee
    /// itself, whatever the amount, and the zero address is never a destination. A failed call
    /// changes nothing.
    function check_withdraw(uint128 mine, uint128 others, address caller, address to, uint256 amount) public {
        vm.assume(mine > 0 && others > 0);
        _leavePending(RAISER, mine);
        _leavePending(OTHER, others);
        uint256 coreBefore = token.balanceOf(address(core));
        uint256 toBefore = token.balanceOf(to);

        vm.prank(caller);
        try core.withdraw(address(token), RAISER, to, amount) {
            uint256 taken = amount < mine ? amount : mine;
            assert(to == RAISER || caller == RAISER);
            assert(to != address(0));
            assert(amount != 0);
            assert(core.pending(address(token), RAISER) == mine - taken);
            assert(core.pending(address(token), OTHER) == others);
            assert(token.balanceOf(address(core)) == coreBefore - taken);
            assert(token.balanceOf(to) == toBefore + taken);
        } catch {
            assert(core.pending(address(token), RAISER) == mine);
            assert(core.pending(address(token), OTHER) == others);
            assert(token.balanceOf(address(core)) == coreBefore);
        }
    }

    /// Nobody but Core itself can move Core's tokens through `transferOut`.
    function check_transferOutOnlyFromCore(address caller, address to, uint256 amount) public {
        _leavePending(RAISER, 1);
        vm.assume(caller != address(core));
        vm.prank(caller);
        try core.transferOut(address(token), to, amount) {
            assert(false);
        } catch {}
    }

    /// Anyone can close an expired Hand, whatever happens to its reward: the money then
    /// reaches the raiser or stays pending for the raiser. (Halmos does not count gas, so this
    /// says nothing fails for a reason other than gas.)
    function check_anyoneClosesAnExpiredHand(uint128 reward, bool blocked, address caller) public {
        vm.assume(reward > 0);
        token.mint(RAISER, reward);
        vm.startPrank(RAISER);
        token.approve(address(core), reward);
        uint256 id = core.raise(address(token), reward, ++clock, NO_KEY, 200, 0, bytes32(0));
        vm.stopPrank();
        token.setBlocked(RAISER, blocked);
        vm.warp(clock);

        vm.prank(caller);
        try core.refund(id) {}
        catch {
            assert(false);
        }
    }

    /// A refunded reward either reaches the raiser or stays pending for the raiser, in full, whoever
    /// calls `refund`.
    function check_refundPaysOrLeavesTheRewardPending(uint128 reward, bool blocked, address caller) public {
        vm.assume(reward > 0);
        token.mint(RAISER, reward);
        vm.startPrank(RAISER);
        token.approve(address(core), reward);
        uint256 id = core.raise(address(token), reward, ++clock, NO_KEY, 200, 0, bytes32(0));
        vm.stopPrank();
        token.setBlocked(RAISER, blocked);
        vm.warp(clock);

        vm.prank(caller);
        core.refund(id);

        uint256 paid = token.balanceOf(RAISER);
        uint256 waiting = core.pending(address(token), RAISER);
        assert(paid + waiting == reward);
        assert(blocked ? waiting == reward : paid == reward);
        assert(token.balanceOf(address(core)) == waiting);
    }

    /// A Hand thanked along one Shake that keeps `10 000 - next` of the reward for its payee: the
    /// margin is that part of the reward rounded down, the giver's payee gets the rest, and Core
    /// keeps nothing. Each check below leaves one number unknown: with both the reward and the
    /// claim unknown, `Math.mulDiv` multiplies two unknowns and the solver does not finish.
    /// Halmos treats signatures as given, so these say "with valid signatures, the money splits
    /// exactly"; that no other key passes is for the unit and fuzz tests.
    function _thankAlongOneShake(uint256 reward, uint16 next, bytes32 stated) internal {
        address shaker = address(0x5A);
        address giverPayee = address(0x6B);
        token.mint(RAISER, reward);
        vm.startPrank(RAISER);
        token.approve(address(core), reward);
        uint256 id = core.raise(address(token), reward, ++clock, vm.addr(ROOT_PK), 200, 0, bytes32(0));
        vm.stopPrank();

        SignedShake[] memory shakes = new SignedShake[](1);
        shakes[0].shake = Shake(vm.addr(NEXT_PK), shaker, 10_000, next, bytes32(0));
        bytes32 shakeHash = shakeStructHash(core, id, shakes[0].shake);
        shakes[0].keySig = _sign(ROOT_PK, digestOf(address(core), shakeHash));
        Give memory give =
            Give(vm.addr(GIVER_PK), giverPayee, next, keccak256(abi.encode(bytes32(0), shakeHash)), bytes32(0));
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        vm.prank(RAISER);
        core.thank(id, shakes, SignedGive(give, _sign(NEXT_PK, digest), _sign(GIVER_PK, digest)), stated);

        assert(token.balanceOf(shaker) + token.balanceOf(giverPayee) == reward);
        assert(token.balanceOf(shaker) == reward * (10_000 - next) / 10_000);
        assert(token.balanceOf(address(core)) == 0);
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    /// Any claim, the smallest reward where rounding shows: 3.
    function check_thank_anyClaimSmallReward(uint16 next, bytes32 stated) public {
        vm.assume(next <= 10_000);
        _thankAlongOneShake(3, next, stated);
    }

    /// Any claim, a huge reward: nothing overflows.
    function check_thank_anyClaimHugeReward(uint16 next, bytes32 stated) public {
        vm.assume(next <= 10_000);
        _thankAlongOneShake(type(uint128).max, next, stated);
    }

    /// Any reward up to 2^128 - 1, half kept by the Shake.
    function check_thank_anyRewardHalfClaim(uint128 reward, bytes32 stated) public {
        _thankAlongOneShake(reward, 5_000, stated);
    }

    /*//////////////////// the life of a Hand, for every caller and time ////////////////////*/

    /// A Hand of `reward` raised by RAISER with the link's root at ROOT_PK and 30 days to go.
    function _open(uint256 reward) internal returns (uint256 id, uint40 expiry) {
        expiry = clock + 30 days;
        token.mint(RAISER, reward);
        vm.startPrank(RAISER);
        token.approve(address(core), type(uint256).max);
        id = core.raise(address(token), reward, expiry, vm.addr(ROOT_PK), 200, 0, bytes32(0));
        vm.stopPrank();
    }

    /// The Give of GIVER_PK at the end of the route without Shakes, signed by the root key too.
    function _directGive(uint256 id) internal view returns (SignedGive memory) {
        Give memory give = Give(vm.addr(GIVER_PK), vm.addr(GIVER_PK), 10_000, bytes32(0), bytes32(0));
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        return SignedGive(give, _sign(ROOT_PK, digest), _sign(GIVER_PK, digest));
    }

    /// `raise` takes an expiry later than now and no later than the cap ahead, and no other.
    function check_raise_expiryIsWithinItsBounds(uint40 expiry) public {
        uint256 cap = core.MAX_EXPIRY_PERIOD();
        vm.prank(RAISER);
        try core.raise(address(token), 0, expiry, NO_KEY, 200, 0, bytes32(0)) returns (uint256 id) {
            assert(expiry > block.timestamp && expiry <= block.timestamp + cap);
            assert(handOf(core, id).expiry == expiry);
        } catch {
            assert(expiry <= block.timestamp || expiry > block.timestamp + cap);
        }
    }

    /// `extend` moves the expiry only for the raiser, only before the expiry, only later and no
    /// later than the cap ahead of now; any other call leaves the expiry as it was.
    function check_extend_onlyTheRaiserBeforeExpiryLaterWithinTheCap(
        address caller,
        uint40 at,
        uint40 newExpiry
    ) public {
        (uint256 id, uint40 expiry) = _open(0);
        uint256 cap = core.MAX_EXPIRY_PERIOD();
        vm.assume(at >= clock);
        vm.warp(at);

        vm.prank(caller);
        try core.extend(id, newExpiry) {
            assert(caller == RAISER && at < expiry);
            assert(newExpiry > expiry && newExpiry <= uint256(at) + cap);
            assert(handOf(core, id).expiry == newExpiry);
        } catch {
            assert(caller != RAISER || at >= expiry || newExpiry <= expiry || newExpiry > uint256(at) + cap);
            assert(handOf(core, id).expiry == expiry);
        }
    }

    /// `fund` adds exactly the amount, only for the raiser and only before the expiry; any other
    /// call leaves the reward and Core's balance as they were.
    function check_fund_onlyTheRaiserBeforeExpiryAddsExactly(address caller, uint40 at, uint128 amount) public {
        (uint256 id, uint40 expiry) = _open(7);
        token.mint(RAISER, amount);
        vm.assume(at >= clock);
        vm.warp(at);

        vm.prank(caller);
        try core.fund(id, amount) {
            assert(caller == RAISER && at < expiry);
            assert(handOf(core, id).reward == 7 + uint256(amount));
            assert(token.balanceOf(address(core)) == 7 + uint256(amount));
        } catch {
            assert(caller != RAISER || at >= expiry);
            assert(handOf(core, id).reward == 7);
            assert(token.balanceOf(address(core)) == 7);
        }
    }

    /// `thank` closes the Hand only for the raiser and only before the expiry, and a call that
    /// fails leaves the Hand open with its reward. (That a valid route is never refused is for the
    /// unit tests: Halmos takes signatures as given and lets a key's address be any address.)
    function check_thank_onlyTheRaiserBeforeExpiry(address caller, uint40 at) public {
        (uint256 id, uint40 expiry) = _open(3);
        SignedShake[] memory none;
        SignedGive memory signedGive = _directGive(id);
        vm.assume(at >= clock);
        vm.warp(at);

        vm.prank(caller);
        try core.thank(id, none, signedGive, bytes32(0)) {
            assert(caller == RAISER && at < expiry);
            assert(handOf(core, id).closedAt == at);
            assert(token.balanceOf(vm.addr(GIVER_PK)) == 3);
        } catch {
            assert(handOf(core, id).closedAt == 0);
            assert(token.balanceOf(address(core)) == 3);
        }
    }

    /// `refund` closes the Hand from its expiry on and never before, whoever calls: with the
    /// check above, the two windows never overlap and leave no gap.
    function check_refund_onlyFromExpiryOn(address caller, uint40 at) public {
        (uint256 id, uint40 expiry) = _open(3);
        vm.assume(at >= clock);
        vm.warp(at);

        vm.prank(caller);
        try core.refund(id) {
            assert(at >= expiry);
            assert(handOf(core, id).closedAt == at);
        } catch {
            assert(at < expiry);
            assert(handOf(core, id).closedAt == 0);
        }
    }

    /// A closed Hand takes no extend, fund, thank or refund, from anyone, at any later time: each is
    /// refused as `NotOpen`, whatever else is wrong with the call, and the Hand keeps its fields.
    function _assertClosedForGood(
        uint256 id,
        uint8 which,
        address caller,
        uint40 later,
        uint40 newExpiry,
        uint128 amount
    ) internal {
        HandView memory before = handOf(core, id);
        vm.assume(later >= block.timestamp);
        vm.warp(later);
        // Built before the prank: hashing the Give asks Core, and that call would spend it.
        SignedShake[] memory none;
        SignedGive memory signedGive = _directGive(id);

        vm.prank(caller);
        if (which == 0) {
            try core.extend(id, newExpiry) {
                assert(false);
            } catch (bytes memory why) {
                _assertNotOpen(why);
            }
        } else if (which == 1) {
            try core.fund(id, amount) {
                assert(false);
            } catch (bytes memory why) {
                _assertNotOpen(why);
            }
        } else if (which == 2) {
            try core.thank(id, none, signedGive, bytes32(0)) {
                assert(false);
            } catch (bytes memory why) {
                _assertNotOpen(why);
            }
        } else {
            try core.refund(id) {
                assert(false);
            } catch (bytes memory why) {
                _assertNotOpen(why);
            }
        }

        HandView memory afterwards = handOf(core, id);
        assert(afterwards.closedAt == before.closedAt && afterwards.expiry == before.expiry);
        assert(afterwards.reward == before.reward);
    }

    function _assertNotOpen(bytes memory why) internal pure {
        assert(why.length == 4 && bytes4(why) == AHandCore.NotOpen.selector);
    }

    function check_thankedHandIsClosedForGood(
        uint8 which,
        address caller,
        uint40 later,
        uint40 newExpiry,
        uint128 amount
    ) public {
        (uint256 id,) = _open(3);
        SignedShake[] memory none;
        SignedGive memory signedGive = _directGive(id);
        vm.prank(RAISER);
        core.thank(id, none, signedGive, bytes32(0));
        _assertClosedForGood(id, which, caller, later, newExpiry, amount);
    }

    function check_refundedHandIsClosedForGood(
        uint8 which,
        address caller,
        uint40 later,
        uint40 newExpiry,
        uint128 amount
    ) public {
        (uint256 id, uint40 expiry) = _open(3);
        vm.warp(expiry);
        core.refund(id);
        _assertClosedForGood(id, which, caller, later, newExpiry, amount);
    }
}
