// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test, Vm} from "forge-std/Test.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandTip} from "../src/AHandTip.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {HookToken} from "./mocks/HookToken.sol";
import {BlacklistToken} from "./mocks/BlacklistToken.sol";
import {LateSenderFeeToken, LateReceiverFeeToken} from "./mocks/FeeTokens.sol";
import {shakeStructHash, giveStructHash, digestOf, handOf, thankOf} from "./Helpers.sol";

/// A token whose `transferFrom` answers `false`: with `moves` set it moves the amount first.
contract ChecksFalseToken is MockUSD {
    bool public moves;

    function setMoves(bool moves_) external {
        moves = moves_;
    }

    function transferFrom(address from, address to, uint256 amount) public override returns (bool) {
        if (moves) super.transferFrom(from, to, amount);
        return false;
    }
}

/// A payee contract for a HookToken: on each receipt it runs one configured call, once, or
/// reverts every receipt in `refuse` mode.
contract ChecksHookPayee {
    address public target;
    bytes public data;
    bool public refuse;
    bool public fired;
    bool public lastOk;
    bytes public lastReturn;

    function set(address target_, bytes calldata data_, bool refuse_) external {
        target = target_;
        data = data_;
        refuse = refuse_;
        fired = false;
    }

    function onTokenReceived(address, uint256) external {
        if (refuse) revert("REFUSED");
        if (fired || target == address(0)) return;
        fired = true;
        (lastOk, lastReturn) = target.call(data);
    }
}

/// A smart account that sends two tips in one call, as a batching wallet does in one transaction.
contract ChecksTwoTips {
    function run(
        AHandTip tip,
        MockUSD token,
        uint256 id,
        SignedShake[] calldata shakes,
        SignedGive calldata signedGive,
        uint256 amount
    ) external returns (bytes32 first, bytes32 second) {
        token.approve(address(tip), type(uint256).max);
        first = tip.tip(id, shakes, signedGive, amount);
        second = tip.tip(id, shakes, signedGive, amount);
    }
}

