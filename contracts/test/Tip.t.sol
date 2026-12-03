// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test, Vm} from "forge-std/Test.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandTip} from "../src/AHandTip.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {BlacklistToken} from "./mocks/BlacklistToken.sol";
import {LateReceiverFeeToken} from "./mocks/FeeTokens.sol";
import {HookToken} from "./mocks/HookToken.sol";
import {shakeStructHash, giveStructHash, digestOf, handOf, thankOf} from "./Helpers.sol";

contract TipTest is Test {
    uint256 constant REWARD = 100e6;
    bytes32 constant ANSWER = keccak256("the salted answer");
    bytes32 constant ASK = keccak256("what the raiser asks for");
    uint16 constant GAS_K = 200; // payout gas, thousands
    uint16 constant MIN_CLAIM = 5_000; // the least claim the raiser leaves a giver
    uint256 constant ROOT_PK = 0xA0A0; // the link's root key
    uint256 constant NEXT_PK = 0xB0B0; // the key the first Shake passes the Hand to
    uint256 constant LAST_PK = 0xC0C0; // the key the second Shake passes it to

    AHandCore core;
    AHandTip tip;
    MockUSD usd;
    address alice; // the raiser
    address dave; // the tipper: takes no part in the Hand
    address carol; // the giver
    uint256 carolKey;
    address payee; // where carol asks to be paid
    address firstShaker; // keeps 10 % of the claim on the first Shake
    address secondShaker; // keeps 5 % on the second
    uint40 expiry;

    function setUp() public {
        alice = makeAddr("alice");
        dave = makeAddr("dave");
        (carol, carolKey) = makeAddrAndKey("carol");
        payee = makeAddr("carol's payee");
        firstShaker = makeAddr("first shaker");
        secondShaker = makeAddr("second shaker");
        core = new AHandCore();
        tip = new AHandTip(core);
        usd = new MockUSD();
        expiry = uint40(block.timestamp + 30 days);
        _fund(usd);
    }

    /// Alice and dave hold `token`; alice lets Core take it, dave lets Tip take it.
    function _fund(MockUSD token) internal {
        token.mint(alice, 1_000_000e6);
        token.mint(dave, 1_000_000e6);
        vm.prank(alice);
        token.approve(address(core), type(uint256).max);
        vm.prank(dave);
        token.approve(address(tip), type(uint256).max);
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _signShake(uint256 key, uint256 id, Shake memory shake) internal view returns (bytes memory) {
        return _sign(key, digestOf(address(core), shakeStructHash(core, id, shake)));
    }

    /// Alice raises a Hand in `token`.
    function _raiseIn(MockUSD token) internal returns (uint256) {
        vm.prank(alice);
        return core.raise(address(token), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, MIN_CLAIM, ASK);
    }

    /// The route of two Shakes: the first shaker keeps 10 % of the claim, the second 5 %,
    /// and 85 % is left at its end, at the last key.
    function _route(uint256 id) internal view returns (SignedShake[] memory shakes) {
        shakes = new SignedShake[](2);
        shakes[0].shake = Shake(vm.addr(NEXT_PK), firstShaker, 10_000, 9_000, bytes32(0));
        shakes[0].keySig = _signShake(ROOT_PK, id, shakes[0].shake);
        shakes[1].shake = Shake(vm.addr(LAST_PK), secondShaker, 9_000, 8_500, bytes32(0));
        shakes[1].keySig = _signShake(NEXT_PK, id, shakes[1].shake);
    }

    /// Carol's Give at the end of `shakes`, signed by the route's last key and by carol.
    function _give(uint256 id, SignedShake[] memory shakes, uint256 lastKey) internal view returns (SignedGive memory) {
        (, uint16 claimBps, bytes32 routeHash) = core.checkRoute(id, shakes);
        Give memory give = Give(carol, payee, claimBps, routeHash, ANSWER);
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        return SignedGive(give, _sign(lastKey, digest), _sign(carolKey, digest));
    }

    function _tip(
        uint256 id,
        SignedShake[] memory shakes,
        SignedGive memory signedGive,
        uint256 amount
    ) internal returns (bytes32) {
        vm.prank(dave);
        return tip.tip(id, shakes, signedGive, amount);
    }

    /// The topics[0] of every log Tip emitted, in order, and the logs.
    function _tipLogs() internal returns (bytes32[] memory kinds, Vm.Log[] memory tipLogs) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 count;
        for (uint256 index; index < logs.length; ++index) {
            if (logs[index].emitter == address(tip)) ++count;
        }
        kinds = new bytes32[](count);
        tipLogs = new Vm.Log[](count);
        count = 0;
        for (uint256 index; index < logs.length; ++index) {
            if (logs[index].emitter != address(tip)) continue;
            kinds[count] = logs[index].topics[0];
            tipLogs[count++] = logs[index];
        }
    }

    /// A route with its Give is paid as a thank pays the reward: each shaker its margin of the
    /// tip, 10 % and 5 %, the Give's payee the rest, 85 %. The money goes from the tipper
    /// straight to them: Tip holds none. The Hand stays open and unchanged, Core's balance does
    /// not move, and a thank of the same route afterwards pays as before.
    function test_tip_paysAsAThankPays() public {
        uint256 id = _raiseIn(usd);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _give(id, shakes, LAST_PK);
        bytes memory handBefore = abi.encode(handOf(core, id));

        _tip(id, shakes, signedGive, 1_000e6);

        assertEq(usd.balanceOf(firstShaker), 100e6);
        assertEq(usd.balanceOf(secondShaker), 50e6);
        assertEq(usd.balanceOf(payee), 850e6);
        assertEq(usd.balanceOf(dave), 1_000_000e6 - 1_000e6);
        assertEq(usd.balanceOf(address(tip)), 0);
        assertEq(usd.balanceOf(address(core)), REWARD);
        assertEq(abi.encode(handOf(core, id)), handBefore);

        vm.prank(alice);
        core.thank(id, shakes, signedGive, bytes32(0));
        assertEq(usd.balanceOf(firstShaker), 100e6 + 10e6);
        assertEq(usd.balanceOf(payee), 850e6 + 85e6);
    }

    /// `Tipped` comes first and names the tipper, the Hand's token, what left the tipper and the
    /// route's hash; one `ShakerTipped` follows for each shaker paid, in the route's order, then
    /// `GiverTipped` with the Give's hash. `tip` returns that hash, and once the raiser thanks
    /// this Give it is the `giveHash` Core keeps in `thanks`.
    function test_tip_logsTheTipThenEachShareAndReturnsTheGivesHash() public {
        uint256 id = _raiseIn(usd);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _give(id, shakes, LAST_PK);
        vm.prank(alice);
        core.thank(id, shakes, signedGive, bytes32(0));

        vm.recordLogs();
        bytes32 giveHash = _tip(id, shakes, signedGive, 1_000e6);
        (bytes32[] memory kinds, Vm.Log[] memory logs) = _tipLogs();

        assertEq(giveHash, thankOf(core, id).giveHash);
        assertEq(kinds.length, 4);
        assertEq(kinds[0], AHandTip.Tipped.selector);
        assertEq(logs[0].topics[1], bytes32(id));
        assertEq(logs[0].topics[2], bytes32(uint256(uint160(dave))));
        assertEq(logs[0].topics[3], bytes32(uint256(uint160(address(usd)))));
        assertEq(logs[0].data, abi.encode(1_000e6, signedGive.give.routeHash));
        for (uint256 position; position < 2; ++position) {
            Vm.Log memory log = logs[1 + position];
            assertEq(log.topics[0], AHandTip.ShakerTipped.selector);
            assertEq(log.topics[2], bytes32(uint256(uint160(shakes[position].shake.payee))));
            assertEq(log.topics[3], bytes32(uint256(uint160(dave))));
            assertEq(log.data, abi.encode(position, position == 0 ? 100e6 : 50e6));
        }
        assertEq(kinds[3], AHandTip.GiverTipped.selector);
        assertEq(logs[3].topics[2], bytes32(uint256(uint160(carol))));
        assertEq(logs[3].topics[3], bytes32(uint256(uint160(dave))));
        assertEq(logs[3].data, abi.encode(payee, 850e6, giveHash));
    }

    /// A tip does not look at the Hand's state, nor at whether this Give was thanked: a Give is
    /// tipped while the Hand is open, after the raiser thanked another Give, and after an expired
    /// Hand was refunded.
    function test_tip_whateverTheHandsState() public {
        uint256 open = _raiseIn(usd);
        SignedShake[] memory shakes = _route(open);
        _tip(open, shakes, _give(open, shakes, LAST_PK), 100e6);

        uint256 thanked = _raiseIn(usd);
        SignedShake[] memory none = new SignedShake[](0);
        SignedGive memory other = _give(thanked, none, ROOT_PK);
        vm.prank(alice);
        core.thank(thanked, none, other, bytes32(0));
        shakes = _route(thanked);
        bytes32 giveHash = _tip(thanked, shakes, _give(thanked, shakes, LAST_PK), 100e6);
        assertTrue(giveHash != thankOf(core, thanked).giveHash);

        uint256 refunded = _raiseIn(usd);
        shakes = _route(refunded);
        SignedGive memory late = _give(refunded, shakes, LAST_PK);
        vm.warp(expiry);
        core.refund(refunded);
        _tip(refunded, shakes, late, 100e6);

        assertEq(usd.balanceOf(firstShaker), 30e6);
        assertEq(usd.balanceOf(secondShaker), 15e6);
        assertEq(usd.balanceOf(payee), 255e6 + REWARD);
    }

    /// The raiser may tip too: Tip does not ask who calls.
    function test_tip_anyoneMayTip() public {
        uint256 id = _raiseIn(usd);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _give(id, shakes, LAST_PK);
        vm.prank(alice);
        usd.approve(address(tip), type(uint256).max);

        vm.prank(alice);
        tip.tip(id, shakes, signedGive, 100e6);

        assertEq(usd.balanceOf(firstShaker), 10e6);
        assertEq(usd.balanceOf(payee), 85e6);
    }

    /// A shaker that kept nothing gets nothing and is not logged; with no payee, its Shake names
    /// nobody to log.
    function test_tip_aShakerThatKeptNothingGetsNothing() public {
        uint256 id = _raiseIn(usd);
        SignedShake[] memory shakes = new SignedShake[](2);
        shakes[0].shake = Shake(vm.addr(NEXT_PK), address(0), 10_000, 10_000, bytes32(0));
        shakes[0].keySig = _signShake(ROOT_PK, id, shakes[0].shake);
        shakes[1].shake = Shake(vm.addr(LAST_PK), secondShaker, 10_000, 9_000, bytes32(0));
        shakes[1].keySig = _signShake(NEXT_PK, id, shakes[1].shake);
        SignedGive memory signedGive = _give(id, shakes, LAST_PK);

        vm.recordLogs();
        _tip(id, shakes, signedGive, 10e6);
        (bytes32[] memory kinds, Vm.Log[] memory logs) = _tipLogs();

        assertEq(usd.balanceOf(secondShaker), 1e6);
        assertEq(kinds.length, 3);
        assertEq(kinds[1], AHandTip.ShakerTipped.selector);
        assertEq(logs[1].data, abi.encode(uint256(1), 1e6));
    }

    /// The dust of rounding goes to the Give's payee, as in a thank: of 19 units, the shakers'
    /// 10 % and 5 % are 1 and 0, and the payee gets 18.
    function test_tip_theDustGoesToTheGivesPayee() public {
        uint256 id = _raiseIn(usd);
        SignedShake[] memory shakes = _route(id);

        _tip(id, shakes, _give(id, shakes, LAST_PK), 19);

        assertEq(usd.balanceOf(firstShaker), 1);
        assertEq(usd.balanceOf(secondShaker), 0);
        assertEq(usd.balanceOf(payee), 18);
    }

    /// A shaker tipping keeps its own share, which is neither moved nor logged and never passes
    /// to the giver; `Tipped` names what left it for the others. A giver tipping its own route
    /// to its own payee pays only the shakers.
    function test_tip_theTippersOwnShareStaysWithIt() public {
        uint256 id = _raiseIn(usd);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _give(id, shakes, LAST_PK);
        usd.mint(firstShaker, 1_000e6);
        vm.prank(firstShaker);
        usd.approve(address(tip), type(uint256).max);
        usd.mint(payee, 1_000e6);
        vm.prank(payee);
        usd.approve(address(tip), type(uint256).max);

        vm.recordLogs();
        vm.prank(firstShaker);
        tip.tip(id, shakes, signedGive, 1_000e6);
        (bytes32[] memory kinds, Vm.Log[] memory logs) = _tipLogs();
        assertEq(usd.balanceOf(firstShaker), 1_000e6 - 50e6 - 850e6);
        assertEq(usd.balanceOf(secondShaker), 50e6);
        assertEq(usd.balanceOf(payee), 1_000e6 + 850e6);
        assertEq(kinds.length, 3);
        (uint256 logged,) = abi.decode(logs[0].data, (uint256, bytes32));
        assertEq(logged, 900e6);

        vm.recordLogs();
        vm.prank(payee);
        tip.tip(id, shakes, signedGive, 1_000e6);
        (kinds,) = _tipLogs();
        assertEq(usd.balanceOf(payee), 1_000e6 + 850e6 - 150e6);
        assertEq(kinds.length, 3);
        assertEq(kinds[2], AHandTip.ShakerTipped.selector);
    }

    /// A tip that would reach nobody but the tipper is refused: a tip of zero, and one whose only
    /// payee is the tipper itself, here a giver tipping its own Give on a route without Shakes.
    function test_tip_refusesATipThatPaysNobody() public {
        uint256 id = _raiseIn(usd);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _give(id, shakes, LAST_PK);

        vm.expectRevert(AHandTip.NothingPaid.selector);
        _tip(id, shakes, signedGive, 0);

        SignedShake[] memory none = new SignedShake[](0);
        signedGive = _give(id, none, ROOT_PK);
        usd.mint(payee, 1_000e6);
        vm.prank(payee);
        usd.approve(address(tip), type(uint256).max);
        vm.expectRevert(AHandTip.NothingPaid.selector);
        vm.prank(payee);
        tip.tip(id, none, signedGive, 300e6);
    }

    /// The route and the Give are Core's to check, never the tipper's word, and a Give means the
    /// same for a tip as for a thank: a Shake signed by another key than the one before it, a
    /// route of another Hand, a Hand never raised, a Give signed by the raiser, one leaving the
    /// giver less than the raiser's minimum, one without the giver's signature and one naming
    /// another route are refused with Core's own errors, and nobody is paid.
    function test_tip_refusesWhatAThankRefuses() public {
        uint256 id = _raiseIn(usd);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _give(id, shakes, LAST_PK);

        shakes[1].keySig = _signShake(ROOT_PK, id, shakes[1].shake);
        vm.expectRevert(abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 1));
        _tip(id, shakes, signedGive, 1e6);
        shakes = _route(id);

        uint256 other = _raiseIn(usd);
        vm.expectRevert(abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 0));
        _tip(other, shakes, signedGive, 1e6);

        vm.expectRevert(AHandCore.NotRaised.selector);
        _tip(other + 1, shakes, signedGive, 1e6);

        signedGive.give.signer = alice;
        vm.expectRevert(AHandCore.GiverIsRaiser.selector);
        _tip(id, shakes, signedGive, 1e6);

        SignedShake[] memory greedy = new SignedShake[](1);
        greedy[0].shake = Shake(vm.addr(NEXT_PK), firstShaker, 10_000, 4_000, bytes32(0));
        greedy[0].keySig = _signShake(ROOT_PK, id, greedy[0].shake);
        signedGive = _give(id, greedy, NEXT_PK);
        vm.expectRevert(AHandCore.BelowMinClaim.selector);
        _tip(id, greedy, signedGive, 1e6);

        signedGive = _give(id, shakes, LAST_PK);
        signedGive.giverSig = _sign(0xBAD, bytes32(uint256(1)));
        vm.expectRevert(AHandCore.InvalidGiverSig.selector);
        _tip(id, shakes, signedGive, 1e6);

        signedGive = _give(id, shakes, LAST_PK);
        signedGive.give.routeHash = keccak256("another route");
        vm.expectRevert(AHandCore.InvalidRouteHash.selector);
        _tip(id, shakes, signedGive, 1e6);

        assertEq(usd.balanceOf(dave), 1_000_000e6);
    }

    /// One payee the token refuses refuses the whole tip: nobody is paid, the tipper keeps all
    /// of it, and Tip has nothing pending. Tipped again once the token lets the payee be paid,
    /// the route pays as before.
    function test_aRefusedShareRefusesTheWholeTip() public {
        BlacklistToken token = new BlacklistToken();
        _fund(token);
        uint256 id = _raiseIn(token);
        token.setBlocked(secondShaker, true);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _give(id, shakes, LAST_PK);

        vm.expectRevert(bytes("BLACKLISTED"));
        _tip(id, shakes, signedGive, 100e6);
        assertEq(token.balanceOf(firstShaker), 0);
        assertEq(token.balanceOf(dave), 1_000_000e6);

        token.setBlocked(secondShaker, false);
        _tip(id, shakes, signedGive, 100e6);
        assertEq(token.balanceOf(secondShaker), 5e6);
    }

    /// A token that moves another amount than asked is refused: here one that takes a fee from
    /// what the payee receives, switched on after the Hand was raised.
    function test_anInexactTransferIsRefused() public {
        LateReceiverFeeToken token = new LateReceiverFeeToken();
        _fund(token);
        uint256 id = _raiseIn(token);
        token.setFeeOn(true);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _give(id, shakes, LAST_PK);

        vm.expectRevert(AHandTip.InexactTransfer.selector);
        _tip(id, shakes, signedGive, 100e6);
    }

    /// Only the Hand's token is paid: the tipper names no token, and one it lets Tip move in
    /// another token is not touched.
    function test_onlyTheHandsTokenIsPaid() public {
        MockUSD other = new MockUSD();
        _fund(other);
        uint256 id = _raiseIn(usd);
        SignedShake[] memory shakes = _route(id);

        _tip(id, shakes, _give(id, shakes, LAST_PK), 100e6);

        assertEq(other.balanceOf(dave), 1_000_000e6);
        assertEq(usd.balanceOf(firstShaker), 10e6);
    }

    /// A tip cannot be entered while one runs: a token that calls back into Tip while it is
    /// moved is refused with `Reentered`, and the outer tip goes on.
    function test_aTipCannotBeEnteredWhileOneRuns() public {
        HookToken hooked = new HookToken();
        _fund(hooked);
        uint256 id = _raiseIn(hooked);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _give(id, shakes, LAST_PK);
        hooked.setReentry(address(tip), abi.encodeCall(tip.tip, (id, shakes, signedGive, 3e6)), true, false, false);

        _tip(id, shakes, signedGive, 100e6);

        assertFalse(hooked.lastReentryOk());
        assertEq(hooked.lastReentryReturn(), abi.encodeWithSelector(AHandTip.Reentered.selector));
        assertEq(hooked.balanceOf(firstShaker), 10e6);
        assertEq(hooked.balanceOf(payee), 85e6);
    }

    /// Whatever the amount and the margins: each shaker gets its margin of the amount rounded
    /// down, the Give's payee the rest, and exactly the amount leaves the tipper.
    function testFuzz_paysExactlyTheAmount(uint256 amount, uint16 firstMargin, uint16 secondMargin) public {
        amount = bound(amount, 1, 1e30);
        firstMargin = uint16(bound(firstMargin, 0, 2_500));
        secondMargin = uint16(bound(secondMargin, 0, 2_500));
        uint256 id = _raiseIn(usd);
        usd.mint(dave, 1e30);
        SignedShake[] memory shakes = new SignedShake[](2);
        shakes[0].shake = Shake(vm.addr(NEXT_PK), firstShaker, 10_000, 10_000 - firstMargin, bytes32(0));
        shakes[0].keySig = _signShake(ROOT_PK, id, shakes[0].shake);
        uint16 left = 10_000 - firstMargin - secondMargin;
        shakes[1].shake = Shake(vm.addr(LAST_PK), secondShaker, 10_000 - firstMargin, left, bytes32(0));
        shakes[1].keySig = _signShake(NEXT_PK, id, shakes[1].shake);
        SignedGive memory signedGive = _give(id, shakes, LAST_PK);

        uint256 before = usd.balanceOf(dave);
        _tip(id, shakes, signedGive, amount);

        assertEq(before - usd.balanceOf(dave), amount);
        assertEq(usd.balanceOf(firstShaker), amount * firstMargin / 10_000);
        assertEq(usd.balanceOf(secondShaker), amount * secondMargin / 10_000);
        assertEq(usd.balanceOf(payee), amount - amount * firstMargin / 10_000 - amount * secondMargin / 10_000);
        assertEq(usd.balanceOf(address(tip)), 0);
    }
}
