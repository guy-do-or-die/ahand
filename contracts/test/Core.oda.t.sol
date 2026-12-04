// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test, Vm, stdError} from "forge-std/Test.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {HookToken, IHookRecipient} from "./mocks/HookToken.sol";
import {BlacklistToken} from "./mocks/BlacklistToken.sol";
import {shakeStructHash, giveStructHash, digestOf, HandView, handOf, ThankView, thankOf} from "./Helpers.sol";

/// A token that refuses any single transfer above `cap`, as anti-whale tokens do. Minting is not a transfer.
contract CappedToken is MockUSD {
    uint256 public immutable cap;

    constructor(uint256 cap_) {
        cap = cap_;
    }

    function _move(address from, address to, uint256 amount) internal override {
        require(amount <= cap, "OVER CAP");
        super._move(from, to, amount);
    }
}

/// A contract that holds tokens and never calls anything: a split, a charity's contract or a
/// deposit address with no way to call Core.
contract MutePayee {}

/// A token whose admin can take units from any holder without a transfer: a seizure, a burn by
/// the issuer, a negative rebase.
contract SeizableToken is MockUSD {
    function seize(address from, uint256 amount) external {
        balanceOf[from] -= amount;
        totalSupply -= amount;
    }
}

/// A smart wallet (ERC-1271) that accepts a plain signature by `owner` until it is told to refuse.
contract FlipWallet {
    address immutable owner;
    bool public refusing;

    constructor(address owner_) {
        owner = owner_;
    }

    function refuse(bool yes) external {
        refusing = yes;
    }

    function isValidSignature(bytes32 digest, bytes calldata signature) external view returns (bytes4) {
        if (refusing) return bytes4(0);
        return ECDSA.recoverCalldata(digest, signature) == owner ? this.isValidSignature.selector : bytes4(0);
    }
}

/// A contract that says yes to any digest and any signature.
contract YesWallet {
    function isValidSignature(bytes32, bytes calldata) external pure returns (bytes4) {
        return this.isValidSignature.selector;
    }
}

/// A smart wallet whose check burns all the gas it is handed.
contract GasEatingWallet {
    fallback() external {
        while (true) {}
    }
}

/// Code put on a payee's address: does two million gas of work, then accepts the money.
contract Hog is IHookRecipient {
    function onTokenReceived(address, uint256) external view {
        uint256 start = gasleft();
        while (start - gasleft() < 2_000_000) {}
    }
}

/// Code put on a payee's address: burns all the gas it is handed and never returns.
contract Furnace is IHookRecipient {
    function onTokenReceived(address, uint256) external pure {
        while (true) {}
    }
}

