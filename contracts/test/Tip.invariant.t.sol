// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {Test, Vm} from "forge-std/Test.sol";
import {console} from "forge-std/console.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandTip} from "../src/AHandTip.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {HookToken, IHookRecipient} from "./mocks/HookToken.sol";
import {shakeStructHash, giveStructHash, digestOf, handOf, thankOf} from "./Helpers.sol";

/// A hostile payee of the HookToken: on every receipt it does what its mode says. 0 nothing;
/// 1 tries to start another tip; 2 refuses the receipt; 3 passes one unit of it on at once;
/// 4 tries to pull one unit more from whoever sent it; 5 tries to withdraw from Core. Whatever
/// it tries that goes through is counted, so the handler can call it a breach.
contract Gremlin is IHookRecipient {
    AHandTip public immutable tip;
    AHandCore public immutable core;
    HookToken public immutable token;
    address public immutable sink;
    uint256 public mode;
    uint256 public sneaked; // calls inside a tip that should have been refused and were not

    constructor(AHandTip tip_, AHandCore core_, HookToken token_, address sink_) {
        tip = tip_;
        core = core_;
        token = token_;
        sink = sink_;
    }

    function setMode(uint256 mode_) external {
        mode = mode_;
    }

    function onTokenReceived(address from, uint256) external {
        if (msg.sender != address(token)) return;
        if (mode == 1) {
            SignedGive memory none;
            (bool ok,) =
                address(tip).call(abi.encodeCall(AHandTip.tip, (uint256(1), new SignedShake[](0), none, uint256(1))));
            if (ok) ++sneaked;
        } else if (mode == 2) {
            revert("REFUSED");
        } else if (mode == 3) {
            token.transfer(sink, 1);
        } else if (mode == 4) {
            (bool ok,) = address(token).call(abi.encodeCall(token.transferFrom, (from, address(this), 1)));
            if (ok) ++sneaked;
        } else if (mode == 5) {
            (bool ok,) = address(core)
                .call(abi.encodeCall(core.withdraw, (address(token), address(this), address(this), type(uint256).max)));
            if (ok) ++sneaked;
        }
    }
}

/// An ERC-1271 giver its owner can switch off.
contract SwitchableGiver {
    address public immutable owner;
    bool public on = true;

    constructor(address owner_) {
        owner = owner_;
    }

    function setOn(bool on_) external {
        on = on_;
    }

    function isValidSignature(bytes32 digest, bytes calldata signature) external view returns (bytes4) {
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecoverCalldata(digest, signature);
        return
            on && err == ECDSA.RecoverError.NoError && recovered == owner ? this.isValidSignature.selector : bytes4(0);
    }
}

