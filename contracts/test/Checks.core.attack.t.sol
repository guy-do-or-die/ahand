// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test, Vm} from "forge-std/Test.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {HookToken, IHookRecipient} from "./mocks/HookToken.sol";
import {shakeStructHash, giveStructHash, digestOf, ThankView, thankOf} from "./Helpers.sol";

/// A smart wallet (ERC-1271) that accepts a plain signature by `owner`.
contract OwnedWallet {
    address public immutable owner;

    constructor(address owner_) {
        owner = owner_;
    }

    function isValidSignature(bytes32 digest, bytes calldata signature) external view returns (bytes4) {
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecoverCalldata(digest, signature);
        return err == ECDSA.RecoverError.NoError && recovered == owner ? this.isValidSignature.selector : bytes4(0);
    }
}

/// A broken smart wallet that says yes to every signature, of anybody, for anything.
contract YesWallet {
    function isValidSignature(bytes32, bytes calldata) external pure returns (bytes4) {
        return this.isValidSignature.selector;
    }
}

/// A payee that, while a hooked token pays it in the middle of a thank, reads what Core shows of
/// the Hand, tries every Core entry point and mints the Hand's Give Signal on Signals.
contract Spy is IHookRecipient {
    AHandCore immutable core;
    AHandSignals immutable signals;
    uint256 public handId;
    uint256 public otherHandId;
    Give public give;
    bool public refuse;
    bool public armed;

    ThankView public seen;
    uint40 public seenClosedAt;
    bytes4 public thankError;
    bytes4 public refundError;
    bytes4 public withdrawError;
    bytes4 public raiseError;
    bytes4 public transferOutError;
    bool public mintGiveOk;
    uint256 public calls;

    constructor(AHandCore core_, AHandSignals signals_) {
        core = core_;
        signals = signals_;
    }

    function arm(uint256 handId_, uint256 otherHandId_, Give calldata give_, bool refuse_) external {
        (handId, otherHandId, give, refuse, armed) = (handId_, otherHandId_, give_, refuse_, true);
    }

    function onTokenReceived(address, uint256) external {
        if (!armed) return;
        ++calls;
        (seen.giveHash, seen.dataHash, seen.giver, seen.claimBps, seen.shakesCount) = core.thanks(handId);
        (,,, seenClosedAt,,,,,,) = core.hands(handId);

        SignedShake[] memory none;
        thankError = _errorOf(
            address(core), abi.encodeCall(core.thank, (otherHandId, none, SignedGive(give, "", ""), bytes32(0)))
        );
        refundError = _errorOf(address(core), abi.encodeCall(core.refund, (otherHandId)));
        withdrawError = _errorOf(
            address(core), abi.encodeCall(core.withdraw, (msg.sender, address(this), address(this), type(uint256).max))
        );
        raiseError = _errorOf(
            address(core), abi.encodeCall(core.raise, (msg.sender, 0, uint40(block.timestamp + 1), address(1), 0, 0, 0))
        );
        transferOutError = _errorOf(address(core), abi.encodeCall(core.transferOut, (msg.sender, address(this), 1)));
        (mintGiveOk,) = address(signals).call(abi.encodeCall(signals.mintGive, (handId, give)));

        if (refuse) revert("NO");
    }

    function _errorOf(address target, bytes memory data) internal returns (bytes4 selector) {
        (bool ok, bytes memory ret) = target.call(data);
        if (ok) return bytes4(0xffffffff);
        if (ret.length >= 4) selector = bytes4(ret);
    }
}

