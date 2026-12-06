// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {EIP7702Utils} from "@openzeppelin/contracts/account/utils/EIP7702Utils.sol";

import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandGuard} from "../src/guard/AHandGuard.sol";
import {AHandGuardFactory} from "../src/guard/AHandGuardFactory.sol";
import {
    IAHandGuard,
    IAHandGuardFactory,
    RaiseArgs,
    Terms,
    PICK_TYPEHASH,
    AWARD_TYPEHASH,
    IHandNameReader
} from "../src/guard/IAHandGuard.sol";
import {DeployGuard} from "../script/DeployGuard.s.sol";
import {StandHandNameReader} from "../src/guard/StandHandNameReader.sol";

import {BlacklistToken} from "./mocks/BlacklistToken.sol";
import {KeyAccount} from "./mocks/KeyAccount.sol";
import {digestOf, giveStructHash, shakeStructHash, handOf, thankOf, HandView, ThankView} from "./Helpers.sol";

/// Circle's FiatToken, as far as the fork tests need it.
interface IFiatToken {
    function blacklister() external view returns (address);
    function blacklist(address account) external;
    function unBlacklist(address account) external;
}

/// A Hand name reader the test sets: the key of each Hand, or a revert for every Hand.
contract MockHandNames is IHandNameReader {
    mapping(uint256 handId => address) public key;
    mapping(uint256 handId => uint256) public until;
    bool public reverts;

    function set(uint256 handId, address k, uint256 end) external {
        key[handId] = k;
        until[handId] = end;
    }

    function setReverts(bool r) external {
        reverts = r;
    }

    function keyOf(uint256 handId) external view returns (address) {
        require(!reverts, "reader down");
        return block.timestamp < until[handId] ? key[handId] : address(0);
    }
}