/// Drives Core and Tip with honest and hostile actors and keeps a book for every money statement.
///
/// Books, per token: `book[token][who]` is what each tracked address must hold. A tip moves it by
/// the handler's own model of the split (Core's formula, written out here), never by what was
/// observed; every other action (raise, thank, refund, a gift straight to Tip) moves it by what
/// was observed. So any unit a tip moves that the model does not, for anyone, shows in the book.
/// `modelPaid` is what the model says tips move, `tipOut` what was seen to leave tippers,
/// `tipIn` what was seen to reach everyone else, `logged` the sum of `Tipped.amount`.
/// `allowed[token][owner]` is each owner's allowance to Tip.
contract TipHandler is Test {
    uint16 constant BPS = 10_000;
    uint256 constant POOL = 10; // payees a route may name: see `_payee`
    uint256 constant KEYS = 4;

    AHandCore public immutable core;
    AHandTip public immutable tip;
    MockUSD public immutable usd;
    HookToken public immutable hook;
    Gremlin public immutable gremlin;
    SwitchableGiver public immutable contractGiver;

    address public raiser;
    address public mallory; // hostile: tips, tampers, arms the gremlin, switches her contract giver off
    address public pauper; // holds nothing, lets Tip move nothing
    address[3] public tippers;
    address[3] public strangers;
    uint256[KEYS] keys;
    uint256[2] giverKeys;
    address[] public tracked;

    struct HandInfo {
        uint256 id;
        address token;
        uint256 rootKey; // index in keys
        uint16 minClaim;
    }

    HandInfo[] public handList;

    mapping(address token => mapping(address who => uint256)) public book;
    mapping(address token => mapping(address owner => uint256)) public allowed;
    mapping(address token => uint256) public modelPaid;
    mapping(address token => uint256) public tipOut;
    mapping(address token => uint256) public tipIn;
    mapping(address token => uint256) public logged;
    mapping(address token => uint256) public sentToTipOutsideTips;
    mapping(address token => uint256) public minted;

    uint256 public breaches;
    string public lastBreach;

    // what happened, for the summary
    uint256 public tipsPaid;
    uint256 public tipsRefusedByCore;
    uint256 public tipsNothingPaid;
    uint256 public tipsRefusedByPayee;
    uint256 public tipsTampered;
    uint256 public tipsOfAPauper;
    uint256 public differentials;
    uint256 public excludedShares; // shares that stayed with the tipper, Tip or Core

    /// One route and its Give, as built, and what the model says of it.
    struct Plan {
        HandInfo hand;
        address tipper;
        uint256 amount;
        SignedShake[] shakes;
        SignedGive give;
        uint256[] keyOf; // the key index each Shake is signed by; one more for the Give
        uint8 giverKind; // 0, 1 the EOA givers; 2 the contract giver
        bytes expectedError; // empty: the model expects the tip to go through
        bool anyRevert; // the model expects a revert whose data it does not pin
        uint256 paid;
        uint256 shares;
        uint256 rest;
        bool payGiver;
    }

    constructor() {
        core = new AHandCore();
        tip = new AHandTip(core);
        usd = new MockUSD();
        hook = new HookToken();
        raiser = makeAddr("raiser");
        mallory = makeAddr("mallory");
        pauper = makeAddr("pauper");
        for (uint256 i; i < 3; ++i) {
            tippers[i] = makeAddr(string.concat("tipper", vm.toString(i)));
            strangers[i] = makeAddr(string.concat("stranger", vm.toString(i)));
        }
        for (uint256 i; i < KEYS; ++i) {
            keys[i] = uint256(keccak256(abi.encode("route key", i))) % (type(uint128).max) + 1;
        }
        giverKeys[0] = 0x61BE01;
        giverKeys[1] = 0x61BE02;
        gremlin = new Gremlin(tip, core, hook, mallory);
        hook.setHooked(address(gremlin), true);
        contractGiver = new SwitchableGiver(vm.addr(giverKeys[1]));

        tracked.push(raiser);
        tracked.push(mallory);
        tracked.push(pauper);
        for (uint256 i; i < 3; ++i) {
            tracked.push(tippers[i]);
            tracked.push(strangers[i]);
        }
        tracked.push(address(gremlin));
        tracked.push(address(contractGiver));
        tracked.push(vm.addr(giverKeys[0]));
        tracked.push(vm.addr(giverKeys[1]));
        tracked.push(address(tip));
        tracked.push(address(core));

        address[2] memory tokens = [address(usd), address(hook)];
        for (uint256 t; t < 2; ++t) {
            MockUSD token = MockUSD(tokens[t]);
            _mint(token, raiser, 1e30);
            vm.prank(raiser);
            token.approve(address(core), type(uint256).max);
            address[7] memory payers =
                [mallory, tippers[0], tippers[1], tippers[2], strangers[0], strangers[1], strangers[2]];
            for (uint256 i; i < payers.length; ++i) {
                _mint(token, payers[i], 1e30);
                vm.prank(payers[i]);
                token.approve(address(tip), type(uint256).max);
                allowed[address(token)][payers[i]] = type(uint256).max;
            }
        }

        for (uint256 i; i < 4; ++i) {
            _raise(i, i % 2 == 0 ? address(usd) : address(hook), i, uint16([0, 2_000, 5_000, 9_000][i]), 1e18);
        }
    }

    // ---------------------------------------------------------------- actions

    /// Someone tips a route of a Hand in any state. The route, the Give, the payees and the
    /// tipper are drawn; the model says what must happen, the books take the model's word.
    function tipRoute(uint256 handSeed, uint256 routeSeed, uint256 tipperSeed, uint256 amount) external {
        Plan memory plan = _plan(handSeed, routeSeed, _tipper(tipperSeed), amount, false);
        _run(plan, true);
    }

    /// Mallory builds a valid tip, then changes one thing the signatures cover, or the Hand.
    /// Whatever she changes, the tip must be refused and nothing may move.
    function tamper(uint256 handSeed, uint256 routeSeed, uint256 what, uint256 amount) external {
        Plan memory plan = _plan(handSeed, routeSeed, mallory, amount, true);
        uint256 id = plan.hand.id;
        uint256 n = plan.shakes.length;
        what = what % 10;
        if (what == 0 && n > 0) {
            Shake memory shake = plan.shakes[routeSeed % n].shake;
            shake.payee = _otherThan(shake.payee, routeSeed);
            plan.shakes[routeSeed % n].shake = shake;
        } else if (what == 1 && n > 0) {
            Shake memory shake = plan.shakes[routeSeed % n].shake;
            shake.nextClaimBps = shake.nextClaimBps == 0 ? 1 : shake.nextClaimBps - 1;
            plan.shakes[routeSeed % n].shake = shake;
        } else if (what == 2) {
            plan.give.give.payee = _otherThan(plan.give.give.payee, routeSeed);
        } else if (what == 3) {
            plan.give.give.signer =
                plan.give.give.signer == vm.addr(giverKeys[0]) ? vm.addr(giverKeys[1]) : vm.addr(giverKeys[0]);
        } else if (what == 4) {
            plan.give.give.claimBps = plan.give.give.claimBps == 0 ? 1 : plan.give.give.claimBps - 1;
        } else if (what == 5) {
            plan.give.give.routeHash = keccak256(abi.encode(plan.give.give.routeHash));
        } else if (what == 6) {
            id = handList[(handSeed % handList.length + 1) % handList.length].id;
            if (id == plan.hand.id) id = core.handsCount() + 1;
        } else if (what == 7 && n > 0) {
            SignedShake[] memory shorter = new SignedShake[](n - 1);
            for (uint256 i; i + 1 < n; ++i) {
                shorter[i] = plan.shakes[i];
            }
            plan.shakes = shorter;
        } else if (what == 8 && n > 1 && keccak256(abi.encode(plan.shakes[0])) != keccak256(abi.encode(plan.shakes[1])))
        {
            (plan.shakes[0], plan.shakes[1]) = (plan.shakes[1], plan.shakes[0]);
        } else if (what == 9 && n > 0) {
            Shake memory shake = plan.shakes[routeSeed % n].shake;
            shake.nextKey = address(uint160(shake.nextKey) ^ 1);
            plan.shakes[routeSeed % n].shake = shake;
        } else {
            plan.give.give.signer = raiser; // a Give in the raiser's name
        }
        ++tipsTampered;
        uint256[] memory before = _balances(plan.hand.token);
        vm.prank(mallory);
        try tip.tip(id, plan.shakes, plan.give, plan.amount) {
            _breach("a tampered tip went through");
        } catch {}
        _expectUnchanged(plan.hand.token, before, "a refused tampered tip moved money");
    }

    /// Someone with no money and no allowance tips a valid route: refused, and everyone else's
    /// allowance to Tip stays theirs.
    function pauperTips(uint256 handSeed, uint256 routeSeed, uint256 amount) external {
        Plan memory plan = _plan(handSeed, routeSeed, pauper, amount, true);
        ++tipsOfAPauper;
        uint256[] memory before = _balances(plan.hand.token);
        vm.prank(pauper);
        try tip.tip(plan.hand.id, plan.shakes, plan.give, plan.amount) {
            _breach("a tip without money or allowance went through");
        } catch {}
        _expectUnchanged(plan.hand.token, before, "a pauper's refused tip moved money");
    }

    /// The differential: a fresh Hand with reward R is tipped R along a route, then the raiser
    /// thanks the same route and Give. Every payee the tip moves a share to gets from the tip
    /// exactly what it gets from the thank; the tipper loses R less what the thank pays to the
    /// tipper itself, Tip and Core; the tip returns the `giveHash` Core keeps in `thanks`.
    function tipThenThank(uint256 routeSeed, uint256 tipperSeed, uint256 reward) external {
        reward = bound(reward, 1, 1e24);
        uint256 index = _raise(routeSeed, address(usd), routeSeed >> 8, 0, reward);
        Plan memory plan = _plan(index, routeSeed, _tipper(tipperSeed), reward, true);
        plan.amount = reward;
        _model(plan);
        bool nothingPaid =
            keccak256(plan.expectedError) == keccak256(abi.encodeWithSelector(AHandTip.NothingPaid.selector));
        if ((plan.expectedError.length != 0 && !nothingPaid) || plan.anyRevert) return; // a route Core would refuse

        uint256[] memory beforeTip = _balances(address(usd));
        (bool tipped, bytes32 giveHash) = _run(plan, false);
        uint256[] memory afterTip = _balances(address(usd));

        uint256[] memory pendingBefore = _pendings(address(usd));
        vm.prank(raiser);
        core.thank(plan.hand.id, plan.shakes, plan.give, bytes32(0));
        uint256[] memory afterThank = _balances(address(usd));
        uint256[] memory pendingAfter = _pendings(address(usd));
        _observe(address(usd), afterTip, afterThank);
        ++differentials;

        if (tipped && giveHash != thankOf(core, plan.hand.id).giveHash) _breach("tip's giveHash is not the thank's");

        uint256 keptByTipperTipCore;
        for (uint256 i; i < tracked.length; ++i) {
            address who = tracked[i];
            // what the thank gave `who`: paid now or left pending for it
            uint256 fromThank = who == address(core)
                ? pendingAfter[i] - pendingBefore[i]
                : afterThank[i] - afterTip[i] + pendingAfter[i] - pendingBefore[i];
            if (who == plan.tipper || who == address(tip) || who == address(core)) {
                keptByTipperTipCore += fromThank;
                continue;
            }
            uint256 fromTip = afterTip[i] - beforeTip[i];
            if (tipped && fromTip != fromThank) _breach("a payee got another amount from the tip than from the thank");
        }
        if (tipped) {
            uint256 tipperIndex = _indexOf(plan.tipper);
            if (beforeTip[tipperIndex] - afterTip[tipperIndex] != reward - keptByTipperTipCore) {
                _breach("the tipper lost another amount than the thank pays to others");
            }
        } else if (reward != keptByTipperTipCore) {
            _breach("a tip refused as paying nobody where the thank pays someone else");
        }
    }

    /// The raiser raises another Hand, in either token, with any minimum for the giver.
    function raise(uint256 seed, uint256 reward) external {
        _raise(
            seed,
            seed % 2 == 0 ? address(usd) : address(hook),
            seed >> 8,
            uint16(bound(seed >> 16, 0, BPS)),
            bound(reward, 0, 1e24)
        );
    }

    /// Time passes and an expired Hand is refunded: tips go on for refunded Hands.
    function refund(uint256 handSeed) external {
        HandInfo memory hand = handList[handSeed % handList.length];
        (, uint40 expiry,, uint40 closedAt,,,,,,) = core.hands(hand.id);
        if (closedAt != 0) return;
        if (block.timestamp < expiry) vm.warp(expiry);
        uint256[] memory before = _balances(hand.token);
        core.refund(hand.id);
        _observe(hand.token, before, _balances(hand.token));
    }

    /// Mallory arms the gremlin with another mode.
    function armGremlin(uint256 mode) external {
        gremlin.setMode(mode % 6);
    }

    /// Mallory's contract giver says yes or no from now on.
    function switchGiver(bool on) external {
        contractGiver.setOn(on);
    }

    /// Someone sends tokens straight to Tip: they stay there, and no tip ever touches them.
    function giftToTip(uint256 seed, uint256 amount) external {
        MockUSD token = seed % 2 == 0 ? usd : MockUSD(address(hook));
        address from = tippers[seed % 3];
        amount = bound(amount, 0, 1e18);
        uint256[] memory before = _balances(address(token));
        vm.prank(from);
        token.transfer(address(tip), amount);
        _observe(address(token), before, _balances(address(token)));
    }

    // ---------------------------------------------------------------- the model

    /// Builds a route of 0-4 Shakes and its Give for a drawn Hand, signed as it must be. With
    /// `valid`, every Shake that keeps a margin names a payee and the Give's claim meets the Hand's
    /// minimum, so Core accepts it.
    function _plan(
        uint256 handSeed,
        uint256 seed,
        address tipper,
        uint256 amount,
        bool valid
    ) internal returns (Plan memory plan) {
        plan.hand = handList[handSeed % handList.length];
        plan.tipper = tipper;
        plan.amount = bound(amount, 0, 1e24);
        uint256 n = seed % 5;
        plan.shakes = new SignedShake[](n);
        plan.keyOf = new uint256[](n + 1);
        uint256 id = plan.hand.id;
        uint16 claim = BPS;
        uint256 key = plan.hand.rootKey;
        bytes32 routeHash;
        uint16 room = BPS - plan.hand.minClaim; // what the shakers may keep and still leave the minimum
        for (uint256 i; i < n; ++i) {
            uint256 r = uint256(keccak256(abi.encode(seed, i)));
            uint16 margin = r % 3 == 0 ? 0 : uint16((r >> 8) % (uint256(valid ? room : claim) + 1));
            if (valid) room -= margin;
            address payee = _payee(r >> 32);
            if (valid && margin != 0 && payee == address(0)) payee = strangers[i % 3];
            Shake memory shake = Shake(vm.addr(keys[(r >> 64) % KEYS]), payee, claim, claim - margin, bytes32(r));
            bytes32 shakeHash = shakeStructHash(core, id, shake);
            plan.shakes[i] = SignedShake(shake, _sign(keys[key], digestOf(address(core), shakeHash)));
            plan.keyOf[i] = key;
            routeHash = keccak256(abi.encode(routeHash, shakeHash));
            claim -= margin;
            key = (r >> 64) % KEYS;
        }
        plan.keyOf[n] = key;
        uint256 g = uint256(keccak256(abi.encode(seed, "give")));
        plan.giverKind = uint8(g % 3);
        address payeeOfGive = _payee(g >> 8);
        if (payeeOfGive == address(0)) payeeOfGive = strangers[g % 3];
        address signer = plan.giverKind == 2 ? address(contractGiver) : vm.addr(giverKeys[plan.giverKind]);
        Give memory give = Give(signer, payeeOfGive, claim, routeHash, bytes32(g));
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        uint256 giverKey = giverKeys[plan.giverKind == 2 ? 1 : plan.giverKind];
        plan.give = SignedGive(give, _sign(keys[key], digest), _sign(giverKey, digest));
    }

    /// What must happen: Core's checks as `checkGive` makes them, then Tip's split of the amount
    /// as `thank` splits a reward, the shares for the tipper, Tip and Core staying where they are.
    function _model(Plan memory plan) internal view {
        plan.expectedError = "";
        plan.anyRevert = false;
        plan.shares = 0;
        plan.paid = 0;
        for (uint256 i; i < plan.shakes.length; ++i) {
            Shake memory shake = plan.shakes[i].shake;
            if (shake.payee == address(0) && shake.nextClaimBps != shake.claimBps) {
                plan.expectedError = abi.encodeWithSelector(AHandCore.AnonymousMargin.selector, i);
                return;
            }
        }
        if (plan.give.give.claimBps < plan.hand.minClaim) {
            plan.expectedError = abi.encodeWithSelector(AHandCore.BelowMinClaim.selector);
            return;
        }
        if (plan.giverKind == 2 && !contractGiver.on()) {
            plan.expectedError = abi.encodeWithSelector(AHandCore.InvalidGiverSig.selector);
            return;
        }
        for (uint256 i; i < plan.shakes.length; ++i) {
            Shake memory shake = plan.shakes[i].shake;
            uint256 share = Math.mulDiv(plan.amount, shake.claimBps - shake.nextClaimBps, BPS);
            plan.shares += share;
            if (_moves(plan.tipper, shake.payee)) {
                plan.paid += share;
                if (share != 0) _payeeMayObject(plan, shake.payee);
            }
        }
        plan.rest = plan.amount - plan.shares;
        plan.payGiver = plan.rest != 0 && _moves(plan.tipper, plan.give.give.payee);
        if (plan.payGiver) {
            plan.paid += plan.rest;
            _payeeMayObject(plan, plan.give.give.payee);
        }
        if (plan.paid == 0) {
            plan.expectedError = abi.encodeWithSelector(AHandTip.NothingPaid.selector);
            plan.anyRevert = false;
        }
    }

    /// The gremlin, paid in the HookToken, refuses or passes a unit on: the whole tip is refused.
    function _payeeMayObject(Plan memory plan, address payee) internal view {
        if (payee != address(gremlin) || plan.hand.token != address(hook)) return;
        uint256 mode = gremlin.mode();
        if (mode == 2) plan.anyRevert = true;
        if (mode == 3 && plan.expectedError.length == 0) {
            plan.expectedError = abi.encodeWithSelector(AHandTip.InexactTransfer.selector);
        }
    }

    /// Runs the plan's tip and checks it against the model: who lost and got what, the logs, the
    /// return, Core and the Hand untouched. A tip that went through moves the books by the model.
    function _run(Plan memory plan, bool countIt) internal returns (bool tipped, bytes32 giveHash) {
        _model(plan);
        address token = plan.hand.token;
        uint256[] memory before = _balances(token);
        bytes memory handBefore = abi.encode(handOf(core, plan.hand.id));
        uint256 sneakedBefore = gremlin.sneaked();
        uint256 allowanceBefore = MockUSD(token).allowance(plan.tipper, address(tip));
        uint256 tipperBefore = MockUSD(token).balanceOf(plan.tipper);

        vm.recordLogs();
        vm.prank(plan.tipper);
        try tip.tip(plan.hand.id, plan.shakes, plan.give, plan.amount) returns (bytes32 hash) {
            tipped = true;
            giveHash = hash;
        } catch (bytes memory reason) {
            vm.getRecordedLogs();
            bool expected = plan.anyRevert
                || (plan.expectedError.length != 0 && keccak256(reason) == keccak256(plan.expectedError));
            if (!expected) {
                _breach(string.concat("a tip was refused against the model: ", vm.toString(reason)));
            }
            _expectUnchanged(token, before, "a refused tip moved money");
            if (countIt) {
                if (plan.anyRevert || bytes4(reason) == AHandTip.InexactTransfer.selector) ++tipsRefusedByPayee;
                else if (bytes4(reason) == AHandTip.NothingPaid.selector) ++tipsNothingPaid;
                else ++tipsRefusedByCore;
            }
            return (false, bytes32(0));
        }
        Vm.Log[] memory logs = vm.getRecordedLogs();
        if (plan.expectedError.length != 0 || plan.anyRevert) _breach("a tip went through that the model refuses");
        if (countIt) ++tipsPaid;

        // the money: the model's credits and the tipper's debit, nothing else for anyone
        uint256[] memory afterTip = _balances(token);
        for (uint256 i; i < tracked.length; ++i) {
            address who = tracked[i];
            uint256 credit = _creditOf(plan, who);
            uint256 expected = before[i] + credit - (who == plan.tipper ? plan.paid : 0);
            if (afterTip[i] != expected) _breach("a balance moved otherwise than the model says");
            book[token][who] = book[token][who] + credit - (who == plan.tipper ? plan.paid : 0);
        }
        if (tipperBefore - MockUSD(token).balanceOf(plan.tipper) != plan.paid) {
            _breach("the tipper lost another amount");
        }
        if (allowanceBefore - MockUSD(token).allowance(plan.tipper, address(tip)) != plan.paid) {
            _breach("the tipper's allowance fell by another amount");
        }
        allowed[token][plan.tipper] -= plan.paid;
        modelPaid[token] += plan.paid;
        for (uint256 i; i < tracked.length; ++i) {
            if (tracked[i] == plan.tipper) tipOut[token] += before[i] - afterTip[i];
            else tipIn[token] += afterTip[i] - before[i];
        }
        if (gremlin.sneaked() != sneakedBefore) _breach("a call inside a tip went through");
        if (keccak256(abi.encode(handOf(core, plan.hand.id))) != keccak256(handBefore)) {
            _breach("a tip changed the Hand");
        }
        if (giveHash != giveStructHash(core, plan.hand.id, plan.give.give)) _breach("tip returned another hash");

        _checkLogs(plan, logs);
    }

    /// `Tipped` first, with what left the tipper; a `ShakerTipped` for each moved share of more
    /// than zero, in order; `GiverTipped` last if the giver is paid; each followed by its Transfer.
    function _checkLogs(Plan memory plan, Vm.Log[] memory logs) internal {
        uint256 cursor;
        while (cursor < logs.length && logs[cursor].emitter != address(tip)) ++cursor;
        if (cursor == logs.length || logs[cursor].topics[0] != AHandTip.Tipped.selector) {
            _breach("no Tipped first");
            return;
        }
        (uint256 amount, bytes32 routeHash) = abi.decode(logs[cursor].data, (uint256, bytes32));
        if (amount != plan.paid || routeHash != plan.give.give.routeHash) _breach("Tipped misstates the tip");
        if (logs[cursor].topics[1] != bytes32(plan.hand.id)) _breach("Tipped names another Hand");
        if (logs[cursor].topics[2] != bytes32(uint256(uint160(plan.tipper)))) _breach("Tipped names another tipper");
        if (logs[cursor].topics[3] != bytes32(uint256(uint160(plan.hand.token)))) {
            _breach("Tipped names another token");
        }
        logged[plan.hand.token] += amount;
        ++cursor;
        for (uint256 i; i < plan.shakes.length; ++i) {
            Shake memory shake = plan.shakes[i].shake;
            uint256 share = Math.mulDiv(plan.amount, shake.claimBps - shake.nextClaimBps, BPS);
            if (share == 0 || !_moves(plan.tipper, shake.payee)) continue;
            if (
                cursor >= logs.length || logs[cursor].emitter != address(tip)
                    || logs[cursor].topics[0] != AHandTip.ShakerTipped.selector
            ) {
                _breach("a ShakerTipped is missing");
                return;
            }
            if (
                logs[cursor].topics[1] != bytes32(plan.hand.id)
                    || logs[cursor].topics[2] != bytes32(uint256(uint160(shake.payee)))
                    || logs[cursor].topics[3] != bytes32(uint256(uint160(plan.tipper)))
                    || keccak256(logs[cursor].data) != keccak256(abi.encode(i, share))
            ) {
                _breach("a ShakerTipped misstates its share");
            }
            _expectTransfer(logs, ++cursor, plan.tipper, shake.payee, share);
            while (cursor < logs.length && logs[cursor].emitter != address(tip)) ++cursor;
        }
        if (plan.payGiver) {
            if (cursor == logs.length || logs[cursor].topics[0] != AHandTip.GiverTipped.selector) {
                _breach("GiverTipped is missing");
                return;
            }
            Give memory give = plan.give.give;
            if (
                logs[cursor].topics[1] != bytes32(plan.hand.id)
                    || logs[cursor].topics[2] != bytes32(uint256(uint160(give.signer)))
                    || logs[cursor].topics[3] != bytes32(uint256(uint160(plan.tipper)))
                    || keccak256(logs[cursor].data)
                        != keccak256(abi.encode(give.payee, plan.rest, giveStructHash(core, plan.hand.id, give)))
            ) _breach("GiverTipped misstates the giver's share");
            _expectTransfer(logs, cursor + 1, plan.tipper, give.payee, plan.rest);
            ++cursor;
            while (cursor < logs.length && logs[cursor].emitter != address(tip)) ++cursor;
        }
        if (cursor != logs.length) _breach("Tip logged more than the model says");
    }

    function _expectTransfer(Vm.Log[] memory logs, uint256 cursor, address from, address to, uint256 amount) internal {
        if (
            cursor >= logs.length || logs[cursor].topics[0] != keccak256("Transfer(address,address,uint256)")
                || logs[cursor].topics[1] != bytes32(uint256(uint160(from)))
                || logs[cursor].topics[2] != bytes32(uint256(uint160(to)))
                || abi.decode(logs[cursor].data, (uint256)) != amount
        ) _breach("a logged share is not the transfer that follows it");
    }

    /// What the model credits `who` from the plan's tip.
    function _creditOf(Plan memory plan, address who) internal view returns (uint256 credit) {
        for (uint256 i; i < plan.shakes.length; ++i) {
            Shake memory shake = plan.shakes[i].shake;
            if (shake.payee == who && _moves(plan.tipper, who)) {
                credit += Math.mulDiv(plan.amount, shake.claimBps - shake.nextClaimBps, BPS);
            }
        }
        if (plan.payGiver && plan.give.give.payee == who) credit += plan.rest;
    }

    /// Tip's own rule: a share is moved unless its payee is the tipper, Tip or Core.
    function _moves(address tipper, address payee) internal view returns (bool) {
        return payee != tipper && payee != address(tip) && payee != address(core);
    }

    // ---------------------------------------------------------------- helpers

    /// The payee pool: three strangers, two tippers, mallory, the gremlin, Tip, Core, and nobody.
    function _payee(uint256 r) internal view returns (address) {
        uint256 i = r % POOL;
        if (i < 3) return strangers[i];
        if (i < 5) return tippers[i - 3];
        if (i == 5) return mallory;
        if (i == 6) return address(gremlin);
        if (i == 7) return address(tip);
        if (i == 8) return address(core);
        return address(0);
    }

    function _otherThan(address payee, uint256 r) internal view returns (address other) {
        for (uint256 k; k < POOL; ++k) {
            other = _payee(r % POOL + k);
            if (other != payee && other != address(0)) return other;
        }
    }

    function _tipper(uint256 seed) internal view returns (address) {
        uint256 i = seed % 7;
        if (i < 3) return tippers[i];
        if (i < 6) return strangers[i - 3];
        return mallory;
    }

    function _raise(
        uint256 seed,
        address token,
        uint256 rootKey,
        uint16 minClaim,
        uint256 reward
    ) internal returns (uint256) {
        uint256[] memory before = _balances(token);
        vm.prank(raiser);
        uint256 id = core.raise(
            token,
            reward,
            uint40(block.timestamp + 30 days),
            vm.addr(keys[rootKey % KEYS]),
            200,
            minClaim,
            bytes32(seed)
        );
        _observe(token, before, _balances(token));
        handList.push(HandInfo(id, token, rootKey % KEYS, minClaim));
        return handList.length - 1;
    }

    function _mint(MockUSD token, address to, uint256 amount) internal {
        token.mint(to, amount);
        book[address(token)][to] += amount;
        minted[address(token)] += amount;
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _balances(address token) internal view returns (uint256[] memory b) {
        b = new uint256[](tracked.length);
        for (uint256 i; i < tracked.length; ++i) {
            b[i] = MockUSD(token).balanceOf(tracked[i]);
        }
    }

    function _pendings(address token) internal view returns (uint256[] memory p) {
        p = new uint256[](tracked.length);
        for (uint256 i; i < tracked.length; ++i) {
            p[i] = core.pending(token, tracked[i]);
        }
    }

    /// An action that is not a tip moves the books by what it was seen to move.
    function _observe(address token, uint256[] memory before, uint256[] memory afterwards) internal {
        for (uint256 i; i < tracked.length; ++i) {
            book[token][tracked[i]] = book[token][tracked[i]] + afterwards[i] - before[i];
            // a gift, or a thank that names Tip as a payee: Core pays any payee it is given
            if (tracked[i] == address(tip)) sentToTipOutsideTips[token] += afterwards[i] - before[i];
        }
    }

    function _expectUnchanged(address token, uint256[] memory before, string memory what) internal {
        uint256[] memory afterwards = _balances(token);
        for (uint256 i; i < tracked.length; ++i) {
            if (afterwards[i] != before[i]) _breach(what);
        }
    }

    function _indexOf(address who) internal view returns (uint256) {
        for (uint256 i; i < tracked.length; ++i) {
            if (tracked[i] == who) return i;
        }
        revert("untracked");
    }

    function _breach(string memory what) internal {
        ++breaches;
        lastBreach = what;
        console.log("BREACH:", what);
    }

    function trackedCount() external view returns (uint256) {
        return tracked.length;
    }

    function handsListed() external view returns (uint256) {
        return handList.length;
    }
}

/// Invariants of AHandTip under honest and hostile actors; the handler's books are the ghost
/// state. Runs and depth are the repo's default profile, so the gate's cost stays low.
/// forge-config: default.invariant.fail-on-revert = true
contract TipInvariantTest is Test {
    TipHandler handler;

    function setUp() public {
        handler = new TipHandler();
        targetContract(address(handler));
        bytes4[] memory actions = new bytes4[](9);
        actions[0] = handler.tipRoute.selector;
        actions[1] = handler.tamper.selector;
        actions[2] = handler.pauperTips.selector;
        actions[3] = handler.tipThenThank.selector;
        actions[4] = handler.raise.selector;
        actions[5] = handler.refund.selector;
        actions[6] = handler.armGremlin.selector;
        actions[7] = handler.switchGiver.selector;
        actions[8] = handler.giftToTip.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: actions}));
    }

    function _tokens() internal view returns (address[2] memory) {
        return [address(handler.usd()), address(handler.hook())];
    }

    /// No call of the handler met a breach: every tip moved what the model says, logged it, left
    /// the Hand alone, returned the Give's hash; every tampered or penniless tip was refused with
    /// nothing moved; no call inside a tip went through; tip and thank paid each payee the same.
    function invariant_noBreach() public view {
        assertEq(handler.breaches(), 0, handler.lastBreach());
    }

    /// Every tracked address holds what its book says: tips moved it by the model alone.
    function invariant_booksAreBalances() public view {
        address[2] memory tokens = _tokens();
        for (uint256 t; t < 2; ++t) {
            for (uint256 i; i < handler.trackedCount(); ++i) {
                address who = handler.tracked(i);
                assertEq(MockUSD(tokens[t]).balanceOf(who), handler.book(tokens[t], who), "book");
            }
        }
    }

    /// Every unit minted is held by a tracked address: nothing created, nothing sent elsewhere.
    function invariant_everyUnitIsAccountedFor() public view {
        address[2] memory tokens = _tokens();
        for (uint256 t; t < 2; ++t) {
            uint256 sum;
            for (uint256 i; i < handler.trackedCount(); ++i) {
                sum += MockUSD(tokens[t]).balanceOf(handler.tracked(i));
            }
            assertEq(sum, MockUSD(tokens[t]).totalSupply(), "held");
            assertEq(sum, handler.minted(tokens[t]), "minted");
        }
    }

    /// What left tippers is what reached others, is what `Tipped` says, is what the model says.
    function invariant_tipsMoveWhatTheySay() public view {
        address[2] memory tokens = _tokens();
        for (uint256 t; t < 2; ++t) {
            assertEq(handler.tipOut(tokens[t]), handler.tipIn(tokens[t]), "out = in");
            assertEq(handler.tipOut(tokens[t]), handler.logged(tokens[t]), "out = logged");
            assertEq(handler.tipOut(tokens[t]), handler.modelPaid(tokens[t]), "out = model");
        }
    }

    /// Tip holds only what reached it outside a tip (a gift, a thank naming it); no tip changed it.
    function invariant_tipHoldsNothingOfItsOwn() public view {
        address[2] memory tokens = _tokens();
        address tip = address(handler.tip());
        for (uint256 t; t < 2; ++t) {
            assertEq(MockUSD(tokens[t]).balanceOf(tip), handler.sentToTipOutsideTips(tokens[t]), "tip holds");
        }
    }

    /// Tip lets nobody move anything of its own, and each owner's allowance to Tip fell only by
    /// what its own tips moved.
    function invariant_allowances() public view {
        address[2] memory tokens = _tokens();
        address tip = address(handler.tip());
        for (uint256 t; t < 2; ++t) {
            for (uint256 i; i < handler.trackedCount(); ++i) {
                address who = handler.tracked(i);
                assertEq(MockUSD(tokens[t]).allowance(tip, who), 0, "tip's allowance");
                assertEq(MockUSD(tokens[t]).allowance(who, tip), handler.allowed(tokens[t], who), "allowance to tip");
            }
        }
    }

    /// Tip keeps no state: its storage stays empty and its code the same.
    function invariant_tipKeepsNoState() public view {
        address tip = address(handler.tip());
        for (uint256 slot; slot < 4; ++slot) {
            assertEq(vm.load(tip, bytes32(slot)), bytes32(0), "slot");
        }
        assertEq(address(handler.tip().core()), address(handler.core()), "core");
    }

    function afterInvariant() public view {
        console.log("tips paid", handler.tipsPaid());
        console.log("refused by Core", handler.tipsRefusedByCore());
        console.log("refused NothingPaid", handler.tipsNothingPaid());
        console.log("refused by a payee or the token", handler.tipsRefusedByPayee());
        console.log("tampered", handler.tipsTampered());
        console.log("pauper", handler.tipsOfAPauper());
        console.log("tip vs thank", handler.differentials());
        console.log("hands", handler.handsListed());
    }
}
