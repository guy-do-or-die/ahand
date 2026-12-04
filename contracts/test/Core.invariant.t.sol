// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test} from "forge-std/Test.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {BlacklistToken} from "./mocks/BlacklistToken.sol";
import {shakeStructHash, giveStructHash, digestOf, HandView, handOf, ThankView, thankOf} from "./Helpers.sol";
import {EventIndexer} from "./EventIndexer.sol";

/// Random raises, extensions, fundings, thanks (direct or through one Shake with a random margin),
/// refunds, blocks, withdrawals and time jumps by three actors over two tokens; the second token
/// can block any actor, so payouts stay pending and get withdrawn. Actions pick among the open Hands and the
/// payees with something pending, so few calls are wasted.
contract Handler is Test {
    AHandCore public core;
    MockUSD[2] public tokens;
    uint256[3] keys = [0xA11CE, 0xB0B, 0xCA401];
    address[3] public actors;
    uint256 constant ROOT_PK = 0xA0A0; // every Hand's link starts here
    uint256 constant NEXT_PK = 0xB0B0; // the key a Shake passes the Hand to

    mapping(address => uint256) public open; // token => sum of open rewards, kept independently of Core
    mapping(address => uint256) public paidIn; // token => every reward ever raised
    uint256 public closed; // Hands this handler closed
    uint256[] internal openIds; // Hands raised and not yet closed
    uint256[] internal thankedIds; // Hands this handler thanked, with the route and Give of each thank
    mapping(uint256 handId => SignedShake[]) internal thankedShakes;
    mapping(uint256 handId => SignedGive) internal thankedGive;
    mapping(uint256 handId => address) internal thankedLastKey;
    EventIndexer public indexer; // reads every action's logs, knowing nothing else of Core

    constructor(AHandCore core_, MockUSD plainToken, MockUSD blockingToken) {
        core = core_;
        tokens = [plainToken, blockingToken];
        actors = [vm.addr(keys[0]), vm.addr(keys[1]), vm.addr(keys[2])];
        indexer = new EventIndexer(address(core_));
    }

    /// Each action is one transaction: its logs go to the indexer with the time of its block.
    modifier logged() {
        vm.recordLogs();
        _;
        indexer.ingest(vm.getRecordedLogs(), block.timestamp);
    }

    function raise(uint256 who, uint256 which, uint256 reward, uint256 ahead) external logged {
        address actor = actors[who % 3];
        MockUSD token = tokens[which % 2];
        reward = bound(reward, 0, 1e30);
        token.mint(actor, reward);
        vm.startPrank(actor);
        token.approve(address(core), reward);
        uint256 id = core.raise(
            address(token),
            reward,
            uint40(block.timestamp + bound(ahead, 1, 90 days)),
            vm.addr(ROOT_PK),
            200,
            0,
            bytes32(reward)
        );
        vm.stopPrank();
        openIds.push(id);
        open[address(token)] += reward;
        paidIn[address(token)] += reward;
    }

    /// The raiser of an open Hand moves its expiry later, up to the cap; past its expiry nothing happens.
    function extend(uint256 seed, uint256 by) external logged {
        if (openIds.length == 0) return;
        uint256 id = openIds[seed % openIds.length];
        HandView memory hand = handOf(core, id);
        if (block.timestamp >= hand.expiry) return;
        uint256 latest = block.timestamp + core.MAX_EXPIRY_PERIOD();
        if (hand.expiry >= latest) return;
        vm.prank(hand.raiser);
        core.extend(id, uint40(bound(by, hand.expiry + 1, latest)));
    }

    /// The raiser of an open Hand adds to its reward; past its expiry nothing happens.
    function fund(uint256 seed, uint256 amount) external logged {
        if (openIds.length == 0) return;
        uint256 id = openIds[seed % openIds.length];
        HandView memory hand = handOf(core, id);
        if (block.timestamp >= hand.expiry) return;
        amount = bound(amount, 0, 1e30);
        MockUSD token = MockUSD(hand.token);
        token.mint(hand.raiser, amount);
        vm.startPrank(hand.raiser);
        token.approve(address(core), amount);
        core.fund(id, amount);
        vm.stopPrank();
        open[hand.token] += amount;
        paidIn[hand.token] += amount;
    }

    /// Any open Hand: time first moves to its expiry, so the call is never wasted.
    function refund(uint256 seed) external logged {
        if (openIds.length == 0) return;
        uint256 id = openIds[seed % openIds.length];
        HandView memory hand = handOf(core, id);
        if (block.timestamp < hand.expiry) vm.warp(hand.expiry);
        core.refund(id);
        _closed(id, hand.token, hand.reward);
    }

    /// `via` odd: one Shake first, its margin to one of the actors (the raiser included).
    /// `to` odd: the raiser states something with the thank. Every other `to` pair names another
    /// actor as the payee than the signer, so that what Core keeps as the giver is told apart from
    /// who was paid.
    function thank(uint256 seed, uint256 to, uint256 via, uint256 next) external logged {
        if (openIds.length == 0) return;
        uint256 id = openIds[seed % openIds.length];
        HandView memory hand = handOf(core, id);
        if (block.timestamp >= hand.expiry) return; // too late to thank: only refund closes it now
        uint256 pick = to % 3;
        if (actors[pick] == hand.raiser) pick = (pick + 1) % 3;

        SignedShake[] memory shakes;
        bytes32 routeHash;
        uint16 claim = 10_000;
        uint256 lastKey = ROOT_PK;
        if (via % 2 == 1) {
            claim = uint16(bound(next, 0, 10_000));
            shakes = new SignedShake[](1);
            shakes[0].shake = Shake(vm.addr(NEXT_PK), actors[via % 3], 10_000, claim, bytes32(seed));
            bytes32 shakeHash = shakeStructHash(core, id, shakes[0].shake);
            shakes[0].keySig = _sign(ROOT_PK, digestOf(address(core), shakeHash));
            routeHash = keccak256(abi.encode(bytes32(0), shakeHash));
            lastKey = NEXT_PK;
        }
        Give memory give = Give(
            actors[pick],
            (to / 2) % 2 == 0 ? actors[pick] : actors[(pick + 1) % 3],
            claim,
            routeHash,
            keccak256(abi.encode(seed))
        );
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        bytes memory keySig = _sign(lastKey, digest);
        bytes memory giverSig = _sign(keys[pick], digest);
        bytes32 stated = to % 2 == 0 ? bytes32(0) : bytes32(to);
        vm.prank(hand.raiser);
        core.thank(id, shakes, SignedGive(give, keySig, giverSig), stated);
        _closed(id, hand.token, hand.reward);
        _thanked(id, shakes, SignedGive(give, keySig, giverSig), vm.addr(lastKey));
    }

    function _thanked(uint256 id, SignedShake[] memory shakes, SignedGive memory signedGive, address lastKey) private {
        thankedIds.push(id);
        for (uint256 position; position < shakes.length; ++position) {
            thankedShakes[id].push(shakes[position]);
        }
        thankedGive[id] = signedGive;
        thankedLastKey[id] = lastKey;
    }

    /// The Hands this handler thanked.
    function thanked() external view returns (uint256[] memory) {
        return thankedIds;
    }

    /// The route and the Give a Hand was thanked with, and the route's last key.
    function thankOfHand(uint256 id) external view returns (SignedShake[] memory, SignedGive memory, address) {
        return (thankedShakes[id], thankedGive[id], thankedLastKey[id]);
    }

    function _sign(uint256 key, bytes32 digest) private pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 sv) = vm.sign(key, digest);
        return abi.encodePacked(r, sv, v);
    }

    function _closed(uint256 id, address token, uint256 reward) private {
        open[token] -= reward;
        ++closed;
        for (uint256 index; index < openIds.length; ++index) {
            if (openIds[index] == id) {
                openIds[index] = openIds[openIds.length - 1];
                openIds.pop();
                return;
            }
        }
    }

    function block_(uint256 who, bool blocked) external {
        BlacklistToken(address(tokens[1])).setBlocked(actors[who % 3], blocked);
    }

    /// The first (token, payee) pair with something pending, from a random start: all of it, more
    /// than all of it (which takes all of it), or a random part.
    function withdraw_(uint256 who, uint256 dest, uint256 by, uint256 part) external logged {
        for (uint256 step; step < 6; ++step) {
            uint256 pair = (who % 6 + step) % 6;
            MockUSD token = tokens[pair % 2];
            address payee = actors[pair / 2];
            uint256 waiting = core.pending(address(token), payee);
            if (waiting == 0) continue;
            address to = actors[dest % 3];
            if (pair % 2 == 1 && BlacklistToken(address(token)).blocked(to)) return;
            uint256 amount = part % 3 == 0 ? waiting : part % 3 == 1 ? waiting + part % 1e30 : bound(part, 1, waiting);
            // anyone may send all that is pending to its payee, or a part; only the payee may
            // send it elsewhere
            vm.prank(to == payee ? actors[by % 3] : payee);
            core.withdraw(address(token), payee, to, amount);
            return;
        }
    }

    /// Closes every open Hand and delivers everything pending: afterwards Core holds nothing.
    function drain() external logged {
        uint256 latest = block.timestamp;
        for (uint256 index; index < openIds.length; ++index) {
            uint40 expiry = handOf(core, openIds[index]).expiry;
            if (expiry > latest) latest = expiry;
        }
        vm.warp(latest);
        while (openIds.length > 0) {
            uint256 id = openIds[openIds.length - 1];
            HandView memory hand = handOf(core, id);
            core.refund(id);
            _closed(id, hand.token, hand.reward);
        }
        for (uint256 index; index < 3; ++index) {
            BlacklistToken(address(tokens[1])).setBlocked(actors[index], false);
        }
        for (uint256 pair; pair < 6; ++pair) {
            address token = address(tokens[pair % 2]);
            address payee = actors[pair / 2];
            uint256 waiting = core.pending(token, payee);
            if (waiting > 0) core.withdraw(token, payee, payee, waiting);
        }
    }

    function pendingTotal(address token) public view returns (uint256 sum) {
        for (uint256 index; index < 3; ++index) {
            sum += core.pending(token, actors[index]);
        }
    }

    function held(address token) public view returns (uint256 sum) {
        for (uint256 index; index < 3; ++index) {
            sum += MockUSD(token).balanceOf(actors[index]);
        }
    }

    function warp(uint256 by) external {
        vm.warp(block.timestamp + bound(by, 1, 30 days));
    }
}