/// The guard's tests, written once over an abstract chain: `GuardTest` runs them on a fresh local
/// Core with a blocking mock dollar, `GuardForkTest` on a fork of Base Sepolia against the Core
/// deployed there and Circle's USDC.
abstract contract GuardBase is Test {
    uint256 constant OWNER_PK = 0x0A11CE;
    uint256 constant ROOT_PK = 0x2007;
    uint256 constant NEXT_PK = 0x4E57;
    uint256 constant GIVER_PK = 0x6177E2;
    uint256 constant K_PK = uint256(keccak256("aHand guard test K")); // a fresh key: 0x7E7E is a 7702 account on Sepolia
    uint256 constant STRANGER_PK = 0xBAD;

    uint256 constant REWARD = 5e6;
    uint16 constant GAS_K = 250;
    uint16 constant FLOOR = 8000;
    bytes32 constant ASK = keccak256("ask");
    bytes32 constant ANSWER = keccak256("answer");
    bytes32 constant CARDS = keccak256("cards");
    bytes32 constant RULE = keccak256("rule");

    AHandCore core;
    address usdc;
    AHandGuardFactory factory;
    AHandGuard guard;
    IHandNameReader names;

    address owner;
    address root;
    address next;
    address giver;
    address k;
    address shaker = makeAddr("shaker");
    address relayer = makeAddr("relayer");

    uint40 expiry;
    uint40 deadline;

    /// Sets `core` and `usdc`.
    function _chain() internal virtual;
    /// Gives `to` `amount` more dollars.
    function _mint(address to, uint256 amount) internal virtual;
    /// Makes the dollar refuse transfers to `who`, or accept them again.
    function _block(address who, bool blocked) internal virtual;
    /// Sets `names`.
    function _reader() internal virtual;
    /// Points the name of Hand `id` at `key` until `until`.
    function _nameHand(uint256 id, address key, uint40 until) internal virtual;

    function _nameHand(uint256 id) internal {
        _nameHand(id, k, expiry);
    }

    function setUp() public virtual {
        _chain();
        owner = vm.addr(OWNER_PK);
        root = vm.addr(ROOT_PK);
        next = vm.addr(NEXT_PK);
        giver = vm.addr(GIVER_PK);
        k = vm.addr(K_PK);
        expiry = uint40(block.timestamp + 7 days);
        deadline = uint40(block.timestamp + 3 days);

        _reader();
        factory = new AHandGuardFactory(core, usdc, names);
        guard = AHandGuard(factory.create(owner));
        _fundOwner(owner, address(guard));
    }

    function _fundOwner(address who, address spender) internal {
        _mint(who, 10 * REWARD);
        vm.prank(who);
        IERC20(usdc).approve(spender, type(uint256).max);
    }

    function _args() internal view returns (RaiseArgs memory) {
        return RaiseArgs(usdc, REWARD, expiry, root, GAS_K, FLOOR, ASK);
    }

    function _terms(bool autoAward) internal view returns (Terms memory) {
        return Terms(k, deadline, autoAward, RULE);
    }

    function _raise() internal returns (uint256) {
        return _raiseWith(guard, owner, true);
    }

    function _raiseWith(AHandGuard g, address who, bool autoAward) internal returns (uint256 id) {
        vm.prank(who);
        id = g.raise(_args(), _terms(autoAward));
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    /// A route of one Shake: the root key passes the Hand to `next`, keeping 10% for `shaker`.
    function _route(uint256 id) internal view returns (SignedShake[] memory shakes) {
        shakes = new SignedShake[](1);
        shakes[0].shake = Shake(next, shaker, 10_000, 9000, keccak256("shake"));
        shakes[0].keySig = _sign(ROOT_PK, digestOf(address(core), shakeStructHash(core, id, shakes[0].shake)));
    }

    /// The Give at the end of `_route(id)`, signed by `next` and by the signer with `signerKey`, paying `payee`.
    function _giveFrom(
        uint256 id,
        SignedShake[] memory shakes,
        uint256 signerKey,
        address payee
    ) internal view returns (SignedGive memory sg) {
        bytes32 routeHash = keccak256(abi.encode(bytes32(0), shakeStructHash(core, id, shakes[0].shake)));
        sg.give = Give(vm.addr(signerKey), payee, 9000, routeHash, ANSWER);
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, sg.give));
        sg.keySig = _sign(NEXT_PK, digest);
        sg.giverSig = _sign(signerKey, digest);
    }

    function _give(uint256 id, SignedShake[] memory shakes) internal view returns (SignedGive memory) {
        return _giveFrom(id, shakes, GIVER_PK, giver);
    }

    function _giveHash(uint256 id, SignedGive memory sg) internal view returns (bytes32) {
        return giveStructHash(core, id, sg.give);
    }

    /// The guard's EIP-712 digest of a Pick or an Award, written out by hand.
    function _guardDigest(
        address g,
        bytes32 typeHash,
        uint256 id,
        bytes32 giveHash,
        bytes32 cards
    ) internal view returns (bytes32) {
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("aHand"),
                keccak256("guard/1"),
                block.chainid,
                g
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", domain, keccak256(abi.encode(typeHash, id, giveHash, cards))));
    }

    function _pick(
        uint256 key,
        address g,
        uint256 id,
        bytes32 giveHash,
        bytes32 cards
    ) internal view returns (bytes memory) {
        return _sign(key, _guardDigest(g, PICK_TYPEHASH, id, giveHash, cards));
    }

    function _award(uint256 key, uint256 id, bytes32 giveHash, bytes32 cards) internal view returns (bytes memory) {
        return _awardOf(key, address(guard), id, giveHash, cards);
    }

    /// An Award of the guard `g`.
    function _awardOf(
        uint256 key,
        address g,
        uint256 id,
        bytes32 giveHash,
        bytes32 cards
    ) internal view returns (bytes memory) {
        return _sign(key, _guardDigest(g, AWARD_TYPEHASH, id, giveHash, cards));
    }

    /// A chain with no Hand names: a factory over the zero reader and the owner's guard from it, funded.
    function _guardWithNoReader() internal returns (AHandGuardFactory f, AHandGuard g) {
        f = new AHandGuardFactory(core, usdc, IHandNameReader(address(0)));
        g = AHandGuard(f.create(owner));
        _fundOwner(owner, address(g));
    }

    function _assertPaid(uint256 id, bytes32 tag) internal view {
        assertEq(IERC20(usdc).balanceOf(shaker), REWARD / 10, "shaker margin");
        assertEq(IERC20(usdc).balanceOf(giver), REWARD - REWARD / 10, "giver rest");
        ThankView memory t = thankOf(core, id);
        assertEq(t.dataHash, tag, "thank data hash");
        assertEq(t.giver, giver);
    }

    function _pickTag(bytes32 cards) internal pure returns (bytes32) {
        return keccak256(abi.encode("ahand.guard/pick", cards));
    }

    function _awardTag(bytes32 cards) internal pure returns (bytes32) {
        return keccak256(abi.encode("ahand.guard/award", cards));
    }

    /*//////////////////////////// factory ////////////////////////////*/

    function test_factory_predictsTheCloneAddress() public {
        address other = makeAddr("other");
        address predicted = factory.guardOf(other);
        assertEq(predicted.code.length, 0);
        assertFalse(factory.isGuard(predicted));

        vm.expectEmit(address(factory));
        emit IAHandGuardFactory.GuardCreated(other, predicted);
        vm.prank(relayer); // anyone creates anyone's guard
        assertEq(factory.create(other), predicted);

        assertTrue(factory.isGuard(predicted));
        assertEq(AHandGuard(predicted).owner(), other);
        // EIP-1167: 45 bytes that name the implementation
        assertEq(
            predicted.code,
            abi.encodePacked(hex"363d3d373d3d3d363d73", factory.IMPL(), hex"5af43d82803e903d91602b57fd5bf3")
        );
    }

    function test_factory_createIsIdempotent() public {
        vm.recordLogs();
        assertEq(factory.create(owner), address(guard));
        assertEq(vm.getRecordedLogs().length, 0);
        assertEq(guard.owner(), owner);
    }

    /// A factory with no reader makes clones as any other: one per owner, at its own addresses, and they raise.
    function test_factory_takesZeroReader() public {
        (AHandGuardFactory f, AHandGuard g) = _guardWithNoReader();
        assertEq(address(f.NAMES()), address(0));
        assertEq(address(g.names()), address(0));
        assertEq(address(AHandGuard(f.IMPL()).names()), address(0));
        assertEq(address(f.CORE()), address(core));
        assertEq(f.USDC(), usdc);

        assertEq(address(g), f.guardOf(owner));
        assertTrue(address(g) != address(guard));
        assertTrue(f.isGuard(address(g)));
        assertFalse(factory.isGuard(address(g)));
        assertEq(g.owner(), owner);
        assertEq(g.factory(), address(f));
        assertEq(
            address(g).code, abi.encodePacked(hex"363d3d373d3d3d363d73", f.IMPL(), hex"5af43d82803e903d91602b57fd5bf3")
        );

        address other = makeAddr("other");
        address predicted = f.guardOf(other);
        vm.expectEmit(address(f));
        emit IAHandGuardFactory.GuardCreated(other, predicted);
        vm.prank(relayer);
        assertEq(f.create(other), predicted);
        assertEq(AHandGuard(predicted).owner(), other);
        vm.expectRevert(IAHandGuardFactory.ZeroOwner.selector);
        f.create(address(0));

        uint256 id = _raiseWith(g, owner, true);
        assertEq(handOf(core, id).raiser, address(g));
        assertEq(g.terms(id).mod, k);
        assertTrue(g.terms(id).autoAward);
    }

    function test_factory_refusesZeroOwner() public {
        vm.expectRevert(IAHandGuardFactory.ZeroOwner.selector);
        factory.create(address(0));
    }

    function test_factory_showsTheFloors() public view {
        assertEq(factory.FLOOR_BPS(), 8000);
        assertEq(factory.MIN_GAS_K(), 250);
        assertEq(factory.MIN_REWARD(), 1e6);
        assertEq(factory.MIN_AWARD_WINDOW(), 6 hours);
        assertEq(address(factory.CORE()), address(core));
        assertEq(factory.USDC(), usdc);
        assertEq(address(guard.core()), address(core));
        assertEq(guard.usdc(), usdc);
        assertEq(guard.factory(), address(factory));
        assertEq(address(guard.names()), address(names));
        assertEq(address(factory.NAMES()), address(names));
        assertFalse(factory.isGuard(factory.IMPL()));
    }

    function test_initialize_onlyFactoryOnlyOnce() public {
        vm.expectRevert(IAHandGuard.NotFactory.selector);
        guard.initialize(relayer);

        vm.prank(address(factory));
        vm.expectRevert(IAHandGuard.Initialized.selector);
        guard.initialize(relayer);

        AHandGuard impl = AHandGuard(factory.IMPL());
        vm.expectRevert(IAHandGuard.NotFactory.selector);
        impl.initialize(relayer);
        assertEq(impl.owner(), address(0));
    }

    /*//////////////////////////// raise ////////////////////////////*/

    function test_raise_guardIsTheRaiser() public {
        uint256 before = IERC20(usdc).balanceOf(owner);
        uint256 expected = core.handsCount() + 1;

        vm.expectEmit(address(guard));
        emit IAHandGuard.GuardedRaise(expected, _terms(true));
        uint256 id = _raise();

        assertEq(id, expected);
        HandView memory hand = handOf(core, id);
        assertEq(hand.raiser, address(guard));
        assertEq(hand.token, usdc);
        assertEq(hand.reward, REWARD);
        assertEq(hand.expiry, expiry);
        assertEq(hand.rootKey, root);
        assertEq(hand.payoutGasK, GAS_K);
        assertEq(hand.minClaimBps, FLOOR);
        assertEq(hand.dataHash, ASK);
        assertEq(IERC20(usdc).balanceOf(owner), before - REWARD);
        assertEq(IERC20(usdc).balanceOf(address(guard)), 0);
        assertEq(IERC20(usdc).allowance(address(guard), address(core)), 0);

        Terms memory t = guard.terms(id);
        assertEq(t.mod, k);
        assertEq(t.deadline, deadline);
        assertTrue(t.autoAward);
        assertEq(t.ruleHash, RULE);
    }

    function test_raise_onlyOwner() public {
        _fundOwner(relayer, address(guard));
        vm.prank(relayer);
        vm.expectRevert(IAHandGuard.NotOwner.selector);
        guard.raise(_args(), _terms(true));
    }

    function test_raise_floors() public {
        RaiseArgs memory r = _args();
        Terms memory t = _terms(true);
        vm.startPrank(owner);

        r.token = address(core);
        vm.expectRevert(IAHandGuard.NotToken.selector);
        guard.raise(r, t);
        r = _args();

        r.reward = 1e6 - 1;
        vm.expectRevert(IAHandGuard.BelowReward.selector);
        guard.raise(r, t);
        r = _args();

        r.payoutGasK = 249;
        vm.expectRevert(IAHandGuard.BelowGas.selector);
        guard.raise(r, t);
        r = _args();

        r.minClaimBps = 7999;
        vm.expectRevert(IAHandGuard.BelowFloor.selector);
        guard.raise(r, t);
        r = _args();

        t.deadline = uint40(block.timestamp);
        vm.expectRevert(IAHandGuard.DeadlineOutOfRange.selector);
        guard.raise(r, t);

        t.deadline = expiry - 6 hours + 1;
        vm.expectRevert(IAHandGuard.DeadlineOutOfRange.selector);
        guard.raise(r, t);
        t = _terms(true);

        t.mod = address(0);
        vm.expectRevert(IAHandGuard.NoMod.selector);
        guard.raise(r, t);
        t = _terms(true);

        // the edges themselves pass
        r.reward = 1e6;
        t.deadline = expiry - 6 hours;
        guard.raise(r, t);
        vm.stopPrank();
    }

    /*//////////////////////////// pick ////////////////////////////*/

    function test_pick_relayerSubmits() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes32 giveHash = _giveHash(id, sg);
        assertEq(
            guard.pickDigest(id, giveHash, CARDS), _guardDigest(address(guard), PICK_TYPEHASH, id, giveHash, CARDS)
        );

        vm.expectEmit(address(guard));
        emit IAHandGuard.Picked(id, giveHash, CARDS, false);
        vm.prank(relayer);
        guard.thankPicked(id, shakes, sg, CARDS, _pick(OWNER_PK, address(guard), id, giveHash, CARDS));

        _assertPaid(id, _pickTag(CARDS));
        assertEq(thankOf(core, id).giveHash, giveHash);
    }

    function test_pick_giverSubmits() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes memory sig = _pick(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS);

        vm.prank(giver);
        guard.thankPicked(id, shakes, sg, CARDS, sig);
        _assertPaid(id, _pickTag(CARDS));
    }

    function test_pick_ownerSubmits() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes memory sig = _pick(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS);

        vm.prank(owner);
        guard.thankPicked(id, shakes, sg, CARDS, sig);
        _assertPaid(id, _pickTag(CARDS));
    }

    function test_pick_badPick() public {
        uint256 id = _raise();
        uint256 other = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes32 giveHash = _giveHash(id, sg);

        // the Pick of another Hand
        bytes memory sig = _pick(OWNER_PK, address(guard), other, giveHash, CARDS);
        vm.expectRevert(IAHandGuard.BadPick.selector);
        guard.thankPicked(id, shakes, sg, CARDS, sig);

        // another cardsHash
        sig = _pick(OWNER_PK, address(guard), id, giveHash, CARDS);
        vm.expectRevert(IAHandGuard.BadPick.selector);
        guard.thankPicked(id, shakes, sg, keccak256("other cards"), sig);

        // another Give
        sig = _pick(OWNER_PK, address(guard), id, keccak256("other give"), CARDS);
        vm.expectRevert(IAHandGuard.BadPick.selector);
        guard.thankPicked(id, shakes, sg, CARDS, sig);

        // signed by someone else, the mod included
        sig = _pick(STRANGER_PK, address(guard), id, giveHash, CARDS);
        vm.expectRevert(IAHandGuard.BadPick.selector);
        guard.thankPicked(id, shakes, sg, CARDS, sig);
        sig = _pick(K_PK, address(guard), id, giveHash, CARDS);
        vm.expectRevert(IAHandGuard.BadPick.selector);
        guard.thankPicked(id, shakes, sg, CARDS, sig);

        // for another guard: the domain names the guard
        sig = _pick(OWNER_PK, factory.guardOf(relayer), id, giveHash, CARDS);
        vm.expectRevert(IAHandGuard.BadPick.selector);
        guard.thankPicked(id, shakes, sg, CARDS, sig);

        // garbage
        vm.expectRevert(IAHandGuard.BadPick.selector);
        guard.thankPicked(id, shakes, sg, CARDS, hex"1234");

        // the right one still passes
        sig = _pick(OWNER_PK, address(guard), id, giveHash, CARDS);
        guard.thankPicked(id, shakes, sg, CARDS, sig);
        _assertPaid(id, _pickTag(CARDS));
    }

    function test_pick_replayRefused() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes memory sig = _pick(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS);
        guard.thankPicked(id, shakes, sg, CARDS, sig);

        vm.expectRevert(AHandCore.NotOpen.selector);
        guard.thankPicked(id, shakes, sg, CARDS, sig);
    }

    function test_pick_ownerGive() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);

        // the owner signs the Give
        SignedGive memory sg = _giveFrom(id, shakes, OWNER_PK, giver);
        bytes memory sig = _pick(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS);
        vm.expectRevert(IAHandGuard.OwnerGive.selector);
        guard.thankPicked(id, shakes, sg, CARDS, sig);

        // the mod signs the Give
        sg = _giveFrom(id, shakes, K_PK, giver);
        sig = _pick(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS);
        vm.expectRevert(IAHandGuard.OwnerGive.selector);
        guard.thankPicked(id, shakes, sg, CARDS, sig);

        // the owner is the payee
        sg = _giveFrom(id, shakes, GIVER_PK, owner);
        sig = _pick(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS);
        vm.expectRevert(IAHandGuard.OwnerGive.selector);
        guard.thankPicked(id, shakes, sg, CARDS, sig);
    }

    function test_pick_notGuarded() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes memory sig = _pick(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS);

        // a Hand this guard never raised
        vm.expectRevert(IAHandGuard.NotGuarded.selector);
        guard.thankPicked(id + 1000, shakes, sg, CARDS, sig);
    }

    function test_pick_coreRefusesABrokenRoute() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes memory sig = _pick(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS);
        sg.giverSig = _sign(STRANGER_PK, keccak256("x"));
        vm.expectRevert(AHandCore.InvalidGiverSig.selector);
        guard.thankPicked(id, shakes, sg, CARDS, sig);
    }

    function test_pick_afterDeadlineUntilExpiry() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes memory sig = _pick(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS);

        vm.warp(expiry);
        vm.expectRevert(AHandCore.Expired.selector);
        guard.thankPicked(id, shakes, sg, CARDS, sig);

        vm.warp(expiry - 1);
        guard.thankPicked(id, shakes, sg, CARDS, sig);
        _assertPaid(id, _pickTag(CARDS));
    }

    /// The owner's account is an ERC-1271 contract wallet: its key's signature passes through the wallet.
    function test_pick_erc1271Owner() public {
        KeyAccount wallet = new KeyAccount(owner);
        AHandGuard g = AHandGuard(factory.create(address(wallet)));
        _fundOwner(address(wallet), address(g));
        uint256 id = _raiseWith(g, address(wallet), true);

        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes32 giveHash = _giveHash(id, sg);

        vm.expectRevert(IAHandGuard.BadPick.selector);
        g.thankPicked(id, shakes, sg, CARDS, _pick(STRANGER_PK, address(g), id, giveHash, CARDS));

        vm.prank(relayer);
        g.thankPicked(id, shakes, sg, CARDS, _pick(OWNER_PK, address(g), id, giveHash, CARDS));
        _assertPaid(id, _pickTag(CARDS));
    }

    /// The delegate an EIP-7702 owner points at in `test_pick_eip7702Owner`.
    function _delegate() internal virtual returns (address);

    /// The owner's address is delegated by EIP-7702: its own key's plain EIP-712 signature counts,
    /// whatever the delegate's ERC-1271 would say.
    function test_pick_eip7702Owner() public {
        uint256 pk = 0x7702;
        address eoa = vm.addr(pk);
        address delegate = _delegate();
        vm.signAndAttachDelegation(delegate, pk);
        assertEq(eoa.code, abi.encodePacked(hex"ef0100", delegate));
        assertEq(EIP7702Utils.fetchDelegate(eoa), delegate);

        AHandGuard g = AHandGuard(factory.create(eoa));
        _fundOwner(eoa, address(g));
        uint256 id = _raiseWith(g, eoa, true);

        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes32 giveHash = _giveHash(id, sg);

        vm.expectRevert(IAHandGuard.BadPick.selector);
        g.thankPicked(id, shakes, sg, CARDS, _pick(STRANGER_PK, address(g), id, giveHash, CARDS));

        vm.prank(relayer);
        g.thankPicked(id, shakes, sg, CARDS, _pick(pk, address(g), id, giveHash, CARDS));
        _assertPaid(id, _pickTag(CARDS));
    }

    /*//////////////////////////// award ////////////////////////////*/

    function test_award_fromTheDeadline() public {
        uint256 id = _raise();
        _nameHand(id);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes32 giveHash = _giveHash(id, sg);
        bytes memory sig = _award(K_PK, id, giveHash, CARDS);
        assertEq(
            guard.awardDigest(id, giveHash, CARDS), _guardDigest(address(guard), AWARD_TYPEHASH, id, giveHash, CARDS)
        );

        vm.warp(deadline - 1);
        vm.expectRevert(IAHandGuard.TooEarly.selector);
        guard.award(id, shakes, sg, CARDS, sig);

        vm.warp(deadline);
        vm.expectEmit(address(guard));
        emit IAHandGuard.Picked(id, giveHash, CARDS, true);
        vm.prank(relayer);
        guard.award(id, shakes, sg, CARDS, sig);
        _assertPaid(id, _awardTag(CARDS));
    }

    function test_award_noAutoAward() public {
        uint256 id = _raiseWith(guard, owner, false);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes memory sig = _award(K_PK, id, _giveHash(id, sg), CARDS);

        vm.warp(deadline);
        vm.expectRevert(IAHandGuard.NoAutoAward.selector);
        guard.award(id, shakes, sg, CARDS, sig);

        // a Hand this guard never raised has no autoAward either
        vm.expectRevert(IAHandGuard.NoAutoAward.selector);
        guard.award(id + 1000, shakes, sg, CARDS, sig);

        // the owner's Pick still works
        guard.thankPicked(id, shakes, sg, CARDS, _pick(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS));
        _assertPaid(id, _pickTag(CARDS));
    }

    function test_award_badAward() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes32 giveHash = _giveHash(id, sg);
        vm.warp(deadline);

        // the owner cannot award; only K
        vm.expectRevert(IAHandGuard.BadAward.selector);
        guard.award(id, shakes, sg, CARDS, _award(OWNER_PK, id, giveHash, CARDS));

        vm.expectRevert(IAHandGuard.BadAward.selector);
        guard.award(id, shakes, sg, keccak256("other"), _award(K_PK, id, giveHash, CARDS));

        // a Pick signature by K is not an Award
        vm.expectRevert(IAHandGuard.BadAward.selector);
        guard.award(id, shakes, sg, CARDS, _pick(K_PK, address(guard), id, giveHash, CARDS));

        vm.expectRevert(IAHandGuard.BadAward.selector);
        guard.award(id, shakes, sg, CARDS, hex"00");

        // the mod's own Give is refused
        SignedGive memory own = _giveFrom(id, shakes, K_PK, k);
        bytes memory ownSig = _award(K_PK, id, _giveHash(id, own), CARDS);
        vm.expectRevert(IAHandGuard.OwnerGive.selector);
        guard.award(id, shakes, own, CARDS, ownSig);
    }

    function test_award_notAtExpiry() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes memory sig = _award(K_PK, id, _giveHash(id, sg), CARDS);
        _nameHand(id);
        vm.warp(expiry);
        // Core refuses (Expired), unless the name, which lives no longer than the Hand, is already gone
        vm.expectRevert();
        guard.award(id, shakes, sg, CARDS, sig);
    }

    /// The award fails closed on the Hand's name: never named, or named to another key.
    function test_award_nameGone() public {
        uint256 id = _raise();
        uint256 other = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes memory sig = _award(K_PK, id, _giveHash(id, sg), CARDS);
        vm.warp(deadline);

        vm.expectRevert(IAHandGuard.NameGone.selector);
        guard.award(id, shakes, sg, CARDS, sig);

        _nameHand(other, giver, expiry); // another Hand's name does not count
        vm.expectRevert(IAHandGuard.NameGone.selector);
        guard.award(id, shakes, sg, CARDS, sig);

        // the owner's Pick never asks the name
        guard.thankPicked(id, shakes, sg, CARDS, _pick(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS));
        _assertPaid(id, _pickTag(CARDS));
    }

    function test_award_nameToAnotherKey() public {
        uint256 id = _raise();
        _nameHand(id, giver, expiry);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes memory sig = _award(K_PK, id, _giveHash(id, sg), CARDS);
        vm.warp(deadline);
        vm.expectRevert(IAHandGuard.NameGone.selector);
        guard.award(id, shakes, sg, CARDS, sig);
    }

    /// The name expires before the Hand: the award passes while it lives and is refused after.
    function test_award_nameExpires() public {
        uint256 id = _raise();
        uint40 nameEnd = deadline + 1 hours;
        _nameHand(id, k, nameEnd);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes memory sig = _award(K_PK, id, _giveHash(id, sg), CARDS);

        vm.warp(deadline);
        uint256 snap = vm.snapshotState();
        guard.award(id, shakes, sg, CARDS, sig);
        _assertPaid(id, _awardTag(CARDS));
        vm.revertToState(snap);

        vm.warp(nameEnd);
        vm.expectRevert(IAHandGuard.NameGone.selector);
        guard.award(id, shakes, sg, CARDS, sig);
    }

    /*//////////////////////////// award with no name reader ////////////////////////////*/

    /// With no reader the award pays the Give K signed for, from the deadline on: no name was ever given.
    function test_noReader_awardFromTheDeadline() public {
        (, AHandGuard g) = _guardWithNoReader();
        uint256 id = _raiseWith(g, owner, true);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes32 giveHash = _giveHash(id, sg);
        bytes memory sig = _awardOf(K_PK, address(g), id, giveHash, CARDS);

        vm.warp(deadline - 1);
        vm.expectRevert(IAHandGuard.TooEarly.selector);
        g.award(id, shakes, sg, CARDS, sig);

        vm.warp(deadline);
        vm.expectEmit(address(g));
        emit IAHandGuard.Picked(id, giveHash, CARDS, true);
        vm.prank(relayer);
        g.award(id, shakes, sg, CARDS, sig);
        _assertPaid(id, _awardTag(CARDS));

        // paid once
        vm.expectRevert(AHandCore.NotOpen.selector);
        g.award(id, shakes, sg, CARDS, sig);
    }

    /// No reader takes nothing else off the award: only K's Award of this Hand, this Give and this guard counts.
    function test_noReader_awardNeedsKsSignature() public {
        (, AHandGuard g) = _guardWithNoReader();
        uint256 id = _raiseWith(g, owner, true);
        uint256 other = _raiseWith(g, owner, true);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes32 giveHash = _giveHash(id, sg);
        vm.warp(deadline);

        // the owner cannot award, nor a stranger
        vm.expectRevert(IAHandGuard.BadAward.selector);
        g.award(id, shakes, sg, CARDS, _awardOf(OWNER_PK, address(g), id, giveHash, CARDS));
        vm.expectRevert(IAHandGuard.BadAward.selector);
        g.award(id, shakes, sg, CARDS, _awardOf(STRANGER_PK, address(g), id, giveHash, CARDS));

        // K's Award of other cards, of another Hand, or of another guard
        vm.expectRevert(IAHandGuard.BadAward.selector);
        g.award(id, shakes, sg, keccak256("other"), _awardOf(K_PK, address(g), id, giveHash, CARDS));
        vm.expectRevert(IAHandGuard.BadAward.selector);
        g.award(id, shakes, sg, CARDS, _awardOf(K_PK, address(g), other, giveHash, CARDS));
        vm.expectRevert(IAHandGuard.BadAward.selector);
        g.award(id, shakes, sg, CARDS, _awardOf(K_PK, address(guard), id, giveHash, CARDS));

        // a Pick signature by K is not an Award, and garbage is no signature
        vm.expectRevert(IAHandGuard.BadAward.selector);
        g.award(id, shakes, sg, CARDS, _pick(K_PK, address(g), id, giveHash, CARDS));
        vm.expectRevert(IAHandGuard.BadAward.selector);
        g.award(id, shakes, sg, CARDS, hex"00");

        // nothing was paid: the Hand is still open, and K's own Award pays it
        assertEq(handOf(core, id).closedAt, 0);
        assertEq(IERC20(usdc).balanceOf(giver), 0);
        g.award(id, shakes, sg, CARDS, _awardOf(K_PK, address(g), id, giveHash, CARDS));
        _assertPaid(id, _awardTag(CARDS));
    }

    /// A Give of another Hand, the mod's own Give, a Hand without autoAward and an expired Hand are
    /// refused with no reader as with one.
    function test_noReader_awardRefusals() public {
        (, AHandGuard g) = _guardWithNoReader();
        uint256 id = _raiseWith(g, owner, true);
        uint256 other = _raiseWith(g, owner, true);
        uint256 manual = _raiseWith(g, owner, false);
        vm.warp(deadline);

        // the route and the Give of another Hand, with K's Award of them under this Hand: Core refuses the route
        SignedShake[] memory shakes = _route(other);
        SignedGive memory sg = _give(other, shakes);
        bytes memory sig = _awardOf(K_PK, address(g), id, _giveHash(id, sg), CARDS);
        vm.expectRevert(abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 0));
        g.award(id, shakes, sg, CARDS, sig);

        // the mod's own Give
        shakes = _route(id);
        sg = _giveFrom(id, shakes, K_PK, k);
        sig = _awardOf(K_PK, address(g), id, _giveHash(id, sg), CARDS);
        vm.expectRevert(IAHandGuard.OwnerGive.selector);
        g.award(id, shakes, sg, CARDS, sig);

        // a Hand raised without autoAward, and one this guard never raised
        shakes = _route(manual);
        sg = _give(manual, shakes);
        sig = _awardOf(K_PK, address(g), manual, _giveHash(manual, sg), CARDS);
        vm.expectRevert(IAHandGuard.NoAutoAward.selector);
        g.award(manual, shakes, sg, CARDS, sig);
        vm.expectRevert(IAHandGuard.NoAutoAward.selector);
        g.award(manual + 1000, shakes, sg, CARDS, sig);

        // from the expiry on Core refuses, and the refund goes to the owner
        shakes = _route(id);
        sg = _give(id, shakes);
        sig = _awardOf(K_PK, address(g), id, _giveHash(id, sg), CARDS);
        vm.warp(expiry);
        vm.expectRevert(AHandCore.Expired.selector);
        g.award(id, shakes, sg, CARDS, sig);
        uint256 before = IERC20(usdc).balanceOf(owner);
        g.refund(id);
        assertEq(IERC20(usdc).balanceOf(owner), before + REWARD);
    }

    /// The owner's Pick never read a name, so it is the same with no reader.
    function test_noReader_pick() public {
        (, AHandGuard g) = _guardWithNoReader();
        uint256 id = _raiseWith(g, owner, true);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes32 giveHash = _giveHash(id, sg);

        vm.expectEmit(address(g));
        emit IAHandGuard.Picked(id, giveHash, CARDS, false);
        vm.prank(relayer);
        g.thankPicked(id, shakes, sg, CARDS, _pick(OWNER_PK, address(g), id, giveHash, CARDS));
        _assertPaid(id, _pickTag(CARDS));
    }

    /*//////////////////////////// money back ////////////////////////////*/

    function test_refund_forwardsToTheOwner() public {
        uint256 id = _raise();
        uint256 before = IERC20(usdc).balanceOf(owner);

        vm.expectRevert(AHandCore.NotExpired.selector);
        guard.refund(id);

        vm.warp(expiry);
        vm.prank(relayer);
        guard.refund(id);
        assertEq(IERC20(usdc).balanceOf(owner), before + REWARD);
        assertEq(IERC20(usdc).balanceOf(address(guard)), 0);
    }

    function test_refund_byAStrangerThenSweep() public {
        uint256 id = _raise();
        uint256 before = IERC20(usdc).balanceOf(owner);
        vm.warp(expiry);
        vm.prank(relayer);
        core.refund(id);
        assertEq(IERC20(usdc).balanceOf(address(guard)), REWARD);

        vm.prank(relayer);
        guard.sweep(usdc);
        assertEq(IERC20(usdc).balanceOf(owner), before + REWARD);
        assertEq(IERC20(usdc).balanceOf(address(guard)), 0);

        guard.sweep(usdc); // nothing left: no revert
    }

    function test_withdrawPending_toTheOwner() public virtual {
        uint256 id = _raise();
        uint256 before = IERC20(usdc).balanceOf(owner);
        vm.warp(expiry);

        _block(address(guard), true);
        core.refund(id);
        assertEq(core.pending(usdc, address(guard)), REWARD);
        _block(address(guard), false);

        vm.prank(relayer);
        guard.withdrawPending(usdc);
        assertEq(core.pending(usdc, address(guard)), 0);
        assertEq(IERC20(usdc).balanceOf(owner), before + REWARD);
        assertEq(IERC20(usdc).balanceOf(address(guard)), 0);
    }

    /// The digests and the thank tag as viem computes them from packages/sdk/src/guard-names.ts
    /// (`guardDomain(84532, G)`, `PICK_TYPES`, `AWARD_TYPES`, `THANK_TAG`): the SDK and the guard agree.
    function test_sdkVectors() public {
        address g = 0x0a124F4801cDBc1eB439eb55D1dA63d35d6b3Aa0;
        vm.chainId(84532);
        vm.etch(g, address(guard).code); // a clone of the same implementation at G
        bytes32 giveHash = keccak256("give");
        assertEq(
            AHandGuard(g).pickDigest(7, giveHash, CARDS),
            0x8444a743e552dd4fd7e68abc4383a4bd7ae29b54c822dc38086adcb83a849845
        );
        assertEq(
            AHandGuard(g).awardDigest(7, giveHash, CARDS),
            0x3e164d057efa941fc584c5a72f6348e53605ad17e6b6d14d2ebaa63f952cc312
        );
        assertEq(_pickTag(CARDS), 0xcc62b55f0c9f524fab618f74e725f9bcbcca45766b752ac442a23eda70ff8917);
    }

    /*//////////////////////////// gas ////////////////////////////*/

    /// What the guard adds to a thank, against the owner thanking the same route in Core directly.
    function test_gas_guardOverhead() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes memory sig = _pick(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS);
        uint256 snap = vm.snapshotState();

        uint256 g0 = gasleft();
        guard.thankPicked(id, shakes, sg, CARDS, sig);
        uint256 viaGuard = g0 - gasleft();

        vm.revertToState(snap);
        vm.prank(address(guard));
        g0 = gasleft();
        core.thank(id, shakes, sg, _pickTag(CARDS));
        uint256 direct = g0 - gasleft();

        emit log_named_uint("thankPicked gas", viaGuard);
        emit log_named_uint("core.thank gas", direct);
        emit log_named_uint("guard overhead", viaGuard - direct);
        assertLt(viaGuard - direct, 110_000);
    }

    /// A first raise: the clone is created, then raises.
    /// What the name read adds to the mod's award.
    function test_gas_awardNameRead() public {
        uint256 id = _raise();
        _nameHand(id);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes32 giveHash = _giveHash(id, sg);
        bytes memory awardSig = _award(K_PK, id, giveHash, CARDS);
        bytes memory pickSig = _pick(OWNER_PK, address(guard), id, giveHash, CARDS);
        vm.warp(deadline);

        uint256 g0 = gasleft();
        address key = names.keyOf(id);
        uint256 read = g0 - gasleft();
        assertEq(key, k);

        uint256 snap = vm.snapshotState();
        g0 = gasleft();
        guard.award(id, shakes, sg, CARDS, awardSig);
        uint256 awarded = g0 - gasleft();
        vm.revertToState(snap);
        g0 = gasleft();
        guard.thankPicked(id, shakes, sg, CARDS, pickSig);
        uint256 picked = g0 - gasleft();

        emit log_named_uint("names.keyOf gas, cold", read);
        emit log_named_uint("award gas", awarded);
        emit log_named_uint("thankPicked gas", picked);
    }

    function test_gas_createAndRaise() public {
        address fresh = makeAddr("fresh");
        uint256 g0 = gasleft();
        AHandGuard g = AHandGuard(factory.create(fresh));
        uint256 created = g0 - gasleft();
        _fundOwner(fresh, address(g));

        vm.prank(fresh);
        g0 = gasleft();
        g.raise(_args(), _terms(true));
        uint256 raised = g0 - gasleft();

        emit log_named_uint("factory.create gas", created);
        emit log_named_uint("guard.raise gas", raised);
    }
}

