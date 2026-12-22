// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {AHandCore} from "../../src/AHandCore.sol";
import {MockUSD} from "../mocks/MockUSD.sol";

/// A USDC-like token that can block an address and can refuse any single transfer above a cap,
/// as anti-whale tokens do. The cap is off when zero. Minting is not a transfer.
contract CappedBlacklistToken is MockUSD {
    uint256 public cap;
    mapping(address => bool) public blocked;

    function setBlocked(address account, bool isBlocked) external {
        blocked[account] = isBlocked;
    }

    function setCap(uint256 cap_) external {
        cap = cap_;
    }

    function _move(address from, address to, uint256 amount) internal override {
        require(!blocked[to], "BLACKLISTED");
        require(cap == 0 || amount <= cap, "OVER CAP");
        super._move(from, to, amount);
    }
}

/// One account Echidna acts through: it raises, refunds and withdraws as itself.
contract Actor {
    function act(address target, bytes calldata data) external returns (bool ok, bytes memory ret) {
        (ok, ret) = target.call(data);
    }
}

interface IHevm {
    function warp(uint256) external;
}

/// Echidna, assertion mode: random sequences of stranding rewards in `pending`, opening Hands,
/// blocking and capping the token, and withdrawing any amount from any caller for any payee to
/// any destination. Every withdraw is checked against what it must do; the book is checked after
/// every step. Run from contracts/:
///     echidna . --contract CoreWithdrawEchidna --config test/echidna/echidna.yaml
contract CoreWithdrawEchidna {
    IHevm constant HEVM = IHevm(0x7109709ECfa91a80626fF3989D68f67F5b1DD12D);
    address constant NO_KEY = address(0xDEAD);
    uint256 constant N = 3;

    AHandCore immutable core;
    CappedBlacklistToken immutable token;
    Actor[N] actors;

    uint256 ghostPending; // the sum of every payee's pending, as this harness put it there and took it out
    uint256 ghostOpen; // the rewards of Hands still open
    uint256[] openHands;
    uint256 public withdrawsTaken; // how many withdraws went through, so a run shows it reached them
    uint256 public partsTaken; // of which left something waiting

    constructor() {
        core = new AHandCore();
        token = new CappedBlacklistToken();
        for (uint256 i; i < N; i++) {
            actors[i] = new Actor();
        }
    }

    // ---------------------------------------------------------------- helpers

    function _who(uint256 i) internal view returns (address) {
        return address(actors[i % N]);
    }

    /// Any of the actors, the zero address, Core itself or this harness, as a destination.
    function _dest(uint256 i) internal view returns (address) {
        uint256 k = i % (N + 3);
        if (k < N) return address(actors[k]);
        if (k == N) return address(0);
        if (k == N + 1) return address(core);
        return address(this);
    }

    function _raise(Actor a, uint256 reward) internal returns (uint256 id) {
        token.mint(address(a), reward);
        a.act(address(token), abi.encodeCall(token.approve, (address(core), reward)));
        (bool ok, bytes memory ret) = a.act(
            address(core),
            abi.encodeCall(
                core.raise, (address(token), reward, uint40(block.timestamp + 1), NO_KEY, 200, 0, bytes32(0))
            )
        );
        assert(ok);
        id = abi.decode(ret, (uint256));
    }

    function _book() internal view {
        uint256 sum;
        for (uint256 i; i < N; i++) {
            sum += core.pending(address(token), _who(i));
        }
        sum += core.pending(address(token), address(this)) + core.pending(address(token), address(core));
        assert(sum == ghostPending);
        assert(token.balanceOf(address(core)) == ghostPending + ghostOpen);
    }

    // ---------------------------------------------------------------- actions

    /// Actor `i` raises `reward` and the Hand is refunded while the token blocks the actor:
    /// the whole reward is left pending for it.
    function strand(uint256 i, uint64 reward) public {
        reward = uint64(1 + (reward % 1e12));
        uint256 cap = token.cap();
        token.setCap(0);
        Actor a = actors[i % N];
        uint256 id = _raise(a, reward);
        bool wasBlocked = token.blocked(address(a));
        token.setBlocked(address(a), true);
        HEVM.warp(block.timestamp + 1);
        uint256 before = core.pending(address(token), address(a));
        core.refund(id);
        assert(core.pending(address(token), address(a)) == before + reward);
        token.setBlocked(address(a), wasBlocked);
        token.setCap(cap);
        ghostPending += reward;
        _book();
    }

    /// Actor `i` raises `reward` and leaves the Hand open; its money stays in Core.
    function open(uint256 i, uint64 reward) public {
        reward = uint64(1 + (reward % 1e12));
        uint256 cap = token.cap();
        token.setCap(0);
        openHands.push(_raise(actors[i % N], reward));
        token.setCap(cap);
        ghostOpen += reward;
        _book();
    }

    /// The newest open Hand is refunded; with its raiser blocked or the cap below it, it stays pending.
    function refundOpen() public {
        if (openHands.length == 0) return;
        uint256 id = openHands[openHands.length - 1];
        openHands.pop();
        (address raiser,,,,,,,,,) = core.hands(id);
        uint256 reward = _rewardOf(id);
        uint256 before = core.pending(address(token), raiser);
        HEVM.warp(block.timestamp + 1);
        core.refund(id);
        ghostOpen -= reward;
        uint256 grew = core.pending(address(token), raiser) - before;
        assert(grew == 0 || grew == reward);
        ghostPending += grew;
        _book();
    }

    function _rewardOf(uint256 id) internal view returns (uint256 reward) {
        (,,,,,,, reward,,) = core.hands(id);
    }

    /// The token blocks or frees a destination. Never Core itself: a token that refuses Core
    /// refuses every raise, which is the token's business, not withdraw's.
    function block_(uint256 i, bool yes) public {
        address who = _dest(i);
        if (who == address(core)) return;
        token.setBlocked(who, yes);
    }

    function cap(uint64 c) public {
        token.setCap(c % 4 == 0 ? 0 : 1 + (c % 1e12));
    }

    /// What one withdraw is asked and what stood before it.
    struct Call {
        address caller;
        address payee;
        address to;
        uint256 amount;
        uint256 waiting;
        uint256 coreBefore;
        uint256 toBefore;
        uint256[N] others;
        bool ok;
    }

    /// `caller` asks Core to send `amount` of what waits for `payee` to `to`.
    function withdraw(uint256 caller, uint256 payee, uint256 to, uint256 amount) public {
        Call memory w;
        w.caller = address(actors[caller % N]);
        w.payee = _who(payee);
        w.to = _dest(to);
        w.amount = amount;
        w.waiting = core.pending(address(token), w.payee);
        w.coreBefore = token.balanceOf(address(core));
        w.toBefore = token.balanceOf(w.to);
        for (uint256 i; i < N; i++) {
            w.others[i] = core.pending(address(token), _who(i));
        }

        (w.ok,) =
            Actor(w.caller).act(address(core), abi.encodeCall(core.withdraw, (address(token), w.payee, w.to, amount)));
        _checkRules(w);
        _checkEffects(w);
        _book();
    }

    function _taken(Call memory w) internal pure returns (uint256) {
        return w.amount < w.waiting ? w.amount : w.waiting;
    }

    /// What must be refused is refused; what may be done is done, unless the token itself
    /// refuses the transfer.
    function _checkRules(Call memory w) internal view {
        if (w.to != w.payee && w.caller != w.payee) assert(!w.ok);
        if (w.to == address(0) || w.waiting == 0 || w.amount == 0) assert(!w.ok);

        bool tokenRefuses =
            token.blocked(w.to) || (token.cap() != 0 && _taken(w) > token.cap()) || w.to == address(core);
        bool allowed = (w.to == w.payee || w.caller == w.payee) && w.to != address(0);
        if (allowed && w.waiting > 0 && w.amount > 0 && !tokenRefuses) assert(w.ok);
    }

    /// A withdraw that went through moved exactly what it took from the payee's pending to `to`;
    /// one that failed changed nothing; nobody else's pending moved either way.
    function _checkEffects(Call memory w) internal {
        uint256 taken = _taken(w);
        if (w.ok) {
            assert(core.pending(address(token), w.payee) == w.waiting - taken);
            assert(token.balanceOf(address(core)) == w.coreBefore - taken);
            assert(token.balanceOf(w.to) == w.toBefore + taken);
            ghostPending -= taken;
            withdrawsTaken++;
            if (taken < w.waiting) partsTaken++;
        } else {
            assert(core.pending(address(token), w.payee) == w.waiting);
            assert(token.balanceOf(address(core)) == w.coreBefore);
        }
        for (uint256 i; i < N; i++) {
            if (_who(i) != w.payee) assert(core.pending(address(token), _who(i)) == w.others[i]);
        }
    }

    /// The payee takes what it read in parts no larger than the cap, from the first to the last:
    /// a sum above the token's cap always leaves in full.
    function drainInParts(uint256 payee) public {
        Actor a = actors[payee % N];
        if (token.blocked(address(a))) return;
        uint256 c = token.cap();
        uint256 waiting = core.pending(address(token), address(a));
        for (uint256 k; k < 8 && core.pending(address(token), address(a)) > 0; k++) {
            uint256 part = c == 0 ? type(uint256).max : c;
            uint256 left = core.pending(address(token), address(a));
            (bool ok,) =
                a.act(address(core), abi.encodeCall(core.withdraw, (address(token), address(a), address(a), part)));
            assert(ok);
            uint256 taken = part < left ? part : left;
            ghostPending -= taken;
            withdrawsTaken++;
        }
        if (c == 0 || waiting <= 8 * c) assert(core.pending(address(token), address(a)) == 0);
        _book();
    }
}