/// Attacks on AHandTip, one per test. Each test asserts what really happens: whether the tip went
/// through, the revert data if not, what the attacker spent (tokens; the execution gas of the
/// attempt is logged) and what landed on the victim.
contract ChecksTipAttackTest is Test {
    uint256 constant REWARD = 100e6;
    bytes32 constant ASK = keccak256("what the raiser asks for");
    uint16 constant GAS_K = 200;
    uint16 constant MIN_CLAIM = 5_000;
    uint256 constant ROOT_PK = 0xA0A0;
    uint256 constant NEXT_PK = 0xB0B0;
    uint256 constant LAST_PK = 0xC0C0;
    uint256 constant FUNDS = 1_000_000e6;

    AHandCore core;
    AHandTip tip;
    MockUSD usd;
    address alice; // the raiser
    address dave; // an honest tipper
    address mallory; // the attacker
    uint256 malloryKey;
    address carol; // the giver
    uint256 carolKey;
    address payee; // carol's payee
    address firstShaker;
    address secondShaker;
    uint40 expiry;

    struct Attempt {
        bool ok;
        bytes ret;
        uint256 gas;
        uint256 spent; // what left the caller in the Hand's token
    }

    function setUp() public {
        alice = makeAddr("alice");
        dave = makeAddr("dave");
        (mallory, malloryKey) = makeAddrAndKey("mallory");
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

    // ---------------------------------------------------------------- helpers

    function _fund(MockUSD token) internal {
        token.mint(alice, FUNDS);
        token.mint(dave, FUNDS);
        token.mint(mallory, FUNDS);
        vm.prank(alice);
        token.approve(address(core), type(uint256).max);
        vm.prank(dave);
        token.approve(address(tip), type(uint256).max);
        vm.prank(mallory);
        token.approve(address(tip), type(uint256).max);
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _signShake(
        AHandCore at,
        uint256 key,
        uint256 id,
        Shake memory shake
    ) internal view returns (bytes memory) {
        return _sign(key, digestOf(address(at), shakeStructHash(at, id, shake)));
    }

    function _raiseIn(address token, uint256 reward) internal returns (uint256) {
        vm.prank(alice);
        return core.raise(token, reward, expiry, vm.addr(ROOT_PK), GAS_K, MIN_CLAIM, ASK);
    }

    function _raise() internal returns (uint256) {
        return _raiseIn(address(usd), REWARD);
    }

    /// Two Shakes on Core `at`: 10 % for the first shaker, 5 % for the second, 85 % left.
    function _routeAt(AHandCore at, uint256 id) internal view returns (SignedShake[] memory shakes) {
        shakes = new SignedShake[](2);
        shakes[0].shake = Shake(vm.addr(NEXT_PK), firstShaker, 10_000, 9_000, bytes32(0));
        shakes[0].keySig = _signShake(at, ROOT_PK, id, shakes[0].shake);
        shakes[1].shake = Shake(vm.addr(LAST_PK), secondShaker, 9_000, 8_500, bytes32(0));
        shakes[1].keySig = _signShake(at, NEXT_PK, id, shakes[1].shake);
    }

    function _route(uint256 id) internal view returns (SignedShake[] memory) {
        return _routeAt(core, id);
    }

    /// The same two Shakes with chosen payees.
    function _routeTo(uint256 id, address first, address second) internal view returns (SignedShake[] memory shakes) {
        shakes = new SignedShake[](2);
        shakes[0].shake = Shake(vm.addr(NEXT_PK), first, 10_000, 9_000, bytes32(0));
        shakes[0].keySig = _signShake(core, ROOT_PK, id, shakes[0].shake);
        shakes[1].shake = Shake(vm.addr(LAST_PK), second, 9_000, 8_500, bytes32(0));
        shakes[1].keySig = _signShake(core, NEXT_PK, id, shakes[1].shake);
    }

    function _giveAt(
        AHandCore at,
        uint256 id,
        SignedShake[] memory shakes,
        uint256 lastKey,
        address signer,
        uint256 signerKey,
        address to
    ) internal view returns (SignedGive memory) {
        (, uint16 claimBps, bytes32 routeHash) = at.checkRoute(id, shakes);
        Give memory give = Give(signer, to, claimBps, routeHash, bytes32(0));
        bytes32 digest = digestOf(address(at), giveStructHash(at, id, give));
        return SignedGive(give, _sign(lastKey, digest), _sign(signerKey, digest));
    }

    function _give(
        uint256 id,
        SignedShake[] memory shakes,
        uint256 lastKey,
        address signer,
        uint256 signerKey,
        address to
    ) internal view returns (SignedGive memory) {
        return _giveAt(core, id, shakes, lastKey, signer, signerKey, to);
    }

    function _carolsGive(uint256 id, SignedShake[] memory shakes) internal view returns (SignedGive memory) {
        return _give(id, shakes, LAST_PK, carol, carolKey, payee);
    }

    /// `who` tips; the attempt's outcome, its execution gas (logged) and what left `who`.
    function _attempt(
        address who,
        uint256 id,
        SignedShake[] memory shakes,
        SignedGive memory signedGive,
        uint256 amount,
        MockUSD token
    ) internal returns (Attempt memory attempt) {
        uint256 before = token.balanceOf(who);
        bytes memory call = abi.encodeCall(tip.tip, (id, shakes, signedGive, amount));
        vm.prank(who);
        uint256 gasBefore = gasleft();
        (attempt.ok, attempt.ret) = address(tip).call(call);
        attempt.gas = gasBefore - gasleft();
        attempt.spent = before - token.balanceOf(who);
        emit log_named_uint("attempt execution gas", attempt.gas);
    }

    function _refused(Attempt memory attempt, bytes memory reason) internal pure {
        assertFalse(attempt.ok, "the attack went through");
        assertEq(attempt.ret, reason, "another revert");
        assertEq(attempt.spent, 0, "a refused tip moved money");
    }

    // ============================================================ forged routes

    /// ATTACK: mallory hands dave, who wants to tip carol's answer, a route in which she has put
    /// herself as the first shaker's payee (keeping the honest signature), then a route whose first
    /// Shake she signed with her own key, then carol's Give with herself as payee.
    /// REALLY: Core's checkGive refuses each (InvalidKeySig at the forged position); dave spends
    /// nothing, mallory gets nothing, and the honest route still tips as before.
    function test_forgedRouteOrGiveIsRefused() public {
        uint256 id = _raise();
        SignedShake[] memory honest = _route(id);
        SignedGive memory honestGive = _carolsGive(id, honest);

        SignedShake[] memory swapped = _route(id);
        swapped[0].shake.payee = mallory;
        _refused(
            _attempt(dave, id, swapped, honestGive, 100e6, usd),
            abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 0)
        );

        SignedShake[] memory selfSigned = _route(id);
        selfSigned[0].shake.payee = mallory;
        selfSigned[0].keySig = _signShake(core, malloryKey, id, selfSigned[0].shake);
        _refused(
            _attempt(dave, id, selfSigned, honestGive, 100e6, usd),
            abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 0)
        );

        SignedGive memory redirected = _carolsGive(id, honest); // a copy: memory structs are references
        redirected.give.payee = mallory;
        _refused(
            _attempt(dave, id, honest, redirected, 100e6, usd),
            abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 2)
        );

        SignedGive memory resigned = _give(id, honest, malloryKey, carol, malloryKey, mallory);
        _refused(
            _attempt(dave, id, honest, resigned, 100e6, usd),
            abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 2)
        );

        assertEq(usd.balanceOf(mallory), FUNDS);

        Attempt memory paid = _attempt(dave, id, honest, honestGive, 100e6, usd);
        assertTrue(paid.ok);
        assertEq(paid.spent, 100e6);
        assertEq(usd.balanceOf(firstShaker), 10e6);
        assertEq(usd.balanceOf(secondShaker), 5e6);
        assertEq(usd.balanceOf(payee), 85e6);
    }

    /// ATTACK: mallory holds the route's last key (a giver receives it with the link). She signs
    /// a Give of her own at the end of the honest route and offers it to dave as "the answer".
    /// REALLY: it is a valid Give and dave's tip pays mallory the giver's 85 %, also after the
    /// raiser thanked carol's Give. The only on-chain sign is the returned hash, which differs
    /// from `thanks(id).giveHash`. A hole of the rule (Tip pays any Give Core accepts, as its
    /// NatSpec says), not a bug of the code.
    function test_aKeyHoldersOwnGiveTakesTheGiversShare() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory carols = _carolsGive(id, shakes);
        vm.prank(alice);
        core.thank(id, shakes, carols, bytes32(0));

        SignedGive memory mallorys = _give(id, shakes, LAST_PK, mallory, malloryKey, mallory);
        uint256 malloryBefore = usd.balanceOf(mallory);
        vm.prank(dave);
        bytes32 giveHash = tip.tip(id, shakes, mallorys, 100e6);

        assertEq(usd.balanceOf(mallory) - malloryBefore, 85e6);
        assertEq(usd.balanceOf(firstShaker), 10e6 + 10e6);
        assertTrue(giveHash != thankOf(core, id).giveHash);
    }

    // ============================================================ replay

    /// ATTACK: a route and Give signed for one Hand are replayed on another Hand of the same
    /// raiser with identical terms, on a Hand of another Core with the same number, and from
    /// another chain.
    /// REALLY: each refused with InvalidKeySig(0): the Hand number, Core's address and the chain
    /// id are all signed. Nothing moves.
    function test_replayedRouteIsRefusedElsewhere() public {
        uint256 first = _raise();
        uint256 second = _raise();
        SignedShake[] memory shakes = _route(first);
        SignedGive memory signedGive = _carolsGive(first, shakes);
        _refused(
            _attempt(dave, second, shakes, signedGive, 1e6, usd),
            abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 0)
        );

        AHandCore otherCore = new AHandCore();
        vm.prank(alice);
        usd.approve(address(otherCore), type(uint256).max);
        vm.prank(alice);
        uint256 twin = otherCore.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, MIN_CLAIM, ASK);
        assertEq(twin, first);
        SignedShake[] memory foreign = _routeAt(otherCore, twin);
        SignedGive memory foreignGive = _giveAt(otherCore, twin, foreign, LAST_PK, carol, carolKey, payee);
        _refused(
            _attempt(dave, first, foreign, foreignGive, 1e6, usd),
            abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 0)
        );

        uint256 chain = block.chainid;
        vm.chainId(1);
        SignedShake[] memory mainnet = _route(first);
        SignedGive memory mainnetGive = _carolsGive(first, mainnet);
        vm.chainId(chain);
        _refused(
            _attempt(dave, first, mainnet, mainnetGive, 1e6, usd),
            abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 0)
        );
        assertEq(usd.balanceOf(payee), 0);
    }

    /// ATTACK: mallory replays dave's tip transaction's calldata herself, and dave's route again.
    /// REALLY: a tip has no nonce and is not single-use: the same route can be tipped again by
    /// anyone with the money; each time the caller pays. Mallory's replay spends mallory's money,
    /// never dave's. Nothing of dave's leaves except his own two tips.
    function test_replayedTipPaysOnlyFromTheReplayer() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _carolsGive(id, shakes);

        Attempt memory first = _attempt(dave, id, shakes, signedGive, 10e6, usd);
        Attempt memory again = _attempt(dave, id, shakes, signedGive, 10e6, usd);
        Attempt memory replay = _attempt(mallory, id, shakes, signedGive, 10e6, usd);

        assertTrue(first.ok && again.ok && replay.ok);
        assertEq(first.spent + again.spent, 20e6);
        assertEq(replay.spent, 10e6);
        assertEq(usd.balanceOf(dave), FUNDS - 20e6);
        assertEq(usd.balanceOf(payee), 3 * 8.5e6);
    }

    // ============================================================ a Give of another Hand

    /// ATTACK: a Give signed for Hand B is put at the end of Hand A's route (whose routeHash it
    /// does not name), and a Give of B with an empty route is put on A's empty route (whose
    /// routeHash, zero, it does name).
    /// REALLY: the first is refused with InvalidRouteHash, the second with InvalidKeySig(0): the
    /// Give's digest names Hand B. Nothing moves.
    function test_aGiveOfAnotherHandIsRefused() public {
        uint256 handA = _raise();
        uint256 handB = _raise();
        SignedShake[] memory routeA = _route(handA);
        SignedShake[] memory routeB = _route(handB);
        SignedGive memory giveB = _carolsGive(handB, routeB);
        _refused(
            _attempt(dave, handA, routeA, giveB, 1e6, usd), abi.encodeWithSelector(AHandCore.InvalidRouteHash.selector)
        );

        SignedShake[] memory none = new SignedShake[](0);
        SignedGive memory emptyB = _give(handB, none, ROOT_PK, carol, carolKey, mallory);
        _refused(
            _attempt(dave, handA, none, emptyB, 1e6, usd), abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 0)
        );
        assertEq(usd.balanceOf(mallory), FUNDS);
    }

    // ============================================================ odd tokens

    /// ATTACK: a Hand's token takes a fee, on the sender's side or on the receiver's side, once
    /// Hands are open.
    /// REALLY: InexactTransfer; the tipper keeps all; no payee is paid. Tip measures each
    /// payee around its own payout and the tipper once around the whole tip: a receiver's fee is
    /// refused at the first payout, a sender's fee by the tipper's check at the end, and either way
    /// the whole tip is undone.
    function test_feeOnTransferTokensAreRefused() public {
        LateSenderFeeToken senderFee = new LateSenderFeeToken();
        LateReceiverFeeToken receiverFee = new LateReceiverFeeToken();
        MockUSD[2] memory tokens = [MockUSD(senderFee), MockUSD(receiverFee)];
        for (uint256 i; i < 2; ++i) {
            _fund(tokens[i]);
            uint256 id = _raiseIn(address(tokens[i]), REWARD);
            if (i == 0) senderFee.setFeeOn(true);
            else receiverFee.setFeeOn(true);
            SignedShake[] memory shakes = _route(id);
            _refused(
                _attempt(dave, id, shakes, _carolsGive(id, shakes), 100e6, tokens[i]),
                abi.encodeWithSelector(AHandTip.InexactTransfer.selector)
            );
            assertEq(tokens[i].balanceOf(firstShaker), 0);
            assertEq(tokens[i].balanceOf(payee), 0);
        }
    }

    /// ATTACK: a Hand's token answers `false` from transferFrom, without moving and after moving.
    /// REALLY: SafeERC20FailedOperation either way; the whole tip is undone, so even the token
    /// that moved the money moves nothing in the end.
    function test_falseReturningTokenIsRefused() public {
        ChecksFalseToken token = new ChecksFalseToken();
        _fund(token);
        uint256 id = _raiseIn(address(token), 0);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _carolsGive(id, shakes);
        bytes memory reason = abi.encodeWithSelector(SafeERC20.SafeERC20FailedOperation.selector, address(token));

        _refused(_attempt(dave, id, shakes, signedGive, 100e6, token), reason);
        token.setMoves(true);
        _refused(_attempt(dave, id, shakes, signedGive, 100e6, token), reason);
        assertEq(token.balanceOf(firstShaker), 0);
        assertEq(token.balanceOf(payee), 0);
    }

    // ============================================================ payees that refuse

    /// ATTACK: a shaker's payee contract reverts on every receipt (a hooked token), to stop tips
    /// to everyone on the route.
    /// REALLY: the revert bubbles and refuses the whole tip; the tipper keeps all, no other
    /// payee is paid. A Give on the part of the route before it still tips. The thank still
    /// pays: Core leaves the refused share pending.
    function test_aRevertingPayeeStopsTheTipNotTheThank() public {
        HookToken token = new HookToken();
        _fund(token);
        ChecksHookPayee refuser = new ChecksHookPayee();
        refuser.set(address(0), "", true);
        token.setHooked(address(refuser), true);
        uint256 id = _raiseIn(address(token), REWARD);
        SignedShake[] memory shakes = _routeTo(id, firstShaker, address(refuser));
        SignedGive memory signedGive = _carolsGive(id, shakes);

        Attempt memory attempt = _attempt(dave, id, shakes, signedGive, 100e6, token);
        _refused(attempt, abi.encodeWithSignature("Error(string)", "REFUSED"));
        assertEq(token.balanceOf(firstShaker), 0);
        assertEq(token.balanceOf(payee), 0);

        SignedShake[] memory before = new SignedShake[](1);
        before[0] = shakes[0];
        attempt = _attempt(dave, id, before, _give(id, before, NEXT_PK, carol, carolKey, payee), 100e6, token);
        assertTrue(attempt.ok);
        assertEq(attempt.spent, 100e6);

        vm.prank(alice);
        core.thank(id, shakes, signedGive, bytes32(0));
        assertEq(core.pending(address(token), address(refuser)), 5e6);
    }

    /// ATTACK: the token blocklists a shaker's payee, then the Give's payee.
    /// REALLY: BLACKLISTED refuses the whole tip each time; nothing moves.
    function test_aBlocklistedPayeeStopsTheTip() public {
        BlacklistToken token = new BlacklistToken();
        _fund(token);
        uint256 id = _raiseIn(address(token), REWARD);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _carolsGive(id, shakes);
        bytes memory reason = abi.encodeWithSignature("Error(string)", "BLACKLISTED");

        token.setBlocked(secondShaker, true);
        _refused(_attempt(dave, id, shakes, signedGive, 100e6, token), reason);
        token.setBlocked(secondShaker, false);
        token.setBlocked(payee, true);
        _refused(_attempt(dave, id, shakes, signedGive, 100e6, token), reason);
        assertEq(token.balanceOf(firstShaker), 0);
        assertEq(token.balanceOf(secondShaker), 0);
    }

    // ============================================================ re-entry

    /// ATTACK: a hooked payee re-enters `tip` from its receipt to be paid twice (silently, so the
    /// outer tip goes on).
    /// REALLY: the inner call fails with Reentered; the outer tip pays once and exactly.
    function test_reentryByAHookedPayeePaysOnce() public {
        HookToken token = new HookToken();
        _fund(token);
        ChecksHookPayee hooker = new ChecksHookPayee();
        token.setHooked(address(hooker), true);
        uint256 id = _raiseIn(address(token), REWARD);
        SignedShake[] memory shakes = _routeTo(id, address(hooker), secondShaker);
        SignedGive memory signedGive = _carolsGive(id, shakes);
        hooker.set(address(tip), abi.encodeCall(tip.tip, (id, shakes, signedGive, 100e6)), false);

        Attempt memory attempt = _attempt(dave, id, shakes, signedGive, 100e6, token);

        assertTrue(attempt.ok);
        assertEq(attempt.spent, 100e6);
        assertTrue(hooker.fired());
        assertFalse(hooker.lastOk());
        assertEq(hooker.lastReturn(), abi.encodeWithSelector(AHandTip.Reentered.selector));
        assertEq(token.balanceOf(address(hooker)), 10e6);
        assertEq(token.balanceOf(payee), 85e6);
    }

    /// ATTACK: a hooked payee sends one unit back to the tipper from its receipt, so that the
    /// tipper's balance falls by less than the share while the payee's rises by the share minus one.
    /// REALLY: InexactTransfer. Tip measures the payee around its own payout, which already
    /// refuses it; the tipper, measured once around the whole tip, would refuse it too.
    function test_aPayeeRefundingTheTipperIsCaught() public {
        HookToken token = new HookToken();
        _fund(token);
        ChecksHookPayee hooker = new ChecksHookPayee();
        token.setHooked(address(hooker), true);
        uint256 id = _raiseIn(address(token), REWARD);
        SignedShake[] memory shakes = _routeTo(id, address(hooker), secondShaker);
        SignedGive memory signedGive = _carolsGive(id, shakes);
        hooker.set(address(token), abi.encodeCall(token.transfer, (dave, 1)), false);

        _refused(
            _attempt(dave, id, shakes, signedGive, 100e6, token),
            abi.encodeWithSelector(AHandTip.InexactTransfer.selector)
        );
    }

    /// ATTACK: mallory raises a Hand in a hooked token of hers whose transferFrom calls back, in
    /// the middle of dave's tip, (a) `usd.transferFrom(dave, mallory, ...)` and (b) `tip` on a usd
    /// Hand, hoping to spend the max allowance dave gave Tip for usd.
    /// REALLY: (a) fails, the token has no allowance of dave's; (b) fails with Reentered (and would
    /// move the token's own money, it being the caller). Dave's usd is untouched; mallory gets none.
    function test_aHostileHandTokenCannotSpendTheTippersOtherAllowance() public {
        HookToken token = new HookToken();
        _fund(token);
        uint256 hostile = _raiseIn(address(token), 0);
        SignedShake[] memory shakes = _route(hostile);
        SignedGive memory signedGive = _carolsGive(hostile, shakes);
        uint256 usdHand = _raise();
        SignedShake[] memory usdRoute = _routeTo(usdHand, mallory, mallory);
        SignedGive memory usdGive = _give(usdHand, usdRoute, LAST_PK, carol, carolKey, mallory);

        token.setReentry(address(usd), abi.encodeCall(usd.transferFrom, (dave, mallory, 1e6)), true, false, false);
        vm.prank(dave);
        tip.tip(hostile, shakes, signedGive, 10e6);
        assertFalse(token.lastReentryOk());

        token.setReentry(address(tip), abi.encodeCall(tip.tip, (usdHand, usdRoute, usdGive, 1e6)), true, false, false);
        vm.prank(dave);
        tip.tip(hostile, shakes, signedGive, 10e6);
        assertFalse(token.lastReentryOk());
        assertEq(token.lastReentryReturn(), abi.encodeWithSelector(AHandTip.Reentered.selector));

        assertEq(usd.balanceOf(dave), FUNDS);
        assertEq(usd.balanceOf(mallory), FUNDS);
        assertEq(usd.allowance(dave, address(tip)), type(uint256).max);
    }

    // ============================================================ dust and rounding

    /// A route of `count` Shakes on Hand `id`, each keeping `margin` for `payees[i % payees.length]`.
    function _longRoute(
        uint256 id,
        uint256 count,
        uint16 margin,
        address[] memory payees
    ) internal view returns (SignedShake[] memory shakes, uint256 lastKey) {
        shakes = new SignedShake[](count);
        lastKey = ROOT_PK;
        uint16 claim = 10_000;
        for (uint256 i; i < count; ++i) {
            uint256 nextKey = 0x1000 + i;
            shakes[i].shake = Shake(vm.addr(nextKey), payees[i % payees.length], claim, claim - margin, bytes32(0));
            shakes[i].keySig = _signShake(core, lastKey, id, shakes[i].shake);
            lastKey = nextKey;
            claim -= margin;
        }
    }

    /// ATTACK: dust. Forty Shakes of 1 % each over amounts where every share rounds down (99),
    /// where none does (10,000) and where each loses a fraction (12,345); and one shaker splitting
    /// its 40 % over the forty Shakes to gain on rounding.
    /// REALLY: each payee gets from the tip exactly what the thank of a reward of the same amount
    /// pays it on the same route; no unit kept or created; the dust goes to the Give's payee;
    /// splitting gets the shaker less (4,920 of 12,345 against 4,938 for one Shake of 40 %).
    function test_dustAcrossManyShakesSplitsAsTheThank() public {
        uint256[3] memory amounts = [uint256(99), 10_000, 12_345];
        uint256[3] memory each = [uint256(0), 100, 123];
        address[] memory payees = new address[](40);
        for (uint256 i; i < 40; ++i) {
            payees[i] = address(uint160(0x7000 + i));
        }
        for (uint256 a; a < 3; ++a) {
            uint256 id = _raiseIn(address(usd), amounts[a]);
            (SignedShake[] memory shakes, uint256 lastKey) = _longRoute(id, 40, 100, payees);
            SignedGive memory signedGive = _give(id, shakes, lastKey, carol, carolKey, payee);
            uint256 payeeBefore = usd.balanceOf(payee);

            Attempt memory attempt = _attempt(dave, id, shakes, signedGive, amounts[a], usd);
            assertTrue(attempt.ok);
            assertEq(attempt.spent, amounts[a]);
            uint256[] memory fromTip = new uint256[](40);
            for (uint256 i; i < 40; ++i) {
                fromTip[i] = usd.balanceOf(payees[i]);
            }
            uint256 giverFromTip = usd.balanceOf(payee) - payeeBefore;
            assertEq(giverFromTip, amounts[a] - 40 * each[a]);
            assertEq(usd.balanceOf(address(tip)), 0);

            vm.prank(alice);
            core.thank(id, shakes, signedGive, bytes32(0));
            for (uint256 i; i < 40; ++i) {
                assertEq(usd.balanceOf(payees[i]) - fromTip[i], fromTip[i], "tip and thank differ");
                assertEq(fromTip[i], each[a]);
                uint256 held = usd.balanceOf(payees[i]);
                vm.prank(payees[i]);
                usd.transfer(address(0xdead), held); // empty for the next amount
            }
            assertEq(usd.balanceOf(payee) - payeeBefore - giverFromTip, giverFromTip);
        }

        address[] memory one = new address[](1);
        one[0] = firstShaker;
        uint256 split = _raiseIn(address(usd), 0);
        (SignedShake[] memory forty, uint256 key) = _longRoute(split, 40, 100, one);
        SignedGive memory fortyGive = _give(split, forty, key, carol, carolKey, payee);
        vm.prank(dave);
        tip.tip(split, forty, fortyGive, 12_345);
        assertEq(usd.balanceOf(firstShaker), 4_920);
        uint256 whole = _raiseIn(address(usd), 0);
        (SignedShake[] memory single, uint256 singleKey) = _longRoute(whole, 1, 4_000, one);
        SignedGive memory singleGive = _give(whole, single, singleKey, carol, carolKey, payee);
        vm.prank(dave);
        tip.tip(whole, single, singleGive, 12_345);
        assertEq(usd.balanceOf(firstShaker) - 4_920, 4_938);
    }

    /// ATTACK: a tip of one unit over forty Shakes, by the Give's own payee, to log a tip for
    /// nothing.
    /// REALLY: every share rounds to zero and the rest is the tipper's own: NothingPaid, no log.
    function test_dustTippedToOneselfIsRefused() public {
        address[] memory payees = new address[](1);
        payees[0] = firstShaker;
        uint256 id = _raiseIn(address(usd), 0);
        (SignedShake[] memory shakes, uint256 lastKey) = _longRoute(id, 40, 100, payees);
        SignedGive memory signedGive = _give(id, shakes, lastKey, mallory, malloryKey, mallory);
        _refused(
            _attempt(mallory, id, shakes, signedGive, 99, usd), abi.encodeWithSelector(AHandTip.NothingPaid.selector)
        );
    }

    // ============================================================ the Hand's state

    /// ATTACK: tips on a Hand open and not yet thanked, expired and not refunded, thanked (its
    /// thanked Give and another Give of the same route), and refunded, hoping some state pays
    /// otherwise or changes the Hand.
    /// REALLY: every state pays the same 10 / 5 / 85 split of 100e6; the Hand's record, Core's
    /// balance and `thanks` are the same before and after each tip; the returned hash is the
    /// Give's hash, equal to `thanks(id).giveHash` only for the thanked Give.
    function test_everyHandStateTipsTheSameAndStaysUnchanged() public {
        vm.prank(alice);
        uint256 open = core.raise(address(usd), REWARD, expiry + 1 days, vm.addr(ROOT_PK), GAS_K, MIN_CLAIM, ASK);
        uint256 thanked = _raise();
        uint256 refunded = _raise();
        uint256 expired = _raise();
        SignedShake[] memory thankedRoute = _route(thanked);
        SignedGive memory thankedGive = _carolsGive(thanked, thankedRoute);
        vm.prank(alice);
        core.thank(thanked, thankedRoute, thankedGive, bytes32("said"));
        SignedGive memory otherGive = _give(thanked, thankedRoute, LAST_PK, carol, carolKey, makeAddr("other payee"));

        vm.warp(expiry);
        core.refund(refunded);

        uint256[5] memory ids = [open, expired, thanked, thanked, refunded];
        for (uint256 i; i < 5; ++i) {
            SignedShake[] memory shakes = _route(ids[i]);
            SignedGive memory signedGive = i == 2 ? thankedGive : i == 3 ? otherGive : _carolsGive(ids[i], shakes);
            bytes memory handBefore = abi.encode(handOf(core, ids[i]));
            bytes memory thankBefore = abi.encode(thankOf(core, ids[i]));
            uint256 coreBefore = usd.balanceOf(address(core));
            uint256 firstBefore = usd.balanceOf(firstShaker);
            uint256 secondBefore = usd.balanceOf(secondShaker);
            uint256 giverBefore = usd.balanceOf(signedGive.give.payee);

            vm.prank(dave);
            bytes32 giveHash = tip.tip(ids[i], shakes, signedGive, 100e6);

            assertEq(abi.encode(handOf(core, ids[i])), handBefore);
            assertEq(abi.encode(thankOf(core, ids[i])), thankBefore);
            assertEq(usd.balanceOf(address(core)), coreBefore);
            assertEq(usd.balanceOf(firstShaker) - firstBefore, 10e6);
            assertEq(usd.balanceOf(secondShaker) - secondBefore, 5e6);
            assertEq(usd.balanceOf(signedGive.give.payee) - giverBefore, 85e6);
            assertEq(giveHash == thankOf(core, ids[i]).giveHash, i == 2);
        }
        assertEq(usd.balanceOf(dave), FUNDS - 500e6);
        assertEq(usd.balanceOf(address(tip)), 0);
    }

    // ============================================================ the tipper on the route

    /// ATTACK: the tipper is a shaker of the route it tips, then also the Give's payee, then the
    /// only payee, hoping to log more than it gives or to route its own share to the giver.
    /// REALLY: its own share stays with it and is neither moved, logged nor passed to the giver:
    /// it pays 90e6 of a 100e6 tip, then 5e6, then NothingPaid. `Tipped.amount` is what moved.
    function test_aTipperOnItsOwnRoutePaysOnlyTheOthers() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _routeTo(id, mallory, secondShaker);

        vm.recordLogs();
        Attempt memory attempt = _attempt(mallory, id, shakes, _carolsGive(id, shakes), 100e6, usd);
        assertTrue(attempt.ok);
        assertEq(attempt.spent, 90e6);
        assertEq(_tipped(vm.getRecordedLogs()), 90e6);
        assertEq(usd.balanceOf(payee), 85e6);

        attempt = _attempt(mallory, id, shakes, _give(id, shakes, LAST_PK, carol, carolKey, mallory), 100e6, usd);
        assertTrue(attempt.ok);
        assertEq(attempt.spent, 5e6);
        assertEq(usd.balanceOf(secondShaker), 5e6 + 5e6);

        SignedShake[] memory own = _routeTo(id, mallory, mallory);
        _refused(
            _attempt(mallory, id, own, _give(id, own, LAST_PK, carol, carolKey, mallory), 100e6, usd),
            abi.encodeWithSelector(AHandTip.NothingPaid.selector)
        );
    }

    function _tipped(Vm.Log[] memory logs) internal view returns (uint256 amount) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(tip) || logs[i].topics[0] != AHandTip.Tipped.selector) continue;
            (amount,) = abi.decode(logs[i].data, (uint256, bytes32));
            return amount;
        }
        revert("no Tipped");
    }

    // ============================================================ whose money

    /// ATTACK: dave let Tip move all his usd; mallory, with no allowance and no balance of her
    /// own, tips a route paying herself, hoping Tip pulls from dave.
    /// REALLY: Tip pulls only from the caller: the tip fails on mallory's own balance, dave's
    /// balance and allowance are untouched.
    function test_nobodySpendsAnotherAccountsAllowance() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _routeTo(id, mallory, mallory);
        SignedGive memory signedGive = _give(id, shakes, LAST_PK, carol, carolKey, mallory);
        address pauper = makeAddr("pauper");
        vm.prank(pauper);
        usd.approve(address(tip), type(uint256).max);

        Attempt memory attempt = _attempt(pauper, id, shakes, signedGive, 100e6, usd);
        assertFalse(attempt.ok);
        assertEq(usd.balanceOf(dave), FUNDS);
        assertEq(usd.allowance(dave, address(tip)), type(uint256).max);
        assertEq(usd.balanceOf(mallory), FUNDS);
    }

    // ============================================================ the tipper's own gas

    /// ATTACK: a route of 100 Shakes offered to a tipper, to make tipping it costly.
    /// REALLY: the tipper pays gas linear in the route (logged); nobody else pays and nothing is
    /// left behind. Each Shake costs the tipper about 45 thousand gas of execution (its signature
    /// checked by Core, its payee measured around its payout and moved; the tipper is measured once
    /// for the whole tip), 4.5 million for the hundred.
    function test_aLongRouteCostsOnlyTheTipper() public {
        address[] memory payees = new address[](100);
        for (uint256 i; i < 100; ++i) {
            payees[i] = address(uint160(0x9000 + i));
        }
        uint256 id = _raiseIn(address(usd), 0);
        (SignedShake[] memory shakes, uint256 lastKey) = _longRoute(id, 100, 50, payees);
        SignedGive memory signedGive = _give(id, shakes, lastKey, carol, carolKey, payee);

        Attempt memory attempt = _attempt(dave, id, shakes, signedGive, 100e6, usd);
        assertTrue(attempt.ok);
        assertEq(attempt.spent, 100e6);
        assertEq(usd.balanceOf(payees[99]), 0.5e6);
        assertEq(usd.balanceOf(payee), 50e6);
        assertLt(attempt.gas, 5_000_000);
    }

    // ============================================================ the lock and the returned hash

    /// ATTACK: a smart account batches two tips in one transaction, hoping the lock left by the
    /// first refuses the second (a tip that can only be sent alone).
    /// REALLY: both go through and each pays in full: the lock is released at the end of each
    /// tip, not only at the end of the transaction. (Kills the mutants that never release it:
    /// a test's top-level calls each start with clear transient storage, so only a call made
    /// from a contract sees what the lock left behind.)
    function test_twoTipsInOneTransactionBothPay() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _carolsGive(id, shakes);
        ChecksTwoTips wallet = new ChecksTwoTips();
        usd.mint(address(wallet), 20e6);

        (bytes32 first, bytes32 second) = wallet.run(tip, usd, id, shakes, signedGive, 10e6);

        assertEq(first, second);
        assertEq(usd.balanceOf(address(wallet)), 0);
        assertEq(usd.balanceOf(firstShaker), 2e6);
        assertEq(usd.balanceOf(secondShaker), 1e6);
        assertEq(usd.balanceOf(payee), 17e6);
    }

    /// ATTACK: the giver's payee tips its own thanked Give, so that the giver is not paid, hoping
    /// the returned hash (the only on-chain link to `thanks`) comes back empty or different.
    /// REALLY: the shakers are paid and the returned hash is the Give's hash, equal to
    /// `thanks(id).giveHash`, also when the giver's share stays with the tipper.
    function test_theReturnedHashIsTheGivesHashAlsoWhenTheGiverIsNotPaid() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _carolsGive(id, shakes);
        vm.prank(alice);
        core.thank(id, shakes, signedGive, bytes32(0));
        usd.mint(payee, 100e6);
        vm.prank(payee);
        usd.approve(address(tip), type(uint256).max);

        vm.prank(payee);
        bytes32 giveHash = tip.tip(id, shakes, signedGive, 100e6);

        assertEq(giveHash, thankOf(core, id).giveHash);
        assertEq(usd.balanceOf(payee), REWARD * 85 / 100 + 85e6);
        assertEq(usd.balanceOf(firstShaker), 10e6 + 10e6);
    }

    // ============================================================ sinks Tip does not know

    /// ATTACK: a shaker names as its payee a contract that can never move the token out: the
    /// Hand's token contract itself (a sibling contract such as Signals would do the same).
    /// REALLY: Tip excludes only the tipper, Tip and Core; this share is moved and is lost for
    /// good, as the thank's share is. The signer chose the payee; Tip cannot know every sink.
    /// A hole of the rule, not a bug of the code.
    function test_aShareNamedForASinkTipDoesNotKnowIsLost() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _routeTo(id, address(usd), secondShaker);
        SignedGive memory signedGive = _carolsGive(id, shakes);

        Attempt memory attempt = _attempt(dave, id, shakes, signedGive, 100e6, usd);

        assertTrue(attempt.ok);
        assertEq(attempt.spent, 100e6);
        assertEq(usd.balanceOf(address(usd)), 10e6);
    }
}