/// On a fresh local Core, with a dollar that can refuse a payee.
contract GuardTest is GuardBase {
    BlacklistToken dollar;

    function _chain() internal override {
        core = new AHandCore();
        dollar = new BlacklistToken();
        usdc = address(dollar);
    }

    function _mint(address to, uint256 amount) internal override {
        dollar.mint(to, amount);
    }

    function _block(address who, bool blocked) internal override {
        dollar.setBlocked(who, blocked);
    }

    function _delegate() internal override returns (address) {
        // a delegate whose ERC-1271 knows nothing of the EOA's key
        return address(new KeyAccount(makeAddr("someone else")));
    }

    function _reader() internal override {
        names = new MockHandNames();
    }

    function _nameHand(uint256 id, address key, uint40 until) internal override {
        MockHandNames(address(names)).set(id, key, until);
    }

    /// A reader that reverts stops the award, and nothing else: Pick, refund, sweep and withdraw go on.
    function test_readerDown_onlyTheAwardStops() public {
        uint256 id = _raise();
        _nameHand(id);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes32 giveHash = _giveHash(id, sg);
        uint256 other = _raise();
        MockHandNames(address(names)).setReverts(true);
        vm.warp(deadline);

        bytes memory sig = _award(K_PK, id, giveHash, CARDS);
        vm.expectRevert(IAHandGuard.NameGone.selector);
        guard.award(id, shakes, sg, CARDS, sig);

        guard.thankPicked(id, shakes, sg, CARDS, _pick(OWNER_PK, address(guard), id, giveHash, CARDS));
        _assertPaid(id, _pickTag(CARDS));

        uint256 before = IERC20(usdc).balanceOf(owner);
        vm.warp(expiry);
        _block(address(guard), true);
        core.refund(other);
        _block(address(guard), false);
        guard.withdrawPending(usdc);
        assertEq(IERC20(usdc).balanceOf(owner), before + REWARD);
        guard.sweep(usdc);
    }
}