/// The findings of two automated reviews of Core, one test each. A `_pinned` test passes and pins
/// a behaviour that is Core's by design or a limit it states; any other test here passes when the
/// harm does not happen and fails while it does.
contract CoreOdaTest is Test {
    event Thanked(uint256 indexed handId, address indexed token, uint256 reward, bytes32 dataHash);
    event Paid(uint256 indexed handId, address indexed token, address indexed payee, uint256 amount);
    event Pending(uint256 indexed handId, address indexed token, address indexed payee, uint256 amount);

    uint256 constant REWARD = 100e6;
    bytes32 constant ASK = keccak256("what the raiser asks for");
    bytes32 constant ANSWER = keccak256("the salted answer");
    uint16 constant GAS_K = 200;
    uint256 constant ROOT_PK = 0xA0A0; // the root key, held by the raiser and the first holder of the link
    uint256 constant K1_PK = 0xB0B0; // the key the first shaker passes the Hand to
    uint256 constant K2_PK = 0xC0C0; // the key the second shaker passes the Hand to
    uint256 constant TX_GAS_CAP = 16_777_216; // EIP-7825

    AHandCore core;
    MockUSD usd;
    address alice; // the raiser
    address bob;
    address carol; // the giver
    uint256 aliceKey;
    uint256 bobKey;
    uint256 carolKey;
    address root;
    uint40 expiry;

    function setUp() public {
        (alice, aliceKey) = makeAddrAndKey("alice");
        (bob, bobKey) = makeAddrAndKey("bob");
        (carol, carolKey) = makeAddrAndKey("carol");
        root = vm.addr(ROOT_PK);
        core = new AHandCore();
        usd = new MockUSD();
        expiry = uint40(block.timestamp + 30 days);
        _fund(address(usd), alice);
        _fund(address(usd), bob);
    }

    /*//////////////////////////// helpers ////////////////////////////*/

    function _fund(address token, address who) internal {
        MockUSD(token).mint(who, 1_000_000e6);
        vm.prank(who);
        MockUSD(token).approve(address(core), type(uint256).max);
    }

    function _raise(address who, address token, uint256 reward, uint16 gasK) internal returns (uint256 id) {
        vm.prank(who);
        id = core.raise(token, reward, expiry, root, gasK, 0, ASK);
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _shake(
        uint256 id,
        uint256 fromPk,
        address nextKey,
        address payee,
        uint16 claim,
        uint16 next
    ) internal view returns (SignedShake memory signed) {
        signed.shake = Shake(nextKey, payee, claim, next, keccak256("why"));
        signed.keySig = _sign(fromPk, digestOf(address(core), shakeStructHash(core, id, signed.shake)));
    }

    function _routeHash(uint256 id, SignedShake[] memory shakes) internal view returns (bytes32 routeHash) {
        for (uint256 position; position < shakes.length; ++position) {
            routeHash = keccak256(abi.encode(routeHash, shakeStructHash(core, id, shakes[position].shake)));
        }
    }

    /// A Give at the end of `shakes`, signed by the last key `lastPk` and with `signerPk`.
    function _give(
        uint256 id,
        SignedShake[] memory shakes,
        uint256 lastPk,
        address signer,
        address payee,
        uint256 signerPk
    ) internal view returns (SignedGive memory signed) {
        uint16 claim = shakes.length == 0 ? 10_000 : shakes[shakes.length - 1].shake.nextClaimBps;
        signed.give = Give(signer, payee, claim, _routeHash(id, shakes), ANSWER);
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, signed.give));
        signed.keySig = _sign(lastPk, digest);
        signed.giverSig = _sign(signerPk, digest);
    }

    function _none() internal pure returns (SignedShake[] memory) {}

    function _one(SignedShake memory a) internal pure returns (SignedShake[] memory shakes) {
        shakes = new SignedShake[](1);
        shakes[0] = a;
    }

    function _two(SignedShake memory a, SignedShake memory b) internal pure returns (SignedShake[] memory shakes) {
        shakes = new SignedShake[](2);
        shakes[0] = a;
        shakes[1] = b;
    }

    function _thank(address raiser, uint256 id, SignedShake[] memory shakes, SignedGive memory give) internal {
        vm.prank(raiser);
        core.thank(id, shakes, give, bytes32(0));
    }

    /*//////////////////////////// oda 1279: Core ////////////////////////////*/

    /// L1. A Give whose payee is Core itself: the payout cannot lower Core's own balance, so it
    /// waits for Core, which never calls `withdraw`, and nobody else may send it elsewhere. It is
    /// locked for good. By design on this Core: its NatSpec says Core never checks who a payee is,
    /// `test_payout_coreAsThePayeeWaitsForGood` pins the same, and refusing Core as a payee is an
    /// application's duty (`docs/app-duties.md` #10, `payeeProblem` in the SDK); `docs/limits.md`
    /// does not list it.
    function test_oda1279_L1_coreAsGivePayeeIsLockedForGood_pinned() public {
        uint256 id = _raise(alice, address(usd), REWARD, GAS_K);
        _thank(alice, id, _none(), _give(id, _none(), ROOT_PK, carol, address(core), carolKey));
        assertEq(core.pending(address(usd), address(core)), REWARD);

        vm.prank(carol);
        vm.expectRevert(AHandCore.NotPayee.selector);
        core.withdraw(address(usd), address(core), carol, REWARD);
        vm.expectRevert(AHandCore.InexactTransfer.selector);
        core.withdraw(address(usd), address(core), address(core), REWARD);
        assertEq(core.pending(address(usd), address(core)), REWARD);
        assertEq(usd.balanceOf(address(core)), REWARD);
    }

    /// L2. A Shake signs nothing of the route before it, so the holder of an earlier key can put
    /// a new first Shake in front of a later shaker's signed Shake (a splice). It still needs a new
    /// Give from the giver, signed with the last key and by the giver, and it gives the root holder
    /// nothing a fresh, shorter branch from its own key would not: that one cuts both shakers out.
    /// The fix the review proposes (each Shake signs the route before it) stops the splice and
    /// leaves the shorter branch, which `docs/limits.md` #2 lists as a limit.
    function test_oda1279_L2_spliceIsNoMoreThanAShorterRoute_pinned() public {
        address shakerA = makeAddr("shaker A");
        address shakerB = makeAddr("shaker B");
        address aliceAlt = makeAddr("alice second address");
        uint256 id = _raise(alice, address(usd), REWARD, GAS_K);

        SignedShake memory byA = _shake(id, ROOT_PK, vm.addr(K1_PK), shakerA, 10_000, 9_000);
        SignedShake memory byB = _shake(id, K1_PK, vm.addr(K2_PK), shakerB, 9_000, 8_000);
        SignedGive memory honest = _give(id, _two(byA, byB), K2_PK, carol, carol, carolKey);

        // The raiser signs a first Shake of its own from the root key, to the same next key.
        SignedShake memory byRaiser = _shake(id, ROOT_PK, vm.addr(K1_PK), aliceAlt, 10_000, 9_000);
        SignedShake[] memory spliced = _two(byRaiser, byB);
        core.checkRoute(id, spliced); // B's Shake passes behind the new prefix

        // The giver's Give names the honest route and does not pass on the spliced one.
        vm.prank(alice);
        vm.expectRevert(AHandCore.InvalidRouteHash.selector);
        core.thank(id, spliced, honest, bytes32(0));

        uint256 snap = vm.snapshotState();
        // With a new Give, signed again with the last key and by the giver, the splice settles.
        _thank(alice, id, spliced, _give(id, spliced, K2_PK, carol, carol, carolKey));
        assertEq(usd.balanceOf(aliceAlt), 10e6);
        assertEq(usd.balanceOf(shakerB), 10e6);
        assertEq(usd.balanceOf(shakerA), 0);
        assertEq(usd.balanceOf(carol), 80e6);
        vm.revertToState(snap);

        // The same new Give is all a fresh branch from the root key needs, and it cuts out B too.
        SignedShake[] memory branch = _one(_shake(id, ROOT_PK, vm.addr(K2_PK), aliceAlt, 10_000, 8_000));
        _thank(alice, id, branch, _give(id, branch, K2_PK, carol, carol, carolKey));
        assertEq(usd.balanceOf(aliceAlt), 20e6);
        assertEq(usd.balanceOf(shakerA) + usd.balanceOf(shakerB), 0);
        assertEq(usd.balanceOf(carol), 80e6);
    }

    /// L3. With a token that caps a single transfer, a stranger can push someone's pending sum
    /// over the cap by naming them payee of a Hand of his own, with payout gas 0 so that it
    /// waits. A withdrawal of all of it then reverts with the token's `OVER CAP`. It leaves in
    /// parts under the cap: the payee takes them, or anyone delivers them to the payee, and every
    /// part reaches the payee whoever sends it.
    function test_oda1279_L3_payeeTakesInPartsWhatAStrangerPushedOverTheCap() public {
        CappedToken token = new CappedToken(100e6);
        _fund(address(token), alice);
        _fund(address(token), bob);
        (address bobAlt, uint256 bobAltKey) = makeAddrAndKey("bob second address");

        // Carol's 40 wait for her (payout gas 0: every payout waits).
        uint256 first = _raise(alice, address(token), 40e6, 0);
        _thank(alice, first, _none(), _give(first, _none(), ROOT_PK, carol, carol, carolKey));

        // Bob pays 60 and one unit to carol through his own Hand, his second address the giver.
        uint256 second = _raise(bob, address(token), 60e6 + 1, 0);
        _thank(bob, second, _none(), _give(second, _none(), ROOT_PK, bobAlt, carol, bobAltKey));
        assertEq(core.pending(address(token), carol), 100e6 + 1);

        // All of it is over the cap; a part of it may go to her, never elsewhere, from a stranger.
        vm.prank(bob);
        vm.expectRevert("OVER CAP");
        core.withdraw(address(token), carol, carol, 100e6 + 1);
        vm.prank(bob);
        vm.expectRevert(AHandCore.NotPayee.selector);
        core.withdraw(address(token), carol, bob, 100e6);

        // The payee asks for none of it: refused. More than waits asks for all of it, over the cap.
        vm.startPrank(carol);
        vm.expectRevert(AHandCore.ZeroAmount.selector);
        core.withdraw(address(token), carol, carol, 0);
        vm.expectRevert("OVER CAP");
        core.withdraw(address(token), carol, carol, 100e6 + 2);

        // She takes the cap's worth, and anyone may deliver the unit left to her.
        core.withdraw(address(token), carol, carol, 100e6);
        vm.stopPrank();
        assertEq(core.pending(address(token), carol), 1);
        vm.prank(bob);
        core.withdraw(address(token), carol, carol, 1);
        assertEq(token.balanceOf(carol), 100e6 + 1, "the payee has what waited for her");
        assertEq(core.pending(address(token), carol), 0);
        assertEq(token.balanceOf(address(core)), 0);
    }

    /// L3, a payee that cannot call Core itself, such as a split or a charity's contract: with a
    /// token that caps a single transfer, a sum a stranger pushed over the cap does not stay in
    /// Core. Anyone delivers it to the payee in parts under the cap, and later payouts that wait
    /// for it with it, while nobody but the payee sends any of it elsewhere. A payout paid
    /// straight still reaches it.
    function test_oda1279_L3_strangerDeliversInPartsToAPayeeThatCannotCallCore() public {
        CappedToken token = new CappedToken(100e6);
        _fund(address(token), alice);
        _fund(address(token), bob);
        (address bobAlt, uint256 bobAltKey) = makeAddrAndKey("bob second address");
        address split = address(new MutePayee());

        uint256 first = _raise(alice, address(token), 40e6, 0);
        _thank(alice, first, _none(), _give(first, _none(), ROOT_PK, carol, split, carolKey));
        uint256 second = _raise(bob, address(token), 60e6 + 1, 0);
        _thank(bob, second, _none(), _give(second, _none(), ROOT_PK, bobAlt, split, bobAltKey));
        assertEq(core.pending(address(token), split), 100e6 + 1);

        vm.prank(carol);
        vm.expectRevert("OVER CAP");
        core.withdraw(address(token), split, split, 100e6 + 1);
        vm.prank(carol);
        vm.expectRevert(AHandCore.NotPayee.selector);
        core.withdraw(address(token), split, carol, 100e6);

        vm.prank(carol);
        core.withdraw(address(token), split, split, 100e6);
        assertEq(token.balanceOf(split), 100e6);
        assertEq(core.pending(address(token), split), 1);

        uint256 third = _raise(alice, address(token), 5e6, 0);
        _thank(alice, third, _none(), _give(third, _none(), ROOT_PK, carol, split, carolKey));
        assertEq(core.pending(address(token), split), 5e6 + 1);
        vm.prank(alice);
        core.withdraw(address(token), split, split, 5e6 + 1);

        uint256 fourth = _raise(alice, address(token), 10e6, GAS_K);
        _thank(alice, fourth, _none(), _give(fourth, _none(), ROOT_PK, carol, split, carolKey));
        assertEq(token.balanceOf(split), 115e6 + 1, "the payee has every payout");
        assertEq(core.pending(address(token), split), 0);
        assertEq(token.balanceOf(address(core)), 0);
    }

    /// L4. Shakes and Gives carry no deadline and cannot be revoked; the raiser can keep the Hand,
    /// and every signature collected for it, alive by extending it again and again. Here a Shake
    /// and a Give signed on day 0 are thanked two years later. `docs/limits.md` #7 lists this.
    function test_oda1279_L4_signaturesLiveAsLongAsTheRaiserExtends_pinned() public {
        uint256 id = _raise(alice, address(usd), REWARD, GAS_K);
        address shaker = makeAddr("shaker");
        SignedShake[] memory route = _one(_shake(id, ROOT_PK, vm.addr(K1_PK), shaker, 10_000, 9_000));
        SignedGive memory give = _give(id, route, K1_PK, carol, carol, carolKey);
        uint256 signedAt = block.timestamp;

        for (uint256 i; i < 5; ++i) {
            vm.warp(handOf(core, id).expiry - 1);
            vm.prank(alice);
            core.extend(id, uint40(block.timestamp + 180 days));
        }
        vm.warp(handOf(core, id).expiry - 1);
        assertGt(block.timestamp - signedAt, 730 days);

        _thank(alice, id, route, give);
        assertEq(usd.balanceOf(carol), 90e6);
        assertEq(usd.balanceOf(shaker), 10e6);
    }

    /// L5. A giver with code is asked with all the gas left, and its answer is its own at each
    /// call: it can pass `checkGive` and fail the thank, or the reverse, also after the thank. A
    /// check that burns its gas costs the raiser nearly all the gas it sent. The Hand stays open,
    /// nothing moves. A contract that accepts any digest is recorded as `thanks.giver` like a
    /// person. The NatSpec of `checkGive` says the answer may change.
    function test_oda1279_L5_contractGiverAnswersPerCallAndBurnsTheRaisersGas_pinned() public {
        uint256 id = _raise(alice, address(usd), REWARD, GAS_K);
        FlipWallet wallet = new FlipWallet(carol);
        SignedGive memory give = _give(id, _none(), ROOT_PK, address(wallet), address(wallet), carolKey);

        bytes32 giveHash = core.checkGive(id, _none(), give);
        wallet.refuse(true);
        vm.expectRevert(AHandCore.InvalidGiverSig.selector);
        core.checkGive(id, _none(), give);
        vm.prank(alice);
        vm.expectRevert(AHandCore.InvalidGiverSig.selector);
        core.thank(id, _none(), give, bytes32(0));
        assertEq(handOf(core, id).closedAt, 0);

        wallet.refuse(false);
        _thank(alice, id, _none(), give);
        wallet.refuse(true);
        assertEq(thankOf(core, id).giveHash, giveHash);
        vm.expectRevert(AHandCore.InvalidGiverSig.selector);
        core.checkGive(id, _none(), give); // the thanked Give no longer checks

        // A check that eats its gas: the raiser's failed thank uses almost all it sent.
        uint256 second = _raise(alice, address(usd), REWARD, GAS_K);
        address eater = address(new GasEatingWallet());
        SignedGive memory eaten = _give(second, _none(), ROOT_PK, eater, eater, carolKey);
        vm.prank(alice);
        uint256 before = gasleft();
        try core.thank{gas: 5_000_000}(second, _none(), eaten, bytes32(0)) {
            revert("thanked");
        } catch {}
        assertGt(before - gasleft(), 4_900_000);

        // A contract that says yes to anything is thanked as giver with junk for a signature.
        uint256 third = _raise(alice, address(usd), REWARD, GAS_K);
        address yes = address(new YesWallet());
        SignedGive memory any = _give(third, _none(), ROOT_PK, yes, alice, carolKey);
        any.giverSig = hex"00";
        _thank(alice, third, _none(), any);
        assertEq(thankOf(core, third).giver, yes);
    }

    /// I1. The raiser holds the root key, so it can thank a second address of its own and take
    /// the reward back before expiry, with a thank on record. `docs/limits.md` #2 and #3.
    function test_oda1279_I1_raiserThanksItsSecondAddress_pinned() public {
        (address aliceAlt, uint256 aliceAltKey) = makeAddrAndKey("alice second address");
        uint256 id = _raise(alice, address(usd), REWARD, GAS_K);

        SignedGive memory own = _give(id, _none(), ROOT_PK, alice, alice, aliceKey);
        vm.prank(alice);
        vm.expectRevert(AHandCore.GiverIsRaiser.selector);
        core.thank(id, _none(), own, bytes32(0));

        _thank(alice, id, _none(), _give(id, _none(), ROOT_PK, aliceAlt, aliceAlt, aliceAltKey));
        assertEq(usd.balanceOf(aliceAlt), REWARD);
        assertEq(thankOf(core, id).giver, aliceAlt);
    }

    /// I2. No gas floor before the payout frame: whoever sends the refund picks the gas. With an
    /// ordinary token that only decides between paying and reverting (`test_payout_underGassingPaysOrReverts`).
    /// A payout that itself needs about two million gas can be pushed into waiting, but only with
    /// more than half a million gas sent: what each nested frame keeps back (a 64th of Core's, of
    /// `transferOut`'s and of the token's) must pay for the pending write. Then anyone delivers it
    /// with one `withdraw`. `docs/limits.md` #11.
    function test_oda1279_I2_refundSteeredPendingOnlyForHeavyPayouts_pinned() public {
        HookToken token = new HookToken();
        address heavy = makeAddr("heavy raiser");
        _fund(address(token), heavy);
        uint256 id = _raise(heavy, address(token), REWARD, 3_000);
        vm.etch(heavy, type(Hog).runtimeCode);
        token.setHooked(heavy, true);
        vm.warp(expiry);

        uint256 lowestSteered = type(uint256).max;
        uint256 paid;
        uint256 snap = vm.snapshotState();
        for (uint256 txGas = 200_000; txGas < 3_500_000; txGas += 20_000) {
            uint256 before = token.balanceOf(heavy);
            vm.prank(bob);
            try core.refund{gas: txGas}(id) {
                if (core.pending(address(token), heavy) == REWARD) {
                    if (txGas < lowestSteered) lowestSteered = txGas;
                    vm.prank(bob);
                    core.withdraw(address(token), heavy, heavy, REWARD);
                    assertEq(token.balanceOf(heavy), before + REWARD);
                } else {
                    assertEq(token.balanceOf(heavy), before + REWARD);
                    ++paid;
                }
            } catch {}
            vm.revertToState(snap);
        }
        assertGt(paid, 0);
        assertLt(lowestSteered, type(uint256).max, "some gas leaves the refund pending");
        assertGt(lowestSteered, 500_000);
    }

    /// I3. Core bounds no route length: a key may pass the Hand to itself with no margin, any
    /// number of times, and each entry counts in `shakesCount`. Nothing moves to anyone else.
    /// The numbered docs folders that still say `MAX_SHAKES = 6` describe the earlier Core and
    /// `docs/README.md` says so.
    function test_oda1279_I3_selfLoopShakesPadTheCount_pinned() public {
        uint256 id = _raise(alice, address(usd), REWARD, GAS_K);
        SignedShake memory loop = _shake(id, ROOT_PK, root, address(0), 10_000, 10_000);
        SignedShake[] memory route = new SignedShake[](7);
        for (uint256 i; i < 7; ++i) {
            route[i] = loop;
        }
        _thank(alice, id, route, _give(id, route, ROOT_PK, carol, carol, carolKey));
        assertEq(thankOf(core, id).shakesCount, 7);
        assertEq(usd.balanceOf(carol), REWARD);
    }

    /// I4 (and 1278 I8). One balance per token serves every Hand in it. A token that takes units
    /// from Core without a transfer leaves the last payout short: the first Hand is paid in full,
    /// the second waits and cannot be withdrawn while the shortfall lasts. Units sent to Core
    /// directly belong to nobody. `docs/limits.md` #5, #13 and the NatSpec of `_transferOut`.
    function test_oda1279_I4_shortfallFallsOnTheLastToLeave_pinned() public {
        SeizableToken token = new SeizableToken();
        _fund(address(token), alice);
        _fund(address(token), bob);
        (address dave, uint256 daveKey) = makeAddrAndKey("dave");
        uint256 first = _raise(alice, address(token), REWARD, GAS_K);
        uint256 second = _raise(bob, address(token), REWARD, GAS_K);
        token.seize(address(core), 1);

        _thank(alice, first, _none(), _give(first, _none(), ROOT_PK, carol, carol, carolKey));
        assertEq(token.balanceOf(carol), REWARD);
        _thank(bob, second, _none(), _give(second, _none(), ROOT_PK, dave, dave, daveKey));
        assertEq(core.pending(address(token), dave), REWARD);
        vm.expectRevert(stdError.arithmeticError);
        core.withdraw(address(token), dave, dave, REWARD);

        token.mint(address(core), 1); // the shortfall is made good from outside
        core.withdraw(address(token), dave, dave, REWARD);
        assertEq(token.balanceOf(dave), REWARD);

        token.mint(address(core), 5); // sent to Core directly
        vm.expectRevert(AHandCore.NothingPending.selector);
        core.withdraw(address(token), address(this), address(this), 5);
        assertEq(token.balanceOf(address(core)), 5);
    }

    /// I5. A Hand with no reward never calls its token: any address stands as the token, one with
    /// no code too, and the Hand is raised and thanked with full events and a thank on record.
    /// Readers learn from `reward`, not from the token, whether value moved.
    function test_oda1279_I5_zeroRewardHandNeverTouchesItsToken_pinned() public {
        address notAToken = makeAddr("not a token");
        vm.prank(alice);
        uint256 id = core.raise(notAToken, 0, expiry, root, GAS_K, 0, ASK);
        vm.expectEmit(address(core));
        emit Thanked(id, notAToken, 0, bytes32(0));
        _thank(alice, id, _none(), _give(id, _none(), ROOT_PK, carol, carol, carolKey));
        assertTrue(thankOf(core, id).giveHash != bytes32(0));

        // Adding a reward is the first time Core calls it, and that fails.
        uint256 other = _raiseWith(notAToken, 0);
        vm.prank(alice);
        vm.expectRevert();
        core.fund(other, 1);
    }

    function _raiseWith(address token, uint256 reward) internal returns (uint256 id) {
        vm.prank(alice);
        id = core.raise(token, reward, expiry, root, GAS_K, 0, ASK);
    }

    /// I6. The payout gas is any uint16: from zero, where every payout waits, to 65 535 thousand,
    /// above what one transaction may use. It is a ceiling, not a demand
    /// (`test_payout_largestGasLimitNeedsNoMoreGas`), and part of the signed Hand.
    function test_oda1279_I6_payoutGasIsACeilingFromZeroToAboveTheTxCap_pinned() public {
        uint256 none = _raise(alice, address(usd), REWARD, 0);
        uint256 most = _raise(alice, address(usd), REWARD, type(uint16).max);
        assertGt(uint256(handOf(core, most).payoutGasK) * 1_000, TX_GAS_CAP);

        _thank(alice, none, _none(), _give(none, _none(), ROOT_PK, carol, carol, carolKey));
        assertEq(core.pending(address(usd), carol), REWARD);
        core.withdraw(address(usd), carol, carol, REWARD);
        assertEq(usd.balanceOf(carol), REWARD);

        _thank(alice, most, _none(), _give(most, _none(), ROOT_PK, carol, carol, carolKey));
        assertEq(usd.balanceOf(carol), 2 * REWARD);
    }

    /// I7 (and 1278 I9). The thank window and the refund window meet at one second with no grace:
    /// a thank that lands at the expiry, for instance after a sequencer stop, is refused and only
    /// the refund remains; `extend` is refused there too. `docs/runbook.md` names the sequencer case.
    function test_oda1279_I7_expiryIsAHardSecond_pinned() public {
        uint256 id = _raise(alice, address(usd), REWARD, GAS_K);
        SignedGive memory give = _give(id, _none(), ROOT_PK, carol, carol, carolKey);

        uint256 snap = vm.snapshotState();
        vm.warp(expiry - 1);
        _thank(alice, id, _none(), give);
        assertEq(usd.balanceOf(carol), REWARD);
        vm.revertToState(snap);

        vm.warp(expiry);
        vm.startPrank(alice);
        vm.expectRevert(AHandCore.Expired.selector);
        core.thank(id, _none(), give, bytes32(0));
        vm.expectRevert(AHandCore.Expired.selector);
        core.extend(id, uint40(block.timestamp + 1 days));
        vm.stopPrank();
        core.refund(id);
        assertEq(usd.balanceOf(carol), 0);
    }

    /// I8. Core has no ERC-6492: a smart account that has no code yet cannot be thanked with its
    /// owner's signature; once its code is there, the same signature passes. `docs/core.md`.
    function test_oda1279_I8_accountWithoutCodeIsThankedOnceSetUp_pinned() public {
        uint256 id = _raise(alice, address(usd), REWARD, GAS_K);
        address account = makeAddr("carol's smart account, not set up");
        SignedGive memory give = _give(id, _none(), ROOT_PK, account, account, carolKey);

        vm.prank(alice);
        vm.expectRevert(AHandCore.InvalidGiverSig.selector);
        core.thank(id, _none(), give, bytes32(0));

        vm.etch(account, address(new FlipWallet(carol)).code);
        _thank(alice, id, _none(), give);
        assertEq(usd.balanceOf(account), REWARD);
    }

    /// I9. Signatures are bound to the chain and to this Core by the EIP-712 domain, so they do
    /// not pass on another chain. A payee address is not: what it is on another chain is the
    /// signer's to check, not Core's.
    function test_oda1279_I9_signaturesDoNotCrossChains_pinned() public {
        uint256 id = _raise(alice, address(usd), REWARD, GAS_K);
        SignedGive memory give = _give(id, _none(), ROOT_PK, carol, carol, carolKey);
        uint256 snap = vm.snapshotState();
        vm.chainId(block.chainid + 1);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 0));
        core.thank(id, _none(), give, bytes32(0));
        vm.revertToState(snap);
        _thank(alice, id, _none(), give);
    }

    /// I10. Anyone may deliver what waits to its own payee, and so can get there before the payee
    /// sends it elsewhere. While the payee's address cannot take it, that delivery reverts and the
    /// payee can still send it elsewhere. `docs/limits.md` #6.
    function test_oda1279_I10_anyoneDeliversToThePayee_pinned() public {
        BlacklistToken token = new BlacklistToken();
        _fund(address(token), alice);
        uint256 id = _raise(alice, address(token), REWARD, GAS_K);
        token.setBlocked(carol, true);
        _thank(alice, id, _none(), _give(id, _none(), ROOT_PK, carol, carol, carolKey));
        assertEq(core.pending(address(token), carol), REWARD);

        vm.prank(bob);
        vm.expectRevert("BLACKLISTED");
        core.withdraw(address(token), carol, carol, REWARD);

        uint256 snap = vm.snapshotState();
        address fresh = makeAddr("carol fresh address");
        vm.prank(carol);
        core.withdraw(address(token), carol, fresh, REWARD);
        assertEq(token.balanceOf(fresh), REWARD);
        vm.revertToState(snap);

        token.setBlocked(carol, false);
        vm.prank(bob);
        core.withdraw(address(token), carol, carol, REWARD);
        assertEq(token.balanceOf(carol), REWARD);
    }

    /// I11. Each margin is rounded down and the giver gets the rest, so the payouts add up to the
    /// reward exactly; a margin that rounds to zero is not paid or logged.
    /// forge-config: default.fuzz.runs = 256
    function testFuzz_oda1279_I11_marginsRoundDownTheRestToTheGiver_pinned(
        uint256 reward,
        uint16 firstNext,
        uint16 secondNext
    ) public {
        reward = bound(reward, 0, 1_000_000e6);
        firstNext = uint16(bound(firstNext, 0, 10_000));
        secondNext = uint16(bound(secondNext, 0, firstNext));
        address a = makeAddr("first shaker");
        address b = makeAddr("second shaker");
        uint256 id = _raise(alice, address(usd), reward, GAS_K);
        SignedShake[] memory route = _two(
            _shake(id, ROOT_PK, vm.addr(K1_PK), a, 10_000, firstNext),
            _shake(id, K1_PK, vm.addr(K2_PK), b, firstNext, secondNext)
        );
        _thank(alice, id, route, _give(id, route, K2_PK, carol, carol, carolKey));

        uint256 marginA = reward * (10_000 - firstNext) / 10_000;
        uint256 marginB = reward * (firstNext - secondNext) / 10_000;
        assertEq(usd.balanceOf(a), marginA);
        assertEq(usd.balanceOf(b), marginB);
        assertEq(usd.balanceOf(carol), reward - marginA - marginB);
        assertEq(usd.balanceOf(address(core)), 0);
    }

    /// I11, the smallest case: 3 units, a 1 bps margin rounds to nothing and is not logged.
    function test_oda1279_I11_zeroMarginIsNotPaid_pinned() public {
        address a = makeAddr("first shaker");
        uint256 id = _raise(alice, address(usd), 3, GAS_K);
        SignedShake[] memory route = _one(_shake(id, ROOT_PK, vm.addr(K1_PK), a, 10_000, 9_999));
        vm.recordLogs();
        _thank(alice, id, route, _give(id, route, K1_PK, carol, carol, carolKey));
        assertEq(usd.balanceOf(carol), 3);
        uint256 paidLogs;
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] == Paid.selector) ++paidLogs;
        }
        assertEq(paidLogs, 1); // the giver's only
    }

    /// I12. Checked additions on amounts revert with a panic instead of a named error: here a
    /// `fund` toward 2^256. Nothing changes; only a token with such a supply could get there.
    function test_oda1279_I12_overflowRevertsWithAPanic_pinned() public {
        uint256 id = _raise(alice, address(usd), REWARD, GAS_K);
        vm.prank(alice);
        vm.expectRevert(stdError.arithmeticError);
        core.fund(id, type(uint256).max - REWARD + 1);
        assertEq(handOf(core, id).reward, REWARD);
    }

    /*//////////////////////////// oda 1278: the seams, Core's part ////////////////////////////*/

    /// L4. The same lock through a Shake: a margin whose payee is Core waits for Core for good.
    /// `checkGive` passes the route, while AHandTip skips Core as a payee. By design on this Core,
    /// as for 1279 L1; the existing tests pin only the Give's payee, this pins the Shake's.
    function test_oda1278_L4_coreAsShakePayeeIsLockedForGood_pinned() public {
        uint256 id = _raise(alice, address(usd), REWARD, GAS_K);
        SignedShake[] memory route = _one(_shake(id, ROOT_PK, vm.addr(K1_PK), address(core), 10_000, 9_000));
        SignedGive memory give = _give(id, route, K1_PK, carol, carol, carolKey);
        core.checkGive(id, route, give);

        _thank(alice, id, route, give);
        assertEq(core.pending(address(usd), address(core)), 10e6);
        assertEq(usd.balanceOf(carol), 90e6);
        vm.expectRevert(AHandCore.InexactTransfer.selector);
        core.withdraw(address(usd), address(core), address(core), 10e6);
        assertEq(usd.balanceOf(address(core)), 10e6);
    }

    /// L5, the part not in `docs/limits.md`. With the largest payout gas and a token that calls its
    /// payees, one payee that burns its gas takes 63/64 of what the thank has left, not the Hand's
    /// payout gas: a one-shaker route that 400 thousand gas thanks under 200 thousand per payout
    /// fails with the same gas under the largest, and goes through only with more, nearly all of it
    /// burned (on a local node: 1.99 of 2 million used, 3.89 of 4 million). A route with two such
    /// shakers cannot be thanked in any transaction. The harm stays in that Hand, whose raiser chose
    /// both the token and the payout gas; the reward comes back by refund. USDC calls no payee.
    /// (Forge's own count of gas used in a call whose inner call asked for more than was left is
    /// wrong, so this test compares outcomes, not gas.)
    function test_oda1278_L5_hugePayoutGasLetsOnePayeeTakeTheThank_pinned() public {
        HookToken token = new HookToken();
        _fund(address(token), alice);
        address furnace = _furnace(token, "furnace");
        address furnace2 = _furnace(token, "furnace two");
        uint256 huge = _raise(alice, address(token), REWARD, type(uint16).max);
        uint256 hugeTwo = _raise(alice, address(token), REWARD, type(uint16).max);
        uint256 modest = _raise(alice, address(token), REWARD, GAS_K);
        uint256 modestTwo = _raise(alice, address(token), REWARD, GAS_K);

        // One burning shaker: 400 thousand thank it under 200 thousand per payout, not under the largest.
        assertTrue(_thankOneFurnace(modest, furnace, 400_000));
        assertFalse(_thankOneFurnace(huge, furnace, 400_000));
        assertTrue(_thankOneFurnace(huge, furnace, 2_000_000));
        assertEq(core.pending(address(token), furnace), 20e6);

        // Two burning shakers: no transaction thanks them under the largest, under a million do under 200 thousand.
        assertFalse(_thankTwoFurnaces(hugeTwo, furnace, furnace2, TX_GAS_CAP - 100_000));
        assertEq(handOf(core, hugeTwo).closedAt, 0);
        assertTrue(_thankTwoFurnaces(modestTwo, furnace, furnace2, 1_000_000));
        assertEq(core.pending(address(token), furnace2), 10e6);
    }

    function _furnace(HookToken token, string memory name) internal returns (address furnace) {
        furnace = makeAddr(name);
        vm.etch(furnace, type(Furnace).runtimeCode);
        token.setHooked(furnace, true);
    }

    function _thankOneFurnace(uint256 id, address furnace, uint256 txGas) internal returns (bool) {
        SignedShake[] memory one = _one(_shake(id, ROOT_PK, vm.addr(K1_PK), furnace, 10_000, 9_000));
        return _thankWithGas(id, one, _give(id, one, K1_PK, carol, carol, carolKey), txGas);
    }

    function _thankTwoFurnaces(uint256 id, address first, address second, uint256 txGas) internal returns (bool) {
        SignedShake[] memory route = _two(
            _shake(id, ROOT_PK, vm.addr(K1_PK), first, 10_000, 9_000),
            _shake(id, K1_PK, vm.addr(K2_PK), second, 9_000, 8_000)
        );
        return _thankWithGas(id, route, _give(id, route, K2_PK, carol, carol, carolKey), txGas);
    }

    /// Alice thanks with `txGas` for the call; whether it went through.
    function _thankWithGas(
        uint256 id,
        SignedShake[] memory route,
        SignedGive memory give,
        uint256 txGas
    ) internal returns (bool ok) {
        vm.prank(alice);
        try core.thank{gas: txGas}(id, route, give, bytes32(0)) {
            ok = true;
        } catch {}
    }

    /// I10, Core's items. What the raiser states with the thank is its word alone: no signature
    /// covers it (NatSpec of `thank`). `shakesCount` is a uint32 of the route's length, which no
    /// transaction can bring near 2^32 (369 Shakes fill one, `test_route_longestAcceptedRouteFitsTheGasCap`).
    function test_oda1278_I10_thankStatementIsTheRaisersAlone_pinned() public {
        uint256 id = _raise(alice, address(usd), REWARD, GAS_K);
        SignedGive memory give = _give(id, _none(), ROOT_PK, carol, carol, carolKey);
        bytes32 anyStatement = keccak256("whatever the raiser says");
        vm.prank(alice);
        core.thank(id, _none(), give, anyStatement);
        assertEq(thankOf(core, id).dataHash, anyStatement);
    }
}
