// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {Test, console} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AHandCore, Give, Shake, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {MockDollar18} from "./mocks/MockDollar18.sol";
import {
    giveStructHash,
    shakeStructHash,
    authorStructHash,
    shakerStructHash,
    digestOf,
    handOf,
    thankOf,
    HandView,
    ThankView
} from "./Helpers.sol";

interface IMintTo {
    function mint(address to, uint256 amount) external;
}

/// A stateful model of AHandSignals over a real AHandCore.
/// Every Signals call goes through a low-level call, so a refusal is counted, not fatal; every
/// call that goes through is checked against rules written here from the specification, never
/// read back from Signals' own answer. A broken rule reverts the handler with its text, which the
/// invariant run (fail_on_revert) and the soak test both report as a counterexample.
contract SignalsHandler is Test {
    uint256 constant ROOT_PK = 0xA0A0;
    uint256 constant REPLY_PK = 0x1AB0C5;
    uint256 constant LINK_PK = 0x5A0000; // the first of the keys the Shakes of a route pass to
    uint256 constant WRONG_PK = 0xBAD5EED;
    uint256 constant N_ACTORS = 8;
    uint256 constant N_TOKENS = 3; // 0: six decimals, 1: eighteen decimals, 2: eighteen, never the measure
    uint256 constant WINDOW = 30 days;
    bytes32 constant REPLY_TYPEHASH = keccak256("Reply(uint256 handId,address giver,uint256 reward,bytes32 dataHash)");
    bytes4 constant PANIC = 0x4e487b71;

    uint256 constant MAX_HANDS = 1000;
    uint8 constant ANY = 0;
    uint8 constant OPEN = 1;
    uint8 constant THANKED = 2;
    uint8 constant ENDED = 3;
    uint8 constant OPEN_OR_NEW = 4;
    uint8 constant PLAIN = 5;
    uint8 constant SWAP = 6;
    uint8 constant GIVER_DOWN = 7;
    uint8 constant OPEN_REPLIED = 8;
    uint8 constant ENDED_OTHER = 9; // ended, replied, in another token than the measure
    uint8 constant EXPIRED = 10; // past its expiry and never closed: what a refund takes
    uint8 constant GIVER_COUNTED = 11; // as GIVER_DOWN, with the one who asked holding its weight in counted

    uint8 constant OP_RAISE = 0;
    uint8 constant OP_FUND = 1;
    uint8 constant OP_EXTEND = 2;
    uint8 constant OP_THANK = 3;
    uint8 constant OP_REFUND = 4;
    uint8 constant OP_WARP = 5;
    uint8 constant OP_MINT_THANK = 6;
    uint8 constant OP_MINT_AUTHOR = 7;
    uint8 constant OP_MINT_GIVE = 8;
    uint8 constant OP_DONATE = 9;
    uint8 constant OP_DONATE_V3 = 10;
    uint8 constant OP_DONATE_V4 = 11;
    uint8 constant OP_DOWN_RAISER = 12;
    uint8 constant OP_DOWN_GIVER = 13;
    uint8 constant OP_ADD_DONEE = 14;
    uint8 constant OP_REMOVE_DONEE = 15;
    uint8 constant OP_SET_MEASURE = 16;
    uint8 constant OP_MINT_RAISE = 17;
    uint8 constant OP_MINT_SHAKE = 18;
    uint8 constant OPS = 19;

    struct H {
        uint256 id;
        uint8 kind; // 0 no data, 1 reply key, 2 author and reply key, 3 author
        uint8 token;
        address raiser;
        address author;
        bool thanked;
        bool closed;
        Give give;
    }

    struct Snap {
        uint256[] bal; // token * people + person
        uint256[] counted;
        uint256[] downed;
    }

    AHandCore public core;
    AHandSignals public signals;
    address public owner;
    bool public forked;
    address router;
    address manager;
    address[3] public tokens;
    uint256[3] public wholes;

    uint256[] keys;
    address[] public people; // the actors first, then every other address ever listed as a donee
    mapping(address => uint256) actorNo; // 1-based
    mapping(address => bool) known;
    uint256 fresh;

    H[] hands;
    uint256 edgeHand;
    uint256 edgeUses;
    uint256 pinned; // the next pick takes this Hand, by its place plus one

    // ghosts
    mapping(uint256 => mapping(uint8 => bool)) public gDonated;
    mapping(uint256 => mapping(address => bool)) public gDownedBy;
    mapping(uint256 => bool) public gGiverDowned;
    mapping(uint256 => uint256) public gRaiserTaken;
    mapping(uint256 => address) public gAsker;
    mapping(uint256 => bool) public gGiveMinted;
    mapping(address => uint256) public gThank;
    mapping(address => uint256) public gGive;
    mapping(address => uint256) public gRaise;
    mapping(address => uint256) public gShake;
    mapping(uint256 => bool) public gRaiseMinted;
    mapping(uint256 => mapping(address => bool)) public gShakeMinted;
    mapping(uint256 => Shake[]) routes; // the route of each thanked Hand
    mapping(address => mapping(address => uint256)) public gGot; // token, account: what Signals calls brought it
    uint256 public gCountedIn; // millionths counted by donations
    uint256 public gSpent; // millionths paid out of counted by Downs
    uint256 public gFreshDown; // millionths of Downs paid in fresh units
    uint256 public gReachedScaled; // millionths that reached donees in Signals calls
    uint256 public gSwapShort; // swapped donations counted below what the donee's balance grew by
    uint256 public gDownsOk;
    uint256 public gDownsAtEdge; // Downs put in the last second of the window
    uint256 public gMaxUp;
    uint256 public gMaxDown;

    // statistics
    uint256[19] public calls;
    uint256[19] public oks;
    mapping(bytes4 => uint256) public revertsBy;
    bytes4[] public revertKinds;

    constructor(
        AHandCore core_,
        AHandSignals signals_,
        address owner_,
        address[3] memory tokens_,
        bool forked_,
        address router_,
        address manager_
    ) {
        (core, signals, owner, tokens, forked, router, manager) =
        (core_, signals_, owner_, tokens_, forked_, router_, manager_);
        wholes = [uint256(1e6), 1e18, 1e18];
        for (uint256 index; index < N_ACTORS; ++index) {
            uint256 key = 0xAC7000 + index;
            address actor = vm.addr(key);
            keys.push(key);
            people.push(actor);
            actorNo[actor] = index + 1;
            known[actor] = true;
            for (uint256 t; t < N_TOKENS; ++t) {
                vm.startPrank(actor);
                IERC20(tokens[t]).approve(address(core), type(uint256).max);
                IERC20(tokens[t]).approve(address(signals), type(uint256).max);
                vm.stopPrank();
                _top(actor, t);
            }
        }
    }

    /// The two funds the test lists before the campaign starts.
    function watch(address account) external {
        if (!known[account]) {
            known[account] = true;
            people.push(account);
        }
    }

    // ───────────────────────────── helpers ─────────────────────────────

    function _top(address actor, uint256 t) internal {
        uint256 low = t == 0 ? 1e15 : 1e27;
        if (IERC20(tokens[t]).balanceOf(actor) >= low) return;
        if (t == 0 && forked) deal(tokens[0], actor, 1e17);
        else IMintTo(tokens[t]).mint(actor, t == 0 ? 1e17 : 1e30);
    }

    function _topAll() internal {
        for (uint256 index; index < N_ACTORS; ++index) {
            for (uint256 t; t < N_TOKENS; ++t) {
                _top(people[index], t);
            }
        }
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    /// Signals' EIP-712 domain, written out by hand.
    function _signalsDigest(bytes32 structHash) internal view returns (bytes32) {
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("aHand"),
                keccak256("signals"),
                block.chainid,
                address(signals)
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", domain, structHash));
    }

    function _data(uint8 kind, address author) internal pure returns (bytes32[] memory names, bytes32[] memory values) {
        uint256 count = kind == 0 ? 0 : kind == 2 ? 2 : 1;
        names = new bytes32[](count);
        values = new bytes32[](count);
        if (kind == 1) (names[0], values[0]) = (bytes32("reply.a1"), bytes32(uint256(uint160(vm.addr(REPLY_PK)))));
        if (kind == 2) {
            (names[0], values[0]) = (bytes32("author"), bytes32(uint256(uint160(author))));
            (names[1], values[1]) = (bytes32("reply.a1"), bytes32(uint256(uint160(vm.addr(REPLY_PK)))));
        }
        if (kind == 3) (names[0], values[0]) = (bytes32("author"), bytes32(uint256(uint160(author))));
    }

    function _dataHash(uint8 kind, address author) internal pure returns (bytes32) {
        if (kind == 0) return bytes32(0);
        (bytes32[] memory names, bytes32[] memory values) = _data(kind, author);
        return keccak256(abi.encode(keccak256("aHand.data/1"), names, values));
    }

    function _rewardOf(uint256 seed, uint256 t) internal view returns (uint256) {
        uint256 kind = seed % 10;
        uint256 rest = seed >> 8;
        if (kind == 0) return 0;
        if (kind <= 2) return t == 0 ? rest % 300 : rest % 3e14; // around the smallest Down and donation
        if (kind <= 8) return (rest % 1e7) * wholes[t] / 100 + (rest >> 64) % 1000; // up to 100 000 whole tokens
        return (rest % 1e6 + 1) * wholes[t] + (rest >> 64) % wholes[t]; // up to a million
    }

    function _isqrt(uint256 x) internal pure returns (uint256 r) {
        if (x == 0) return 0;
        uint256 lo = 0;
        uint256 hi = 1 << 128;
        while (lo + 1 < hi) {
            uint256 mid = (lo + hi) / 2;
            if (mid * mid <= x) lo = mid;
            else hi = mid;
        }
        return lo;
    }

    function _tokenIndex(address token) internal view returns (uint256) {
        for (uint256 t; t < N_TOKENS; ++t) {
            if (tokens[t] == token) return t;
        }
        revert("unknown measure");
    }

    function _fits(H storage h, uint8 want) internal view returns (bool) {
        if (want == ANY) return true;
        if (want == THANKED) return h.thanked;
        bool inMeasure = tokens[h.token] == address(signals.measure());
        if (want == PLAIN) return h.thanked && inMeasure;
        if (want == SWAP) return h.thanked && !inMeasure;
        HandView memory hv = handOf(core, h.id);
        if (want == OPEN || want == OPEN_OR_NEW) return !h.closed && block.timestamp < hv.expiry;
        if (want == EXPIRED) return !h.closed && block.timestamp >= hv.expiry;
        if (want == OPEN_REPLIED) {
            return !h.closed && block.timestamp < hv.expiry && inMeasure && (h.kind == 1 || h.kind == 2);
        }
        // the rest: ended, its Down window not yet shut, in the measure
        uint256 end = h.thanked ? hv.closedAt : hv.expiry;
        if (block.timestamp < end || block.timestamp > end + WINDOW || inMeasure == (want == ENDED_OTHER)) {
            return false;
        }
        if (want == ENDED || want == ENDED_OTHER) return h.kind == 1 || h.kind == 2;
        if (want == GIVER_DOWN) return h.thanked;
        (address asker,) = signals.minted(h.id);
        if (asker == address(0) && h.kind == 0) asker = h.raiser;
        uint256 weight = (hv.reward / 100) * 1e6 / wholes[h.token];
        return h.thanked && asker != address(0) && weight != 0 && signals.counted(asker) >= weight; // GIVER_COUNTED
    }

    function _pick(uint256 seed, uint8 want) internal returns (H storage h) {
        if (pinned != 0) {
            h = hands[pinned - 1];
            pinned = 0;
            return h;
        }
        if (hands.length == 0) _raise(seed, seed >> 16, seed >> 32, seed >> 48, seed >> 64, seed >> 80);
        uint256 n = hands.length;
        if (seed % 16 == 15) want = ANY;
        for (uint256 k; k < 14; ++k) {
            uint256 i = uint256(keccak256(abi.encode(seed, k))) % n;
            if (k < 10 && n > 16) i = n - 1 - (i % 16); // the latest Hands first
            h = hands[i];
            if (_fits(h, want)) return h;
        }
        if (want == GIVER_COUNTED) return _pick(seed >> 4, GIVER_DOWN); // none whose asker holds enough
        if (want == OPEN_OR_NEW && hands.length < MAX_HANDS) {
            _raise(seed >> 8, seed >> 24, seed >> 40, seed >> 56, seed >> 72, seed >> 88);
            return hands[hands.length - 1];
        }
        h = hands[seed % n];
    }

    function _giveOf(H storage h, uint256 seed) internal view returns (Give memory give) {
        if (h.thanked && seed % 16 != 15) return h.give;
        address signer = people[seed % N_ACTORS];
        return Give(signer, signer, 10_000, bytes32(0), keccak256("not the thanked Give"));
    }

    function _doneeId(uint256 seed) internal view returns (uint256 doneeId) {
        uint256 count = signals.doneesCount();
        if (seed % 16 == 0) return (seed >> 8) % 2 == 0 ? 0 : count + 1;
        for (uint256 k; k < 4; ++k) {
            doneeId = 1 + uint256(keccak256(abi.encode(seed, k))) % count;
            (, bool listed) = signals.donees(doneeId);
            if (listed || seed % 16 == 1) return doneeId;
        }
    }

    function _snap() internal view returns (Snap memory s) {
        uint256 n = people.length;
        s.bal = new uint256[](n * N_TOKENS);
        for (uint256 t; t < N_TOKENS; ++t) {
            for (uint256 i; i < n; ++i) {
                s.bal[t * n + i] = IERC20(tokens[t]).balanceOf(people[i]);
            }
        }
        s.counted = new uint256[](N_ACTORS);
        s.downed = new uint256[](N_ACTORS);
        for (uint256 i; i < N_ACTORS; ++i) {
            s.counted[i] = signals.counted(people[i]);
            s.downed[i] = signals.downed(people[i]);
        }
    }

    function _call(uint8 op, address caller, address target, bytes memory data) internal returns (bool ok) {
        bytes memory ret;
        vm.prank(caller);
        (ok, ret) = target.call(data);
        ++calls[op];
        if (ok) {
            ++oks[op];
            return true;
        }
        bytes4 kind = ret.length >= 4 ? bytes4(ret) : bytes4(0);
        if (revertsBy[kind]++ == 0) revertKinds.push(kind);
        // Outside a swap, where Uniswap's own code speaks, Signals and Core refuse by name: a
        // panic or an empty revert there is arithmetic or a call nobody meant.
        if (op != OP_DONATE_V3 && op != OP_DONATE_V4) {
            require(ret.length >= 4 && kind != PANIC, "a refusal that is a panic or says nothing");
        }
    }

    /// What moved in a Signals call: only the caller may have paid, only `recipient` may have
    /// got anything, and Signals is left with nothing and has let nobody take anything.
    function _settle(
        Snap memory pre,
        address caller,
        address recipient
    ) internal returns (uint256[3] memory paid, uint256[3] memory got) {
        uint256 n = people.length;
        for (uint256 t; t < N_TOKENS; ++t) {
            IERC20 token = IERC20(tokens[t]);
            for (uint256 i; i < n; ++i) {
                uint256 now_ = token.balanceOf(people[i]);
                uint256 before = pre.bal[t * n + i];
                if (people[i] == caller) {
                    require(now_ <= before, "the caller gained");
                    paid[t] = before - now_;
                } else if (people[i] == recipient) {
                    require(now_ >= before, "the donee lost");
                    got[t] = now_ - before;
                    gGot[tokens[t]][recipient] += got[t];
                } else {
                    require(now_ == before, "a third account's balance moved");
                }
            }
        }
        _holdsNothing();
    }

    function _holdsNothing() internal view {
        for (uint256 t; t < N_TOKENS; ++t) {
            IERC20 token = IERC20(tokens[t]);
            require(token.balanceOf(address(signals)) == 0, "Signals holds a token");
            require(token.allowance(address(signals), router) == 0, "Signals left the router an allowance");
            require(token.allowance(address(signals), manager) == 0, "Signals left the manager an allowance");
        }
    }

    /// `counted` and `downed` of every actor moved exactly as said and of nobody else.
    function _sums(
        Snap memory pre,
        address plusA,
        uint256 a,
        address plusB,
        uint256 b,
        address minus,
        uint256 less,
        address marked,
        uint256 weight
    ) internal view {
        for (uint256 i; i < N_ACTORS; ++i) {
            address account = people[i];
            uint256 expected = pre.counted[i];
            if (account == plusA) expected += a;
            if (account == plusB) expected += b;
            if (account == minus) {
                require(expected >= less, "paid out of counted more than counted");
                expected -= less;
            }
            require(signals.counted(account) == expected, "counted moved otherwise than the call says");
            require(
                signals.downed(account) == pre.downed[i] + (account == marked ? weight : 0),
                "downed moved otherwise than the call says"
            );
        }
    }

    /// The Hand's two thank Signals after a call: who is recorded as having asked never changes,
    /// and is the author the data names or, with no author named, the raiser.
    function _mints(H storage h, address askerBefore, bool giveBefore, address newAsker, bool mintsGive) internal {
        (address askerNow, bool giveNow) = signals.minted(h.id);
        require(askerNow == (askerBefore != address(0) ? askerBefore : newAsker), "the asker changed");
        require(giveNow == (giveBefore || mintsGive), "SIGNAL_GIVE flag");
        if (askerBefore == address(0) && askerNow != address(0)) {
            require(h.thanked, "a thank Signal without a thank");
            if (h.kind >= 2) {
                require(askerNow == h.author && askerNow != h.give.signer, "not the author recorded");
            } else {
                require(askerNow == h.raiser, "not the raiser recorded");
            }
            gAsker[h.id] = askerNow;
            ++gThank[askerNow];
        }
        if (!giveBefore && giveNow) {
            require(h.thanked, "a give Signal without a thank");
            gGiveMinted[h.id] = true;
            ++gGive[h.give.signer];
        }
    }

    /// A Down is put only on a Hand that ended, from its end to thirty days after it.
    function _window(H storage h, HandView memory hv) internal {
        bool thanked = thankOf(core, h.id).giveHash != bytes32(0);
        require(hv.openedAt != 0, "a Down on a Hand never raised");
        require(thanked || block.timestamp >= hv.expiry, "a Down on an open Hand");
        uint256 end = thanked ? hv.closedAt : hv.expiry;
        require(block.timestamp >= end, "a Down before the Hand's end");
        require(block.timestamp <= end + WINDOW, "a Down after the window");
        if (block.timestamp == end + WINDOW) ++gDownsAtEdge;
        ++gDownsOk;
    }

    // ───────────────────────────── Core ─────────────────────────────

    function _raise(uint256 who, uint256 tok, uint256 reward, uint256 kind, uint256 author, uint256 life) internal {
        _topAll();
        H storage h = hands.push();
        h.raiser = people[who % N_ACTORS];
        // half the Hands in the measure of the moment, the rest in any of the three tokens
        h.token = uint8(tok % 2 == 0 ? _tokenIndex(address(signals.measure())) : (tok >> 8) % N_TOKENS);
        h.kind = [0, 0, 0, 1, 1, 1, 1, 2, 2, 3][kind % 10];
        h.author = people[author % N_ACTORS];
        reward = _rewardOf(reward, h.token);
        uint256 span = life % 10 < 6 ? 2 days : life % 10 < 9 ? 30 days : 180 days;
        uint40 expiry = uint40(block.timestamp + bound(life >> 8, 1 hours, span));
        vm.prank(h.raiser);
        h.id = core.raise(tokens[h.token], reward, expiry, vm.addr(ROOT_PK), 200, 0, _dataHash(h.kind, h.author));
        ++calls[OP_RAISE];
        ++oks[OP_RAISE];
    }

    function raise(uint256 who, uint256 tok, uint256 reward, uint256 kind, uint256 author, uint256 life) external {
        if (hands.length >= MAX_HANDS) return;
        _raise(who, tok, reward, kind, author, life);
    }

    function fund(uint256 handSeed, uint256 amount) external {
        H storage h = _pick(handSeed, OPEN);
        _topAll();
        _call(OP_FUND, h.raiser, address(core), abi.encodeCall(core.fund, (h.id, _rewardOf(amount, h.token))));
    }

    function extend(uint256 handSeed, uint256 by) external {
        H storage h = _pick(handSeed, OPEN);
        uint40 expiry = uint40(handOf(core, h.id).expiry + bound(by, 1, 60 days));
        _call(OP_EXTEND, h.raiser, address(core), abi.encodeCall(core.extend, (h.id, expiry)));
    }

    function thank(uint256 handSeed, uint256 giverSeed, uint256 payeeSeed) external {
        H storage h = _pick(handSeed, OPEN_OR_NEW);
        uint256 giverKey = keys[giverSeed % N_ACTORS];
        if (vm.addr(giverKey) == h.raiser && giverSeed % 8 != 0) {
            giverKey = keys[(giverSeed % N_ACTORS + 1) % N_ACTORS];
        }
        address giver = vm.addr(giverKey);
        address payee = payeeSeed % 4 == 0 ? people[(payeeSeed >> 8) % N_ACTORS] : giver;
        Give memory give = Give(giver, payee, 10_000, bytes32(0), keccak256(abi.encode("answer", h.id, giverSeed)));
        SignedShake[] memory route = _route(h, payeeSeed >> 40);
        (,, give.routeHash) = core.checkRoute(h.id, route);
        if (!_call(OP_THANK, h.raiser, address(core), _thankCall(h, give, giverKey, route))) return;
        for (uint256 i; i < route.length; ++i) {
            routes[h.id].push(route[i].shake);
        }
        (h.thanked, h.closed, h.give) = (true, true, give);
        // half the time the thank's Signals are minted at once, as the application does
        if ((payeeSeed >> 16) % 2 == 0) {
            pinned = h.id; // Hands are raised only here, so a Hand's place is its number less one
            if (h.kind < 2) this.mintThank(0, payeeSeed >> 24, 0);
            else this.mintThankByAuthor(0, payeeSeed >> 24, (payeeSeed >> 32) % 2);
        }
    }

    /// Up to three Shakes that keep no margin, so that the money of a thank goes as without them.
    /// Each names an actor, the raiser or one account twice at times, or nobody.
    function _route(H storage h, uint256 seed) internal view returns (SignedShake[] memory route) {
        route = new SignedShake[](seed % 4);
        uint256 key = ROOT_PK;
        for (uint256 i; i < route.length; ++i) {
            uint256 dice = uint256(keccak256(abi.encode(seed, i)));
            address named = dice % 6 == 0 ? address(0) : people[(dice >> 8) % N_ACTORS];
            route[i].shake = Shake(vm.addr(LINK_PK + i), named, 10_000, 10_000, bytes32(dice >> 16));
            route[i].keySig = _sign(key, digestOf(address(core), shakeStructHash(core, h.id, route[i].shake)));
            key = LINK_PK + i;
        }
    }

    function _thankCall(
        H storage h,
        Give memory give,
        uint256 giverKey,
        SignedShake[] memory route
    ) internal view returns (bytes memory) {
        bytes32 digest = digestOf(address(core), giveStructHash(core, h.id, give));
        uint256 lastKey = route.length == 0 ? ROOT_PK : LINK_PK + route.length - 1;
        SignedGive memory signed = SignedGive(give, _sign(lastKey, digest), _sign(giverKey, digest));
        return abi.encodeCall(core.thank, (h.id, route, signed, bytes32(0)));
    }

    // The same operations under second names: the invariant runner picks names evenly, and the
    // campaign needs more Hands, thanks, donations and Downs than changes of the donee list.
    function raiseAgain(uint256 who, uint256 tok, uint256 reward, uint256 kind, uint256 author, uint256 life) external {
        this.raise(who, tok, reward, kind, author, life);
    }

    function thankAgain(uint256 handSeed, uint256 giverSeed, uint256 payeeSeed) external {
        this.thank(handSeed, giverSeed, payeeSeed);
    }

    function donateAgain(uint256 handSeed, uint256 callerSeed, uint256 doneeSeed) external {
        this.donate(handSeed, callerSeed, doneeSeed);
    }

    function downRaiserAgain(uint256 a, uint256 b, uint256 c, uint256 d, uint256 e, bool f) external {
        this.downRaiser(a, b, c, d, e, f);
    }

    function downGiverAgain(uint256 handSeed, uint256 callerSeed, uint256 doneeSeed, bool byCounted) external {
        this.downGiver(handSeed, callerSeed, doneeSeed, byCounted);
    }

    /// A Hand past its expiry; with none such at hand, most of the time the clock goes on to the
    /// expiry of the one picked, as a warp would, the rest of the time Core is asked early.
    function refund(uint256 handSeed, uint256 callerSeed) external {
        H storage h = _pick(handSeed, EXPIRED);
        uint256 expiry = handOf(core, h.id).expiry;
        if (!h.closed && expiry > block.timestamp && (callerSeed >> 8) % 4 != 0) vm.warp(expiry);
        if (_call(OP_REFUND, people[callerSeed % N_ACTORS], address(core), abi.encodeCall(core.refund, (h.id)))) {
            h.closed = true;
        }
    }

    function warp(uint256 seed) external {
        uint256 step = [uint256(1 minutes), 10 minutes, 1 hours, 6 hours, 12 hours, 1 days, 3 days, 2 days][seed % 8];
        if (seed % 32 == 7) step = 31 days;
        vm.warp(block.timestamp + step);
        ++calls[OP_WARP];
        ++oks[OP_WARP];
    }

    /// To a second that matters for one Hand: the second before its expiry and its expiry, while
    /// it is open; the last second of its Down window and the one after, once it ended. Never
    /// back in time. A Down on this Hand is tried in that very second, and the Downs that follow
    /// try this Hand first.
    function warpToEdge(uint256 handSeed, uint256 which) external {
        if ((which >> 8) % 5 != 0) return;
        bool open = (which >> 16) % 3 == 0;
        bool onGiver = !open && (which >> 24) % 2 != 0;
        H storage h = _pick(handSeed, open ? OPEN_REPLIED : onGiver ? GIVER_DOWN : ENDED);
        HandView memory hv = handOf(core, h.id);
        uint256 end = h.thanked ? hv.closedAt : hv.expiry;
        uint256 to = open ? hv.expiry - 1 + which % 2 : end + WINDOW + which % 2;
        if (to > block.timestamp) vm.warp(to);
        (edgeHand, edgeUses) = (h.id, 0);
        ++calls[OP_WARP];
        ++oks[OP_WARP];

        // the Down at once: a call in between that moves the clock would take that second away
        pinned = h.id;
        uint256[6] memory dice;
        for (uint256 k; k < 6; ++k) {
            dice[k] = uint256(keccak256(abi.encode(which, k)));
        }
        if (onGiver) this.downGiver(dice[0], dice[1], dice[2], dice[5] % 2 == 0);
        else this.downRaiser(dice[0], dice[1], dice[2], dice[3], dice[4], dice[5] % 2 == 0);
    }

    /// The Hand a Down tries: half the time the one the clock was last set by, sometimes an open
    /// one, else one that can take the Down.
    function _downHand(uint256 seed, uint8 want) internal returns (H storage) {
        if (edgeHand != 0 && seed % 2 == 0) {
            pinned = edgeHand;
            if (++edgeUses >= 4) (edgeHand, edgeUses) = (0, 0); // then back to the other Hands
        }
        uint256 kind = (seed >> 1) % 8;
        return _pick(seed >> 1, kind == 5 ? OPEN_REPLIED : kind == 6 ? ENDED_OTHER : want);
    }

    // ───────────────────────────── thank Signals ─────────────────────────────

    function mintThank(uint256 handSeed, uint256 callerSeed, uint256 mode) external {
        H storage h = _pick(handSeed, THANKED);
        (bytes32[] memory names, bytes32[] memory values) =
            _data(mode % 4 == 3 ? 1 : mode % 4 == 2 ? 0 : h.kind, h.author);
        Give memory give = _giveOf(h, mode >> 8);
        (address askerBefore, bool giveBefore) = signals.minted(h.id);
        Snap memory pre = _snap();
        address caller = people[callerSeed % N_ACTORS];
        bool ok = _call(
            OP_MINT_THANK, caller, address(signals), abi.encodeCall(signals.mintThank, (h.id, give, names, values))
        );
        if (!ok) return;
        _same(h, give);
        require(askerBefore == address(0), "a second SIGNAL_THANK");
        require(h.kind < 2, "the raiser recorded where an author is named");
        _nothingMoved(pre, caller);
        _mints(h, askerBefore, giveBefore, h.raiser, true);
    }

    function _consent(
        H storage h,
        uint256 callerSeed,
        uint256 mode
    ) internal view returns (address caller, bytes memory consent, bool consented) {
        caller = people[callerSeed % N_ACTORS];
        mode = mode % 4;
        if (mode == 0) return (h.author, "", false);
        uint256 signerKey = mode == 2 ? WRONG_PK : keys[actorNo[h.author] - 1];
        uint256 namedHand = mode == 3 ? hands[callerSeed % hands.length].id : h.id;
        consent = _sign(signerKey, _signalsDigest(authorStructHash(core, namedHand)));
        consented = mode != 2 && namedHand == h.id;
    }

    function mintThankByAuthor(uint256 handSeed, uint256 callerSeed, uint256 mode) external {
        H storage h = _pick(handSeed, THANKED);
        Give memory give = _giveOf(h, mode >> 8);
        (address caller, bytes memory consent, bool consented) = _consent(h, callerSeed, mode);
        (address askerBefore, bool giveBefore) = signals.minted(h.id);
        Snap memory pre = _snap();
        if (!_call(OP_MINT_AUTHOR, caller, address(signals), _authorCall(h, give, consent))) return;
        _same(h, give);
        require(askerBefore == address(0), "a second SIGNAL_THANK");
        require(h.kind >= 2, "an author recorded where none is named");
        require(caller == h.author || consented, "an author recorded without its consent");
        _nothingMoved(pre, caller);
        _mints(h, askerBefore, giveBefore, h.author, true);
    }

    function _authorCall(H storage h, Give memory give, bytes memory consent) internal view returns (bytes memory) {
        (bytes32[] memory names, bytes32[] memory values) = _data(h.kind, h.author);
        return abi.encodeCall(signals.mintThankByAuthor, (h.id, give, names, values, consent));
    }

    function mintGive(uint256 handSeed, uint256 callerSeed, uint256 mode) external {
        H storage h = _pick(handSeed, THANKED);
        Give memory give = _giveOf(h, mode);
        (address askerBefore, bool giveBefore) = signals.minted(h.id);
        Snap memory pre = _snap();
        address caller = people[callerSeed % N_ACTORS];
        if (!_call(OP_MINT_GIVE, caller, address(signals), abi.encodeCall(signals.mintGive, (h.id, give)))) return;
        _same(h, give);
        require(!giveBefore, "a second SIGNAL_GIVE");
        _nothingMoved(pre, caller);
        _mints(h, askerBefore, giveBefore, address(0), true);
    }

    function mintRaise(uint256 handSeed, uint256 callerSeed) external {
        H storage h = _pick(handSeed, ANY);
        uint256 id = callerSeed % 16 == 15 ? core.handsCount() + 1 : h.id;
        Snap memory pre = _snap();
        address caller = people[(callerSeed >> 8) % N_ACTORS];
        if (!_call(OP_MINT_RAISE, caller, address(signals), abi.encodeCall(signals.mintRaise, (id)))) return;
        require(id == h.id, "a Signal for a Hand never raised");
        require(!gRaiseMinted[id], "a second SIGNAL_RAISE");
        _nothingMoved(pre, caller);
        gRaiseMinted[id] = true;
        ++gRaise[h.raiser];
    }

    struct Pass {
        Shake[] shakes;
        uint256 place;
        address named;
        address caller;
        bytes consent;
        bool consented;
        bool altered;
        Give give;
    }

    /// Who takes a `SIGNAL_SHAKE` and with what: the payee itself, a consent it signed, another's
    /// signature, or one for another place; at times a route that was not thanked.
    function _pass(H storage h, uint256 placeSeed, uint256 mode) internal view returns (Pass memory p) {
        p.shakes = routes[h.id];
        p.place = placeSeed % p.shakes.length;
        p.named = p.shakes[p.place].payee;
        p.caller = people[(placeSeed >> 8) % N_ACTORS];
        p.give = _giveOf(h, mode >> 32);
        if (p.named != address(0)) {
            if (mode % 4 == 0) {
                p.caller = p.named;
            } else {
                uint256 key = mode % 4 == 2 ? WRONG_PK : keys[actorNo[p.named] - 1];
                uint256 signedPlace = mode % 4 == 3 ? p.place + 1 : p.place;
                bytes32 hash = shakerStructHash(core, h.id, p.named, signedPlace, p.shakes[p.place].nextKey);
                p.consent = _sign(key, _signalsDigest(hash));
                p.consented = mode % 4 == 1;
            }
        }
        if ((mode >> 8) % 8 == 0) {
            uint256 at = (mode >> 16) % p.shakes.length;
            p.altered = p.shakes[at].payee != p.caller;
            p.shakes[at].payee = p.caller;
        }
    }

    function mintShake(uint256 handSeed, uint256 placeSeed, uint256 mode) external {
        H storage h = _pick(handSeed, THANKED);
        for (uint256 k; k < 6 && routes[h.id].length == 0; ++k) {
            h = _pick(uint256(keccak256(abi.encode(handSeed, k))), THANKED);
        }
        if (routes[h.id].length == 0) return;
        Pass memory p = _pass(h, placeSeed, mode);
        Snap memory pre = _snap();
        bytes memory data = abi.encodeCall(signals.mintShake, (h.id, p.give, p.shakes, p.place, p.consent));
        if (!_call(OP_MINT_SHAKE, p.caller, address(signals), data)) return;
        _same(h, p.give);
        require(!p.altered, "a SIGNAL_SHAKE by a route that was not thanked");
        require(p.named != address(0) && p.named != h.raiser, "a SIGNAL_SHAKE for nobody or for the raiser");
        require(p.caller == p.named || p.consented, "a SIGNAL_SHAKE without consent");
        require(!gShakeMinted[h.id][p.named], "a second SIGNAL_SHAKE of one Hand");
        _nothingMoved(pre, p.caller);
        gShakeMinted[h.id][p.named] = true;
        ++gShake[p.named];
    }

    function _same(H storage h, Give memory give) internal view {
        require(h.thanked && keccak256(abi.encode(give)) == keccak256(abi.encode(h.give)), "not the thanked Give");
    }

    function _nothingMoved(Snap memory pre, address caller) internal {
        (uint256[3] memory paid,) = _settle(pre, caller, address(0));
        require(paid[0] == 0 && paid[1] == 0 && paid[2] == 0, "a token moved where none should");
        _sums(pre, address(0), 0, address(0), 0, address(0), 0, address(0), 0);
    }

    // ───────────────────────────── donations ─────────────────────────────

    struct Don {
        address caller;
        uint256 doneeId;
        address doneeAccount;
        bool listed;
        address askerBefore;
        bool giveBefore;
        address measure;
        uint256 minOut;
        bool swapped;
        Give give;
        address named;
    }

    function _donor(H storage h, uint256 seed) internal view returns (address) {
        uint256 kind = seed % 8;
        (address asker,) = signals.minted(h.id);
        if (kind <= 2) return asker != address(0) ? asker : h.raiser;
        if (kind <= 5 && h.thanked) return h.give.signer;
        if (kind == 6) return h.raiser;
        return people[(seed >> 8) % N_ACTORS];
    }

    function _before(H storage h, uint256 callerSeed, uint256 doneeSeed) internal view returns (Don memory d) {
        d.caller = _donor(h, callerSeed);
        d.doneeId = _doneeId(doneeSeed);
        (d.doneeAccount, d.listed) = signals.donees(d.doneeId);
        (d.askerBefore, d.giveBefore) = signals.minted(h.id);
        d.measure = address(signals.measure());
    }

    function donate(uint256 handSeed, uint256 callerSeed, uint256 doneeSeed) external {
        H storage h = _pick(handSeed, PLAIN);
        _topAll();
        Don memory d = _before(h, callerSeed, doneeSeed);
        Give memory give = _giveOf(h, doneeSeed >> 16);
        HandView memory hv = handOf(core, h.id);
        Snap memory pre = _snap();
        bool ok = _call(OP_DONATE, d.caller, address(signals), abi.encodeCall(signals.donate, (h.id, give, d.doneeId)));
        if (!ok) return;
        _same(h, give);
        _donated(h, hv, d, pre);
    }

    function _v3Path(H storage h, uint256 m, uint256 seed) internal view returns (AHandSignals.V3Path memory path) {
        uint256 kind = seed % 4;
        path.fee = kind == 3 ? 3000 : 10_000;
        if (kind == 2) (path.mid, path.midFee) = (tokens[h.token != m ? 3 - h.token - m : (m + 1) % 3], 10_000);
    }

    function donateV3(
        uint256 handSeed,
        uint256 callerSeed,
        uint256 doneeSeed,
        uint256 pathSeed,
        uint256 minSeed
    ) external {
        _swapDonation(OP_DONATE_V3, handSeed, callerSeed, doneeSeed, pathSeed, minSeed);
    }

    function donateV4(
        uint256 handSeed,
        uint256 callerSeed,
        uint256 doneeSeed,
        uint256 pathSeed,
        uint256 minSeed
    ) external {
        _swapDonation(OP_DONATE_V4, handSeed, callerSeed, doneeSeed, pathSeed, minSeed);
    }

    function _swapDonation(
        uint8 op,
        uint256 handSeed,
        uint256 callerSeed,
        uint256 doneeSeed,
        uint256 pathSeed,
        uint256 minSeed
    ) internal {
        if (!forked) return;
        H storage h = _pick(handSeed, SWAP);
        _topAll();
        Don memory d = _before(h, callerSeed, doneeSeed);
        d.swapped = true;
        d.minOut = minSeed % 4 <= 1 ? 0 : minSeed % 4 == 2 ? 1 : type(uint128).max;
        d.give = _giveOf(h, doneeSeed >> 16);
        d.named = minSeed % 16 == 15 ? tokens[2] : d.measure;
        HandView memory hv = handOf(core, h.id);
        bytes memory data = _swapCall(op, h, d, pathSeed);
        Snap memory pre = _snap();
        if (!_call(op, d.caller, address(signals), data)) return;
        require(d.named == d.measure, "a swap into a measure the caller did not name");
        _same(h, d.give);
        _donated(h, hv, d, pre);
    }

    function _swapCall(uint8 op, H storage h, Don memory d, uint256 pathSeed) internal view returns (bytes memory) {
        AHandSignals.V3Path memory like = _v3Path(h, _tokenIndex(d.measure), pathSeed);
        if (op == OP_DONATE_V3) {
            return abi.encodeCall(signals.donateV3, (h.id, d.give, d.doneeId, like, d.minOut, IERC20(d.named)));
        }
        AHandSignals.V4Path memory path;
        path.pool = AHandSignals.V4Pool(like.fee, 200, address(0), "");
        if (like.mid != address(0)) {
            (path.viaMid, path.mid) = (true, like.mid);
            path.midPool = AHandSignals.V4Pool(10_000, 200, address(0), "");
        }
        return abi.encodeCall(signals.donateV4, (h.id, d.give, d.doneeId, path, d.minOut, IERC20(d.named)));
    }

    /// A donation went through: check all of it against the rules.
    function _donated(H storage h, HandView memory hv, Don memory d, Snap memory pre) internal {
        require(h.thanked, "a donation on a Hand without a thank");
        require(d.listed, "a donation to an unlisted donee");
        require(d.doneeAccount != hv.raiser && d.doneeAccount != h.give.signer, "a donation to a side");
        require(hv.reward != 0, "a donation of nothing");
        bool byGiver = d.caller == h.give.signer;
        require(!gDonated[h.id][byGiver ? 1 : 0], "a second donation on one side");
        gDonated[h.id][byGiver ? 1 : 0] = true;

        address asker;
        if (!byGiver) {
            asker = d.askerBefore != address(0) ? d.askerBefore : hv.raiser;
            require(d.caller == asker, "not the one who asked donated");
            require(d.askerBefore != address(0) || hv.dataHash == bytes32(0), "a donation recorded an asker");
            require(d.doneeAccount != asker, "a donation to the one who asked");
        }

        (uint256 kept, uint256 countedNow) = _donatedMoney(h, hv, d, pre, byGiver);
        uint256 half = kept / 2;
        _sums(pre, h.give.signer, half, asker, byGiver ? 0 : kept - half, address(0), 0, address(0), 0);
        gCountedIn += byGiver ? half : kept;
        gReachedScaled += countedNow;
        _mints(h, d.askerBefore, d.giveBefore, asker, true);
    }

    function _donatedMoney(
        H storage h,
        HandView memory hv,
        Don memory d,
        Snap memory pre,
        bool byGiver
    ) internal returns (uint256 kept, uint256 countedNow) {
        uint256 t = h.token;
        uint256 m = _tokenIndex(d.measure);
        require(d.swapped == (t != m), "swapped or not against the measure");
        uint256 amount = (hv.reward + 99) / 100;
        (uint256[3] memory paid, uint256[3] memory got) = _settle(pre, d.caller, d.doneeAccount);
        for (uint256 other; other < N_TOKENS; ++other) {
            require(paid[other] == (other == t ? amount : 0), "the donor paid another sum than 1 %");
            if (other != m) require(got[other] == 0, "the donee got another token than the measure");
        }
        if (!d.swapped) require(got[m] == amount, "the donee got another sum than 1 %");
        require(got[m] >= d.minOut, "less than minOut reached the donee");

        countedNow = got[m] * 1e6 / wholes[m];
        uint64 keptDonee;
        (keptDonee, kept) = byGiver ? signals.giverDonations(h.id) : signals.donations(h.id);
        require(keptDonee == d.doneeId, "the donation keeps another donee");
        require(kept <= countedNow, "more counted than reached the donee");
        if (kept < countedNow) ++gSwapShort;
        if (!d.swapped) require(kept == countedNow, "a plain donation counted short");
    }

    // ───────────────────────────── Downs ─────────────────────────────

    struct DownIn {
        bool byWhole;
        address caller;
        address marked;
        bool byCounted;
        uint256 doneeId;
        address doneeAccount;
        bool listed;
        uint256 m;
        uint256 amount;
        uint256 weight;
        uint256 claimed;
        uint256 takenBefore;
        address measure;
        bool valid;
    }

    function _reply(
        H storage h,
        HandView memory hv,
        DownIn memory d,
        uint256 helperSeed,
        uint256 mode
    ) internal view returns (AHandSignals.Reply memory reply) {
        mode = mode % 12;
        address signedFor = mode == 8 ? people[(actorNo[d.caller]) % N_ACTORS] : d.caller;
        uint256 signedHand = mode == 9 ? h.id + 1 : h.id;
        uint256 signedReward = mode == 11 ? d.claimed + 1 : d.claimed;
        bytes32 structHash = keccak256(abi.encode(REPLY_TYPEHASH, signedHand, signedFor, signedReward, hv.dataHash));
        reply.reward = d.claimed;
        reply.sig = _sign(mode == 10 ? WRONG_PK : REPLY_PK, _signalsDigest(structHash));
        (reply.names, reply.values) = _data(h.kind, h.author);
        d.valid = mode < 8 && (h.kind == 1 || h.kind == 2);
    }

    function downRaiser(
        uint256 handSeed,
        uint256 helperSeed,
        uint256 rewardSeed,
        uint256 mode,
        uint256 doneeSeed,
        bool byCounted
    ) external {
        H storage h = _downHand(handSeed, ENDED);
        _topAll();
        HandView memory hv = handOf(core, h.id);
        DownIn memory d;
        d.byCounted = byCounted && (doneeSeed >> 32) % 2 == 0;
        d.byWhole = (doneeSeed >> 40) % 2 == 0;
        d.caller = people[helperSeed % N_ACTORS];
        if ((d.caller == hv.raiser || (h.thanked && d.caller == h.give.signer)) && helperSeed % 8 != 0) {
            d.caller = people[(helperSeed % N_ACTORS + 1 + (d.caller == hv.raiser ? 0 : 1)) % N_ACTORS];
        }
        // out of counted mostly the helper who holds the most of it: a random one seldom holds enough
        if (d.byCounted && (helperSeed >> 8) % 4 != 0) d.caller = _richest(hv.raiser, h.give.signer);
        d.marked = hv.raiser;
        d.doneeId = _doneeId(doneeSeed);
        (d.doneeAccount, d.listed) = signals.donees(d.doneeId);

        d.claimed = rewardSeed % 4 == 0
            ? hv.reward
            : rewardSeed % 4 == 1
                ? bound(rewardSeed >> 8, 0, hv.reward)
                : rewardSeed % 4 == 2
                    ? bound(rewardSeed >> 8, 0, hv.reward < 1000 ? hv.reward : 1000)
                    : hv.reward + 1 + (rewardSeed >> 8) % 100;
        AHandSignals.Reply memory reply = _reply(h, hv, d, helperSeed, mode);
        (d.takenBefore,) = signals.downs(h.id);
        d.measure = address(signals.measure());
        Snap memory pre = _snap();
        bool ok = _call(
            OP_DOWN_RAISER,
            d.caller,
            address(signals),
            abi.encodeCall(signals.downRaiser, (h.id, reply, d.byWhole, d.byCounted, d.doneeId, bytes32("text")))
        );
        if (ok) _raiserDowned(h, hv, d, pre);
    }

    /// The actor holding the most in counted, neither of the two named.
    function _richest(address a, address b) internal view returns (address richest) {
        uint256 most;
        for (uint256 i; i < N_ACTORS; ++i) {
            address account = people[i];
            if (account == a || account == b) continue;
            if (richest == address(0) || signals.counted(account) > most) {
                (richest, most) = (account, signals.counted(account));
            }
        }
    }

    function _raiserDowned(H storage h, HandView memory hv, DownIn memory d, Snap memory pre) internal {
        require(d.valid, "a Down with a reply the reply key did not sign for it");
        require(d.claimed <= hv.reward, "a reply's reward the Hand never held");
        _window(h, hv);
        require(tokens[h.token] == d.measure, "a Down on a Hand in another token");
        require(d.caller != hv.raiser && d.caller != thankOf(core, h.id).giver, "a side downed the raiser");
        require(!gDownedBy[h.id][d.caller], "a second Down by one helper");
        gDownedBy[h.id][d.caller] = true;
        require(signals.raiserDownedBy(h.id, d.caller), "the Down is not kept");

        d.m = h.token;
        uint256 room = hv.reward / 100 - d.takenBefore;
        uint256 base = d.byWhole ? hv.reward : d.claimed;
        uint256 price = base / 100 < room ? base / 100 : room;
        d.weight = price * 1e6 / wholes[d.m];
        d.amount = d.weight * wholes[d.m] / 1e6;
        require(d.weight != 0, "a Down of nothing");
        require(d.amount <= base / 100 && d.amount <= hv.reward / 100, "a Down above 1 %");
        gRaiserTaken[h.id] += d.amount;
        (uint128 takenNow,) = signals.downs(h.id);
        require(takenNow == gRaiserTaken[h.id], "the room taken is not the sum of the Downs");
        require(takenNow <= hv.reward / 100, "Downs on the raiser above 1 % of the reward");
        _downed(d, pre);
    }

    function downGiver(uint256 handSeed, uint256 callerSeed, uint256 doneeSeed, bool byCounted) external {
        bool outOfCounted = byCounted && (doneeSeed >> 32) % 2 == 0;
        // out of counted a Hand whose asker holds the weight: on a random one it seldom does
        H storage h = _downHand(handSeed, outOfCounted ? GIVER_COUNTED : GIVER_DOWN);
        _topAll();
        HandView memory hv = handOf(core, h.id);
        DownIn memory d;
        (address askerBefore, bool giveBefore) = signals.minted(h.id);
        d.caller = callerSeed % 8 < 6
            ? (askerBefore != address(0) ? askerBefore : h.raiser)
            : people[(callerSeed >> 8) % N_ACTORS];
        d.byCounted = outOfCounted;
        d.doneeId = _doneeId(doneeSeed);
        (d.doneeAccount, d.listed) = signals.donees(d.doneeId);
        Give memory give = _giveOf(h, doneeSeed >> 16);
        d.marked = give.signer;
        address measure = address(signals.measure());
        Snap memory pre = _snap();
        bool ok = _call(
            OP_DOWN_GIVER,
            d.caller,
            address(signals),
            abi.encodeCall(signals.downGiver, (h.id, give, d.byCounted, d.doneeId, bytes32("text")))
        );
        if (!ok) return;

        require(h.thanked && give.signer == thankOf(core, h.id).giver, "a Down on a giver nobody thanked");
        require(
            askerBefore != address(0) ? d.caller == askerBefore : (hv.dataHash == bytes32(0) && d.caller == hv.raiser),
            "not the one who asked downed the giver"
        );
        _window(h, hv);
        require(tokens[h.token] == measure, "a Down on a Hand in another token");
        require(!gGiverDowned[h.id], "a second Down on the giver");
        gGiverDowned[h.id] = true;
        d.m = h.token;
        d.weight = (hv.reward / 100) * 1e6 / wholes[d.m];
        d.amount = d.weight * wholes[d.m] / 1e6;
        require(d.weight != 0, "a Down of nothing");
        require(d.amount <= hv.reward / 100, "a Down above 1 %");
        _downed(d, pre);
        _mints(h, askerBefore, giveBefore, address(0), false);
    }

    /// A Down went through: it weighs what was paid, in fresh units to a listed donee that is
    /// neither side of it, or out of the caller's own counted sum with no token moving.
    function _downed(DownIn memory d, Snap memory pre) internal {
        if (d.byCounted) {
            (uint256[3] memory paid,) = _settle(pre, d.caller, address(0));
            require(paid[0] == 0 && paid[1] == 0 && paid[2] == 0, "a Down out of counted moved a token");
            _sums(pre, address(0), 0, address(0), 0, d.caller, d.weight, d.marked, d.weight);
            gSpent += d.weight;
        } else {
            require(d.listed, "a Down paid to an unlisted donee");
            require(d.doneeAccount != d.marked && d.doneeAccount != d.caller, "a Down paid to a side of it");
            (uint256[3] memory paid, uint256[3] memory got) = _settle(pre, d.caller, d.doneeAccount);
            for (uint256 t; t < N_TOKENS; ++t) {
                require(paid[t] == (t == d.m ? d.amount : 0), "the Down took another sum");
                require(got[t] == (t == d.m ? d.amount : 0), "the donee got another sum than the Down");
            }
            require(got[d.m] * 1e6 / wholes[d.m] == d.weight, "the weight is not what the donee got");
            _sums(pre, address(0), 0, address(0), 0, address(0), 0, d.marked, d.weight);
            gFreshDown += d.weight;
            gReachedScaled += d.weight;
        }
    }

    // ───────────────────────────── the owner ─────────────────────────────

    function addDonee(uint256 seed) external {
        if (signals.doneesCount() >= 10) return;
        uint256 kind = seed % 5;
        address account;
        if (kind == 0) {
            account = makeAddr(string.concat("fund ", vm.toString(++fresh)));
        } else if (kind == 1) {
            account = people[(seed >> 8) % N_ACTORS];
        } else if (kind == 2 && people.length > N_ACTORS) {
            account = people[N_ACTORS + (seed >> 8) % (people.length - N_ACTORS)];
        } else if (kind == 3) {
            account = [address(0), address(1), address(2), address(signals), address(core)][(seed >> 8) % 5];
        } else {
            return;
        }
        bool ok = _call(OP_ADD_DONEE, owner, address(signals), abi.encodeCall(signals.addDonee, (account)));
        if (!ok) return;
        require(kind != 3, "an unpayable donee listed");
        if (!known[account]) {
            known[account] = true;
            people.push(account);
        }
    }

    function removeDonee(uint256 seed) external {
        if (seed % 3 != 0) return;
        uint256 doneeId = _doneeId(seed >> 8);
        uint256 listedBefore = signals.listedDonees();
        bool ok = _call(OP_REMOVE_DONEE, owner, address(signals), abi.encodeCall(signals.removeDonee, (doneeId)));
        if (ok) require(listedBefore > 1 && signals.listedDonees() == listedBefore - 1, "the last donee left");
    }

    function setMeasure(uint256 seed) external {
        if (seed % 4 != 0) return;
        address next = address(signals.measure()) == tokens[0] ? tokens[1] : tokens[0];
        _call(OP_SET_MEASURE, owner, address(signals), abi.encodeCall(signals.setMeasure, (IERC20(next))));
    }

    // ───────────────────────────── invariants ─────────────────────────────

    /// 👍 and 👎 are the whole root of the whole tokens of the sums; ✋, 🤝, 🙌 and 🙏 count mints.
    function checkMarks() external {
        uint256 sumCounted;
        uint256 sumDowned;
        for (uint256 i; i < people.length; ++i) {
            address account = people[i];
            uint256 counted = signals.counted(account);
            uint256 downed = signals.downed(account);
            sumCounted += counted;
            sumDowned += downed;
            uint256 up = signals.balanceOf(account, 5);
            uint256 down = signals.balanceOf(account, 6);
            require(up == _isqrt(counted / 1e6), "UP is not the root of counted");
            require(down == _isqrt(downed / 1e6), "DOWN is not the root of downed");
            require(signals.balanceOf(account, 4) == gThank[account], "SIGNAL_THANK count");
            require(signals.balanceOf(account, 3) == gGive[account], "SIGNAL_GIVE count");
            require(signals.balanceOf(account, 2) == gShake[account], "SIGNAL_SHAKE count");
            require(signals.balanceOf(account, 1) == gRaise[account], "SIGNAL_RAISE count");
            if (i >= N_ACTORS) require(counted == 0 && downed == 0, "a sum on an account that took no part");
            if (up > gMaxUp) gMaxUp = up;
            if (down > gMaxDown) gMaxDown = down;
        }
        // every counted or downed millionth traces to a millionth that reached a donee
        require(sumCounted + gSpent == gCountedIn, "counted is not what donations counted less what Downs spent");
        require(sumDowned == gSpent + gFreshDown, "downed is not the weight of the Downs");
        require(sumCounted + sumDowned <= gReachedScaled, "more counted and downed than reached donees");
    }

    /// A donee that is no actor holds exactly what Signals calls brought it; Signals holds nothing.
    function checkMoney() external view {
        for (uint256 t; t < N_TOKENS; ++t) {
            for (uint256 i = N_ACTORS; i < people.length; ++i) {
                require(IERC20(tokens[t]).balanceOf(people[i]) == gGot[tokens[t]][people[i]], "a fund's balance");
            }
        }
        _holdsNothing();
    }

    /// Per Hand: who asked never changes, one donation a side, Downs within 1 % and once each.
    function checkHands() external view {
        for (uint256 i; i < hands.length; ++i) {
            H storage h = hands[i];
            (address asker, bool give) = signals.minted(h.id);
            require(asker == gAsker[h.id] && give == gGiveMinted[h.id], "minted");
            (uint128 taken, bool againstGiver) = signals.downs(h.id);
            require(taken == gRaiserTaken[h.id] && againstGiver == gGiverDowned[h.id], "downs");
            require(taken <= handOf(core, h.id).reward / 100, "Downs on the raiser above 1 %");
            (uint64 asked,) = signals.donations(h.id);
            (uint64 given,) = signals.giverDonations(h.id);
            require((asked != 0) == gDonated[h.id][0] && (given != 0) == gDonated[h.id][1], "donations");
            if (!h.thanked) {
                require(asker == address(0) && !give && asked == 0 && given == 0 && !againstGiver, "unthanked");
            }
        }
    }

    function handsCount() external view returns (uint256) {
        return hands.length;
    }

    function revertKindsCount() external view returns (uint256) {
        return revertKinds.length;
    }

    /// One line of numbers: calls and successes per operation, then the ghosts.
    function statsLine() external view returns (string memory line) {
        for (uint256 op; op < OPS; ++op) {
            line = string.concat(line, vm.toString(calls[op]), "/", vm.toString(oks[op]), " ");
        }
        line = string.concat(
            line,
            "| hands ",
            vm.toString(hands.length),
            " downs ",
            vm.toString(gDownsOk),
            " edge ",
            vm.toString(gDownsAtEdge),
            " short ",
            vm.toString(gSwapShort)
        );
        line = string.concat(
            line,
            " countedIn ",
            vm.toString(gCountedIn),
            " spent ",
            vm.toString(gSpent),
            " fresh ",
            vm.toString(gFreshDown),
            " maxUp ",
            vm.toString(gMaxUp),
            " maxDown ",
            vm.toString(gMaxDown),
            " |"
        );
        for (uint256 k; k < revertKinds.length; ++k) {
            line = string.concat(
                line, " ", vm.toString(abi.encodePacked(revertKinds[k])), ":", vm.toString(revertsBy[revertKinds[k]])
            );
        }
    }
}

interface IPoolManagerLiquidity {
    struct PoolKey {
        address currency0;
        address currency1;
        uint24 fee;
        int24 tickSpacing;
        address hooks;
    }

    struct ModifyLiquidityParams {
        int24 tickLower;
        int24 tickUpper;
        int256 liquidityDelta;
        bytes32 salt;
    }

    function initialize(PoolKey memory key, uint160 sqrtPriceX96) external returns (int24 tick);
    function unlock(bytes calldata data) external returns (bytes memory);
    function modifyLiquidity(
        PoolKey memory key,
        ModifyLiquidityParams memory params,
        bytes calldata hookData
    ) external returns (int256 callerDelta, int256 feesAccrued);
    function sync(address currency) external;
    function settle() external payable returns (uint256 paid);
}

interface IV3PoolFactory {
    function createPool(address tokenA, address tokenB, uint24 fee) external returns (address pool);
}

interface IV3PoolMint {
    function initialize(uint160 sqrtPriceX96) external;
    function mint(
        address recipient,
        int24 lower,
        int24 upper,
        uint128 amount,
        bytes calldata data
    ) external returns (uint256, uint256);
    function token0() external view returns (address);
    function token1() external view returns (address);
}

/// Opens the real Uniswap v3 and v4 pools of the fork for the campaign's three tokens, one whole
/// token for one whole token everywhere, about a million a side over every price.
contract SignalsPools {
    IV3PoolFactory constant FACTORY = IV3PoolFactory(0x33128a8fC17869897dcE68Ed026d694621f6FDfD);
    IPoolManagerLiquidity constant MANAGER = IPoolManagerLiquidity(0x498581fF718922c3f8e6A244956aF099B2652b2b);

    IPoolManagerLiquidity.PoolKey key;
    int256 liquidity;

    function open(address a, uint256 wholeA, address b, uint256 wholeB) external {
        (address t0, uint256 w0, address t1, uint256 w1) = a < b ? (a, wholeA, b, wholeB) : (b, wholeB, a, wholeA);
        uint160 price = w0 == w1
            ? uint160(79228162514264337593543950336)
            : w0 > w1 ? uint160(79228162514264337593543) : uint160(79228162514264337593543950336000000);
        liquidity = w0 == w1 ? int256(1e24) : int256(1e18);

        address pool = FACTORY.createPool(t0, t1, 10_000);
        IV3PoolMint(pool).initialize(price);
        IV3PoolMint(pool).mint(address(this), -887_200, 887_200, uint128(uint256(liquidity)), "");

        key = IPoolManagerLiquidity.PoolKey(t0, t1, 10_000, 200, address(0));
        MANAGER.initialize(key, price);
        MANAGER.unlock("");
    }

    function uniswapV3MintCallback(uint256 amount0, uint256 amount1, bytes calldata) external {
        if (amount0 != 0) IERC20(IV3PoolMint(msg.sender).token0()).transfer(msg.sender, amount0);
        if (amount1 != 0) IERC20(IV3PoolMint(msg.sender).token1()).transfer(msg.sender, amount1);
    }

    function unlockCallback(bytes calldata) external returns (bytes memory) {
        (int256 delta,) = MANAGER.modifyLiquidity(
            key, IPoolManagerLiquidity.ModifyLiquidityParams(-887_200, 887_200, liquidity, bytes32(0)), ""
        );
        _pay(key.currency0, -int256(int128(delta >> 128)));
        _pay(key.currency1, -int256(int128(delta)));
        return "";
    }

    function _pay(address currency, int256 owed) internal {
        if (owed <= 0) return;
        MANAGER.sync(currency);
        IERC20(currency).transfer(address(MANAGER), uint256(owed));
        MANAGER.settle();
    }
}

/// Signals under random calls of eight actors over three tokens, with the measure switched and
/// funds listed and dropped mid-run. Without `BASE_RPC_URL` (or with
/// `SIGNALS_INVARIANT_LOCAL=true`) it runs on mock tokens alone and swapped donations are
/// skipped; with it, on a copy of Base at a pinned block: real USDC as the six-decimal token and
/// Uniswap's own SwapRouter02 and PoolManager, with pools the test opens for its tokens. Nothing
/// of Uniswap is mocked. The gate runs it at the profile's 64 runs of depth 128; a long run,
/// about 450 000 calls, from `contracts`:
///   SIGNALS_INVARIANT_LOCAL=true FOUNDRY_INVARIANT_RUNS=1500 FOUNDRY_INVARIANT_DEPTH=300 \
///     forge test --match-contract SignalsInvariantTest --match-test invariant_signals
/// and the same with `BASE_RPC_URL` set and `SIGNALS_INVARIANT_LOCAL` left out for the copy of
/// Base. `test_soak` prints calls and refusals per operation (`-vv`).
contract SignalsInvariantTest is Test {
    uint256 constant BLOCK = 63_479_000;
    address constant USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
    address constant ROUTER = 0x2626664c2603336E57B271c5C0b26F421741e481;
    address constant POOL_MANAGER = 0x498581fF718922c3f8e6A244956aF099B2652b2b;

    AHandCore core;
    AHandSignals signals;
    SignalsHandler handler;
    address owner = makeAddr("owner");
    bool forked;
    address six;

    function setUp() public {
        string memory rpc = vm.envOr("BASE_RPC_URL", string(""));
        forked = bytes(rpc).length != 0 && !vm.envOr("SIGNALS_INVARIANT_LOCAL", false);
        if (forked) vm.createSelectFork(rpc, BLOCK);

        six = forked ? USDC : address(new MockUSD());
        address eighteen = address(new MockDollar18());
        address other = address(new MockDollar18());
        address router = forked ? ROUTER : makeAddr("router");
        address manager = forked ? POOL_MANAGER : makeAddr("manager");

        core = new AHandCore();
        signals = new AHandSignals(
            core, owner, IERC20(six), ISwapRouter02(router), IPoolManager(manager), IAHandSignalsMeta(makeAddr("meta"))
        );
        handler = new SignalsHandler(core, signals, owner, [six, eighteen, other], forked, router, manager);
        vm.startPrank(owner);
        signals.addDonee(makeAddr("fund one"));
        signals.addDonee(makeAddr("fund two"));
        vm.stopPrank();
        handler.watch(makeAddr("fund one"));
        handler.watch(makeAddr("fund two"));

        if (forked) {
            SignalsPools pools = new SignalsPools();
            deal(six, address(pools), 1e14);
            MockDollar18(eighteen).mint(address(pools), 1e32);
            MockDollar18(other).mint(address(pools), 1e32);
            pools.open(six, 1e6, eighteen, 1e18);
            pools.open(six, 1e6, other, 1e18);
            pools.open(eighteen, 1e18, other, 1e18);
        }

        // One sender: the handler names every caller itself, and on a fork each new random sender
        // would be asked of the node.
        targetSender(makeAddr("the campaign"));
        targetContract(address(handler));
        bytes4[] memory selectors = new bytes4[](25);
        selectors[0] = handler.raise.selector;
        selectors[1] = handler.fund.selector;
        selectors[2] = handler.extend.selector;
        selectors[3] = handler.thank.selector;
        selectors[4] = handler.refund.selector;
        selectors[5] = handler.warp.selector;
        selectors[6] = handler.warpToEdge.selector;
        selectors[7] = handler.mintThank.selector;
        selectors[8] = handler.mintThankByAuthor.selector;
        selectors[9] = handler.mintGive.selector;
        selectors[10] = handler.donate.selector;
        selectors[11] = handler.donateV3.selector;
        selectors[12] = handler.donateV4.selector;
        selectors[13] = handler.downRaiser.selector;
        selectors[14] = handler.downGiver.selector;
        selectors[15] = handler.addDonee.selector;
        selectors[16] = handler.removeDonee.selector;
        selectors[17] = handler.setMeasure.selector;
        selectors[18] = handler.raiseAgain.selector;
        selectors[19] = handler.thankAgain.selector;
        selectors[20] = handler.donateAgain.selector;
        selectors[21] = handler.downRaiserAgain.selector;
        selectors[22] = handler.downGiverAgain.selector;
        selectors[23] = handler.mintRaise.selector;
        selectors[24] = handler.mintShake.selector;
        targetSelector(FuzzSelector(address(handler), selectors));
    }

    /// One campaign for all of it, checked after every call:
    /// UP = floor(sqrt(counted / 1e6)) and DOWN likewise for every account, the thank Signals
    /// count mints, and every counted or downed millionth traces to one that reached a donee;
    /// Signals holds no token and no allowance, and a fund holds exactly what Signals calls paid
    /// it; per Hand the asker never changes, one donation a side, one Down a helper and one on
    /// the giver, Downs on the raiser within 1 % of the reward. The rules of each single call
    /// (window, price, who pays whom) are checked in the handler as the call goes through.
    function invariant_signals() public {
        handler.checkMarks();
        handler.checkMoney();
        handler.checkHands();
    }

    /// The same handler driven by the test's own dice, so the numbers can be printed: calls and
    /// successes per operation and every kind of refusal met. `SIGNALS_SOAK_STEPS` and
    /// `SIGNALS_SOAK_SEED` set its length and its dice. It is one call whose gas grows faster
    /// than its steps: the 400 steps of the default take about 270 M, 1000 about 960 M, 2000
    /// about 2.8 B, and from about 1100 steps on it reverts at Foundry's default gas limit
    /// (2^30, about 1.07 B). A longer run needs a raised `FOUNDRY_GAS_LIMIT`, e.g.
    /// `FOUNDRY_GAS_LIMIT=18446744073709551615`.
    function test_soak() public {
        uint256 steps = vm.envOr("SIGNALS_SOAK_STEPS", uint256(400));
        uint256 seed = vm.envOr("SIGNALS_SOAK_SEED", uint256(1));
        for (uint256 step; step < steps; ++step) {
            uint256 r = uint256(keccak256(abi.encode(seed, step)));
            (uint256 a, uint256 b, uint256 c, uint256 d, uint256 e) = (
                uint256(keccak256(abi.encode(r, 1))),
                uint256(keccak256(abi.encode(r, 2))),
                uint256(keccak256(abi.encode(r, 3))),
                uint256(keccak256(abi.encode(r, 4))),
                uint256(keccak256(abi.encode(r, 5)))
            );
            uint256 dice = r % 100;
            if (dice < 11) handler.raise(a, b, c, d, e, a >> 128);
            else if (dice < 22) handler.thank(a, b, c);
            else if (dice < 26) handler.fund(a, b);
            else if (dice < 29) handler.extend(a, b);
            else if (dice < 32) handler.refund(a, b);
            else if (dice < 39) handler.warp(a);
            else if (dice < 42) handler.warpToEdge(a, b - ((b >> 8) % 5 << 8)); // one that acts
            else if (dice < 46) handler.mintThank(a, b, c);
            else if (dice < 51) handler.mintThankByAuthor(a, b, c);
            else if (dice < 54) handler.mintGive(a, b, c);
            else if (dice < 64) handler.donate(a, b, c);
            else if (dice < 69) handler.donateV3(a, b, c, d, e);
            else if (dice < 74) handler.donateV4(a, b, c, d, e);
            else if (dice < 86) handler.downRaiser(a, b, c, d, e, (a >> 200) % 2 == 0);
            else if (dice < 94) handler.downGiver(a, b, c, (a >> 200) % 2 == 0);
            else if (dice < 96) handler.addDonee(a);
            else if (dice < 97) handler.removeDonee(a);
            else if (dice < 98) handler.setMeasure(a);
            else if (dice < 99) handler.mintShake(a, b, c);
            else handler.mintRaise(a, b);

            if (step % 8 == 0 || step + 1 == steps) {
                handler.checkMarks();
                handler.checkMoney();
                handler.checkHands();
            }
        }
        console.log(handler.statsLine());
        // the default dice reach what the campaign is there to reach, not only its refusals
        if (seed == 1 && steps >= 400) {
            assertGt(handler.oks(4), 0, "no refund went through"); // OP_REFUND
            assertGt(handler.gSpent(), 0, "no Down out of counted went through");
            assertGt(handler.oks(17), 0, "no SIGNAL_RAISE minted");
            assertGt(handler.oks(18), 0, "no SIGNAL_SHAKE minted");
            assertGt(handler.gDownsAtEdge(), 0, "no Down in the last second of a window");
        }
    }

    function _thankedHand(
        address raiser,
        uint256 giverKey,
        uint256 reward
    ) internal returns (uint256 id, Give memory give) {
        vm.startPrank(raiser);
        id = core.raise(six, reward, uint40(block.timestamp + 1 days), vm.addr(0xA0A0), 200, 0, bytes32(0));
        give = Give(vm.addr(giverKey), vm.addr(giverKey), 10_000, bytes32(0), keccak256("answer"));
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(0xA0A0, digest);
        (uint8 v2, bytes32 r2, bytes32 s2) = vm.sign(giverKey, digest);
        core.thank(
            id,
            new SignedShake[](0),
            SignedGive(give, abi.encodePacked(r, s, v), abi.encodePacked(r2, s2, v2)),
            bytes32(0)
        );
        vm.stopPrank();
    }

    /// The step of the root, to the millionth, which dice do not hit: a donation that leaves
    /// counted one millionth under k whole squared, exactly on it, or one over, gives k - 1, k
    /// and k Up; a Down paid out of counted that takes it back across the step burns one.
    function testFuzz_upAtEachStep(uint256 k, uint256 d, uint256 w) public {
        vm.skip(forked);
        k = bound(k, 1, 3000);
        d = bound(d, 0, 2);
        w = bound(w, 1, 3);
        address raiser = makeAddr("step raiser");
        MockUSD(six).mint(raiser, type(uint128).max);
        vm.startPrank(raiser);
        IERC20(six).approve(address(core), type(uint256).max);
        IERC20(six).approve(address(signals), type(uint256).max);
        vm.stopPrank();

        uint256 target = k * k * 1e6 + d - 1; // what the asking half must come to
        (uint256 id, Give memory give) = _thankedHand(raiser, 0x61, 2 * target * 100);
        vm.prank(raiser);
        signals.donate(id, give, 1);
        assertEq(signals.counted(raiser), target);
        assertEq(signals.counted(give.signer), target);
        assertEq(signals.balanceOf(raiser, 5), d == 0 ? k - 1 : k, "Up at the step");
        assertEq(signals.balanceOf(give.signer, 5), d == 0 ? k - 1 : k, "the giver's Up at the step");

        // a Down on another Hand's giver, w millionths out of counted
        (uint256 second, Give memory other) = _thankedHand(raiser, 0x62, w * 100);
        vm.prank(raiser);
        signals.downGiver(second, other, true, 0, "text");
        uint256 left = target - w;
        assertEq(signals.counted(raiser), left);
        assertEq(signals.balanceOf(raiser, 5), left >= k * k * 1e6 ? k : k - 1, "Up after the spend");
        assertEq(signals.downed(other.signer), w);
        assertEq(IERC20(six).balanceOf(makeAddr("fund one")), 2 * target, "only the donation reached the fund");
    }
}