/// The local stand's setup: the whole suite over the StandHandNameReader that DeployGuard deploys on 31337.
contract GuardStandTest is GuardBase {
    BlacklistToken dollar;
    address namer = makeAddr("stand namer");

    function _chain() internal override {
        core = new AHandCore();
        dollar = new BlacklistToken();
        usdc = address(dollar);
    }

    function _mint(address to, uint256 amount) internal override {
        dollar.mint(to, amount);
    }

    function _block(address who, bool blocked) internal override {
        dollar.setBlocked(who, blocked);
    }

    function _delegate() internal override returns (address) {
        return address(new KeyAccount(makeAddr("someone else")));
    }

    function _reader() internal override {
        assertEq(block.chainid, 31337);
        names = new DeployGuard().deployStandNames(namer);
        assertEq(StandHandNameReader(address(names)).NAMER(), namer);
    }

    function _nameHand(uint256 id, address key, uint40 until) internal override {
        vm.prank(namer);
        StandHandNameReader(address(names)).name(id, key, until);
    }

    function test_stand_onlyTheNamerNames() public {
        vm.expectRevert(StandHandNameReader.NotNamer.selector);
        StandHandNameReader(address(names)).name(1, k, uint64(block.timestamp + 1 days));
        assertEq(names.keyOf(1), address(0));
    }

    function test_stand_readerOnlyOnTheLocalChain() public {
        DeployGuard script = new DeployGuard();
        vm.chainId(11155111);
        vm.expectRevert("DeployGuard: the stand reader is for chain 31337 only");
        script.deployStandNames(namer);
    }
}

