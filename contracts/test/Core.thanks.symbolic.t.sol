// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test} from "forge-std/Test.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {BlacklistToken} from "./mocks/BlacklistToken.sol";
import {shakeStructHash, giveStructHash, digestOf, ThankView, thankOf} from "./Helpers.sol";

/// Symbolic checks of what a thank keeps in `thanks`, for Halmos; `forge test` skips them. Run with
///     FOUNDRY_DYNAMIC_TEST_LINKING=false halmos --contract CoreThanksSymbolic --solver-timeout-assertion 0
/// The two checks along Shakes need the unbounded solver: about 3 and 14 minutes; the other two
/// take seconds.
/// Halmos takes signatures as given (recovery is a function it does not know), so these say "with
/// valid signatures"; that no other key passes is for the unit, fuzz and invariant tests.
contract CoreThanksSymbolic is Test {
    uint16 constant BPS = 10_000;
    uint256 constant THANKS_SLOT = 6; // `forge inspect AHandCore storageLayout`
    AHandCore core;
    BlacklistToken token;
    address constant RAISER = address(0xA11CE);
    address constant SHAKER = address(0x5A);
    address constant SECOND = address(0x5B);
    address constant PAYEE = address(0x6B);
    uint256 constant ROOT_PK = 0xA0A0;
    uint256 constant NEXT_PK = 0xB0B0;
    uint256 constant LAST_PK = 0xB0B1;
    uint256 constant GIVER_PK = 0xCA401;
    uint40 clock;

    function setUp() public {
        core = new AHandCore();
        token = new BlacklistToken();
        clock = uint40(block.timestamp);
        token.mint(RAISER, type(uint128).max);
        vm.prank(RAISER);
        token.approve(address(core), type(uint256).max);
    }

    function _raise(uint256 reward) internal returns (uint256 id) {
        vm.prank(RAISER);
        id = core.raise(address(token), reward, clock + 30 days, vm.addr(ROOT_PK), 200, 0, bytes32(0));
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _slot(uint256 id, uint256 field) internal pure returns (bytes32) {
        return bytes32(uint256(keccak256(abi.encode(id, THANKS_SLOT))) + field);
    }

    /// The route of `claims.length` Shakes (one or two) through the claims given, to the Give of
    /// GIVER_PK naming PAYEE.
    function _route(
        uint256 id,
        uint16[] memory claims
    ) internal view returns (SignedShake[] memory shakes, SignedGive memory signedGive) {
        shakes = new SignedShake[](claims.length);
        address[2] memory payees = [SHAKER, SECOND];
        uint256[3] memory keys = [ROOT_PK, NEXT_PK, LAST_PK];
        uint16 claim = BPS;
        bytes32 routeHash;
        for (uint256 position; position < claims.length; ++position) {
            shakes[position].shake =
                Shake(vm.addr(keys[position + 1]), payees[position], claim, claims[position], bytes32(0));
            bytes32 shakeHash = shakeStructHash(core, id, shakes[position].shake);
            shakes[position].keySig = _sign(keys[position], digestOf(address(core), shakeHash));
            routeHash = keccak256(abi.encode(routeHash, shakeHash));
            claim = claims[position];
        }
        Give memory give = Give(vm.addr(GIVER_PK), PAYEE, claim, routeHash, bytes32(0));
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        signedGive = SignedGive(give, _sign(keys[claims.length], digest), _sign(GIVER_PK, digest));
    }

    /// C1, C2 and C4 along one Shake, for every claim it passes on and every statement: `thanks`
    /// keeps the Give's hash, the statement, the giver, the claim and 1, packed in the third slot
    /// with nothing above; the shaker's margin is the part of the reward rounded down and the
    /// giver's payee gets the rest, paid or pending.
    function check_thank_keepsTheGiveAlongOneShake(uint16 next, bytes32 stated, bool blocked) public {
        vm.assume(next <= BPS);
        uint256 reward = 10_007;
        uint256 id = _raise(reward);
        uint16[] memory claims = new uint16[](1);
        claims[0] = next;
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _route(id, claims);
        token.setBlocked(PAYEE, blocked);

        vm.prank(RAISER);
        core.thank(id, shakes, signedGive, stated);

        ThankView memory kept = thankOf(core, id);
        assert(kept.giveHash == giveStructHash(core, id, signedGive.give));
        assert(kept.dataHash == stated);
        assert(kept.giver == vm.addr(GIVER_PK));
        assert(kept.claimBps == next);
        assert(kept.shakesCount == 1);
        assert(
            uint256(vm.load(address(core), _slot(id, 2)))
                == uint256(uint160(vm.addr(GIVER_PK))) | uint256(next) << 160 | uint256(1) << 176
        );
        uint256 margin = reward * (BPS - next) / BPS;
        assert(token.balanceOf(SHAKER) == margin);
        assert(token.balanceOf(PAYEE) + core.pending(address(token), PAYEE) == reward - margin);
        assert(token.balanceOf(address(core)) == core.pending(address(token), PAYEE));
    }

    /// The same along two Shakes, both claims unknown, either payee refusing: each gets its margin
    /// of the reward rounded down, paid or pending, the giver's payee the rest, and `thanks` keeps
    /// the Give's claim and 2.
    function check_thank_keepsTheGiveAlongTwoShakes(
        uint16 first,
        uint16 second,
        bool blockFirst,
        bool blockPayee
    ) public {
        vm.assume(first <= BPS && second <= first);
        uint256 reward = 10_007;
        uint256 id = _raise(reward);
        uint16[] memory claims = new uint16[](2);
        (claims[0], claims[1]) = (first, second);
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _route(id, claims);
        token.setBlocked(SHAKER, blockFirst);
        token.setBlocked(PAYEE, blockPayee);

        vm.prank(RAISER);
        core.thank(id, shakes, signedGive, bytes32(0));

        ThankView memory kept = thankOf(core, id);
        assert(kept.giver == vm.addr(GIVER_PK));
        assert(kept.claimBps == second);
        assert(kept.shakesCount == 2);
        assert(kept.dataHash == bytes32(0));
        uint256 one = reward * (BPS - first) / BPS;
        uint256 two = reward * (first - second) / BPS;
        assert(token.balanceOf(SHAKER) + core.pending(address(token), SHAKER) == one);
        assert(token.balanceOf(SECOND) == two);
        assert(token.balanceOf(PAYEE) + core.pending(address(token), PAYEE) == reward - one - two);
    }

    /// C3: after a thank, a call to any other function that writes state (raise, extend, fund,
    /// refund, withdraw, transferOut), with any arguments, by
    /// anyone, at any later time, changes no slot of that Thank, and leaves the Thank of a Hand
    /// that is open all zeros, whether the call goes through or not.
    function check_onlyThankWritesThanks(AnyCall memory call) public {
        (uint256 thanked, uint256 open, bytes32[3] memory before) = _thankOneLeaveOneOpen();
        bytes memory data = _encode(call);

        vm.assume(call.later >= block.timestamp);
        vm.warp(call.later);
        vm.prank(call.caller);
        (bool ok,) = address(core).call(data);
        ok; // either way

        for (uint256 field; field < 3; ++field) {
            assert(vm.load(address(core), _slot(thanked, field)) == before[field]);
            assert(vm.load(address(core), _slot(open, field)) == bytes32(0));
        }
    }

    /// One call of a function that writes state, but `thank`, with every argument unknown.
    struct AnyCall {
        uint8 which;
        address caller;
        uint40 later;
        uint256 id;
        address a;
        address b;
        uint256 amount;
        uint40 time;
        uint16 small;
        bytes32 word;
    }

    function _encode(AnyCall memory call) internal view returns (bytes memory) {
        uint8 which = call.which % 6;
        if (which == 0) {
            return
                abi.encodeCall(core.raise, (call.a, call.amount, call.time, call.b, call.small, call.small, call.word));
        }
        if (which == 1) return abi.encodeCall(core.extend, (call.id, call.time));
        if (which == 2) return abi.encodeCall(core.fund, (call.id, call.amount));
        if (which == 3) return abi.encodeCall(core.refund, (call.id));
        // withdraw takes `to` and an amount: the destination is drawn from `word`
        if (which == 4) {
            return abi.encodeCall(core.withdraw, (call.a, call.b, address(uint160(uint256(call.word))), call.amount));
        }
        return abi.encodeCall(core.transferOut, (call.a, call.b, call.amount));
    }

    /// A Hand thanked with a statement, the three slots of its Thank, and a Hand left open.
    function _thankOneLeaveOneOpen() internal returns (uint256 thanked, uint256 open, bytes32[3] memory before) {
        thanked = _raise(10_007);
        open = _raise(5);
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _route(thanked, new uint16[](0));
        vm.prank(RAISER);
        core.thank(thanked, shakes, signedGive, "said");
        for (uint256 field; field < 3; ++field) {
            before[field] = vm.load(address(core), _slot(thanked, field));
        }
    }

    /// C3 for `thank` itself: a thank of any Hand, with any Give and any statement, by anyone, at any
    /// later time, changes no slot of a Thank already kept: a thanked Hand takes no second thank,
    /// and a thank of another Hand writes only that Hand's Thank.
    function check_thankOfAnyHandLeavesAKeptThank(
        address caller,
        uint40 later,
        uint256 id,
        Give memory give,
        bytes32 stated
    ) public {
        uint256 thanked = _raise(10_007);
        _raise(5);
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _route(thanked, new uint16[](0));
        vm.prank(RAISER);
        core.thank(thanked, shakes, signedGive, "said");
        bytes32[3] memory before = [
            vm.load(address(core), _slot(thanked, 0)),
            vm.load(address(core), _slot(thanked, 1)),
            vm.load(address(core), _slot(thanked, 2))
        ];

        vm.assume(later >= block.timestamp);
        vm.warp(later);
        vm.prank(caller);
        try core.thank(id, shakes, SignedGive(give, signedGive.keySig, signedGive.giverSig), stated) {
            assert(id != thanked);
        } catch {}

        for (uint256 field; field < 3; ++field) {
            assert(vm.load(address(core), _slot(thanked, field)) == before[field]);
        }
    }
}
