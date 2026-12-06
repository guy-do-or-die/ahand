// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {EIP7702Utils} from "@openzeppelin/contracts/account/utils/EIP7702Utils.sol";

import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandGuard} from "../src/guard/AHandGuard.sol";
import {AHandGuardFactory} from "../src/guard/AHandGuardFactory.sol";
import {IAHandGuard, IAHandGuardFactory, RaiseArgs, Terms, THANK_TYPEHASH} from "../src/guard/IAHandGuard.sol";
import {DeployGuard} from "../script/DeployGuard.s.sol";

import {BlacklistToken} from "./mocks/BlacklistToken.sol";
import {HookToken} from "./mocks/HookToken.sol";
import {MockDollar18} from "./mocks/MockDollar18.sol";
import {KeyAccount} from "./mocks/KeyAccount.sol";
import {digestOf, giveStructHash, shakeStructHash, handOf, thankOf, HandView, ThankView} from "./Helpers.sol";

/// Circle's FiatToken, as far as the fork tests need it.
interface IFiatToken {
    function blacklister() external view returns (address);
    function blacklist(address account) external;
    function unBlacklist(address account) external;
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

    function setUp() public virtual {
        _chain();
        owner = vm.addr(OWNER_PK);
        root = vm.addr(ROOT_PK);
        next = vm.addr(NEXT_PK);
        giver = vm.addr(GIVER_PK);
        k = vm.addr(K_PK);
        expiry = uint40(block.timestamp + 7 days);
        deadline = uint40(block.timestamp + 3 days);

        factory = new AHandGuardFactory(core, IERC20(usdc));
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

    function _terms(bool modThanks) internal view returns (Terms memory) {
        return Terms(k, deadline, modThanks, RULE);
    }

    function _raise() internal returns (uint256) {
        return _raiseWith(guard, owner, true);
    }

    function _raiseWith(AHandGuard g, address who, bool modThanks) internal returns (uint256 id) {
        vm.prank(who);
        id = g.raise(_args(), _terms(modThanks));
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

    /// The guard's EIP-712 digest of a `Thank`, written out by hand.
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
                keccak256("guard"),
                block.chainid,
                g
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", domain, keccak256(abi.encode(typeHash, id, giveHash, cards))));
    }

    /// A `Thank` of the Give `giveHash` of Hand `id` under the guard `g`, signed with `key`.
    function _thankSig(
        uint256 key,
        address g,
        uint256 id,
        bytes32 giveHash,
        bytes32 cards
    ) internal view returns (bytes memory) {
        return _sign(key, _guardDigest(g, THANK_TYPEHASH, id, giveHash, cards));
    }

    /// A second factory over the same Core and USDC, and the owner's guard from it, funded.
    function _secondGuard() internal returns (AHandGuardFactory f, AHandGuard g) {
        f = new AHandGuardFactory(core, IERC20(usdc));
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

    function _ownerTag(bytes32 cards) internal pure returns (bytes32) {
        return keccak256(abi.encode("aHand.guard/owner", cards));
    }

    function _modTag(bytes32 cards) internal pure returns (bytes32) {
        return keccak256(abi.encode("aHand.guard/mod", cards));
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
            abi.encodePacked(hex"363d3d373d3d3d363d73", factory.implementation(), hex"5af43d82803e903d91602b57fd5bf3")
        );
    }

    function test_factory_createIsIdempotent() public {
        vm.recordLogs();
        assertEq(factory.create(owner), address(guard));
        assertEq(vm.getRecordedLogs().length, 0);
        assertEq(guard.owner(), owner);
    }

    /// A second factory makes its own clones: one per owner, at its own addresses, and they raise.
    function test_factory_aSecondFactoryMakesItsOwnClones() public {
        (AHandGuardFactory f, AHandGuard g) = _secondGuard();
        assertEq(address(f.core()), address(core));
        assertEq(address(f.measure()), usdc);

        assertEq(address(g), f.guardOf(owner));
        assertTrue(address(g) != address(guard));
        assertTrue(f.isGuard(address(g)));
        assertFalse(factory.isGuard(address(g)));
        assertEq(g.owner(), owner);
        assertEq(g.factory(), address(f));
        assertEq(
            address(g).code,
            abi.encodePacked(hex"363d3d373d3d3d363d73", f.implementation(), hex"5af43d82803e903d91602b57fd5bf3")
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
        assertEq(g.terms(id).modKey, k);
        assertTrue(g.terms(id).modThanks);
    }

    function test_factory_refusesZeroOwner() public {
        vm.expectRevert(IAHandGuardFactory.ZeroOwner.selector);
        factory.create(address(0));
    }

    /// The guard's least reward is in millionths of a whole token: a measure of other decimals is refused.
    function test_factory_refusesAMeasureNotOfSixDecimals() public {
        MockDollar18 eighteen = new MockDollar18();
        vm.expectRevert(IAHandGuardFactory.MeasureNotSixDecimals.selector);
        new AHandGuardFactory(core, IERC20(address(eighteen)));
    }

    function test_factory_showsTheFloors() public view {
        assertEq(guard.MIN_CLAIM_FLOOR_BPS(), 8000);
        assertEq(guard.MIN_PAYOUT_GAS_K(), 250);
        assertEq(guard.MIN_REWARD(), 1e6);
        assertEq(guard.MIN_MOD_WINDOW(), 6 hours);
        assertEq(address(factory.core()), address(core));
        assertEq(address(factory.measure()), usdc);
        assertEq(address(guard.core()), address(core));
        assertEq(address(guard.measure()), usdc);
        assertEq(guard.factory(), address(factory));
        assertFalse(factory.isGuard(factory.implementation()));
    }

    function test_initialize_onlyFactoryOnlyOnce() public {
        vm.expectRevert(IAHandGuard.NotFactory.selector);
        guard.initialize(relayer);

        vm.prank(address(factory));
        vm.expectRevert(IAHandGuard.OwnerAlreadySet.selector);
        guard.initialize(relayer);

        AHandGuard impl = AHandGuard(factory.implementation());
        vm.expectRevert(IAHandGuard.NotFactory.selector);
        impl.initialize(relayer);
        assertEq(impl.owner(), address(0));
    }

    /*//////////////////////////// raise ////////////////////////////*/

    function test_raise_guardIsTheRaiser() public {
        uint256 before = IERC20(usdc).balanceOf(owner);
        uint256 expected = core.handsCount() + 1;

        vm.expectEmit(address(guard));
        emit IAHandGuard.Guarded(expected, _terms(true));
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
        assertEq(t.modKey, k);
        assertEq(t.deadline, deadline);
        assertTrue(t.modThanks);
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
        vm.expectRevert(IAHandGuard.TokenNotMeasure.selector);
        guard.raise(r, t);
        r = _args();

        r.reward = 1e6 - 1;
        vm.expectRevert(IAHandGuard.RewardTooLow.selector);
        guard.raise(r, t);
        r = _args();

        r.payoutGasK = 249;
        vm.expectRevert(IAHandGuard.PayoutGasTooLow.selector);
        guard.raise(r, t);
        r = _args();

        r.minClaimBps = 7999;
        vm.expectRevert(IAHandGuard.MinClaimTooLow.selector);
        guard.raise(r, t);
        r = _args();

        t.deadline = uint40(block.timestamp);
        vm.expectRevert(IAHandGuard.DeadlineTooEarly.selector);
        guard.raise(r, t);

        t.deadline = expiry - 6 hours + 1;
        vm.expectRevert(IAHandGuard.DeadlineTooLate.selector);
        guard.raise(r, t);
        t = _terms(true);

        t.modKey = address(0);
        vm.expectRevert(IAHandGuard.ZeroModKey.selector);
        guard.raise(r, t);
        t = _terms(true);

        // the edges themselves pass
        r.reward = 1e6;
        t.deadline = expiry - 6 hours;
        guard.raise(r, t);
        vm.stopPrank();
    }

    /*//////////////////////////// thank by the owner ////////////////////////////*/

    function test_thankByOwner_relayerSubmits() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes32 giveHash = _giveHash(id, sg);
        assertEq(
            guard.thankDigest(id, giveHash, CARDS), _guardDigest(address(guard), THANK_TYPEHASH, id, giveHash, CARDS)
        );

        vm.expectEmit(address(guard));
        emit IAHandGuard.Thanked(id, giveHash, CARDS, false);
        vm.prank(relayer);
        guard.thank(id, shakes, sg, CARDS, _thankSig(OWNER_PK, address(guard), id, giveHash, CARDS));

        _assertPaid(id, _ownerTag(CARDS));
        assertEq(thankOf(core, id).giveHash, giveHash);
    }

    function test_thankByOwner_giverSubmits() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes memory sig = _thankSig(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS);

        vm.prank(giver);
        guard.thank(id, shakes, sg, CARDS, sig);
        _assertPaid(id, _ownerTag(CARDS));
    }