/// What the deploy script makes of HAND_NAMES: a reader must be asked for or declined, and one that
/// is named must have code. No reader at all is not refused: the guard's award then checks no name.
contract DeployChecksTest is Test {
    uint256 constant SEPOLIA = 11155111;
    /// HAND_NAMES as the explicit zero address.
    string constant ZERO = "0x0000000000000000000000000000000000000000";
    AHandCore core;
    DeployGuard guardScript;

    function setUp() public {
        core = new AHandCore();
        guardScript = new DeployGuard();
        vm.chainId(SEPOLIA);
    }

    /// A reader that is named must be there: only the zero address passes unread (`test_guard_takesNoReader`).
    function test_guard_refusesAReaderWithNoCode() public {
        vm.expectRevert("DeployGuard: no reader at HAND_NAMES on this chain");
        guardScript.checkNames(IHandNameReader(address(0xdead)));
        guardScript.checkNames(new MockHandNames());
    }

    /// On the local stand any reader with code passes too.
    function test_guard_onTheStandAnyReader() public {
        vm.chainId(31337);
        IHandNameReader stand = guardScript.deployStandNames(address(this));
        guardScript.checkNames(stand);
    }

    /// No reader, the zero address, has nothing to check on any chain.
    function test_guard_takesNoReader() public {
        IHandNameReader none = IHandNameReader(address(0));
        guardScript.checkNames(none);
        vm.chainId(84532);
        guardScript.checkNames(none);
        vm.chainId(31337);
        guardScript.checkNames(none);
    }

    /// Off the local chain and Base Sepolia an unset HAND_NAMES is refused: no reader must be asked for.
    function test_guard_handNamesRequiredOffTheStandAndBaseSepolia() public {
        uint256[3] memory chains = [SEPOLIA, uint256(8453), uint256(1)];
        for (uint256 i; i < chains.length; i++) {
            vm.chainId(chains[i]);
            vm.expectRevert("DeployGuard: set HAND_NAMES on this chain: a reader, or the zero address for none");
            guardScript.chosenNames("");
            (bool stand, IHandNameReader names) = guardScript.chosenNames(ZERO);
            assertFalse(stand);
            assertEq(address(names), address(0));
        }
    }

    /// On Base Sepolia an unset HAND_NAMES is no reader, as its factory was deployed.
    function test_guard_handNamesUnsetOnBaseSepolia() public {
        vm.chainId(84532);
        (bool stand, IHandNameReader names) = guardScript.chosenNames("");
        assertFalse(stand);
        assertEq(address(names), address(0));
        guardScript.checkNames(names);
    }

    /// Off the local chain a set HAND_NAMES is the reader it names, and the zero address is none.
    function test_guard_handNamesOffTheStand() public {
        (bool stand, IHandNameReader names) = guardScript.chosenNames(ZERO);
        assertFalse(stand);
        assertEq(address(names), address(0));

        IHandNameReader reader = new MockHandNames();
        (stand, names) = guardScript.chosenNames(vm.toString(address(reader)));
        assertFalse(stand);
        assertEq(address(names), address(reader));
        guardScript.checkNames(names);

        (, names) = guardScript.chosenNames(vm.toString(address(0xdead)));
        vm.expectRevert("DeployGuard: no reader at HAND_NAMES on this chain");
        guardScript.checkNames(names);

        vm.expectRevert();
        guardScript.chosenNames("not an address");
    }

    /// On the local stand an unset HAND_NAMES is the stand reader, and only an explicit zero address is no reader.
    function test_guard_handNamesOnTheStand() public {
        vm.chainId(31337);
        (bool stand, IHandNameReader names) = guardScript.chosenNames("");
        assertTrue(stand);
        assertEq(address(names), address(0)); // run deploys the stand reader in its place

        (stand, names) = guardScript.chosenNames(ZERO);
        assertFalse(stand);
        assertEq(address(names), address(0));
        guardScript.checkNames(names);

        IHandNameReader reader = guardScript.deployStandNames(address(this));
        (stand, names) = guardScript.chosenNames(vm.toString(address(reader)));
        assertFalse(stand);
        assertEq(address(names), address(reader));
        guardScript.checkNames(names);
    }

    /// With no reader the script puts the factory where `predict` says, once, apart from a factory over a reader.
    function test_guard_deploysWithNoReader() public {
        vm.chainId(84532);
        address usdc = address(new BlacklistToken());
        IHandNameReader none = IHandNameReader(address(0));
        address predicted = guardScript.predict(core, usdc, none);
        assertEq(predicted.code.length, 0);

        AHandGuardFactory deployed = guardScript.deploy(core, usdc, none);
        assertEq(address(deployed), predicted);
        assertEq(address(deployed.NAMES()), address(0));
        assertEq(address(deployed.CORE()), address(core));
        assertEq(deployed.USDC(), usdc);
        assertEq(address(AHandGuard(deployed.IMPL()).names()), address(0));
        assertEq(address(guardScript.deploy(core, usdc, none)), predicted);

        IHandNameReader reader = new MockHandNames();
        assertTrue(guardScript.predict(core, usdc, reader) != predicted);
        assertTrue(deployed.isGuard(deployed.create(address(this))));
    }
}

