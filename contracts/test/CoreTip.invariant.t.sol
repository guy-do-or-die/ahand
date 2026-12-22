// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {Test, Vm} from "forge-std/Test.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandTip} from "../src/AHandTip.sol";
import {shakeStructHash, giveStructHash, digestOf, handOf, thankOf, HandView, ThankView} from "./Helpers.sol";

/// Six decimals. One contract, three behaviours, switched while Hands are open:
/// `feeMode` 1 credits the receiver 1 % less, 2 debits the sender 10 % more;
/// `flag[a]` 1 makes any move toward `a` return false without moving, 2 reverts any move from or to `a`.
contract ShiftingToken {
    uint8 public constant decimals = 6;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(address => uint8) public flag;
    uint256 public totalSupply;
    uint8 public feeMode;

    function setFee(uint8 mode) external {
        feeMode = mode;
    }

    function setFlag(address a, uint8 f) external {
        flag[a] = f;
    }

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
        totalSupply += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        return _move(msg.sender, to, amount);
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        if (flag[to] == 1) return false;
        allowance[from][msg.sender] -= amount;
        return _move(from, to, amount);
    }

    function _move(address from, address to, uint256 amount) internal returns (bool) {
        if (flag[to] == 1) return false;
        require(flag[to] != 2 && flag[from] != 2, "BLOCKED");
        if (feeMode == 1) {
            uint256 fee = amount / 100;
            balanceOf[from] -= amount;
            balanceOf[to] += amount - fee;
            totalSupply -= fee;
        } else if (feeMode == 2) {
            uint256 fee = amount / 10;
            balanceOf[from] -= amount + fee;
            balanceOf[to] += amount;
            totalSupply -= fee;
        } else {
            balanceOf[from] -= amount;
            balanceOf[to] += amount;
        }
        return true;
    }
}

struct SignedRoute {
    SignedShake[] shakes;
    SignedGive give;
    address[] payees; // shakers in order, then the Give's payee
    uint256[] bps; // each one's part of the whole
}

struct Ghost {
    uint8 raiser;
    uint8 token;
    uint8 state; // 0 open, 1 thanked, 2 refunded
    uint16 gasK;
    uint16 minClaim;
    uint40 expiry;
    uint256 reward;
    uint256 rootPk;
    uint256 seed; // the thanked route
    bytes32 terms;
    uint256 out; // Paid + Pending logged for this Hand
}