    function test_thankByOwner_ownerSubmits() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes memory sig = _thankSig(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS);

        vm.prank(owner);
        guard.thank(id, shakes, sg, CARDS, sig);
        _assertPaid(id, _ownerTag(CARDS));
    }

    function test_thank_wrongOwnerSignature() public {
        uint256 id = _raise();
        uint256 other = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes32 giveHash = _giveHash(id, sg);

        // the owner's signature for another Hand
        bytes memory sig = _thankSig(OWNER_PK, address(guard), other, giveHash, CARDS);
        vm.expectRevert(IAHandGuard.InvalidThankSig.selector);
        guard.thank(id, shakes, sg, CARDS, sig);

        // another cardsHash
        sig = _thankSig(OWNER_PK, address(guard), id, giveHash, CARDS);
        vm.expectRevert(IAHandGuard.InvalidThankSig.selector);
        guard.thank(id, shakes, sg, keccak256("other cards"), sig);

        // another Give
        sig = _thankSig(OWNER_PK, address(guard), id, keccak256("other give"), CARDS);
        vm.expectRevert(IAHandGuard.InvalidThankSig.selector);
        guard.thank(id, shakes, sg, CARDS, sig);

        // signed by someone else; the mod's own waits for the deadline
        sig = _thankSig(STRANGER_PK, address(guard), id, giveHash, CARDS);
        vm.expectRevert(IAHandGuard.InvalidThankSig.selector);
        guard.thank(id, shakes, sg, CARDS, sig);
        sig = _thankSig(K_PK, address(guard), id, giveHash, CARDS);
        vm.expectRevert(IAHandGuard.BeforeDeadline.selector);
        guard.thank(id, shakes, sg, CARDS, sig);

        // for another guard: the domain names the guard
        sig = _thankSig(OWNER_PK, factory.guardOf(relayer), id, giveHash, CARDS);
        vm.expectRevert(IAHandGuard.InvalidThankSig.selector);
        guard.thank(id, shakes, sg, CARDS, sig);

        // garbage
        vm.expectRevert(IAHandGuard.InvalidThankSig.selector);
        guard.thank(id, shakes, sg, CARDS, hex"1234");

        // the right one still passes
        sig = _thankSig(OWNER_PK, address(guard), id, giveHash, CARDS);
        guard.thank(id, shakes, sg, CARDS, sig);
        _assertPaid(id, _ownerTag(CARDS));
    }

    function test_thankByOwner_replayRefused() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes memory sig = _thankSig(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS);
        guard.thank(id, shakes, sg, CARDS, sig);

        vm.expectRevert(AHandCore.NotOpen.selector);
        guard.thank(id, shakes, sg, CARDS, sig);
    }

    function test_thank_refusesTheOwnersAndTheModsOwnGive() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);

        // the owner signs the Give
        SignedGive memory sg = _giveFrom(id, shakes, OWNER_PK, giver);
        bytes memory sig = _thankSig(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS);
        vm.expectRevert(IAHandGuard.GiverIsOwner.selector);
        guard.thank(id, shakes, sg, CARDS, sig);

        // the mod signs the Give
        sg = _giveFrom(id, shakes, K_PK, giver);
        sig = _thankSig(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS);
        vm.expectRevert(IAHandGuard.GiverIsMod.selector);
        guard.thank(id, shakes, sg, CARDS, sig);

        // the owner is the payee
        sg = _giveFrom(id, shakes, GIVER_PK, owner);
        sig = _thankSig(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS);
        vm.expectRevert(IAHandGuard.PayeeIsOwner.selector);
        guard.thank(id, shakes, sg, CARDS, sig);
    }

    /// One Dollar Audit 1291, finding 1: a Give that pays the guard itself would reach the owner by
    /// anyone's sweep, so it is refused as a Give that pays the owner is, whoever signs the thank.
    function test_oda1291_1_aGiveThatPaysTheGuardIsRefused() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _giveFrom(id, shakes, GIVER_PK, address(guard));
        bytes32 giveHash = _giveHash(id, sg);

        bytes memory ownerSig = _thankSig(OWNER_PK, address(guard), id, giveHash, CARDS);
        vm.expectRevert(IAHandGuard.PayeeIsOwner.selector);
        guard.thank(id, shakes, sg, CARDS, ownerSig);

        vm.warp(deadline);
        bytes memory modSig = _thankSig(K_PK, address(guard), id, giveHash, CARDS);
        vm.expectRevert(IAHandGuard.PayeeIsOwner.selector);
        guard.thank(id, shakes, sg, CARDS, modSig);
    }

    /// One Dollar Audit 1291, finding 5: once anyone has refunded the Hand in Core, the guard's refund
    /// reverts while the reward rests at the guard, and after a delivery in Core withdrawPending reverts.
    function test_oda1291_5_refundAndWithdrawPendingRevertAfterCoreWasCalledDirectly_open() public {
        uint256 id = _raise();
        vm.warp(expiry);
        core.refund(id);
        vm.expectRevert(AHandCore.NotOpen.selector);
        guard.refund(id);
        assertEq(IERC20(usdc).balanceOf(address(guard)), REWARD);
        vm.expectRevert(AHandCore.NothingPending.selector);
        guard.withdrawPending(usdc, owner);
        guard.sweep(usdc, owner);
        assertEq(IERC20(usdc).balanceOf(address(guard)), 0);
    }

    function test_thankByOwner_notGuarded() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes memory sig = _thankSig(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS);

        // a Hand this guard never raised
        vm.expectRevert(IAHandGuard.NotGuarded.selector);
        guard.thank(id + 1000, shakes, sg, CARDS, sig);
    }

    function test_thankByOwner_coreRefusesABrokenRoute() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes memory sig = _thankSig(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS);
        sg.giverSig = _sign(STRANGER_PK, keccak256("x"));
        vm.expectRevert(AHandCore.InvalidGiverSig.selector);
        guard.thank(id, shakes, sg, CARDS, sig);
    }

    function test_thankByOwner_afterDeadlineUntilExpiry() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes memory sig = _thankSig(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS);

        vm.warp(expiry);
        vm.expectRevert(AHandCore.Expired.selector);
        guard.thank(id, shakes, sg, CARDS, sig);

        vm.warp(expiry - 1);
        guard.thank(id, shakes, sg, CARDS, sig);
        _assertPaid(id, _ownerTag(CARDS));
    }

    /// The owner's account is an ERC-1271 contract wallet: its key's signature passes through the wallet.
    function test_thankByOwner_erc1271Owner() public {
        KeyAccount wallet = new KeyAccount(owner);
        AHandGuard g = AHandGuard(factory.create(address(wallet)));
        _fundOwner(address(wallet), address(g));
        uint256 id = _raiseWith(g, address(wallet), true);

        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes32 giveHash = _giveHash(id, sg);

        vm.expectRevert(IAHandGuard.InvalidThankSig.selector);
        g.thank(id, shakes, sg, CARDS, _thankSig(STRANGER_PK, address(g), id, giveHash, CARDS));

        vm.prank(relayer);
        g.thank(id, shakes, sg, CARDS, _thankSig(OWNER_PK, address(g), id, giveHash, CARDS));
        _assertPaid(id, _ownerTag(CARDS));
    }

    /// One Dollar Audit 1292, finding 2: a contract owner that names as the mod's key the very key
    /// its wallet accepts still thanks as the owner, with `modThanks` off and before the deadline.
    function test_oda1292_2_aContractOwnersOwnKeyAsTheModKeyThanksAsTheOwner() public {
        KeyAccount wallet = new KeyAccount(owner);
        AHandGuard g = AHandGuard(factory.create(address(wallet)));
        _fundOwner(address(wallet), address(g));
        for (uint256 i; i < 2; i++) {
            uint256 snap = vm.snapshotState();
            Terms memory t = _terms(i == 1);
            t.modKey = owner;
            vm.prank(address(wallet));
            uint256 id = g.raise(_args(), t);
            SignedShake[] memory shakes = _route(id);
            SignedGive memory sg = _giveFrom(id, shakes, GIVER_PK, giver);
            bytes32 giveHash = _giveHash(id, sg);

            vm.expectEmit(address(g));
            emit IAHandGuard.Thanked(id, giveHash, CARDS, false);
            g.thank(id, shakes, sg, CARDS, _thankSig(OWNER_PK, address(g), id, giveHash, CARDS));
            _assertPaid(id, _ownerTag(CARDS));
            vm.revertToState(snap);
        }
    }

    /// The same shared key from the deadline on, with `modThanks`: the thank is recorded as the mod's.
    function test_oda1292_2_aSharedKeyThanksAsTheModFromTheDeadline() public {
        KeyAccount wallet = new KeyAccount(owner);
        AHandGuard g = AHandGuard(factory.create(address(wallet)));
        _fundOwner(address(wallet), address(g));
        Terms memory t = _terms(true);
        t.modKey = owner;
        vm.prank(address(wallet));
        uint256 id = g.raise(_args(), t);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _giveFrom(id, shakes, GIVER_PK, giver);
        bytes32 giveHash = _giveHash(id, sg);

        vm.warp(deadline);
        vm.expectEmit(address(g));
        emit IAHandGuard.Thanked(id, giveHash, CARDS, true);
        g.thank(id, shakes, sg, CARDS, _thankSig(OWNER_PK, address(g), id, giveHash, CARDS));
        _assertPaid(id, _modTag(CARDS));
    }

    /// The delegate an EIP-7702 owner points at in `test_thankByOwner_eip7702Owner`.
    function _delegate() internal virtual returns (address);

    /// The owner's address is delegated by EIP-7702: its own key's plain EIP-712 signature counts,
    /// whatever the delegate's ERC-1271 would say.
    function test_thankByOwner_eip7702Owner() public {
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

        vm.expectRevert(IAHandGuard.InvalidThankSig.selector);
        g.thank(id, shakes, sg, CARDS, _thankSig(STRANGER_PK, address(g), id, giveHash, CARDS));

        vm.prank(relayer);
        g.thank(id, shakes, sg, CARDS, _thankSig(pk, address(g), id, giveHash, CARDS));
        _assertPaid(id, _ownerTag(CARDS));
    }

    /*//////////////////////////// thank by the mod ////////////////////////////*/

    function test_thankByMod_fromTheDeadline() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes32 giveHash = _giveHash(id, sg);
        bytes memory sig = _thankSig(K_PK, address(guard), id, giveHash, CARDS);
        assertEq(
            guard.thankDigest(id, giveHash, CARDS), _guardDigest(address(guard), THANK_TYPEHASH, id, giveHash, CARDS)
        );

        vm.warp(deadline - 1);
        vm.expectRevert(IAHandGuard.BeforeDeadline.selector);
        guard.thank(id, shakes, sg, CARDS, sig);

        vm.warp(deadline);
        vm.expectEmit(address(guard));
        emit IAHandGuard.Thanked(id, giveHash, CARDS, true);
        vm.prank(relayer);
        guard.thank(id, shakes, sg, CARDS, sig);
        _assertPaid(id, _modTag(CARDS));

        // paid once
        vm.expectRevert(AHandCore.NotOpen.selector);
        guard.thank(id, shakes, sg, CARDS, sig);
    }

    function test_thankByMod_modThanksOff() public {
        uint256 id = _raiseWith(guard, owner, false);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes memory sig = _thankSig(K_PK, address(guard), id, _giveHash(id, sg), CARDS);

        vm.warp(deadline);
        vm.expectRevert(IAHandGuard.ModThanksOff.selector);
        guard.thank(id, shakes, sg, CARDS, sig);

        // a Hand this guard never raised is not guarded
        vm.expectRevert(IAHandGuard.NotGuarded.selector);
        guard.thank(id + 1000, shakes, sg, CARDS, sig);

        // the owner's signature still thanks
        guard.thank(id, shakes, sg, CARDS, _thankSig(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS));
        _assertPaid(id, _ownerTag(CARDS));
    }

    /// A signature that is neither the owner's nor the mod's `Thank` of this Give is refused.
    function test_thank_invalidSignature() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes32 giveHash = _giveHash(id, sg);
        vm.warp(deadline);

        // a stranger's
        vm.expectRevert(IAHandGuard.InvalidThankSig.selector);
        guard.thank(id, shakes, sg, CARDS, _thankSig(STRANGER_PK, address(guard), id, giveHash, CARDS));

        // the mod's, of other cards
        vm.expectRevert(IAHandGuard.InvalidThankSig.selector);
        guard.thank(id, shakes, sg, keccak256("other"), _thankSig(K_PK, address(guard), id, giveHash, CARDS));

        vm.expectRevert(IAHandGuard.InvalidThankSig.selector);
        guard.thank(id, shakes, sg, CARDS, hex"00");

        // the mod's own Give is refused
        SignedGive memory own = _giveFrom(id, shakes, K_PK, k);
        bytes memory ownSig = _thankSig(K_PK, address(guard), id, _giveHash(id, own), CARDS);
        vm.expectRevert(IAHandGuard.GiverIsMod.selector);
        guard.thank(id, shakes, own, CARDS, ownSig);
    }

    /// One signed message thanks, and who signed it decides when: the mod's key only from the
    /// deadline on, the owner's at any time, after the deadline too.
    function test_thank_theSignerDecidesWhen() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes32 giveHash = _giveHash(id, sg);
        bytes memory modSig = _thankSig(K_PK, address(guard), id, giveHash, CARDS);
        bytes memory ownerSig = _thankSig(OWNER_PK, address(guard), id, giveHash, CARDS);

        vm.expectRevert(IAHandGuard.BeforeDeadline.selector);
        guard.thank(id, shakes, sg, CARDS, modSig);

        vm.warp(deadline + 1);
        vm.expectEmit(address(guard));
        emit IAHandGuard.Thanked(id, giveHash, CARDS, false);
        guard.thank(id, shakes, sg, CARDS, ownerSig);
        _assertPaid(id, _ownerTag(CARDS));
    }

    /// An owner who names its own key as the mod's thanks as the owner: at any time, and with no need of `modThanks`.
    function test_thank_theOwnersKeyAsTheModKeyThanksAsTheOwner() public {
        Terms memory t = _terms(false);
        t.modKey = owner;
        vm.prank(owner);
        uint256 id = guard.raise(_args(), t);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes32 giveHash = _giveHash(id, sg);

        vm.expectEmit(address(guard));
        emit IAHandGuard.Thanked(id, giveHash, CARDS, false);
        guard.thank(id, shakes, sg, CARDS, _thankSig(OWNER_PK, address(guard), id, giveHash, CARDS));
        _assertPaid(id, _ownerTag(CARDS));
    }

    function test_thankByMod_notAtExpiry() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes memory sig = _thankSig(K_PK, address(guard), id, _giveHash(id, sg), CARDS);
        vm.warp(expiry);
        vm.expectRevert(AHandCore.Expired.selector);
        guard.thank(id, shakes, sg, CARDS, sig);
    }

    /// Only the mod's signature for this Hand, this Give and this guard counts, shown on a second factory's guard.
    function test_thankByMod_needsKsSignature() public {
        (, AHandGuard g) = _secondGuard();
        uint256 id = _raiseWith(g, owner, true);
        uint256 other = _raiseWith(g, owner, true);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes32 giveHash = _giveHash(id, sg);
        vm.warp(deadline);

        // a stranger cannot thank
        vm.expectRevert(IAHandGuard.InvalidThankSig.selector);
        g.thank(id, shakes, sg, CARDS, _thankSig(STRANGER_PK, address(g), id, giveHash, CARDS));

        // the mod's signature for other cards, for another Hand, or under another guard
        vm.expectRevert(IAHandGuard.InvalidThankSig.selector);
        g.thank(id, shakes, sg, keccak256("other"), _thankSig(K_PK, address(g), id, giveHash, CARDS));
        vm.expectRevert(IAHandGuard.InvalidThankSig.selector);
        g.thank(id, shakes, sg, CARDS, _thankSig(K_PK, address(g), other, giveHash, CARDS));
        vm.expectRevert(IAHandGuard.InvalidThankSig.selector);
        g.thank(id, shakes, sg, CARDS, _thankSig(K_PK, address(guard), id, giveHash, CARDS));

        // garbage is no signature
        vm.expectRevert(IAHandGuard.InvalidThankSig.selector);
        g.thank(id, shakes, sg, CARDS, hex"00");

        // nothing was paid: the Hand is still open, and the mod's own signature pays it
        assertEq(handOf(core, id).closedAt, 0);
        assertEq(IERC20(usdc).balanceOf(giver), 0);
        g.thank(id, shakes, sg, CARDS, _thankSig(K_PK, address(g), id, giveHash, CARDS));
        _assertPaid(id, _modTag(CARDS));
    }

    /// A Give of another Hand, the mod's own Give, a Hand without `modThanks` and an expired Hand are refused.
    function test_thankByMod_refusals() public {
        (, AHandGuard g) = _secondGuard();
        uint256 id = _raiseWith(g, owner, true);
        uint256 other = _raiseWith(g, owner, true);
        uint256 manual = _raiseWith(g, owner, false);
        vm.warp(deadline);

        // the route and the Give of another Hand, with the mod's signature for them under this Hand: Core refuses the route
        SignedShake[] memory shakes = _route(other);
        SignedGive memory sg = _give(other, shakes);
        bytes memory sig = _thankSig(K_PK, address(g), id, _giveHash(id, sg), CARDS);
        vm.expectRevert(abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 0));
        g.thank(id, shakes, sg, CARDS, sig);

        // the mod's own Give
        shakes = _route(id);
        sg = _giveFrom(id, shakes, K_PK, k);
        sig = _thankSig(K_PK, address(g), id, _giveHash(id, sg), CARDS);
        vm.expectRevert(IAHandGuard.GiverIsMod.selector);
        g.thank(id, shakes, sg, CARDS, sig);

        // a Hand raised without `modThanks`, and one this guard never raised
        shakes = _route(manual);
        sg = _give(manual, shakes);
        sig = _thankSig(K_PK, address(g), manual, _giveHash(manual, sg), CARDS);
        vm.expectRevert(IAHandGuard.ModThanksOff.selector);
        g.thank(manual, shakes, sg, CARDS, sig);
        vm.expectRevert(IAHandGuard.NotGuarded.selector);
        g.thank(manual + 1000, shakes, sg, CARDS, sig);

        // from the expiry on Core refuses, and the refund goes to the owner
        shakes = _route(id);
        sg = _give(id, shakes);
        sig = _thankSig(K_PK, address(g), id, _giveHash(id, sg), CARDS);
        vm.warp(expiry);
        vm.expectRevert(AHandCore.Expired.selector);
        g.thank(id, shakes, sg, CARDS, sig);
        uint256 before = IERC20(usdc).balanceOf(owner);
        g.refund(id);
        assertEq(IERC20(usdc).balanceOf(owner), before + REWARD);
    }

    /// A Shake on the route that pays the owner or the guard is refused as such a Give is: otherwise
    /// up to a fifth of the reward could go round to the owner.
    function test_thank_refusesARouteThatPaysTheOwner() public {
        uint256 id = _raise();
        address[2] memory payees = [owner, address(guard)];
        for (uint256 i; i < payees.length; i++) {
            SignedShake[] memory shakes = new SignedShake[](1);
            shakes[0].shake = Shake(next, payees[i], 10_000, 9000, keccak256("shake"));
            shakes[0].keySig = _sign(ROOT_PK, digestOf(address(core), shakeStructHash(core, id, shakes[0].shake)));
            SignedGive memory sg = _give(id, shakes);
            bytes memory sig = _thankSig(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS);
            vm.expectRevert(IAHandGuard.PayeeIsOwner.selector);
            guard.thank(id, shakes, sg, CARDS, sig);
        }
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
        guard.sweep(usdc, owner);
        assertEq(IERC20(usdc).balanceOf(owner), before + REWARD);
        assertEq(IERC20(usdc).balanceOf(address(guard)), 0);

        guard.sweep(usdc, owner); // nothing left: no revert
    }

    /// Anyone sweeps to the owner; only the owner sweeps elsewhere, and never to the zero address.
    /// One Dollar Audit 1291, finding 2: an owner the token refuses names another address.
    function test_sweep_elsewhereOnlyByTheOwner() public {
        uint256 id = _raise();
        vm.warp(expiry);
        core.refund(id);
        address elsewhere = makeAddr("elsewhere");

        vm.prank(relayer);
        vm.expectRevert(IAHandGuard.NotOwner.selector);
        guard.sweep(usdc, elsewhere);
        vm.prank(owner);
        vm.expectRevert(IAHandGuard.ZeroDestination.selector);
        guard.sweep(usdc, address(0));

        vm.expectEmit(address(guard));
        emit IAHandGuard.Swept(usdc, REWARD, elsewhere);
        vm.prank(owner);
        guard.sweep(usdc, elsewhere);
        assertEq(IERC20(usdc).balanceOf(elsewhere), REWARD);
        assertEq(IERC20(usdc).balanceOf(address(guard)), 0);
    }

    /// The same rule for what waits in Core: anyone sends it to the owner, only the owner elsewhere.
    function test_withdrawPending_elsewhereOnlyByTheOwner() public {
        uint256 id = _raise();
        vm.warp(expiry);
        _block(address(guard), true);
        core.refund(id);
        _block(address(guard), false);
        address elsewhere = makeAddr("elsewhere");

        vm.prank(relayer);
        vm.expectRevert(IAHandGuard.NotOwner.selector);
        guard.withdrawPending(usdc, elsewhere);

        vm.prank(owner);
        guard.withdrawPending(usdc, elsewhere);
        assertEq(IERC20(usdc).balanceOf(elsewhere), REWARD);
        assertEq(core.pending(usdc, address(guard)), 0);
    }

    /// The implementation has no owner: nobody sweeps from it to the zero address.
    function test_sweep_theImplementationSendsNothingToZero() public {
        AHandGuard impl = AHandGuard(factory.implementation());
        _mint(address(impl), REWARD);
        vm.expectRevert(IAHandGuard.ZeroDestination.selector);
        impl.sweep(usdc, address(0));
        vm.expectRevert(IAHandGuard.NotOwner.selector);
        impl.sweep(usdc, relayer);

        // One Dollar Audit 1292, finding 5: nor does its refund of someone's expired Hand
        uint256 id = _raise();
        vm.warp(expiry);
        vm.expectRevert(IAHandGuard.ZeroDestination.selector);
        impl.refund(id);
        assertEq(IERC20(usdc).balanceOf(address(impl)), REWARD);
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
        guard.withdrawPending(usdc, owner);
        assertEq(core.pending(usdc, address(guard)), 0);
        assertEq(IERC20(usdc).balanceOf(owner), before + REWARD);
        assertEq(IERC20(usdc).balanceOf(address(guard)), 0);
    }

    /// The digest and the two thank tags as viem computes them from packages/sdk/src/guard-names.ts
    /// (`guardDomain(84532, G)`, `THANK_TYPES`, `THANK_TAG`): the SDK and the guard agree.
    function test_sdkVectors() public {
        address g = 0x0a124F4801cDBc1eB439eb55D1dA63d35d6b3Aa0;
        vm.chainId(84532);
        vm.etch(g, address(guard).code); // a clone of the same implementation at G
        bytes32 giveHash = keccak256("give");
        assertEq(
            AHandGuard(g).thankDigest(7, giveHash, CARDS),
            0xecd651c6c4ae6f59249502748e43b44c3005690d25f1fcff2da5128a3c345999
        );
        assertEq(_ownerTag(CARDS), 0x6f46adbbd668a9d070622e497b9724fc7e9f629d6b66f722640eec49b5f28f34);
        assertEq(_modTag(CARDS), 0x621488d9011d7d1bcbec01d1f9e787cd5a3cea61f9916f0dc247fd982ab858a2);
    }

    /*//////////////////////////// gas ////////////////////////////*/

    /// What the guard adds to a thank, against the owner thanking the same route in Core directly.
    function test_gas_guardOverhead() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes memory sig = _thankSig(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS);
        uint256 snap = vm.snapshotState();

        uint256 g0 = gasleft();
        guard.thank(id, shakes, sg, CARDS, sig);
        uint256 viaGuard = g0 - gasleft();

        vm.revertToState(snap);
        vm.prank(address(guard));
        g0 = gasleft();
        core.thank(id, shakes, sg, _ownerTag(CARDS));
        uint256 direct = g0 - gasleft();

        emit log_named_uint("guard.thank gas", viaGuard);
        emit log_named_uint("core.thank gas", direct);
        emit log_named_uint("guard overhead", viaGuard - direct);
        assertLt(viaGuard - direct, 110_000);
    }

    /// A first raise: the clone is created, then raises.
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
}