contract CoreInvariantTest is Test {
    AHandCore core;
    MockUSD plainToken;
    MockUSD blockingToken;
    Handler handler;

    function setUp() public virtual {
        core = new AHandCore();
        plainToken = new MockUSD();
        blockingToken = new BlacklistToken();
        handler = new Handler(core, plainToken, blockingToken);
        targetContract(address(handler));
        bytes4[] memory notAnAction = new bytes4[](1);
        notAnAction[0] = Handler.drain.selector;
        excludeSelector(FuzzSelector({addr: address(handler), selectors: notAnAction}));
    }

    /// After every run: close every open Hand, unblock everyone and withdraw everything pending.
    /// Then Core holds nothing, and the actors hold exactly what was raised: whatever was left
    /// pending could really be withdrawn.
    function afterInvariant() public virtual {
        handler.drain();
        invariant_stateRebuildsFromEvents();
        assertEq(plainToken.balanceOf(address(core)), 0);
        assertEq(blockingToken.balanceOf(address(core)), 0);
        assertEq(handler.paidIn(address(plainToken)), handler.held(address(plainToken)));
        assertEq(handler.paidIn(address(blockingToken)), handler.held(address(blockingToken)));
    }

    /// Core's balance of each token is exactly its open rewards plus what is pending: not a unit
    /// more or less.
    function invariant_balanceEqualsOpenRewardsPlusPending() public view {
        assertEq(
            plainToken.balanceOf(address(core)),
            handler.open(address(plainToken)) + handler.pendingTotal(address(plainToken))
        );
        assertEq(
            blockingToken.balanceOf(address(core)),
            handler.open(address(blockingToken)) + handler.pendingTotal(address(blockingToken))
        );
    }

    /// Nothing is created or lost: every unit raised is in Core or with an actor.
    function invariant_moneyIsConserved() public view {
        assertEq(
            handler.paidIn(address(plainToken)), plainToken.balanceOf(address(core)) + handler.held(address(plainToken))
        );
        assertEq(
            handler.paidIn(address(blockingToken)),
            blockingToken.balanceOf(address(core)) + handler.held(address(blockingToken))
        );
    }

    /// Everything Core keeps can be rebuilt from its events and the times of their blocks: every
    /// Hand and every thank field by field (`giveHash` from the Give, under the Hand's own terms),
    /// everything pending, what each actor holds, and Core's balance of each token.
    function invariant_stateRebuildsFromEvents() public view {
        EventIndexer indexer = handler.indexer();
        assertEq(indexer.handsCount(), core.handsCount());
        assertEq(indexer.thanksCount(), core.thanksCount());
        assertEq(indexer.refundsCount(), core.refundsCount());
        for (uint256 id = 1; id <= core.handsCount(); ++id) {
            assertEq(abi.encode(indexer.hand(id)), abi.encode(handOf(core, id)));
            assertEq(abi.encode(indexer.thank(id)), abi.encode(thankOf(core, id)));
        }
        _moneyFromEvents(indexer, plainToken);
        _moneyFromEvents(indexer, blockingToken);
    }

    /// For one token: what waits and what each actor holds, then Core's balance as the open
    /// rewards plus everything pending — all of it read from the events.
    function _moneyFromEvents(EventIndexer indexer, MockUSD token) internal view {
        uint256 total;
        for (uint256 index; index < 3; ++index) {
            address actor = handler.actors(index);
            uint256 waits = indexer.pending(address(token), actor);
            assertEq(waits, core.pending(address(token), actor));
            assertEq(indexer.received(address(token), actor), token.balanceOf(actor));
            total += waits;
        }
        for (uint256 id = 1; id <= indexer.handsCount(); ++id) {
            HandView memory hand = indexer.hand(id);
            if (hand.token == address(token) && hand.closedAt == 0) total += hand.reward;
        }
        assertEq(total, token.balanceOf(address(core)));
    }

    /// Every raised Hand has the time it was opened and is not closed before it; only a closed Hand
    /// keeps a thank, and a thank that keeps a statement keeps its Give. A thanked Hand was closed
    /// before its expiry and a refunded one from its expiry on: the two windows never overlap.
    function invariant_timesAreConsistent() public view {
        for (uint256 id = 1; id <= core.handsCount(); ++id) {
            HandView memory hand = handOf(core, id);
            ThankView memory thank = thankOf(core, id);
            assertGt(hand.openedAt, 0);
            if (hand.closedAt != 0) assertGe(hand.closedAt, hand.openedAt);
            if (thank.giveHash != bytes32(0)) assertGt(hand.closedAt, 0);
            if (thank.giveHash != bytes32(0)) assertLt(hand.closedAt, hand.expiry);
            if (hand.closedAt != 0 && thank.giveHash == bytes32(0)) assertGe(hand.closedAt, hand.expiry);
            if (thank.dataHash != bytes32(0)) assertTrue(thank.giveHash != bytes32(0));
        }
    }

    /// Core's two reads agree with every thank, also once the Hand is closed: `checkRoute` on the
    /// thanked route ends at the key that signed the Give, with the Give's claim and route hash, and
    /// `checkGive` returns the Give hash that `thanks` keeps. `checkGive` is asked only while the
    /// giver's own key counts (no code, or an EIP-7702 delegation): a wallet with code is asked again
    /// on every call and may answer otherwise later.
    function invariant_readsAgreeWithEveryThank() public view {
        uint256[] memory ids = handler.thanked();
        for (uint256 index; index < ids.length; ++index) {
            uint256 id = ids[index];
            (SignedShake[] memory shakes, SignedGive memory signedGive, address lastKey) = handler.thankOfHand(id);
            (address end, uint16 claim, bytes32 routeHash) = core.checkRoute(id, shakes);
            assertEq(end, lastKey);
            assertEq(claim, signedGive.give.claimBps);
            assertEq(routeHash, signedGive.give.routeHash);
            uint256 codeSize = signedGive.give.signer.code.length;
            if (codeSize != 0 && codeSize != 23) continue;
            assertEq(core.checkGive(id, shakes, signedGive), thankOf(core, id).giveHash);
        }
    }

    /// A closed Hand stays closed: Core keeps exactly the Hands the handler closed, and its two
    /// counts are the closed Hands that keep a thank and those that keep none.
    function invariant_closedHandsStayClosed() public view {
        uint256 thanked;
        uint256 refunded;
        for (uint256 id = 1; id <= core.handsCount(); ++id) {
            if (handOf(core, id).closedAt == 0) continue;
            if (thankOf(core, id).giveHash != bytes32(0)) ++thanked;
            else ++refunded;
        }
        assertEq(thanked + refunded, handler.closed());
        assertEq(core.thanksCount(), thanked);
        assertEq(core.refundsCount(), refunded);
    }
}
