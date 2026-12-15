// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test} from "forge-std/Test.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {BlacklistToken} from "./mocks/BlacklistToken.sol";
import {HookToken} from "./mocks/HookToken.sol";
import {shakeStructHash, giveStructHash, digestOf, HandView, handOf, ThankView, thankOf} from "./Helpers.sol";
import {Adversary} from "./Core.hostile.invariant.t.sol";

/// What a thank leaves in `thanks`, and what it moves, along routes of up to four Shakes. The three
/// actors are the keys the adversary of the hostile run reshapes (plain keys, delegated keys,
/// wallets with code, payees that refuse, burn their gas or call back into Core); two more payees
/// are plain addresses. Every action is tried and never reverts the run: a refused one must change
/// nothing. The ghost books are kept by the handler from what it asked for, never read from Core:
/// the Thank each Hand must keep, and per token and payee what each thank and refund owes it, what
/// reached it directly and what was withdrawn for it.
contract ThanksHandler is Test {
    uint16 constant BPS = 10_000;
    uint256 constant ROOT_PK = 0xA0A0; // the root key, the adversary's too
    uint256 constant ROUTE_KEY = 0xC0DE00; // the key a route's Shake `i` passes the Hand to is ROUTE_KEY + i + 1
    uint256 constant MAX_SHAKES = 4;

    AHandCore public core;
    address[2] public tokens;
    uint256[3] keys = [0xA11CE, 0xB0B, 0xCA401];
    address[3] public actors;
    address[5] public payees; // the three actors and two plain addresses

    // ghost books
    mapping(uint256 handId => ThankView) internal expected; // what `thanks` must keep, zero until the handler's thank
    mapping(address token => uint256) public paidIn; // every unit raised or funded
    mapping(address token => uint256) public open; // the rewards of open Hands
    mapping(address token => mapping(address payee => uint256)) public owed; // what thanks and refunds owed each payee
    mapping(address token => mapping(address payee => uint256)) public direct; // what reached each payee during a thank or refund
    mapping(address token => mapping(address payee => uint256)) public withdrawnFor; // what left as a withdrawal of each payee's pending
    mapping(address token => mapping(address to => uint256)) public withdrawnTo; // what each address got from withdrawals
    uint256[] internal openIds;
    uint256 public thanks;
    uint256 public refusedThanks;
    uint256 public longestRoute;

    // what must never happen; each with the last case seen
    uint256 public surprises;
    string public lastSurprise;

    constructor(AHandCore core_, HookToken hookToken, BlacklistToken blockingToken) {
        core = core_;
        tokens = [address(hookToken), address(blockingToken)];
        actors = [vm.addr(keys[0]), vm.addr(keys[1]), vm.addr(keys[2])];
        payees = [actors[0], actors[1], actors[2], address(0x5A1), address(0x5A2)];
    }

    function _surprise(string memory what) internal {
        ++surprises;
        lastSurprise = what;
    }

    /* ------------------------------------------------------------------ actions */

    /// No minimum claim: the adversary's routes, signed for the same root key, claim anything.
    function raise(uint256 who, uint256 which, uint256 reward, uint256 ahead) external {
        address actor = actors[who % 3];
        address token = tokens[which % 2];
        reward = bound(reward, 0, 1e30);
        MockUSD(token).mint(actor, reward);
        vm.startPrank(actor);
        MockUSD(token).approve(address(core), reward);
        try core.raise(
            token,
            reward,
            uint40(block.timestamp + bound(ahead, 1, 90 days)),
            vm.addr(ROOT_PK),
            200,
            0,
            keccak256(abi.encode(who, reward))
        ) returns (
            uint256 id
        ) {
            openIds.push(id);
            open[token] += reward;
            paidIn[token] += reward;
        } catch {
            _surprise("a rightful raise was refused");
        }
        vm.stopPrank();
    }

    function fund(uint256 seed, uint256 amount) external {
        if (openIds.length == 0) return;
        uint256 id = openIds[seed % openIds.length];
        HandView memory hand = handOf(core, id);
        if (block.timestamp >= hand.expiry) return;
        amount = bound(amount, 0, 1e30);
        MockUSD(hand.token).mint(hand.raiser, amount);
        vm.startPrank(hand.raiser);
        MockUSD(hand.token).approve(address(core), amount);
        try core.fund(id, amount) {
            open[hand.token] += amount;
            paidIn[hand.token] += amount;
        } catch {
            _surprise("a rightful fund was refused");
        }
        vm.stopPrank();
    }

    function extend(uint256 seed, uint256 by) external {
        if (openIds.length == 0) return;
        uint256 id = openIds[seed % openIds.length];
        HandView memory hand = handOf(core, id);
        uint256 latest = block.timestamp + core.MAX_EXPIRY_PERIOD();
        if (block.timestamp >= hand.expiry || hand.expiry >= latest) return;
        vm.prank(hand.raiser);
        try core.extend(id, uint40(bound(by, hand.expiry + 1, latest))) {}
        catch {
            _surprise("a rightful extend was refused");
        }
    }

    function warp(uint256 by) external {
        vm.warp(block.timestamp + bound(by, 1, 20 days));
    }

    function block_(uint256 who, bool blocked) external {
        BlacklistToken(tokens[1]).setBlocked(payees[who % 5], blocked);
    }

    /// Any open Hand; time first moves to its expiry. The whole reward is owed to the raiser.
    function refund(uint256 seed) external {
        if (openIds.length == 0) return;
        uint256 id = openIds[seed % openIds.length];
        HandView memory hand = handOf(core, id);
        if (block.timestamp < hand.expiry) vm.warp(hand.expiry);
        address[] memory involved = new address[](1);
        involved[0] = hand.raiser;
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = hand.reward;
        (uint256[] memory balances, uint256[] memory waiting) = _measure(hand.token, involved);
        try core.refund(id) {
            _settle(hand.token, involved, amounts, balances, waiting, "a refund");
            _close(id, hand.token, hand.reward);
        } catch {
            _surprise("a refund from the expiry on was refused");
        }
    }

    struct Route {
        uint256 shakes;
        uint16[] claims; // claims[i] reaches Shake i; claims[shakes] is the Give's
        address[] shakePayees;
        address giver;
        uint256 giverKey;
        address givePayee;
        bytes32 stated;
    }

    /// The raiser thanks a route of 0 to 4 Shakes. Claims fall by random steps; a Shake that keeps
    /// nothing may name no payee; payees repeat, and may be the raiser, the giver or the Give's
    /// payee. The giver's payee is any of the five, so the giver Core keeps is told apart from
    /// who was paid.
    function thank(uint256 seed, uint256 shape, uint256 claimSeed, uint256 who, bytes32 stated) external {
        if (openIds.length == 0) return;
        Attempt memory attempt;
        attempt.id = openIds[seed % openIds.length];
        attempt.hand = handOf(core, attempt.id);
        if (block.timestamp >= attempt.hand.expiry) return;

        attempt.route = _route(attempt.hand, shape, claimSeed, who, stated);
        _owedByFormula(attempt);
        (attempt.balances, attempt.waiting) = _measure(attempt.hand.token, attempt.involved);
        attempt.coreBefore = MockUSD(attempt.hand.token).balanceOf(address(core));
        _submit(attempt);
    }

    struct Attempt {
        uint256 id;
        HandView hand;
        Route route;
        address[] involved; // each Shake's payee, then the Give's
        uint256[] amounts; // what the formula owes each, in the same order
        uint256[] balances;
        uint256[] waiting;
        uint256 coreBefore;
    }

    /// The money each address is owed by this thank, from the formula alone: each Shake keeps its
    /// claim less the one it passes on, of the reward, rounded down; the Give's payee gets the rest.
    function _owedByFormula(Attempt memory attempt) internal pure {
        Route memory route = attempt.route;
        uint256 reward = attempt.hand.reward;
        attempt.involved = new address[](route.shakes + 1);
        attempt.amounts = new uint256[](route.shakes + 1);
        uint256 rest = reward;
        for (uint256 position; position < route.shakes; ++position) {
            uint256 margin = Math.mulDiv(reward, route.claims[position] - route.claims[position + 1], BPS);
            rest -= margin;
            attempt.involved[position] = route.shakePayees[position];
            attempt.amounts[position] = margin;
        }
        attempt.involved[route.shakes] = route.givePayee;
        attempt.amounts[route.shakes] = rest;
    }

    function _submit(Attempt memory attempt) internal {
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _sign(attempt.id, attempt.route);
        address token = attempt.hand.token;
        vm.prank(attempt.hand.raiser);
        try core.thank(attempt.id, shakes, signedGive, attempt.route.stated) {
            expected[attempt.id] = ThankView(
                giveStructHash(core, attempt.id, signedGive.give),
                attempt.route.stated,
                attempt.route.giver,
                attempt.route.claims[attempt.route.shakes],
                uint32(attempt.route.shakes)
            );
            _settle(token, attempt.involved, attempt.amounts, attempt.balances, attempt.waiting, "a thank");
            uint256 left = attempt.coreBefore - MockUSD(token).balanceOf(address(core));
            if (left + _pendingDelta(token, attempt.involved, attempt.waiting) != attempt.hand.reward) {
                _surprise("a thank moved another amount than the reward");
            }
            _close(attempt.id, token, attempt.hand.reward);
            ++thanks;
            if (attempt.route.shakes > longestRoute) longestRoute = attempt.route.shakes;
        } catch (bytes memory reason) {
            // Only a giver whose code refuses every signature may be refused, and then nothing is kept.
            address giver = attempt.route.giver;
            bool refuses = giver.code.length > 23 && uint256(vm.load(giver, bytes32(uint256(1)))) == 1;
            if (!refuses || bytes4(reason) != AHandCore.InvalidGiverSig.selector) {
                _surprise("a rightful thank was refused");
            }
            ThankView memory kept = thankOf(core, attempt.id);
            if (
                kept.giveHash != 0 || kept.dataHash != 0 || kept.giver != address(0) || kept.claimBps != 0
                    || kept.shakesCount != 0
            ) _surprise("a refused thank left something in thanks");
            ++refusedThanks;
        }
    }

    /// What is pending for a payee goes to it or, sent by the payee itself, elsewhere: all of it,
    /// `part` zero, or the part `part` names. `withdraw` takes an amount, and one above what
    /// waits takes all that waits, so a part leaves the rest pending.
    function withdraw_(uint256 which, uint256 who, uint256 dest, uint256 part) external {
        address token = tokens[which % 2];
        address payee = payees[who % 5];
        uint256 waiting = core.pending(token, payee);
        if (waiting == 0) return;
        address to = dest % 2 == 0 ? payee : payees[dest % 5];
        uint256 ask = part == 0 ? type(uint256).max : part;
        uint256 amount = Math.min(ask, waiting);
        uint256 toBefore = MockUSD(token).balanceOf(to);
        vm.prank(payee);
        // bounded gas: a destination whose code burns all it gets fails fast
        try core.withdraw{gas: 2_000_000}(token, payee, to, ask) {
            if (MockUSD(token).balanceOf(to) != toBefore + amount) {
                _surprise("a withdrawal moved another amount");
            }
            if (core.pending(token, payee) != waiting - amount) _surprise("a withdrawal left another rest pending");
            withdrawnFor[token][payee] += amount;
            withdrawnTo[token][to] += amount;
        } catch {
            // a destination that refuses (blocked, or code that refuses or burns gas) keeps it pending
            if (core.pending(token, payee) != waiting) _surprise("a refused withdrawal changed what is pending");
        }
    }

    /* ------------------------------------------------------------------ the end */

    /// Every open Hand is refunded, the actors take what they are paid again and nothing is
    /// blocked, and everything pending is withdrawn to its payee.
    function drain() external {
        uint256 latest = block.timestamp;
        for (uint256 index; index < openIds.length; ++index) {
            uint40 expiry = handOf(core, openIds[index]).expiry;
            if (expiry > latest) latest = expiry;
        }
        vm.warp(latest);
        while (openIds.length > 0) {
            uint256 left = openIds.length;
            this.refund(left - 1);
            if (openIds.length == left) break; // refused: a surprise is recorded already
        }
        for (uint256 index; index < 5; ++index) {
            BlacklistToken(tokens[1]).setBlocked(payees[index], false);
        }
        for (uint256 which; which < 2; ++which) {
            for (uint256 who; who < 5; ++who) {
                this.withdraw_(which, who, 0, 0);
            }
        }
    }

    /* ------------------------------------------------------------------ reads for the invariants */

    function expectedThank(uint256 id) external view returns (ThankView memory) {
        return expected[id];
    }

    function payeesCount() external pure returns (uint256) {
        return 5;
    }

    /* ------------------------------------------------------------------ helpers */

    function _route(
        HandView memory hand,
        uint256 shape,
        uint256 claimSeed,
        uint256 who,
        bytes32 stated
    ) internal view returns (Route memory route) {
        route.shakes = shape % (MAX_SHAKES + 1);
        route.claims = new uint16[](route.shakes + 1);
        route.shakePayees = new address[](route.shakes);
        route.claims[0] = BPS;
        for (uint256 position; position < route.shakes; ++position) {
            uint256 roll = uint256(keccak256(abi.encode(claimSeed, position)));
            uint16 claim = route.claims[position];
            // a third of the Shakes keep nothing; the rest keep up to a quarter of what reached them
            uint16 next = roll % 3 == 0 ? claim : uint16(claim - (roll >> 8) % (uint256(claim) / 4 + 1));
            route.claims[position + 1] = next;
            address payee = payees[(roll >> 32) % 5];
            if (next == claim && (roll >> 64) % 2 == 0) payee = address(0); // keeps nothing, names nobody
            route.shakePayees[position] = payee;
        }
        uint256 pick = who % 3;
        if (actors[pick] == hand.raiser) pick = (pick + 1) % 3;
        route.giver = actors[pick];
        route.giverKey = keys[pick];
        route.givePayee = payees[(who >> 8) % 5];
        route.stated = (who >> 16) % 2 == 0 ? bytes32(0) : stated;
    }

    function _sign(
        uint256 id,
        Route memory route
    ) internal view returns (SignedShake[] memory shakes, SignedGive memory signedGive) {
        shakes = new SignedShake[](route.shakes);
        bytes32 routeHash;
        for (uint256 position; position < route.shakes; ++position) {
            shakes[position].shake = Shake(
                vm.addr(ROUTE_KEY + position + 1),
                route.shakePayees[position],
                route.claims[position],
                route.claims[position + 1],
                bytes32(position)
            );
            bytes32 shakeHash = shakeStructHash(core, id, shakes[position].shake);
            shakes[position].keySig = _signed(_keyAt(position), digestOf(address(core), shakeHash));
            routeHash = keccak256(abi.encode(routeHash, shakeHash));
        }
        Give memory give =
            Give(route.giver, route.givePayee, route.claims[route.shakes], routeHash, keccak256(abi.encode(id)));
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        signedGive = SignedGive(give, _signed(_keyAt(route.shakes), digest), _signed(route.giverKey, digest));
    }

    /// The key that holds the Hand after `position` Shakes.
    function _keyAt(uint256 position) internal pure returns (uint256) {
        return position == 0 ? ROOT_PK : ROUTE_KEY + position;
    }

    function _signed(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    /// Balance and pending of each involved address, before a payout.
    function _measure(
        address token,
        address[] memory involved
    ) internal view returns (uint256[] memory balances, uint256[] memory waiting) {
        balances = new uint256[](involved.length);
        waiting = new uint256[](involved.length);
        for (uint256 index; index < involved.length; ++index) {
            balances[index] = MockUSD(token).balanceOf(involved[index]);
            waiting[index] = core.pending(token, involved[index]);
        }
    }

    /// After a thank or refund: each involved address got, paid and pending together, exactly what
    /// the formula owes it over all its roles. Addresses repeat; each is counted once.
    function _settle(
        address token,
        address[] memory involved,
        uint256[] memory amounts,
        uint256[] memory balances,
        uint256[] memory waiting,
        string memory what
    ) internal {
        for (uint256 index; index < involved.length; ++index) {
            address payee = involved[index];
            bool seen;
            for (uint256 earlier; earlier < index; ++earlier) {
                if (involved[earlier] == payee) seen = true;
            }
            if (seen) continue;
            uint256 sum;
            for (uint256 later = index; later < involved.length; ++later) {
                if (involved[later] == payee) sum += amounts[later];
            }
            uint256 got = MockUSD(token).balanceOf(payee) - balances[index];
            uint256 waits = core.pending(token, payee) - waiting[index];
            if (got + waits != sum) _surprise(string.concat(what, " paid a payee another amount than the formula"));
            owed[token][payee] += sum;
            direct[token][payee] += got;
        }
    }

    function _pendingDelta(
        address token,
        address[] memory involved,
        uint256[] memory waiting
    ) internal view returns (uint256 sum) {
        for (uint256 index; index < involved.length; ++index) {
            bool seen;
            for (uint256 earlier; earlier < index; ++earlier) {
                if (involved[earlier] == involved[index]) seen = true;
            }
            if (!seen) sum += core.pending(token, involved[index]) - waiting[index];
        }
    }

    function _close(uint256 id, address token, uint256 reward) internal {
        open[token] -= reward;
        for (uint256 index; index < openIds.length; ++index) {
            if (openIds[index] == id) {
                openIds[index] = openIds[openIds.length - 1];
                openIds.pop();
                return;
            }
        }
    }
}

/// The handler's run with the hostile run's adversary in it, at the repo's default runs and depth.
/// forge-config: default.invariant.fail-on-revert = true
contract CoreThanksInvariantTest is Test {
    AHandCore core;
    HookToken hookToken;
    BlacklistToken blockingToken;
    ThanksHandler handler;
    Adversary adversary;

    function setUp() public {
        core = new AHandCore();
        hookToken = new HookToken();
        blockingToken = new BlacklistToken();
        handler = new ThanksHandler(core, hookToken, blockingToken);
        adversary = new Adversary(core, hookToken, blockingToken);

        targetContract(address(handler));
        bytes4[] memory notAnAction = new bytes4[](1);
        notAnAction[0] = ThanksHandler.drain.selector;
        excludeSelector(FuzzSelector({addr: address(handler), selectors: notAnAction}));

        targetContract(address(adversary));
        bytes4[] memory attacks = new bytes4[](11);
        attacks[0] = Adversary.shape.selector;
        attacks[1] = Adversary.strangerThanks.selector;
        attacks[2] = Adversary.raiserThanksWrongly.selector;
        attacks[3] = Adversary.raiserThanksTooLate.selector;
        attacks[4] = Adversary.strangerMeddles.selector;
        attacks[5] = Adversary.raiserOversteps.selector;
        attacks[6] = Adversary.refundsEarly.selector;
        attacks[7] = Adversary.grabsPending.selector;
        attacks[8] = Adversary.callsTransferOut.selector;
        attacks[9] = Adversary.raisesBadly.selector;
        attacks[10] = Adversary.rightfulThankGoesThrough.selector;
        targetSelector(FuzzSelector({addr: address(adversary), selectors: attacks}));
    }

    /// C1 and C3: every Hand keeps exactly the Thank the handler's own thank left, field by field,
    /// and a Hand it never thanked keeps zeros, whatever else was called on it, by anyone.
    function invariant_thanksKeepExactlyTheAcceptedGive() public view {
        for (uint256 id = 1; id <= core.handsCount() + 1; ++id) {
            ThankView memory kept = thankOf(core, id);
            ThankView memory want = handler.expectedThank(id);
            assertEq(kept.giveHash, want.giveHash, "giveHash");
            assertEq(kept.dataHash, want.dataHash, "dataHash");
            assertEq(kept.giver, want.giver, "giver");
            assertEq(kept.claimBps, want.claimBps, "claimBps");
            assertEq(kept.shakesCount, want.shakesCount, "shakesCount");
        }
        assertEq(core.thanksCount(), handler.thanks());
    }

    /// C4: the third slot of every Thank holds the giver, the claim and the Shake count packed,
    /// and nothing above them; the slot after the Thank is untouched.
    function invariant_thankSlotsArePacked() public view {
        for (uint256 id = 1; id <= core.handsCount(); ++id) {
            bytes32 base = keccak256(abi.encode(id, uint256(6)));
            ThankView memory want = handler.expectedThank(id);
            assertEq(vm.load(address(core), base), want.giveHash);
            assertEq(vm.load(address(core), bytes32(uint256(base) + 1)), want.dataHash);
            uint256 packed = uint256(vm.load(address(core), bytes32(uint256(base) + 2)));
            assertEq(
                packed, uint256(uint160(want.giver)) | uint256(want.claimBps) << 160 | uint256(want.shakesCount) << 176
            );
            assertEq(vm.load(address(core), bytes32(uint256(base) + 3)), bytes32(0));
        }
    }

    /// No action of the handler met an outcome it did not expect: no rightful action refused, no
    /// payee paid other than the formula, no refused action that changed anything.
    function invariant_noSurprise() public view {
        assertEq(handler.surprises(), 0, handler.lastSurprise());
        assertEq(adversary.breaches(), 0, adversary.lastBreach());
        assertEq(adversary.surprises(), 0, adversary.lastSurprise());
    }

    /// C2, the books: for each token, Core holds exactly the open rewards and what is pending; and
    /// for every payee, what the thanks and refunds owed it is what reached it, what still waits
    /// and what was withdrawn of it.
    function invariant_booksBalance() public view {
        for (uint256 which; which < 2; ++which) {
            address token = handler.tokens(which);
            uint256 pendingSum;
            uint256 deliveredSum;
            for (uint256 who; who < 5; ++who) {
                address payee = handler.payees(who);
                uint256 waits = core.pending(token, payee);
                assertEq(
                    handler.owed(token, payee),
                    handler.direct(token, payee) + waits + handler.withdrawnFor(token, payee),
                    "a payee's book"
                );
                pendingSum += waits;
                deliveredSum += handler.direct(token, payee) + handler.withdrawnTo(token, payee);
            }
            assertEq(MockUSD(token).balanceOf(address(core)), handler.open(token) + pendingSum, "Core's balance");
            assertEq(handler.paidIn(token), handler.open(token) + pendingSum + deliveredSum, "nothing made or lost");
        }
    }

    /// The handler's own cases, one by one: routes of every length up to four, a payout left
    /// pending by a blocked payee and withdrawn elsewhere by it, a giver whose wallet refuses and so
    /// a refused thank that keeps nothing, and payees that call back into Core while paid.
    function test_thanksRun_meetsEveryCase() public {
        for (uint256 shakes; shakes <= 4; ++shakes) {
            handler.raise(shakes, 1, 1_000e6 + shakes, 10 days);
            handler.block_(3, true); // the first plain payee refuses the second token
            handler.thank(0, shakes, shakes, 3 | 3 << 8 | 1 << 16, keccak256(abi.encode(shakes)));
        }
        assertEq(handler.thanks(), 5);
        assertEq(handler.longestRoute(), 4);
        assertGt(core.pending(address(blockingToken), handler.payees(3)), 0);
        handler.block_(3, false);
        handler.withdraw_(1, 3, 1, 1); // a part first: one unit
        handler.withdraw_(1, 3, 1, 0); // then the rest

        // A giver whose wallet refuses every signature: the thank is refused and nothing is kept.
        handler.raise(1, 0, 1_000e6, 10 days); // raised by the second actor
        adversary.shape(0, 2, 0, 1, false); // the first actor becomes a wallet that refuses
        handler.thank(0, 2, 7, 0, bytes32(0));
        assertEq(handler.refusedThanks(), 1);

        // Payees that call back into Core while paid: every call back is refused.
        adversary.shape(0, 1, 3, 0, true);
        adversary.shape(2, 2, 3, 0, true);
        handler.thank(0, 4, 11, 0 | 2 << 8, bytes32(0));
        assertGt(adversary.reentries(), 0);
        assertEq(handler.thanks(), 6);

        invariant_thanksKeepExactlyTheAcceptedGive();
        invariant_thankSlotsArePacked();
        invariant_booksBalance();
        afterInvariant();
    }

    /// After every run all is closed and delivered: Core holds nothing, nothing waits.
    function afterInvariant() public {
        adversary.calm();
        handler.drain();
        invariant_noSurprise();
        invariant_booksBalance();
        invariant_thanksKeepExactlyTheAcceptedGive();
        invariant_thankSlotsArePacked();
        assertEq(hookToken.balanceOf(address(core)), 0);
        assertEq(blockingToken.balanceOf(address(core)), 0);
    }
}