/// The deploy script puts the factory where `predict` says, once.
contract DeployChecksTest is Test {
    function test_guard_deploysOnceWherePredicted() public {
        AHandCore core = new AHandCore();
        DeployGuard guardScript = new DeployGuard();
        vm.chainId(84532);
        address usdc = address(new BlacklistToken());
        address predicted = guardScript.predict(core, usdc);
        assertEq(predicted.code.length, 0);

        AHandGuardFactory deployed = guardScript.deploy(core, usdc);
        assertEq(address(deployed), predicted);
        assertEq(address(deployed.core()), address(core));
        assertEq(address(deployed.measure()), usdc);
        assertEq(address(AHandGuard(deployed.implementation()).core()), address(core));
        assertEq(address(guardScript.deploy(core, usdc)), predicted);

        assertTrue(guardScript.predict(core, address(new BlacklistToken())) != predicted);
        assertTrue(deployed.isGuard(deployed.create(address(this))));
        assertEq(guardScript.circleUsdc(84532), 0x036CbD53842c5426634e7929541eC2318f3dCF7e);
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
        guard.withdrawPending(usdc, owner);
        assertEq(core.pending(usdc, address(guard)), REWARD);

        (bool ok,) = address(core)
            .call(abi.encodeWithSignature("withdraw(address,address,address)", usdc, address(guard), address(guard)));
        assertTrue(ok);
        assertEq(core.pending(usdc, address(guard)), 0);
        guard.sweep(usdc, owner);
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
}

/// The guard has no lock of its own. Here its dollar calls back into the guard in the middle of every
/// transfer, with each of the guard's calls in turn: none of them moves money anywhere but where the
/// plain flow sends it.
contract GuardReentryTest is GuardBase {
    HookToken dollar;

    function _chain() internal override {
        core = new AHandCore();
        dollar = new HookToken();
        usdc = address(dollar);
    }

    function _mint(address to, uint256 amount) internal override {
        dollar.mint(to, amount);
    }

    function _block(address, bool) internal override {
        vm.skip(true);
    }

    function _delegate() internal override returns (address) {
        return address(new KeyAccount(makeAddr("someone else")));
    }

    function _probes(
        uint256 id,
        SignedShake[] memory shakes,
        SignedGive memory sg,
        bytes memory ownerSig
    ) internal view returns (bytes[] memory p) {
        p = new bytes[](5);
        p[0] = abi.encodeCall(guard.thank, (id, shakes, sg, CARDS, ownerSig));
        p[1] = abi.encodeCall(guard.thank, (id, shakes, sg, CARDS, ownerSig));
        p[2] = abi.encodeCall(guard.refund, (id));
        p[3] = abi.encodeCall(guard.withdrawPending, (usdc, owner));
        p[4] = abi.encodeCall(guard.sweep, (usdc, owner));
    }

    /// Every transfer of the thank re-enters the guard: the helper and the shaker still get exactly their shares.
    function test_reentry_duringTheThank() public {
        for (uint256 i; i < 5; i++) {
            uint256 snap = vm.snapshotState();
            uint256 id = _raise();
            SignedShake[] memory shakes = _route(id);
            SignedGive memory sg = _give(id, shakes);
            bytes memory ownerSig = _thankSig(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS);
            uint256 ownerBefore = IERC20(usdc).balanceOf(owner);
            dollar.setReentry(address(guard), _probes(id, shakes, sg, ownerSig)[i], true, true, false);

            guard.thank(id, shakes, sg, CARDS, ownerSig);

            assertEq(IERC20(usdc).balanceOf(giver), REWARD - REWARD / 10, "giver");
            assertEq(IERC20(usdc).balanceOf(shaker), REWARD / 10, "shaker");
            assertEq(IERC20(usdc).balanceOf(address(guard)), 0, "guard");
            assertEq(IERC20(usdc).balanceOf(address(core)), 0, "core");
            assertEq(IERC20(usdc).balanceOf(owner), ownerBefore, "owner");
            vm.revertToState(snap);
        }
    }

    /// Every transfer of the refund re-enters the guard: the owner gets the reward back once.
    function test_reentry_duringTheRefund() public {
        for (uint256 i; i < 5; i++) {
            uint256 snap = vm.snapshotState();
            uint256 id = _raise();
            SignedShake[] memory shakes = _route(id);
            SignedGive memory sg = _give(id, shakes);
            bytes memory ownerSig = _thankSig(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS);
            uint256 ownerBefore = IERC20(usdc).balanceOf(owner);
            vm.warp(expiry);
            dollar.setReentry(address(guard), _probes(id, shakes, sg, ownerSig)[i], true, true, false);

            guard.refund(id);

            assertEq(IERC20(usdc).balanceOf(owner), ownerBefore + REWARD, "owner");
            assertEq(IERC20(usdc).balanceOf(address(guard)), 0, "guard");
            assertEq(IERC20(usdc).balanceOf(address(core)), 0, "core");
            assertEq(IERC20(usdc).balanceOf(giver), 0, "giver");
            vm.revertToState(snap);
        }
    }

    /// The transfers of a raise re-enter the guard with a thank of the Hand being raised: it is not guarded yet.
    function test_reentry_duringTheRaise() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory sg = _give(id, shakes);
        bytes memory ownerSig = _thankSig(OWNER_PK, address(guard), id, _giveHash(id, sg), CARDS);
        bytes memory probe = abi.encodeCall(guard.thank, (id + 1, shakes, sg, CARDS, ownerSig));
        dollar.setReentry(address(guard), probe, true, true, false);

        uint256 next = _raise();
        assertEq(next, id + 1);
        assertFalse(dollar.lastReentryOk());
        assertEq(bytes4(dollar.lastReentryReturn()), IAHandGuard.NotGuarded.selector);
        assertEq(IERC20(usdc).balanceOf(address(core)), 2 * REWARD);
        assertEq(IERC20(usdc).balanceOf(address(guard)), 0);
    }
}