/// Attacks on Core as deployed, now that a thank keeps the Give's signer, claim and Shake count.
/// Each test states what really happens, what the attacker spent (execution gas of its calls, as
/// `vm.lastCallGas` measures it, without the 21 000 base and calldata) and what landed on the victim.
contract ChecksCoreAttackTest is Test {
    uint16 constant BPS = 10_000;
    uint256 constant ROOT_PK = 0xA0A0;
    uint256 constant ROUTE_KEY = 0xC0DE00; // the key Shake `i` passes the Hand to is ROUTE_KEY + i + 1
    uint256 constant RECEIPT_PK = 0x1AB0C5;
    bytes32 constant REPLY = keccak256("Reply(uint256 handId,address giver,uint256 reward,bytes32 dataHash)");
    uint256 constant REWARD = 1_000_003;

    AHandCore core;
    AHandSignals signals;
    HookToken usd;
    address alice; // the raiser
    address carol; // the giver
    uint256 carolKey;
    address bob; // a helper
    address owner; // Signals' owner
    address donee;
    uint40 expiry;
    bytes32[] names;
    bytes32[] values;

    function setUp() public {
        alice = makeAddr("alice");
        (carol, carolKey) = makeAddrAndKey("carol");
        bob = makeAddr("bob");
        owner = makeAddr("owner");
        donee = makeAddr("donee");
        core = new AHandCore();
        usd = new HookToken();
        signals = new AHandSignals(
            core,
            owner,
            IERC20(address(usd)),
            ISwapRouter02(makeAddr("swap router")),
            IPoolManager(makeAddr("pool manager")),
            IAHandSignalsMeta(makeAddr("metadata contract"))
        );
        expiry = uint40(block.timestamp + 30 days);
        usd.mint(alice, type(uint128).max);
        vm.startPrank(alice);
        usd.approve(address(core), type(uint256).max);
        usd.approve(address(signals), type(uint256).max);
        vm.stopPrank();
        names = [bytes32("content"), bytes32("reply.a1"), bytes32("title")];
        values = [keccak256("the details"), bytes32(uint256(uint160(vm.addr(RECEIPT_PK)))), keccak256("a title")];
    }

    /* ------------------------------------------------------------------ helpers */

    function _raise(uint256 reward, uint16 payoutGasK) internal returns (uint256) {
        vm.prank(alice);
        return core.raise(
            address(usd),
            reward,
            expiry,
            vm.addr(ROOT_PK),
            payoutGasK,
            0,
            keccak256(abi.encode(keccak256("aHand.data/1"), names, values))
        );
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _keyAt(uint256 position) internal pure returns (uint256) {
        return position == 0 ? ROOT_PK : ROUTE_KEY + position;
    }

    /// The route through `claims` with `payees`, signed key by key, and the Give at its end naming
    /// `signer` and `givePayee`, signed by the last key. The giver's signature is left to the caller.
    function _route(
        uint256 id,
        uint16[] memory claims,
        address[] memory payees,
        address signer,
        address givePayee
    ) internal view returns (SignedShake[] memory shakes, SignedGive memory signedGive, bytes32 digest) {
        shakes = new SignedShake[](claims.length);
        uint16 claim = BPS;
        bytes32 routeHash;
        for (uint256 position; position < claims.length; ++position) {
            shakes[position].shake =
                Shake(vm.addr(ROUTE_KEY + position + 1), payees[position], claim, claims[position], bytes32(position));
            bytes32 shakeHash = shakeStructHash(core, id, shakes[position].shake);
            shakes[position].keySig = _sign(_keyAt(position), digestOf(address(core), shakeHash));
            routeHash = keccak256(abi.encode(routeHash, shakeHash));
            claim = claims[position];
        }
        Give memory give = Give(signer, givePayee, claim, routeHash, keccak256("the answer"));
        digest = digestOf(address(core), giveStructHash(core, id, give));
        signedGive = SignedGive(give, _sign(_keyAt(claims.length), digest), "");
    }

    /// `count` Shakes that keep nothing and name nobody: the cheapest Shakes a route can carry.
    function _emptyShakes(uint256 count) internal pure returns (uint16[] memory claims, address[] memory payees) {
        claims = new uint16[](count);
        payees = new address[](count);
        for (uint256 i; i < count; ++i) {
            claims[i] = BPS;
        }
    }

    function _thank(
        uint256 id,
        SignedShake[] memory shakes,
        SignedGive memory signedGive
    ) internal returns (uint256 gasUsed) {
        vm.prank(alice);
        core.thank(id, shakes, signedGive, bytes32(0));
        gasUsed = vm.lastCallGas().gasTotalUsed;
    }

    function _replyFor(uint256 id, address giver) internal view returns (bytes memory) {
        (, string memory name, string memory version, uint256 chainId, address verifying,,) = signals.eip712Domain();
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes(name)),
                keccak256(bytes(version)),
                chainId,
                verifying
            )
        );
        bytes32 dataHash = keccak256(abi.encode(keccak256("aHand.data/1"), names, values));
        bytes32 structHash = keccak256(abi.encode(REPLY, id, giver, REWARD, dataHash));
        return _sign(RECEIPT_PK, keccak256(abi.encodePacked("\x19\x01", domain, structHash)));
    }

    /// What `checkReply` says of a reply to `giver` on Hand `id`: zero if `giver` could down the
    /// raiser, else the refusal. `CannotDownRaiser` is said to the signer of the thanked Give.
    function _refusal(uint256 id, address giver) internal view returns (bytes4) {
        return signals.checkReply(id, giver, REWARD, _replyFor(id, giver), names, values);
    }

    function _assertNoThank(uint256 id) internal view {
        ThankView memory kept = thankOf(core, id);
        assertEq(kept.giveHash, bytes32(0));
        assertEq(kept.dataHash, bytes32(0));
        assertEq(kept.giver, address(0));
        assertEq(kept.claimBps, 0);
        assertEq(kept.shakesCount, 0);
    }

    function _assertKept(uint256 id, SignedGive memory signedGive, uint256 shakesCount) internal view {
        ThankView memory kept = thankOf(core, id);
        assertEq(kept.giveHash, giveStructHash(core, id, signedGive.give), "giveHash");
        assertEq(kept.giver, signedGive.give.signer, "giver");
        assertEq(kept.claimBps, signedGive.give.claimBps, "claimBps");
        assertEq(kept.shakesCount, shakesCount, "shakesCount");
    }

    /* ------------------------------------------------------------------ an empty route */

    /// A thank with no Shakes: the root key itself signs the Give. The Give's claim must be the
    /// whole reward, the giver's payee gets all of it, and the Thank keeps the signer, 10 000 and 0.
    function test_attack_emptyRoute_keepsZeroShakesAndTheWholeClaim() public {
        uint256 id = _raise(REWARD, 200);
        (SignedShake[] memory none, SignedGive memory signedGive, bytes32 digest) =
            _route(id, new uint16[](0), new address[](0), carol, bob);
        signedGive.giverSig = _sign(carolKey, digest);

        uint256 gasUsed = _thank(id, none, signedGive);
        emit log_named_uint("thank, empty route, gas", gasUsed);

        _assertKept(id, signedGive, 0);
        assertEq(thankOf(core, id).claimBps, BPS);
        assertEq(usd.balanceOf(bob), REWARD);
        assertEq(usd.balanceOf(address(core)), 0);

        // a Give on an empty route that claims less than the whole reward is refused
        uint256 other = _raise(REWARD, 200);
        (none, signedGive, digest) = _route(other, new uint16[](0), new address[](0), carol, bob);
        signedGive.give.claimBps = BPS - 1;
        digest = digestOf(address(core), giveStructHash(core, other, signedGive.give));
        signedGive = SignedGive(signedGive.give, _sign(ROOT_PK, digest), _sign(carolKey, digest));
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(AHandCore.InvalidClaim.selector, 0));
        core.thank(other, none, signedGive, bytes32(0));
        _assertNoThank(other);
    }

    /// The raiser holds its Hand's root key (it made the link). Naming that key's address as the
    /// Give's signer passes `GiverIsRaiser`, which compares with the raiser's own address only: the
    /// raiser thanks itself, takes its reward back before expiry and is recorded as a giver it
    /// controls. Signals then mints a Give Signal to that address. Spent: the raiser's gas. Landed on
    /// nobody in Core (the money was the raiser's), but a Give Signal stands for no helper.
    function test_attack_raiserThanksItsOwnRootKey_passesGiverIsRaiser() public {
        uint256 id = _raise(REWARD, 200);
        address rootKey = vm.addr(ROOT_PK);
        (SignedShake[] memory none, SignedGive memory signedGive, bytes32 digest) =
            _route(id, new uint16[](0), new address[](0), rootKey, alice);
        signedGive.giverSig = _sign(ROOT_PK, digest);
        uint256 aliceBefore = usd.balanceOf(alice);

        uint256 gasUsed = _thank(id, none, signedGive);
        emit log_named_uint("self-thank through the root key, gas", gasUsed);

        assertEq(usd.balanceOf(alice), aliceBefore + REWARD); // the reward came straight back
        assertEq(thankOf(core, id).giver, rootKey);
        signals.mintGive(id, signedGive.give);
        assertEq(signals.balanceOf(rootKey, signals.SIGNAL_GIVE()), 1);
    }

    /* ------------------------------------------------------------------ many Shakes */

    /// Routes of 1, 64 and 256 Shakes that keep nothing (the cheapest a giver can pad a route with):
    /// the count is kept exactly, also past 255, and gas grows linearly. At the measured price per
    /// Shake, the 2^32 Shakes that would wrap `uint32` need more gas and calldata than any chain
    /// carries: the bound is out of reach.
    function test_attack_manyShakes_gasIsLinearAndTheCountCannotWrap() public {
        uint256[3] memory counts = [uint256(1), 64, 256];
        uint256[3] memory gasUsed;
        uint256[3] memory calldataBytes;
        for (uint256 i; i < 3; ++i) {
            uint256 id = _raise(REWARD, 200);
            (uint16[] memory claims, address[] memory payees) = _emptyShakes(counts[i]);
            (SignedShake[] memory shakes, SignedGive memory signedGive, bytes32 digest) =
                _route(id, claims, payees, carol, carol);
            signedGive.giverSig = _sign(carolKey, digest);
            calldataBytes[i] = abi.encodeCall(core.thank, (id, shakes, signedGive, bytes32(0))).length;
            gasUsed[i] = _thank(id, shakes, signedGive);
            _assertKept(id, signedGive, counts[i]);
            assertEq(usd.balanceOf(carol), REWARD * (i + 1));
        }
        uint256 perShake = (gasUsed[2] - gasUsed[1]) / 192;
        uint256 perShakeLow = (gasUsed[1] - gasUsed[0]) / 63;
        uint256 bytesPerShake = (calldataBytes[2] - calldataBytes[1]) / 192;
        emit log_named_uint("thank, 1 empty Shake, gas", gasUsed[0]);
        emit log_named_uint("thank, 64 empty Shakes, gas", gasUsed[1]);
        emit log_named_uint("thank, 256 empty Shakes, gas", gasUsed[2]);
        emit log_named_uint("gas per empty Shake (64..256)", perShake);
        emit log_named_uint("calldata bytes per Shake", bytesPerShake);

        // close to linear: the price of a Shake between 64 and 256 is the one between 1 and 64,
        // within 10 % (each `Shaken` log leaves its memory behind, which grows the price slowly)
        assertApproxEqRel(perShake, perShakeLow, 0.1e18);
        // 2^32 Shakes: above 2^44 gas of execution and 2^40 bytes of calldata
        assertGt(perShake * 2 ** 32, 2 ** 44);
        assertGt(bytesPerShake * 2 ** 32, 2 ** 40);
    }

    /// Shakes that pay a margin to a distinct payee each cost a transfer more: gas for 1, 10 and 40.
    function test_attack_manyPaidShakes_gasPerPayout() public {
        uint256[3] memory counts = [uint256(1), 10, 40];
        uint256[3] memory gasUsed;
        for (uint256 i; i < 3; ++i) {
            uint256 id = _raise(REWARD, 200);
            uint16[] memory claims = new uint16[](counts[i]);
            address[] memory payees = new address[](counts[i]);
            for (uint256 p; p < counts[i]; ++p) {
                claims[p] = uint16(BPS - 100 * (p + 1));
                payees[p] = address(uint160(0x10000 + 1000 * i + p));
            }
            (SignedShake[] memory shakes, SignedGive memory signedGive, bytes32 digest) =
                _route(id, claims, payees, carol, carol);
            signedGive.giverSig = _sign(carolKey, digest);
            gasUsed[i] = _thank(id, shakes, signedGive);
            _assertKept(id, signedGive, counts[i]);
            for (uint256 p; p < counts[i]; ++p) {
                assertEq(usd.balanceOf(payees[p]), REWARD * 100 / BPS);
            }
        }
        emit log_named_uint("thank, 1 paid Shake, gas", gasUsed[0]);
        emit log_named_uint("thank, 10 paid Shakes, gas", gasUsed[1]);
        emit log_named_uint("thank, 40 paid Shakes, gas", gasUsed[2]);
        emit log_named_uint("gas per paid Shake (10..40)", (gasUsed[2] - gasUsed[1]) / 30);
    }

    /* ------------------------------------------------------------------ who the signer is */

    /// A smart wallet signs: the Thank keeps the wallet's address, not the key that signed for it.
    /// Signals takes the wallet for the giver; the key's own address may still bring a Reply and
    /// down the raiser who paid the wallet.
    function test_attack_erc1271Signer_keepsTheWalletNotItsKey() public {
        OwnedWallet wallet = new OwnedWallet(carol);
        uint256 id = _raise(REWARD, 200);
        uint16[] memory claims = new uint16[](1);
        claims[0] = 9_000;
        address[] memory payees = new address[](1);
        payees[0] = bob;
        (SignedShake[] memory shakes, SignedGive memory signedGive, bytes32 digest) =
            _route(id, claims, payees, address(wallet), address(wallet));
        signedGive.giverSig = _sign(carolKey, digest);

        uint256 gasUsed = _thank(id, shakes, signedGive);
        emit log_named_uint("thank, ERC-1271 giver, one Shake, gas", gasUsed);

        _assertKept(id, signedGive, 1);
        assertEq(thankOf(core, id).giver, address(wallet));
        assertEq(_refusal(id, address(wallet)), AHandSignals.CannotDownRaiser.selector);
        assertEq(_refusal(id, carol), bytes4(0)); // the key behind the wallet may still bring a Reply
    }

    /// A wallet that says yes to anything can be named as the signer by anyone: a raiser thanks a
    /// Give that names a stranger's broken wallet as signer and its own address as payee. It takes
    /// its reward back, the stranger is recorded as the giver, and the raiser, recorded as the one
    /// who asked by `mintThank`, then downs it on Signals. Spent: gas and 1 % of the reward to a
    /// donee. Landed on the victim: a Give Signal it never asked for, a Down's weight, and it can no
    /// longer down the raiser with a Reply.
    function test_attack_yesWalletSigner_strangerRecordedAsGiverAndObjectedAgainst() public {
        address victim = address(new YesWallet());
        uint256 id = _raise(REWARD, 200);
        (SignedShake[] memory none, SignedGive memory signedGive,) =
            _route(id, new uint16[](0), new address[](0), victim, alice);
        signedGive.giverSig = hex"00"; // no signature at all
        uint256 aliceBefore = usd.balanceOf(alice);

        uint256 gasUsed = _thank(id, none, signedGive);
        emit log_named_uint("thank naming a yes-wallet, gas", gasUsed);
        assertEq(usd.balanceOf(alice), aliceBefore + REWARD);
        assertEq(thankOf(core, id).giver, victim);

        vm.prank(owner);
        uint256 doneeId = signals.addDonee(donee);
        // A Hand with data downs its giver only once someone is recorded as having asked: the
        // raiser records itself through `mintThank`, which also mints the victim's Give Signal.
        vm.prank(alice);
        signals.mintThank(id, signedGive.give, names, values);
        assertEq(signals.balanceOf(victim, signals.SIGNAL_GIVE()), 1);
        vm.prank(alice);
        signals.downGiver(id, signedGive.give, false, doneeId, keccak256("never helped"));
        emit log_named_uint("downGiver against the victim, gas", vm.lastCallGas().gasTotalUsed);
        assertEq(usd.balanceOf(donee), REWARD / 100);
        assertGt(signals.downed(victim), 0);
        assertEq(_refusal(id, victim), AHandSignals.CannotDownRaiser.selector);
    }

    /// An EIP-7702 account: its own key signs, or the key its delegate trusts. Either way the Thank
    /// keeps the account's address. After the thank the account drops its delegation: `checkGive`
    /// no longer passes the delegate-key signature, but the kept Thank and Signals' reading of it do
    /// not change: Signals checks the hash Core kept, not the signatures again.
    function test_attack_eip7702Signer_keepsTheAccountForGood() public {
        (address newKey, uint256 newKeyPk) = makeAddrAndKey("new key");
        vm.etch(carol, abi.encodePacked(hex"ef0100", address(new OwnedWallet(newKey))));

        uint256 first = _raise(REWARD, 200);
        (SignedShake[] memory none, SignedGive memory signedGive, bytes32 digest) =
            _route(first, new uint16[](0), new address[](0), carol, carol);
        signedGive.giverSig = _sign(carolKey, digest);
        emit log_named_uint("thank, 7702 giver by its own key, gas", _thank(first, none, signedGive));
        assertEq(thankOf(core, first).giver, carol);

        uint256 second = _raise(REWARD, 200);
        (none, signedGive, digest) = _route(second, new uint16[](0), new address[](0), carol, carol);
        signedGive.giverSig = _sign(newKeyPk, digest);
        emit log_named_uint("thank, 7702 giver by its delegate's key, gas", _thank(second, none, signedGive));
        _assertKept(second, signedGive, 0);

        vm.etch(carol, ""); // the delegation is cleared
        vm.expectRevert(AHandCore.InvalidGiverSig.selector);
        core.checkGive(second, none, signedGive);
        _assertKept(second, signedGive, 0);
        signals.mintGive(second, signedGive.give);
        assertEq(signals.balanceOf(carol, signals.SIGNAL_GIVE()), 1);
    }

    /// The Give's signer is also a shaker's payee and the Give's payee: it takes both its margin
    /// and the rest. The signer may even be the last link key, signing twice with one key. The
    /// Thank keeps it as the giver, and Signals refuses its Reply (`CannotDownRaiser`).
    function test_attack_signerIsShakerAndPayee_takesMarginAndRest() public {
        uint256 id = _raise(REWARD, 200);
        uint16[] memory claims = new uint16[](2);
        (claims[0], claims[1]) = (9_000, 6_000);
        address[] memory payees = new address[](2);
        (payees[0], payees[1]) = (bob, carol);
        (SignedShake[] memory shakes, SignedGive memory signedGive, bytes32 digest) =
            _route(id, claims, payees, carol, carol);
        signedGive.giverSig = _sign(carolKey, digest);
        _thank(id, shakes, signedGive);
        _assertKept(id, signedGive, 2);
        assertEq(usd.balanceOf(bob), REWARD * 1_000 / BPS);
        assertEq(usd.balanceOf(carol), REWARD - REWARD * 1_000 / BPS);
        assertEq(_refusal(id, carol), AHandSignals.CannotDownRaiser.selector);

        // the last link key signs as the giver too
        uint256 other = _raise(REWARD, 200);
        address lastKey = vm.addr(ROUTE_KEY + 1);
        uint16[] memory one = new uint16[](1);
        one[0] = 5_000;
        address[] memory onePayee = new address[](1);
        onePayee[0] = bob;
        (shakes, signedGive, digest) = _route(other, one, onePayee, lastKey, lastKey);
        signedGive.giverSig = _sign(ROUTE_KEY + 1, digest);
        _thank(other, shakes, signedGive);
        _assertKept(other, signedGive, 1);
        assertEq(signedGive.keySig, signedGive.giverSig);
    }

    /// The Give's payee is not its signer: Signals refuses a Reply only to the signer. The account
    /// paid the giver's whole claim passes and can down the raiser who paid it.
    function test_attack_payeeNotSigner_paidAccountPassesAsHelper() public {
        (address sock, uint256 sockKey) = makeAddrAndKey("bob's other key");
        uint256 id = _raise(REWARD, 200);
        (SignedShake[] memory none, SignedGive memory signedGive, bytes32 digest) =
            _route(id, new uint16[](0), new address[](0), sock, bob);
        signedGive.giverSig = _sign(sockKey, digest);
        _thank(id, none, signedGive);
        assertEq(usd.balanceOf(bob), REWARD);
        assertEq(thankOf(core, id).giver, sock);
        assertEq(_refusal(id, sock), AHandSignals.CannotDownRaiser.selector);
        assertEq(_refusal(id, bob), bytes4(0));
    }

    /// Once kept, a Thank does not change, whatever comes after it: another Hand refunded, an open
    /// Hand extended and funded, the thanked Hand's pending payouts withdrawn. Open Hands keep zeros.
    function test_attack_noOtherCallTouchesAThank() public {
        uint256 thanked = _raise(REWARD, 0); // payout gas 0: every payout stays pending
        uint256 refunded = _raise(REWARD, 200);
        uint256 open = _raise(REWARD, 200);
        uint16[] memory claims = new uint16[](2);
        (claims[0], claims[1]) = (9_000, 6_000);
        address[] memory payees = new address[](2);
        (payees[0], payees[1]) = (bob, bob);
        (SignedShake[] memory shakes, SignedGive memory signedGive, bytes32 digest) =
            _route(thanked, claims, payees, carol, carol);
        signedGive.giverSig = _sign(carolKey, digest);
        vm.prank(alice);
        core.thank(thanked, shakes, signedGive, "stated");
        ThankView memory kept = thankOf(core, thanked);

        vm.startPrank(alice);
        core.extend(open, expiry + 1 days);
        core.fund(open, 7);
        vm.stopPrank();
        // withdraw takes an amount: one above what waits takes all that waits
        core.withdraw(address(usd), carol, carol, type(uint256).max);
        core.withdraw(address(usd), bob, bob, type(uint256).max);
        vm.warp(expiry);
        core.refund(refunded);

        ThankView memory now_ = thankOf(core, thanked);
        assertEq(now_.giveHash, kept.giveHash);
        assertEq(now_.dataHash, "stated");
        assertEq(now_.giver, carol);
        assertEq(now_.claimBps, 6_000);
        assertEq(now_.shakesCount, 2);
        _assertNoThank(refunded);
        _assertNoThank(open);
        assertEq(usd.balanceOf(bob) + usd.balanceOf(carol), REWARD);
    }

    /* ------------------------------------------------------------------ reentrancy */

    /// The Give's payee is called by a hooked token while the thank pays it. By then the whole Thank
    /// is in storage and the Hand is closed: what the payee reads mid-thank is what stays. Every Core
    /// entry point refuses it (`Reentered`, `transferOut` `NotCore`), and Signals already mints the
    /// Give Signal. The payee is paid.
    function test_attack_reentrancy_hookedPayeeSeesTheFinalThank() public {
        Spy spy = new Spy(core, signals);
        usd.setHooked(address(spy), true);
        uint256 id = _raise(REWARD, 1_000);
        uint256 other = _raise(REWARD, 200);
        uint16[] memory claims = new uint16[](1);
        claims[0] = 7_000;
        address[] memory payees = new address[](1);
        payees[0] = bob;
        (SignedShake[] memory shakes, SignedGive memory signedGive, bytes32 digest) =
            _route(id, claims, payees, carol, address(spy));
        signedGive.giverSig = _sign(carolKey, digest);
        spy.arm(id, other, signedGive.give, false);

        vm.prank(alice);
        core.thank(id, shakes, signedGive, "stated");

        assertEq(spy.calls(), 1);
        _assertSpySawTheFinalThank(spy, id);
        assertEq(thankOf(core, id).giver, carol);
        assertEq(thankOf(core, id).claimBps, 7_000);
        assertEq(thankOf(core, id).shakesCount, 1);
        assertEq(spy.seenClosedAt(), block.timestamp);
        assertEq(spy.thankError(), AHandCore.Reentered.selector);
        assertEq(spy.refundError(), AHandCore.Reentered.selector);
        assertEq(spy.withdrawError(), AHandCore.Reentered.selector);
        assertEq(spy.raiseError(), AHandCore.Reentered.selector);
        assertEq(spy.transferOutError(), AHandCore.NotCore.selector);
        assertTrue(spy.mintGiveOk());
        assertEq(signals.balanceOf(carol, signals.SIGNAL_GIVE()), 1);
        assertEq(usd.balanceOf(address(spy)), REWARD - REWARD * 3_000 / BPS);
        assertEq(core.pending(address(usd), address(spy)), 0);
        _assertNoThank(other); // the Hand the payee tried to thank stays open
    }

    function _assertSpySawTheFinalThank(Spy spy, uint256 id) internal view {
        ThankView memory seen;
        (seen.giveHash, seen.dataHash, seen.giver, seen.claimBps, seen.shakesCount) = spy.seen();
        ThankView memory kept = thankOf(core, id);
        assertEq(seen.giveHash, kept.giveHash);
        assertEq(seen.dataHash, kept.dataHash);
        assertEq(seen.giver, kept.giver);
        assertEq(seen.claimBps, kept.claimBps);
        assertEq(seen.shakesCount, kept.shakesCount);
    }

    /// The same payee refuses after all of it: its payout and the Signal it minted are undone,
    /// the payout waits as pending, and the Thank is still what the raiser accepted.
    function test_attack_reentrancy_refusingPayeeUndoesOnlyItself() public {
        Spy spy = new Spy(core, signals);
        usd.setHooked(address(spy), true);
        uint256 id = _raise(REWARD, 1_000);
        (SignedShake[] memory none, SignedGive memory signedGive, bytes32 digest) =
            _route(id, new uint16[](0), new address[](0), carol, address(spy));
        signedGive.giverSig = _sign(carolKey, digest);
        spy.arm(id, id, signedGive.give, true);

        _thank(id, none, signedGive);

        _assertKept(id, signedGive, 0);
        assertEq(core.pending(address(usd), address(spy)), REWARD);
        assertEq(usd.balanceOf(address(spy)), 0);
        assertEq(signals.balanceOf(carol, signals.SIGNAL_GIVE()), 0);
        (, bool giveMinted) = signals.minted(id);
        assertFalse(giveMinted);
    }

    /* ------------------------------------------------------------------ the expiry second */

    /// Around the expiry, in either order in the same block, exactly one of thank and refund
    /// passes: the thank before the expiry second, the refund from it on. The Thank is kept exactly
    /// when the thank passed, and a refunded Hand reads all zeros.
    function testFuzz_attack_thankRefundRaceAtTheExpirySecond(int8 offset, bool refundFirst) public {
        int256 delta = int256(bound(int256(offset), -3, 3));
        uint256 id = _raise(REWARD, 200);
        (SignedShake[] memory none, SignedGive memory signedGive, bytes32 digest) =
            _route(id, new uint16[](0), new address[](0), carol, carol);
        signedGive.giverSig = _sign(carolKey, digest);
        vm.warp(uint256(int256(uint256(expiry)) + delta));

        bool thanked;
        bool refunded;
        if (refundFirst) {
            (refunded,) = address(core).call(abi.encodeCall(core.refund, (id)));
            vm.prank(alice);
            (thanked,) = address(core).call(abi.encodeCall(core.thank, (id, none, signedGive, bytes32(0))));
        } else {
            vm.prank(alice);
            (thanked,) = address(core).call(abi.encodeCall(core.thank, (id, none, signedGive, bytes32(0))));
            (refunded,) = address(core).call(abi.encodeCall(core.refund, (id)));
        }

        assertTrue(thanked != refunded, "exactly one passes");
        assertEq(thanked, block.timestamp < expiry);
        if (thanked) {
            _assertKept(id, signedGive, 0);
            assertEq(usd.balanceOf(carol), REWARD);
        } else {
            _assertNoThank(id);
            assertEq(usd.balanceOf(carol), 0);
            assertEq(core.refundsCount(), 1);
        }
    }

    /// A refunded Hand reads zeros in `thanks`, and Signals finds no thanked Give in it: not the
    /// Give the raiser could have thanked, not a Give of all zeros. No Reply is refused for being
    /// the giver's.
    function test_attack_refundedHand_readsZerosEverywhere() public {
        uint256 id = _raise(REWARD, 200);
        (SignedShake[] memory none, SignedGive memory signedGive, bytes32 digest) =
            _route(id, new uint16[](0), new address[](0), carol, carol);
        signedGive.giverSig = _sign(carolKey, digest);
        assertEq(core.checkGive(id, none, signedGive), giveStructHash(core, id, signedGive.give));
        vm.warp(expiry);
        core.refund(id);

        _assertNoThank(id);
        vm.expectRevert(AHandSignals.InvalidGive.selector);
        signals.mintGive(id, signedGive.give);
        Give memory zero;
        vm.expectRevert(AHandSignals.InvalidGive.selector);
        signals.mintGive(id, zero);
        assertEq(_refusal(id, carol), bytes4(0));
        vm.prank(alice);
        vm.expectRevert(AHandCore.NotOpen.selector);
        core.thank(id, none, signedGive, bytes32(0));
    }

    /* ------------------------------------------------------------------ Signals and the giver */

    /// For any kind of signer (a key, a smart wallet, an EIP-7702 account signing by its own or its
    /// delegate's key) and any route of up to three Shakes, the giver Core keeps is the Give's
    /// `signer`, the one `Given` logs; Signals accepts exactly that Give and mints its Give Signal
    /// to that address, refuses any Give that names another signer, and refuses that signer's Reply.
    function testFuzz_attack_giverIsAlwaysTheGivesSigner(uint8 kind, uint8 length, address otherSigner) public {
        (address signer, uint256 signingKey) = _signerOfKind(uint8(bound(kind, 0, 3)));
        vm.assume(otherSigner != signer);
        length = uint8(bound(length, 0, 3));

        uint256 id = _raise(REWARD, 200);
        SignedGive memory signedGive = _thankAlong(id, length, signer, signingKey);

        _assertKept(id, signedGive, length);

        Give memory given = signedGive.give;
        Give memory forged = Give(otherSigner, given.payee, given.claimBps, given.routeHash, given.dataHash);
        vm.expectRevert(AHandSignals.InvalidGive.selector);
        signals.mintGive(id, forged);

        signals.mintGive(id, signedGive.give);
        assertEq(signals.balanceOf(signer, signals.SIGNAL_GIVE()), 1);
        assertEq(_refusal(id, signer), AHandSignals.CannotDownRaiser.selector);
    }

    function _signerOfKind(uint8 kind) internal returns (address signer, uint256 signingKey) {
        (address newKey, uint256 newKeyPk) = makeAddrAndKey("new key");
        (signer, signingKey) = (carol, carolKey);
        if (kind == 1) {
            signer = address(new OwnedWallet(carol));
        } else if (kind >= 2) {
            vm.etch(carol, abi.encodePacked(hex"ef0100", address(new OwnedWallet(newKey))));
            if (kind == 3) signingKey = newKeyPk;
        }
    }

    /// Thanks Hand `id` along `length` Shakes paying bob, to a Give by `signer`, and checks that the
    /// giver kept is the signer `Given` logged.
    function _thankAlong(
        uint256 id,
        uint256 length,
        address signer,
        uint256 signingKey
    ) internal returns (SignedGive memory signedGive) {
        uint16[] memory claims = new uint16[](length);
        address[] memory payees = new address[](length);
        for (uint256 p; p < length; ++p) {
            claims[p] = uint16(BPS - 1_000 * (p + 1));
            payees[p] = bob;
        }
        SignedShake[] memory shakes;
        bytes32 digest;
        (shakes, signedGive, digest) = _route(id, claims, payees, signer, bob);
        signedGive.giverSig = _sign(signingKey, digest);

        vm.recordLogs();
        _thank(id, shakes, signedGive);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        address logged;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(core) && logs[i].topics[0] == AHandCore.Given.selector) {
                logged = address(uint160(uint256(logs[i].topics[2])));
            }
        }
        assertEq(logged, signer);
        assertEq(thankOf(core, id).giver, logged);
    }

    /// The zero address can never be a signer, so `giver` is zero exactly for a Hand not thanked:
    /// with no code there, recovery never yields it, and a call to it confirms nothing.
    function testFuzz_attack_zeroSignerNeverPasses(bytes memory junk) public {
        uint256 id = _raise(REWARD, 200);
        (SignedShake[] memory none, SignedGive memory signedGive,) =
            _route(id, new uint16[](0), new address[](0), address(0), carol);
        signedGive.giverSig = junk;
        vm.prank(alice);
        vm.expectRevert(AHandCore.InvalidGiverSig.selector);
        core.thank(id, none, signedGive, bytes32(0));
        _assertNoThank(id);
    }
}