/// The actions of the campaign below, each checked against the handler's own model of every Hand
/// (`Ghost`) and of what each tracked account holds and has pending.
contract CoreTipHandler is Test {
    uint256 public constant ACTORS = 5;
    uint256 public constant POOL = 9; // actors, three plain payees, Core
    uint256 public constant TRACKED = 10; // and Tip
    uint256 constant CORE_I = 8;
    uint256 constant TIP_I = 9;

    bytes32 constant PAID = keccak256("Paid(uint256,address,address,uint256)");
    bytes32 constant PENDING = keccak256("Pending(uint256,address,address,uint256)");
    bytes32 constant WITHDRAWN = keccak256("Withdrawn(address,address,uint256,address)");
    bytes32 constant TIPPED = keccak256("Tipped(uint256,address,address,uint256,bytes32)");
    bytes32 constant SHAKER_TIPPED = keccak256("ShakerTipped(uint256,address,address,uint256,uint256)");
    bytes32 constant GIVER_TIPPED = keccak256("GiverTipped(uint256,address,address,address,uint256,bytes32)");

    AHandCore public core;
    AHandTip public tip;
    ShiftingToken[3] public tokens; // 0 plain, 1 fees, 2 returns false / blocks
    uint256[ACTORS] pks;
    address[TRACKED] public tracked;
    mapping(address => uint256) idx1; // index + 1

    Ghost[] public ghosts; // ghosts[id - 1]
    uint256[3] public ghostOpen;
    uint256[3] public ghostPending;
    uint256 public ghostThanks;
    uint256 public ghostRefunds;

    string public breach;
    string where;
    uint256 public callsMade;

    modifier tagged(string memory name) {
        where = name;
        ++callsMade;
        _;
    }

    uint256 public breaches;
    mapping(bytes32 => uint256) public stat;

    /// What `_route` gets wrong on purpose, for calls that must be refused. 0: nothing. 1: one Shake
    /// signed by a key that is not the route's; 2: a Give for another route hash; 3: the raiser's
    /// minimum ignored; 4: the Give signed by a key that is not the last; 5: the giver's signature
    /// by another account; 6: a Give for one point less than the claim left. In each the rest is
    /// signed rightly, as the holder of the last key and the giver could sign it together.
    uint256 fault;

    // scratch of one action
    uint256[TRACKED] snapBal;
    uint256[TRACKED] snapPend;
    int256[TRACKED] dBal;
    int256[TRACKED] dPend;

    uint16[15] GAS_K = [0, 1, 10, 25, 30, 35, 40, 45, 50, 60, 80, 120, 200, 1000, 65535];

    constructor() {
        core = new AHandCore();
        tip = new AHandTip(core);
        for (uint256 t; t < 3; ++t) {
            tokens[t] = new ShiftingToken();
        }
        for (uint256 i; i < ACTORS; ++i) {
            pks[i] = uint256(keccak256(abi.encode("actor", i)));
            tracked[i] = vm.addr(pks[i]);
        }
        tracked[5] = makeAddr("payeeA");
        tracked[6] = makeAddr("payeeB");
        tracked[7] = makeAddr("payeeC");
        tracked[CORE_I] = address(core);
        tracked[TIP_I] = address(tip);
        for (uint256 i; i < TRACKED; ++i) {
            idx1[tracked[i]] = i + 1;
        }
        for (uint256 t; t < 3; ++t) {
            for (uint256 i; i < ACTORS; ++i) {
                vm.prank(tracked[i]);
                tokens[t].approve(address(core), type(uint256).max);
            }
        }
    }

    // ---------------------------------------------------------------- helpers

    function _breach(string memory what) internal {
        if (breaches == 0) breach = string.concat(where, ": ", what, " (call ", vm.toString(callsMade), ")");
        ++breaches;
    }

    function ghostOf(uint256 id) external view returns (Ghost memory) {
        return ghosts[id - 1];
    }

    function handsListed() external view returns (uint256) {
        return ghosts.length;
    }

    /// The fuzzer favours small numbers and edges; the handler reads many choices out of one
    /// seed's bits, so every seed is spread first.
    function _mix(uint256 x) internal pure returns (uint256) {
        return uint256(keccak256(abi.encode("mix", x)));
    }

    function _sig(uint256 pk, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _key(uint256 id, uint256 seed, uint256 i) internal pure returns (uint256) {
        return (uint256(keccak256(abi.encode("key", id, seed, i))) >> 8) + 1;
    }

    function _fee(uint256 t, uint256 amount) internal view returns (uint256) {
        uint8 mode = tokens[t].feeMode();
        if (mode == 1) return amount / 100;
        if (mode == 2) return amount / 10;
        return 0;
    }

    /// Whether the token lets `from` pay `amount` into Core exactly.
    function _inOk(uint256 t, address from, uint256 amount) internal view returns (bool) {
        return tokens[t].flag(from) != 2 && tokens[t].flag(address(core)) == 0 && _fee(t, amount) == 0;
    }

    /// Whether the token lets Core pay `amount` to `to` with an exact debit, gas aside.
    function _outOk(uint256 t, address to, uint256 amount) internal view returns (bool) {
        if (to == address(core)) return false;
        if (tokens[t].flag(to) != 0 || tokens[t].flag(address(core)) == 2) return false;
        if (tokens[t].feeMode() == 2 && amount / 10 != 0) return false;
        return true;
    }

    function _net(uint256 t, uint256 amount) internal view returns (uint256) {
        return tokens[t].feeMode() == 1 ? amount - amount / 100 : amount;
    }

    function _begin(uint256 t) internal {
        for (uint256 i; i < TRACKED; ++i) {
            snapBal[i] = tokens[t].balanceOf(tracked[i]);
            snapPend[i] = core.pending(address(tokens[t]), tracked[i]);
            dBal[i] = 0;
            dPend[i] = 0;
        }
        vm.recordLogs();
    }

    /// Reads Core's money events of the action just made and holds them against the token:
    /// every Paid and Pending belongs to `closing` (0: none may appear), in the order and with
    /// the payees and amounts of `expPayee`/`expAmt`; every tracked balance and pending sum moved
    /// by exactly what the events say and nothing else.
    function _settle(
        uint256 t,
        uint256 closing,
        bool withdrawing,
        address[] memory expPayee,
        uint256[] memory expAmt
    ) internal {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 k;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(core)) continue;
            bytes32 sig = logs[i].topics[0];
            if (sig == PAID || sig == PENDING) {
                uint256 amount = abi.decode(logs[i].data, (uint256));
                address payee = address(uint160(uint256(logs[i].topics[3])));
                if (closing == 0 || uint256(logs[i].topics[1]) != closing) {
                    _breach("a payout outside the closing of its Hand");
                    continue;
                }
                if (address(uint160(uint256(logs[i].topics[2]))) != address(tokens[t])) {
                    _breach("payout in another token");
                }
                if (k >= expPayee.length || expPayee[k] != payee || expAmt[k] != amount) {
                    _breach("payout not as the route says");
                }
                ++k;
                _onPayout(t, closing, sig == PAID, payee, amount);
            } else if (sig == WITHDRAWN) {
                if (!withdrawing) _breach("Withdrawn outside a withdraw");
                (uint256 amount, address to) = abi.decode(logs[i].data, (uint256, address));
                _onWithdrawn(t, address(uint160(uint256(logs[i].topics[2]))), to, amount);
            }
        }
        if (k != expPayee.length) _breach("fewer payouts than the route says");
        for (uint256 i; i < TRACKED; ++i) {
            if (int256(tokens[t].balanceOf(tracked[i])) != int256(snapBal[i]) + dBal[i]) {
                _breach("a balance moved otherwise than the events say");
            }
            if (int256(core.pending(address(tokens[t]), tracked[i])) != int256(snapPend[i]) + dPend[i]) {
                _breach("pending moved otherwise than the events say");
            }
        }
    }

    function _onPayout(uint256 t, uint256 closing, bool paid, address payee, uint256 amount) internal {
        uint256 pi = idx1[payee];
        if (pi == 0) {
            _breach("payee outside the pool");
            return;
        }
        Ghost storage h = ghosts[closing - 1];
        h.out += amount;
        if (paid) {
            if (!_outOk(t, payee, amount)) _breach("Paid though the token refuses");
            if (h.gasK == 0) _breach("Paid with no gas");
            dBal[CORE_I] -= int256(amount);
            dBal[pi - 1] += int256(_net(t, amount));
            ++stat["paid"];
        } else {
            if (h.gasK >= 200 && _outOk(t, payee, amount)) _breach("Pending though the token pays and gas is ample");
            if (h.gasK == 0) ++stat["pendingGas0"];
            dPend[pi - 1] += int256(amount);
            ghostPending[t] += amount;
            ++stat["pending"];
        }
    }

    function _onWithdrawn(uint256 t, address payee, address to, uint256 amount) internal {
        uint256 pi = idx1[payee];
        uint256 ti = idx1[to];
        if (pi == 0 || ti == 0) {
            _breach("withdraw outside the pool");
            return;
        }
        dPend[pi - 1] -= int256(amount);
        ghostPending[t] -= amount;
        dBal[CORE_I] -= int256(amount);
        dBal[ti - 1] += int256(_net(t, amount));
    }

    function _none() internal pure returns (address[] memory a, uint256[] memory b) {
        a = new address[](0);
        b = new uint256[](0);
    }

    function _shakeAt(
        uint256 id,
        uint256 seed,
        uint256 i,
        uint256 claim,
        uint256 minClaim
    ) internal view returns (Shake memory s) {
        uint256 rnd = uint256(keccak256(abi.encode(seed, i)));
        uint256 room = claim - minClaim;
        uint256 drop = (rnd & 3) == 0 ? 0 : (rnd >> 8) % (room + 1);
        if (((rnd >> 2) & 7) == 1) drop = room;
        s.payee = tracked[(rnd >> 40) % POOL];
        if (drop == 0 && ((rnd >> 5) & 3) == 0) s.payee = address(0);
        s.nextKey = vm.addr(_key(id, seed, i));
        s.claimBps = uint16(claim);
        s.nextClaimBps = uint16(claim - drop);
        s.dataHash = bytes32(rnd);
    }

    /// A route of 0 to 5 Shakes and its Give for Hand `id`, all rightly signed, from `seed` alone.
    function _route(uint256 id, uint256 seed) internal view returns (SignedRoute memory r) {
        uint256 hops = seed % 6;
        r.shakes = new SignedShake[](hops);
        r.payees = new address[](hops + 1);
        r.bps = new uint256[](hops + 1);
        uint256 keyPk = ghosts[id - 1].rootPk;
        uint256 claim = 10_000;
        bytes32 routeHash;
        for (uint256 i; i < hops; ++i) {
            Shake memory s = _shakeAt(id, seed, i, claim, fault == 3 ? 0 : ghosts[id - 1].minClaim);
            bytes32 sh = shakeStructHash(core, id, s);
            if (fault == 1 && i == (seed >> 64) % hops) keyPk = _key(id, seed, 4242);
            r.shakes[i] = SignedShake(s, _sig(keyPk, digestOf(address(core), sh)));
            r.payees[i] = s.payee;
            r.bps[i] = claim - s.nextClaimBps;
            routeHash = keccak256(abi.encode(routeHash, sh));
            keyPk = _key(id, seed, i);
            claim = s.nextClaimBps;
        }
        r.give = _giveAt(id, seed, keyPk, claim, routeHash, ghosts[id - 1].raiser);
        r.payees[hops] = r.give.give.payee;
        r.bps[hops] = claim;
    }

    function _giveAt(
        uint256 id,
        uint256 seed,
        uint256 keyPk,
        uint256 claim,
        bytes32 routeHash,
        uint256 raiser
    ) internal view returns (SignedGive memory sg) {
        uint256 rnd = uint256(keccak256(abi.encode(seed, "give")));
        uint256 giver = (raiser + 1 + rnd % (ACTORS - 1)) % ACTORS;
        if (fault == 2) routeHash = keccak256(abi.encode(routeHash, rnd));
        if (fault == 6) claim = claim == 0 ? 1 : claim - 1;
        Give memory gv = Give(tracked[giver], tracked[(rnd >> 16) % POOL], uint16(claim), routeHash, bytes32(rnd));
        bytes32 d = digestOf(address(core), giveStructHash(core, id, gv));
        if (fault == 4) keyPk = _key(id, seed, 4243);
        // another actor than the giver, and never the raiser's own key in the giver's place by chance
        sg = SignedGive(
            gv, _sig(keyPk, d), _sig(pks[fault == 5 ? (giver + 1 + rnd % (ACTORS - 1)) % ACTORS : giver], d)
        );
    }

    /// What a thank of `reward` along `r` must pay, zero amounts left out, in Core's order.
    function _expected(
        SignedRoute memory r,
        uint256 reward
    ) internal pure returns (address[] memory payee, uint256[] memory amt) {
        uint256 n = r.payees.length;
        address[] memory p = new address[](n);
        uint256[] memory a = new uint256[](n);
        uint256 k;
        uint256 rest = reward;
        for (uint256 i; i + 1 < n; ++i) {
            uint256 m = reward * r.bps[i] / 10_000;
            rest -= m;
            if (m == 0) continue;
            p[k] = r.payees[i];
            a[k++] = m;
        }
        if (rest != 0) {
            p[k] = r.payees[n - 1];
            a[k++] = rest;
        }
        payee = new address[](k);
        amt = new uint256[](k);
        for (uint256 i; i < k; ++i) {
            payee[i] = p[i];
            amt[i] = a[i];
        }
    }

    /// The first Hand from `seed` on in state `state`, expired or not as asked (2: either).
    function _pick(uint256 seed, uint8 state, uint8 expired) internal view returns (uint256 id) {
        uint256 n = ghosts.length;
        if (n == 0) return 0;
        uint256 start = seed % n;
        for (uint256 j; j < n; ++j) {
            uint256 i = (start + j) % n;
            Ghost storage h = ghosts[i];
            bool isOpen = h.state == 0;
            if ((state == 0) != isOpen) continue;
            if (expired != 2 && (block.timestamp >= h.expiry) != (expired == 1)) continue;
            return i + 1;
        }
    }

    function _pattern(Vm.Log[] memory logs) internal view returns (bytes32 pattern) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(core)) continue;
            bytes32 sig = logs[i].topics[0];
            if (sig != PAID && sig != PENDING) continue;
            pattern = keccak256(
                abi.encode(
                    pattern, sig, address(uint160(uint256(logs[i].topics[3]))), abi.decode(logs[i].data, (uint256))
                )
            );
        }
    }

    /// The same call made twice and undone twice: with all the gas, measuring it, then with a part
    /// of that. A call that goes through on less gas must pay and leave pending exactly as the full one.
    function _starve(address caller, bytes memory data, uint256 t, uint256 gasSeed) internal {
        uint256 snap = vm.snapshotState();
        vm.cool(address(core));
        vm.cool(address(tokens[t]));
        vm.recordLogs();
        vm.prank(caller);
        uint256 g0 = gasleft();
        (bool okFull,) = address(core).call(data);
        uint256 used = g0 - gasleft();
        bytes32 full = _pattern(vm.getRecordedLogs());
        vm.revertToStateAndDelete(snap);
        if (!okFull) return;

        snap = vm.snapshotState();
        vm.cool(address(core));
        vm.cool(address(tokens[t]));
        vm.recordLogs();
        vm.prank(caller);
        (bool ok,) = address(core).call{gas: used * (40 + gasSeed % 70) / 100}(data);
        bytes32 starved = _pattern(vm.getRecordedLogs());
        vm.revertToStateAndDelete(snap);
        if (ok) {
            ++stat["starvedWentThrough"];
            if (starved != full) _breach("less gas changed who is paid and who waits");
        } else {
            ++stat["starvedReverted"];
        }
    }

    // ---------------------------------------------------------------- honest actions

    function raise(
        uint256 who,
        uint256 tok,
        uint256 reward,
        uint256 ahead,
        uint256 seed,
        bytes32 data
    ) external tagged("raise") {
        who = _mix(who);
        tok = _mix(tok);
        seed = _mix(seed);
        Ghost memory n;
        n.raiser = uint8(who % ACTORS);
        n.token = uint8(tok % 3);
        if (seed % 8 == 0) n.reward = 0;
        else if (seed % 8 == 1) n.reward = bound(reward, 1, 99);
        else n.reward = bound(reward, 1, 1e9);
        n.expiry = uint40(block.timestamp + bound(ahead, 1, 180 days));
        n.gasK = GAS_K[(seed >> 8) % 15];
        n.minClaim = (seed >> 16) % 3 == 0 ? 0 : uint16((seed >> 24) % 10_001);
        n.rootPk = _key(ghosts.length + 1, seed, 777);
        _raise(n, data);
    }

    function _raise(Ghost memory n, bytes32 data) internal {
        uint256 t = n.token;
        address raiser = tracked[n.raiser];
        bool predicted = n.reward == 0 || _inOk(t, raiser, n.reward);
        n.terms = keccak256(abi.encode(raiser, tokens[t], vm.addr(n.rootPk), n.gasK, n.minClaim, data, block.timestamp));

        tokens[t].mint(raiser, n.reward);
        _begin(t);
        vm.prank(raiser);
        try core.raise(address(tokens[t]), n.reward, n.expiry, vm.addr(n.rootPk), n.gasK, n.minClaim, data) returns (
            uint256 id
        ) {
            if (!predicted) _breach("raise went through an inexact token");
            if (id != ghosts.length + 1) _breach("hand number");
            dBal[n.raiser] -= int256(n.reward);
            dBal[CORE_I] += int256(n.reward);
            ghostOpen[t] += n.reward;
            ghosts.push(n);
            ++stat["raise"];
        } catch {
            if (predicted) _breach("an honest raise was refused");
            vm.getRecordedLogs(); // logs of a reverted call are recorded all the same: dropped
            ++stat["raiseRefused"];
        }
        (address[] memory p, uint256[] memory m) = _none();
        _settle(t, 0, false, p, m);
    }

    function fund(uint256 seed, uint256 amount) external tagged("fund") {
        seed = _mix(seed);
        uint256 id = _pick(seed, 0, seed % 5 == 0 ? 2 : 0);
        if (id == 0) return;
        Ghost storage h = ghosts[id - 1];
        uint256 t = h.token;
        amount = seed % 7 == 0 ? 0 : bound(amount, 1, 1e8);
        bool predicted = block.timestamp < h.expiry && (amount == 0 || _inOk(t, tracked[h.raiser], amount));
        tokens[t].mint(tracked[h.raiser], amount);
        _begin(t);
        vm.prank(tracked[h.raiser]);
        try core.fund(id, amount) {
            if (!predicted) _breach("fund went through though it must not");
            dBal[h.raiser] -= int256(amount);
            dBal[CORE_I] += int256(amount);
            h.reward += amount;
            ghostOpen[t] += amount;
            ++stat["fund"];
        } catch {
            if (predicted) _breach("an honest fund was refused");
            vm.getRecordedLogs(); // logs of a reverted call are recorded all the same: dropped
        }
        (address[] memory p, uint256[] memory m) = _none();
        _settle(t, 0, false, p, m);
    }

    function extend(uint256 seed, uint256 by) external tagged("extend") {
        seed = _mix(seed);
        uint256 id = _pick(seed, 0, 0);
        if (id == 0) return;
        Ghost storage h = ghosts[id - 1];
        uint40 next = uint40(h.expiry + bound(by, 1, 90 days));
        bool predicted = next <= block.timestamp + 180 days;
        vm.prank(tracked[h.raiser]);
        try core.extend(id, next) {
            if (!predicted) _breach("extended past 180 days");
            h.expiry = next;
            ++stat["extend"];
        } catch {
            if (predicted) _breach("an honest extend was refused");
        }
    }

    function warp(uint256 by) external {
        vm.warp(block.timestamp + (_mix(by) % 3 == 0 ? bound(by, 1, 1 hours) : bound(by, 1, 40 days)));
    }

    function thank(uint256 seed, uint256 routeSeed, bytes32 stated, uint256 gasSeed) external tagged("thank") {
        seed = _mix(seed);
        routeSeed = _mix(routeSeed);
        gasSeed = _mix(gasSeed);
        uint256 id = _pick(seed, 0, 0);
        if (id == 0) return;
        Ghost storage h = ghosts[id - 1];
        uint256 t = h.token;
        SignedRoute memory r = _route(id, routeSeed);
        (address[] memory p, uint256[] memory m) = _expected(r, h.reward);
        bytes memory data = abi.encodeCall(core.thank, (id, r.shakes, r.give, stated));

        if (gasSeed % 3 == 0) _starve(tracked[h.raiser], data, t, gasSeed >> 8);

        _begin(t);
        vm.prank(tracked[h.raiser]);
        (bool ok,) = address(core).call(data);
        if (!ok) {
            _breach("an honest thank was refused");
            return;
        }
        h.state = 1;
        h.seed = routeSeed;
        ghostOpen[t] -= h.reward;
        ++ghostThanks;
        ++stat["thank"];
        stat["hops"] += r.shakes.length;
        _settle(t, id, false, p, m);
        if (h.out != h.reward) _breach("a thank gave out another sum than the reward");
        ThankView memory tv = thankOf(core, id);
        if (tv.giver != r.give.give.signer || tv.shakesCount != r.shakes.length || tv.claimBps != r.give.give.claimBps)
        {
            _breach("thanks keeps another Give");
        }
    }

    function refund(uint256 seed, uint256 who, uint256 gasSeed) external tagged("refund") {
        seed = _mix(seed);
        who = _mix(who);
        gasSeed = _mix(gasSeed);
        uint256 id = _pick(seed, 0, 1);
        if (id == 0) {
            id = _pick(seed, 0, 2);
            if (id == 0 || seed % 2 == 0) return;
            vm.warp(ghosts[id - 1].expiry + (seed >> 8) % 3);
        }
        Ghost storage h = ghosts[id - 1];
        uint256 t = h.token;
        address caller = tracked[who % 8];
        address[] memory p = new address[](h.reward == 0 ? 0 : 1);
        uint256[] memory m = new uint256[](p.length);
        if (h.reward != 0) {
            p[0] = tracked[h.raiser];
            m[0] = h.reward;
        }
        bytes memory data = abi.encodeCall(core.refund, (id));

        if (gasSeed % 2 == 0) _starve(caller, data, t, gasSeed >> 8);

        _begin(t);
        vm.prank(caller);
        (bool ok,) = address(core).call(data);
        if (!ok) {
            _breach("a due refund was refused");
            return;
        }
        h.state = 2;
        ghostOpen[t] -= h.reward;
        ++ghostRefunds;
        ++stat["refund"];
        _settle(t, id, false, p, m);
        if (h.out != h.reward) _breach("a refund gave out another sum than the reward");
    }

    /// 0: the payee takes all; 1: the payee sends a part anywhere; 2: a stranger delivers a part
    /// to the payee; 3: a stranger tries to send it elsewhere.
    function withdraw(
        uint256 tok,
        uint256 payeeSeed,
        uint256 toSeed,
        uint256 amount,
        uint256 mode
    ) external tagged("withdraw") {
        tok = _mix(tok);
        payeeSeed = _mix(payeeSeed);
        toSeed = _mix(toSeed);
        mode = _mix(mode);
        uint256 t = tok % 3;
        // mostly a token in which something waits
        if (tok % 7 != 0) {
            for (uint256 j; j < 3 && ghostPending[t] == 0; ++j) {
                t = (t + 1) % 3;
            }
        }
        payeeSeed %= 8;
        uint256 pi = payeeSeed;
        for (uint256 j; j < 8; ++j) {
            uint256 c = (payeeSeed + j) % 8;
            if (core.pending(address(tokens[t]), tracked[c]) != 0) {
                pi = c;
                break;
            }
        }
        address payee = tracked[pi];
        uint256 waits = core.pending(address(tokens[t]), payee);
        mode %= 4;
        address caller = payee;
        address to = payee;
        if (mode == 0) amount = type(uint256).max;
        else amount = (_mix(amount) % 5 == 0) ? amount % 3 : bound(amount, 1, waits + waits / 4 + 1);
        if (mode == 1) to = tracked[toSeed % 8];
        if (mode >= 2) caller = tracked[(pi + 1 + toSeed % 7) % 8];
        if (mode == 3) to = tracked[(pi + 1 + (toSeed >> 8) % 7) % 8];

        uint256 take = amount > waits ? waits : amount;
        bool predicted = mode != 3 && waits != 0 && amount != 0 && _outOk(t, to, take);

        _begin(t);
        vm.prank(caller);
        try core.withdraw(address(tokens[t]), payee, to, amount) {
            if (mode == 3) _breach("a stranger moved pending money elsewhere");
            else if (!predicted) _breach("withdraw went through though it must not");
            ++stat[
                mode == 0
                    ? bytes32("withdrawAll")
                    : mode == 1 ? bytes32("withdrawElsewhere") : bytes32("withdrawDelivered")
            ];
            if (take < waits) ++stat["withdrawPartial"];
        } catch {
            if (predicted) _breach("a due withdraw was refused");
            vm.getRecordedLogs(); // logs of a reverted call are recorded all the same: dropped
            ++stat["withdrawRefused"];
        }
        (address[] memory p, uint256[] memory m) = _none();
        _settle(t, 0, true, p, m);
        if (predicted && core.pending(address(tokens[t]), payee) != waits - take) _breach("withdraw took another sum");
    }

    function setFlag(uint256 who, uint256 f) external {
        who = _mix(who);
        f = _mix(f);
        // Core itself is flagged rarely
        uint256 i = who % 40 == 0 ? CORE_I : who % 8;
        tokens[2].setFlag(tracked[i], uint8(f % 4 < 2 ? 0 : f % 4 - 1));
    }

    function setFee(uint256 mode) external {
        mode = _mix(mode);
        tokens[1].setFee(uint8(mode % 4 < 2 ? 0 : mode % 4 - 1));
    }

    // ---------------------------------------------------------------- tips

    struct TipPlan {
        uint256 paid;
        bool ok;
        uint256[] moved; // per route position, 0 when not moved
    }

    function _plan(
        SignedRoute memory r,
        uint256 t,
        address tipper,
        uint256 amount
    ) internal view returns (TipPlan memory plan) {
        uint256 n = r.payees.length;
        plan.moved = new uint256[](n);
        plan.ok = tokens[t].flag(tipper) != 2;
        uint256 margins;
        for (uint256 i; i < n; ++i) {
            uint256 part = i + 1 < n ? amount * r.bps[i] / 10_000 : amount - margins;
            margins += part;
            address payee = r.payees[i];
            if (part == 0 || payee == tipper || payee == address(tip) || payee == address(core)) continue;
            plan.moved[i] = part;
            plan.paid += part;
            if (tokens[t].flag(payee) != 0 || _fee(t, part) != 0) plan.ok = false;
        }
        if (plan.paid == 0) plan.ok = false;
    }

    function tipRoute(uint256 handSeed, uint256 routeSeed, uint256 who, uint256 amount) external tagged("tipRoute") {
        handSeed = _mix(handSeed);
        routeSeed = _mix(routeSeed);
        who = _mix(who);
        if (ghosts.length == 0) return;
        uint256 id = handSeed % ghosts.length + 1;
        Ghost storage h = ghosts[id - 1];
        uint256 t = h.token;
        if (h.state == 1 && routeSeed % 2 == 0) routeSeed = h.seed;
        SignedRoute memory r = _route(id, routeSeed);
        address tipper = tracked[who % ACTORS];
        amount = handSeed % 4 == 0 ? bound(amount, 1, 150) : bound(amount, 1, 1e8);
        TipPlan memory plan = _plan(r, t, tipper, amount);

        tokens[t].mint(tipper, amount);
        vm.prank(tipper);
        tokens[t].approve(address(tip), amount);
        bytes32 before =
            keccak256(abi.encode(handOf(core, id), thankOf(core, id), core.handsCount(), core.thanksCount()));

        _begin(t);
        vm.prank(tipper);
        try tip.tip(id, r.shakes, r.give, amount) returns (bytes32 giveHash) {
            if (!plan.ok) _breach("a tip went through though it must not");
            if (giveHash != core.checkGive(id, r.shakes, r.give)) _breach("tip returned another Give hash");
            if (tokens[t].allowance(tipper, address(tip)) != amount - plan.paid) {
                _breach("tip used another allowance than it paid");
            }
            dBal[who % ACTORS] -= int256(plan.paid);
            for (uint256 i; i < plan.moved.length; ++i) {
                if (plan.moved[i] != 0) dBal[idx1[r.payees[i]] - 1] += int256(plan.moved[i]);
            }
            ++stat["tip"];
            _tipLogs(plan.paid);
        } catch {
            if (plan.ok) _breach("an honest tip was refused");
            ++stat["tipRefused"];
            vm.getRecordedLogs();
        }
        vm.recordLogs();
        (address[] memory p, uint256[] memory m) = _none();
        _settle(t, 0, false, p, m);
        if (before != keccak256(abi.encode(handOf(core, id), thankOf(core, id), core.handsCount(), core.thanksCount())))
        {
            _breach("a tip changed Core");
        }
        vm.prank(tipper);
        tokens[t].approve(address(tip), 0);
    }

    /// Tip's own events of the tip just made: the payouts it logs add up to what it says it paid.
    function _tipLogs(uint256 paid) internal {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 said;
        uint256 sum;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(core)) _breach("Core logged during a tip");
            if (logs[i].emitter != address(tip)) continue;
            bytes32 sig = logs[i].topics[0];
            if (sig == TIPPED) {
                (said,) = abi.decode(logs[i].data, (uint256, bytes32));
            } else if (sig == SHAKER_TIPPED) {
                (, uint256 a) = abi.decode(logs[i].data, (uint256, uint256));
                sum += a;
            } else if (sig == GIVER_TIPPED) {
                (, uint256 a,) = abi.decode(logs[i].data, (address, uint256, bytes32));
                sum += a;
            }
        }
        if (said != paid || sum != paid) _breach("tip logged another sum than it moved");
    }

    // ---------------------------------------------------------------- what must be refused

    function hostile(uint256 seed, uint256 kind, uint256 routeSeed, uint256 amount) external tagged("hostile") {
        seed = _mix(seed);
        kind = _mix(kind);
        routeSeed = _mix(routeSeed);
        kind %= 12;
        bool went;
        string memory what;
        if (kind >= 10) {
            // a route or a Give that is wrong in one place and rightly signed in every other
            uint256 id = _pick(seed, 0, 0);
            if (id == 0) return;
            uint256 f = 1 + (seed >> 8) % 8;
            if (f > 6) f = 3; // the minimum needs a Hand that has one, so it is tried more often
            if (f == 1 && routeSeed % 6 == 0) return;
            fault = f;
            SignedRoute memory r = _route(id, routeSeed);
            fault = 0;
            if (f == 3 && r.give.give.claimBps >= ghosts[id - 1].minClaim) return;
            ++stat[f == 3 ? bytes32("faultMin") : bytes32("faultOther")];
            if (kind == 10) {
                vm.prank(tracked[ghosts[id - 1].raiser]);
                (went,) = address(core).call(abi.encodeCall(core.thank, (id, r.shakes, r.give, bytes32(0))));
            } else {
                // the same through Tip: it must not take the tipper's money for it
                address tipper = tracked[seed % ACTORS];
                ShiftingToken token = tokens[ghosts[id - 1].token];
                token.mint(tipper, 1e6);
                vm.prank(tipper);
                token.approve(address(tip), 1e6);
                vm.prank(tipper);
                (went,) = address(tip).call(abi.encodeCall(tip.tip, (id, r.shakes, r.give, bound(amount, 1, 1e6))));
                vm.prank(tipper);
                token.approve(address(tip), 0);
            }
            what = f == 1
                ? "a Shake by a wrong key passed"
                : f == 2
                    ? "a Give for another route passed"
                    : f == 3
                        ? "a Give below the raiser's minimum passed"
                        : f == 4
                            ? "a Give by a wrong last key passed"
                            : f == 5 ? "a Give without its giver passed" : "a Give for another claim passed";
        } else if (kind == 0) {
            uint256 id = _pick(seed, 0, 0);
            if (id == 0) return;
            SignedRoute memory r = _route(id, routeSeed);
            vm.prank(tracked[(ghosts[id - 1].raiser + 1 + seed % 7) % 8]);
            (went,) = address(core).call(abi.encodeCall(core.thank, (id, r.shakes, r.give, bytes32(0))));
            what = "a stranger thanked";
        } else if (kind == 1) {
            uint256 id = _pick(seed, 0, 0);
            if (id == 0) return;
            SignedRoute memory r = _route(id, routeSeed);
            uint256 twist = (seed >> 8) % 4;
            if (twist == 0) {
                r.give.give.payee = tracked[(idx1[r.give.give.payee] + seed % 7) % 8];
            } else if (twist == 1) {
                if (r.shakes.length == 0) return;
                uint256 position = (seed >> 16) % r.shakes.length;
                r.shakes[position].shake.payee = tracked[(idx1[r.shakes[position].shake.payee] + 1 + seed % 6) % 8];
            } else if (twist == 2) {
                if (r.shakes.length < 2) return;
                // one Shake dropped from the middle or the end
                SignedShake[] memory fewer = new SignedShake[](r.shakes.length - 1);
                uint256 drop = (seed >> 16) % r.shakes.length;
                for (uint256 i; i < fewer.length; ++i) {
                    fewer[i] = r.shakes[i < drop ? i : i + 1];
                }
                r.shakes = fewer;
            } else {
                if (r.shakes.length == 0 || r.shakes[0].shake.nextClaimBps == 0) return;
                r.shakes[0].shake.nextClaimBps -= 1;
            }
            vm.prank(tracked[ghosts[id - 1].raiser]);
            (went,) = address(core).call(abi.encodeCall(core.thank, (id, r.shakes, r.give, bytes32(0))));
            what = "a thank with an unsigned change went through";
        } else if (kind == 2) {
            uint256 id = _pick(seed, 0, 1);
            if (id == 0) return;
            SignedRoute memory r = _route(id, routeSeed);
            vm.prank(tracked[ghosts[id - 1].raiser]);
            (went,) = address(core).call(abi.encodeCall(core.thank, (id, r.shakes, r.give, bytes32(0))));
            what = "a thank after the expiry";
        } else if (kind == 3) {
            uint256 id = _pick(seed, 1, 2);
            if (id == 0) return;
            Ghost storage h = ghosts[id - 1];
            SignedRoute memory r = _route(id, h.state == 1 && seed % 2 == 0 ? h.seed : routeSeed);
            vm.prank(tracked[h.raiser]);
            (went,) = address(core).call(abi.encodeCall(core.thank, (id, r.shakes, r.give, bytes32(0))));
            what = "a closed Hand was thanked again";
        } else if (kind == 4) {
            uint256 id = seed % 2 == 0 ? _pick(seed, 1, 2) : _pick(seed, 0, 0);
            if (id == 0) return;
            vm.prank(tracked[seed % 8]);
            (went,) = address(core).call(abi.encodeCall(core.refund, (id)));
            what = "a refund of a closed or unexpired Hand";
        } else if (kind == 5) {
            uint256 id = _pick(seed, 0, 0);
            if (id == 0) return;
            Ghost storage h = ghosts[id - 1];
            tokens[h.token].mint(tracked[(h.raiser + 1) % ACTORS], 1e6);
            vm.prank(tracked[(h.raiser + 1) % ACTORS]);
            if (seed % 2 == 0) (went,) = address(core).call(abi.encodeCall(core.fund, (id, bound(amount, 0, 1e6))));
            else (went,) = address(core).call(abi.encodeCall(core.extend, (id, h.expiry + 1)));
            what = "a stranger funded or extended";
        } else if (kind == 6) {
            uint256 id = _pick(seed, 1, 2);
            if (id == 0) return;
            Ghost storage h = ghosts[id - 1];
            vm.prank(tracked[h.raiser]);
            if (seed % 2 == 0) (went,) = address(core).call(abi.encodeCall(core.fund, (id, bound(amount, 0, 1e6))));
            else (went,) = address(core).call(abi.encodeCall(core.extend, (id, uint40(block.timestamp + 1 days))));
            what = "a closed Hand was funded or extended";
        } else if (kind == 7) {
            vm.prank(tracked[seed % 8]);
            (went,) = address(core)
                .call(
                    abi.encodeCall(
                        core.transferOut, (address(tokens[seed % 3]), tracked[seed % 8], bound(amount, 0, 1e9))
                    )
                );
            what = "transferOut from outside";
        } else if (kind == 8) {
            // a route signed for another Hand
            uint256 id = _pick(seed, 0, 0);
            if (id == 0 || ghosts.length < 2) return;
            uint256 other = (id + seed % (ghosts.length - 1)) % ghosts.length + 1;
            if (other == id) return;
            SignedRoute memory r = _route(other, routeSeed);
            if (r.give.give.signer == tracked[ghosts[id - 1].raiser]) return;
            vm.prank(tracked[ghosts[id - 1].raiser]);
            (went,) = address(core).call(abi.encodeCall(core.thank, (id, r.shakes, r.give, bytes32(0))));
            what = "a route of another Hand was thanked";
        } else {
            // a tip without the allowance, or with a changed Give
            if (ghosts.length == 0) return;
            uint256 id = seed % ghosts.length + 1;
            SignedRoute memory r = _route(id, routeSeed);
            address tipper = tracked[seed % ACTORS];
            tokens[ghosts[id - 1].token].mint(tipper, 1e6);
            if (seed % 2 == 0) {
                r.give.give.payee = tracked[(idx1[r.give.give.payee] + seed % 7) % 8];
                vm.prank(tipper);
                tokens[ghosts[id - 1].token].approve(address(tip), 1e6);
            }
            uint256 tipperBefore = tokens[ghosts[id - 1].token].balanceOf(tipper);
            vm.prank(tipper);
            (went,) = address(tip).call(abi.encodeCall(tip.tip, (id, r.shakes, r.give, bound(amount, 1, 1e6))));
            // a tip that moves nothing from the tipper cannot go through either: NothingPaid
            if (tokens[ghosts[id - 1].token].balanceOf(tipper) != tipperBefore) went = true;
            vm.prank(tipper);
            tokens[ghosts[id - 1].token].approve(address(tip), 0);
            what = "a tip without allowance or with an unsigned payee";
        }
        ++stat["hostile"];
        if (went) _breach(what);
    }
}