/// On a fork of Base Sepolia, against Core as deployed there and Circle's USDC. Skipped without
/// BASE_SEPOLIA_RPC_URL.
contract GuardForkTest is GuardBase {
    uint256 constant BLOCK = 67_739_000; // 5.12.2026
    AHandCore constant CORE = AHandCore(0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251);
    address constant USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e;
    /// MetaMask's EIP7702StatelessDeleGator, which the owner's account on Base Sepolia delegates to.
    address constant DELEGATOR = 0x63c0c19a282a1B52b07dD5a65b58948A07DAE32B;

    function setUp() public override {
        string memory rpc = vm.envOr("BASE_SEPOLIA_RPC_URL", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc, BLOCK);
        super.setUp();
    }

    function _chain() internal override {
        assertEq(block.chainid, 84532);
        core = CORE;
        usdc = USDC;
        assertGt(address(core).code.length, 0);
    }

    /// The Core deployed on Base Sepolia predates the amount in `withdraw`, so the guard's
    /// `withdrawPending` reverts there and the money keeps waiting. The way round on that Core: anyone
    /// withdraws it to the guard by its three-argument call, and `sweep` forwards it to the owner.
    function test_withdrawPending_toTheOwner() public override {
        uint256 id = _raise();
        uint256 before = IERC20(usdc).balanceOf(owner);
        vm.warp(expiry);

        _block(address(guard), true);
        core.refund(id);
        _block(address(guard), false);

        vm.expectRevert();
        guard.withdrawPending(usdc);
        assertEq(core.pending(usdc, address(guard)), REWARD);

        (bool ok,) = address(core)
            .call(abi.encodeWithSignature("withdraw(address,address,address)", usdc, address(guard), address(guard)));
        assertTrue(ok);
        assertEq(core.pending(usdc, address(guard)), 0);
        guard.sweep(usdc);
        assertEq(IERC20(usdc).balanceOf(owner), before + REWARD);
    }

    function _mint(address to, uint256 amount) internal override {
        deal(usdc, to, IERC20(usdc).balanceOf(to) + amount);
    }

    function _block(address who, bool blocked) internal override {
        IFiatToken fiat = IFiatToken(usdc);
        vm.prank(fiat.blacklister());
        if (blocked) fiat.blacklist(who);
        else fiat.unBlacklist(who);
    }

    function _delegate() internal view override returns (address) {
        assertGt(DELEGATOR.code.length, 0);
        return DELEGATOR;
    }

    function _reader() internal override {
        names = new MockHandNames();
    }

    function _nameHand(uint256 id, address key, uint40 until) internal override {
        MockHandNames(address(names)).set(id, key, until);
    }
}