/// Core and Tip together: five actors raise, fund, extend, thank along routes of up to five Shakes,
/// refund, withdraw and tip, over three tokens whose fees and refusals switch on while Hands are
/// open, with any payout gas from 0 to 65 535; hostile calls that must be refused are drawn in
/// among them. The handler holds every payout against a model of its own, and every check below
/// runs after every call. The gate runs it at the profile's 64 runs of depth 128; a long run, about
/// 1.6 million calls, from `contracts`:
///   FOUNDRY_INVARIANT_RUNS=2000 FOUNDRY_INVARIANT_DEPTH=800 forge test --match-contract CoreTipInvariantTest
contract CoreTipInvariantTest is Test {
    CoreTipHandler handler;
    AHandCore core;
    AHandTip tip;

    function setUp() public {
        vm.warp(1_780_000_000);
        handler = new CoreTipHandler();
        core = handler.core();
        tip = handler.tip();
        targetContract(address(handler));
        bytes4[] memory s = new bytes4[](11);
        s[0] = handler.raise.selector;
        s[1] = handler.fund.selector;
        s[2] = handler.extend.selector;
        s[3] = handler.warp.selector;
        s[4] = handler.thank.selector;
        s[5] = handler.refund.selector;
        s[6] = handler.withdraw.selector;
        s[7] = handler.setFlag.selector;
        s[8] = handler.setFee.selector;
        s[9] = handler.tipRoute.selector;
        s[10] = handler.hostile.selector;
        targetSelector(FuzzSelector(address(handler), s));
    }

    /// One campaign, every check after every call.
    function invariant_everythingHolds() public view {
        _checkAll();
    }

    function _checkAll() internal view {
        // nothing the handler held against its model failed
        assertEq(handler.breaches(), 0, handler.breach());

        uint256 n = handler.handsListed();
        assertEq(core.handsCount(), n, "hands");
        assertEq(core.thanksCount(), handler.ghostThanks(), "thanks");
        assertEq(core.refundsCount(), handler.ghostRefunds(), "refunds");

        uint256[3] memory open;
        for (uint256 id = 1; id <= n; ++id) {
            Ghost memory g = handler.ghostOf(id);
            HandView memory h = handOf(core, id);
            assertEq(
                keccak256(
                    abi.encode(
                        h.raiser, h.token, h.rootKey, h.payoutGasK, h.minClaimBps, h.dataHash, uint256(h.openedAt)
                    )
                ),
                g.terms,
                "terms changed"
            );
            assertEq(h.raiser, handler.tracked(g.raiser));
            assertEq(h.reward, g.reward, "reward");
            assertEq(h.expiry, g.expiry, "expiry");
            assertEq(h.closedAt != 0, g.state != 0, "closed");
            assertEq(thankOf(core, id).giveHash != bytes32(0), g.state == 1, "thank kept");
            if (g.state == 0) {
                assertEq(g.out, 0, "an open Hand paid");
                open[g.token] += g.reward;
            } else {
                assertEq(g.out, g.reward, "a closed Hand gave out another sum than its reward");
            }
        }

        for (uint256 t; t < 3; ++t) {
            ShiftingToken token = handler.tokens(t);
            uint256 waits;
            uint256 supply;
            for (uint256 i; i < handler.TRACKED(); ++i) {
                address a = handler.tracked(i);
                waits += core.pending(address(token), a);
                supply += token.balanceOf(a);
                assertEq(token.allowance(address(tip), a), 0, "Tip gave an allowance");
                assertEq(token.allowance(address(core), a), 0, "Core gave an allowance");
            }
            assertEq(open[t], handler.ghostOpen(t), "open rewards");
            assertEq(waits, handler.ghostPending(t), "pending");
            assertEq(token.balanceOf(address(core)), open[t] + waits, "Core holds exactly open rewards plus pending");
            assertEq(supply, token.totalSupply(), "units outside the pool");
            assertEq(token.balanceOf(address(tip)), 0, "Tip holds tokens");
            assertEq(core.pending(address(token), address(tip)), 0, "pending for Tip");
        }
    }

    /// The same handler driven for a fixed number of pseudo-random calls, to print how much of
    /// each action really went through.
    function test_handlerStats() public {
        uint256 calls = vm.envOr("CORE_TIP_STATS_CALLS", uint256(1000));
        uint256 x = uint256(keccak256("handler stats"));
        for (uint256 i; i < calls; ++i) {
            x = uint256(keccak256(abi.encode(x, i)));
            uint256 a = uint256(keccak256(abi.encode(x, 1)));
            uint256 b = uint256(keccak256(abi.encode(x, 2)));
            uint256 c = uint256(keccak256(abi.encode(x, 3)));
            uint256 d = uint256(keccak256(abi.encode(x, 4)));
            uint256 k = x % 11;
            if (k == 0) handler.raise(a, b, c, d, a ^ b, bytes32(c));
            else if (k == 1) handler.fund(a, b);
            else if (k == 2) handler.extend(a, b);
            else if (k == 3) handler.warp(a);
            else if (k == 4) handler.thank(a, b, bytes32(c), d);
            else if (k == 5) handler.refund(a, b, c);
            else if (k == 6) handler.withdraw(a, b, c, d, a ^ c);
            else if (k == 7) handler.setFlag(a, b);
            else if (k == 8) handler.setFee(a);
            else if (k == 9) handler.tipRoute(a, b, c, d);
            else handler.hostile(a, b, c, d);
            if (i % 50 == 0) _checkAll();
        }
        _checkAll();
        string[18] memory keys = [
            "raise",
            "raiseRefused",
            "fund",
            "extend",
            "thank",
            "hops",
            "refund",
            "paid",
            "pending",
            "pendingGas0",
            "withdrawAll",
            "withdrawElsewhere",
            "withdrawDelivered",
            "withdrawPartial",
            "withdrawRefused",
            "tip",
            "tipRefused",
            "hostile"
        ];
        for (uint256 i; i < keys.length; ++i) {
            emit log_named_uint(keys[i], handler.stat(bytes32(bytes(keys[i]))));
        }
        emit log_named_uint("starvedWentThrough", handler.stat("starvedWentThrough"));
        emit log_named_uint("starvedReverted", handler.stat("starvedReverted"));
        emit log_named_uint("faultMin", handler.stat("faultMin"));
        emit log_named_uint("faultOther", handler.stat("faultOther"));
    }
}
