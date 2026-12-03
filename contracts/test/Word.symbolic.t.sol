// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AHandCore, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {giveStructHash, digestOf, handOf, thankOf} from "./Helpers.sol";

/// What Halmos has for making up a call: calldata for any function of a contract, with every
/// argument unknown.
interface SVM {
    function createCalldata(string memory contractName) external pure returns (bytes memory);
}

/// Symbolic checks of the two words for Halmos; `forge test` skips them. Every argument of a
/// `check_` function stands for all of its values at once. Run as the other symbolic checks are:
///     FOUNDRY_DYNAMIC_TEST_LINKING=false halmos --contract WordSymbolic
///
/// The statements S1 to S7 they speak of are written out above `WordInvariantTest`.
///
/// Each check starts from one world: a Hand of 100 whole tokens of the six-decimal measure,
/// raised with a list that names its inbox key and nothing else, thanked along no Shake, nobody recorded as having asked, and three
/// listed donees: one that takes no part, the raiser, and the giver. Halmos takes a signature
/// made by `vm.sign` as given and lets a key's address be any address; here the giver's and the
/// helpers' addresses are any but the raiser, the first donee, the owner and the contracts. A
/// check says what holds of every call that goes through; that a rightful call is never
/// refused is for the unit tests and the invariant runs.
///
/// Left to those tests and runs, not checked here: a route with Shakes, so the rounding of what a
/// thank leaves a giver along it (S3) and the signers at its end (S5); a Hand with an account
/// recorded as having asked; a refunded Hand; a measure of other decimals; more than
/// two words in a row, so the sum of S2 over many Hands; and a donation that goes through.
contract WordSymbolic is Test {
    SVM constant svm = SVM(0xF3993A62377BCd56AE39D773740A5390411E8BC9);
    address constant OWNER = address(0x0A11CE);
    address constant RAISER = address(0xA11CE);
    address constant DONEE = address(0xD0EE);
    address constant POOL_MANAGER = address(0x9001);
    uint256 constant ROOT_PK = 0xA0A0; // the link's root key
    uint256 constant INBOX_PK = 1; // the secret of the Hand's inbox key: its point is the curve's base point
    uint256 constant INBOX_X = 0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798;
    uint256 constant INBOX_Y = 0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8; // even
    uint256 constant GIVER_PK = 0xCA401; // the giver the raiser thanks
    uint256 constant HELPER_PK = 0xB0B; // a helper the raiser passes over
    uint256 constant OTHER_PK = 0xB0B2; // one more
    uint256 constant REWARD = 100e6;
    uint256 constant WHOLE = 1e6; // one whole token of the measure
    uint256 constant WORD_WINDOW = 30 days;
    bytes32 constant TEXT = keccak256("what the word says");

    /// What is read before a word and compared after it.
    struct Seen {
        uint256 markedDowns;
        uint256 otherDowns;
        uint256 markedSignals; // of the id the check asks about
        uint256 otherSignals;
        uint256 markedCounted;
        uint256 otherCounted;
        uint256 callerUsd;
        uint256 markedUsd;
        address donee;
        uint256 doneeUsd;
        uint256 coreUsd;
        bytes32 coreHand; // the Hand and its thank as Core keeps them
        uint256 corePending;
    }

    /// Three signatures, each as its three parts: the link key's and the signer's of a Give, and
    /// the signer's of a word.
    struct Signatures {
        bytes32 keyR;
        bytes32 keyS;
        uint8 keyV;
        bytes32 giverR;
        bytes32 giverS;
        uint8 giverV;
        bytes32 wordR;
        bytes32 wordS;
        uint8 wordV;
    }

    AHandCore core;
    AHandSignals signals;
    MockUSD usd;
    address giver;
    address helper;
    uint256 id; // the thanked Hand
    uint256 closedAt;
    Give thanked; // the Give its raiser thanked

    function setUp() public {
        core = new AHandCore();
        usd = new MockUSD();
        signals = new AHandSignals(
            core,
            OWNER,
            IERC20(address(usd)),
            ISwapRouter02(address(0)),
            IPoolManager(POOL_MANAGER),
            IAHandSignalsMeta(address(0))
        );
        // the address of the inbox key is the one its point has
        vm.assume(vm.addr(INBOX_PK) == address(uint160(uint256(keccak256(abi.encode(INBOX_X, INBOX_Y))))));
        giver = vm.addr(GIVER_PK);
        helper = vm.addr(HELPER_PK);
        _isAPlainKey(giver);
        _isAPlainKey(helper);
        _isAPlainKey(vm.addr(OTHER_PK));
        vm.startPrank(OWNER);
        signals.addDonee(DONEE);
        signals.addDonee(RAISER);
        signals.addDonee(giver);
        vm.stopPrank();

        id = _raise(REWARD);
        SignedGive memory signedGive = _signedGive(id, GIVER_PK, "the answer");
        vm.prank(RAISER);
        core.thank(id, _none(), signedGive, bytes32(0));
        thanked = signedGive.give;
        closedAt = block.timestamp;
    }

    /* ------------------------------------------------------- the word against an asking side */

    /// S1, S2, S6, S7 for one `downAsker`, whoever sends it, with the helper's signature of the
    /// word or without, with the inbox key's receipt or with none, whatever the text, the donee's
    /// number and the time. If it goes through with no receipt, it left nothing: no Signal, no
    /// count, no payment, no record on the Hand, and Core as it was. If it goes through with one:
    /// the raiser holds one SIGNAL_DOWN more and any other account as many as before; no account's
    /// count and no Signal of another id moved; the caller paid exactly one whole token to the
    /// raiser and one to a listed donee that is not the raiser, and Signals kept none; Core holds
    /// what it held and keeps the Hand and its thank as they were; the Hand records the word
    /// against its asking side and no other. It went through only for the helper itself or with
    /// its signature, and no later than 30 days after the Hand was closed.
    function check_downAsker_whatAWordThatGoesThroughDoes(
        address caller,
        bool signed,
        bool replied,
        bytes32 text,
        uint256 doneeId,
        uint40 at,
        address other,
        uint256 otherId
    ) public {
        _isNoContract(caller);
        vm.assume(at >= block.timestamp);
        vm.assume(other != RAISER);
        SignedGive memory helpers = _signedGive(id, HELPER_PK, "another answer");
        bytes memory wordSig = signed ? _wordSig(id, helpers.give, text, HELPER_PK) : bytes("");
        AHandSignals.Receipt memory receipt = replied ? _receipt(id, helpers.give) : _noReceipt();
        _holdsAndApproves(caller, 2 * WHOLE);
        vm.warp(at);
        Seen memory seen = _see(caller, RAISER, other, otherId, doneeId);

        vm.prank(caller);
        try signals.downAsker(id, _none(), helpers, wordSig, text, doneeId, receipt) {
            assert(caller == helper || signed);
            assert(at <= closedAt + WORD_WINDOW);
            (bool againstAsker, bool againstGiver) = signals.said(id);
            if (!replied) {
                _aWordWithoutWeightLeft(seen, caller, RAISER, other, otherId);
                assert(!againstAsker && !againstGiver);
                return;
            }
            _aWordLeft(seen, caller, RAISER, other, otherId, 1);
            assert(againstAsker && !againstGiver);
            assert(doneeId == 1 || doneeId == 3);
        } catch {
            (bool againstAsker,) = signals.said(id);
            assert(!againstAsker);
        }
    }

    /// S4 for the asking side. Once a word with the inbox key's receipt against it went through, no
    /// other such word does: not from the same helper nor from another with a Give of its own and
    /// a receipt for it, whoever sends it, signed or not, whatever the text and the donee, at any
    /// later time. A word with no receipt may still go through. Either way the Hand's record and
    /// the raiser's one SIGNAL_DOWN stay.
    function check_downAsker_aHandTakesOneWordAgainstItsAskingSide(
        address caller,
        bool sameHelper,
        bool signed,
        bool replied,
        bytes32 text,
        uint256 doneeId,
        uint40 later
    ) public {
        _isNoContract(caller);
        SignedGive memory first = _signedGive(id, HELPER_PK, "another answer");
        _holdsAndApproves(helper, 2 * WHOLE);
        AHandSignals.Receipt memory firstReceipt = _receipt(id, first.give);
        vm.prank(helper);
        signals.downAsker(id, _none(), first, "", TEXT, 1, firstReceipt);

        uint256 key = sameHelper ? HELPER_PK : OTHER_PK;
        SignedGive memory second = _signedGive(id, key, "one more answer");
        bytes memory wordSig = signed ? _wordSig(id, second.give, text, key) : bytes("");
        AHandSignals.Receipt memory receipt = replied ? _receipt(id, second.give) : _noReceipt();
        _holdsAndApproves(caller, 2 * WHOLE);
        vm.assume(later >= block.timestamp);
        vm.warp(later);

        vm.prank(caller);
        try signals.downAsker(id, _none(), second, wordSig, text, doneeId, receipt) {
            assert(!replied);
        } catch {}
        (bool againstAsker, bool againstGiver) = signals.said(id);
        assert(againstAsker && !againstGiver);
        assert(signals.balanceOf(RAISER, 6) == 1);
    }

    /// S5, from the helper's side. No `downAsker` goes through, even without weight, with a Give
    /// that names the signer the raiser thanked, whatever else the Give says and whatever the
    /// three signatures are, made by any key or by none, whoever sends it and whenever: before the
    /// word against that signer or after it. Along no Shake, and with no receipt: the signer is
    /// refused before a receipt is read.
    function check_downAsker_theSignerTheRaiserThankedNeverSpeaks(
        address caller,
        Give memory give,
        Signatures memory signatures,
        bytes32 text,
        uint256 doneeId,
        uint40 at,
        bool afterTheOtherWord
    ) public {
        _isNoContract(caller);
        if (afterTheOtherWord) {
            _holdsAndApproves(RAISER, WHOLE);
            vm.prank(RAISER);
            signals.downGiver(id, thanked, TEXT, 1);
        }
        SignedGive memory signedGive = SignedGive(
            give,
            abi.encodePacked(signatures.keyR, signatures.keyS, signatures.keyV),
            abi.encodePacked(signatures.giverR, signatures.giverS, signatures.giverV)
        );
        bytes memory wordSig = abi.encodePacked(signatures.wordR, signatures.wordS, signatures.wordV);
        _holdsAndApproves(caller, 2 * WHOLE);
        vm.assume(at >= block.timestamp);
        vm.warp(at);

        vm.prank(caller);
        try signals.downAsker(id, _none(), signedGive, wordSig, text, doneeId, _noReceipt()) {
            assert(give.signer != giver);
        } catch {}
    }

    /* ------------------------------------------------------------- the word against a giver */

    /// S1, S5, S6, S7 for one `downGiver`, whoever sends it, whatever the five fields of the Give
    /// it comes with, the text, the donee's number and the time. If it goes through: the Give's
    /// signer is the one the raiser thanked, and it holds one SIGNAL_DOWN more, any other account
    /// as many as before; no account's count and no Signal of another id moved; the caller paid
    /// exactly one whole token to the donee that takes no part and nothing to the signer, and
    /// Signals kept none; Core holds what it held and keeps the Hand and its thank as they were;
    /// the Hand records the word against its giver and no other. It went through only for the
    /// raiser, and no later than 30 days after the thank.
    function check_downGiver_whatAWordThatGoesThroughDoes(
        address caller,
        Give memory give,
        bytes32 text,
        uint256 doneeId,
        uint40 at,
        address other,
        uint256 otherId
    ) public {
        _isNoContract(caller);
        vm.assume(at >= block.timestamp);
        vm.assume(other != give.signer);
        _holdsAndApproves(caller, WHOLE);
        vm.warp(at);
        Seen memory seen = _see(caller, give.signer, other, otherId, doneeId);

        vm.prank(caller);
        try signals.downGiver(id, give, text, doneeId) {
            assert(give.signer == giver);
            assert(caller == RAISER);
            _aWordLeft(seen, caller, give.signer, other, otherId, 0);
            (bool againstAsker, bool againstGiver) = signals.said(id);
            assert(!againstAsker && againstGiver);
            assert(at <= closedAt + WORD_WINDOW);
            assert(doneeId == 1);
        } catch {
            (, bool againstGiver) = signals.said(id);
            assert(!againstGiver);
        }
    }

    /// S4 for the giver. Once a word against it went through, no other does: whoever sends it,
    /// whatever the Give, the text and the donee, at any later time. The Hand's record and the
    /// signer's one SIGNAL_DOWN stay.
    function check_downGiver_aHandTakesOneWordAgainstItsGiver(
        address caller,
        Give memory give,
        bytes32 text,
        uint256 doneeId,
        uint40 later
    ) public {
        _isNoContract(caller);
        _holdsAndApproves(RAISER, WHOLE);
        vm.prank(RAISER);
        signals.downGiver(id, thanked, TEXT, 1);

        _holdsAndApproves(caller, WHOLE);
        vm.assume(later >= block.timestamp);
        vm.warp(later);

        vm.prank(caller);
        try signals.downGiver(id, give, text, doneeId) {
            assert(false);
        } catch {}
        (bool againstAsker, bool againstGiver) = signals.said(id);
        assert(!againstAsker && againstGiver);
        assert(signals.balanceOf(giver, 6) == 1);
    }

    /// S3, where the thank's arithmetic is exact. For any reward, a Hand thanked along no Shake
    /// takes the word against its giver only if the thank paid the giver one whole token.
    function check_downGiver_onlyAfterAThankThatPaidAWholeToken(uint128 reward, bytes32 text) public {
        uint256 hand = _raise(reward);
        SignedGive memory signedGive = _signedGive(hand, GIVER_PK, "the answer");
        uint256 before = usd.balanceOf(giver);
        vm.prank(RAISER);
        core.thank(hand, _none(), signedGive, bytes32(0));
        uint256 paid = usd.balanceOf(giver) - before;

        _holdsAndApproves(RAISER, WHOLE);
        vm.prank(RAISER);
        try signals.downGiver(hand, signedGive.give, text, 1) {
            assert(paid >= WHOLE);
        } catch {}
    }

    /* ------------------------------------------------------------ every other way in */

    /// S1 and S4, for every function Signals has but the two words, with every argument unknown,
    /// whoever calls, the owner too: no account's SIGNAL_DOWN moves and no Hand's record of the
    /// words said changes. Checked on the thanked Hand before any word. The PoolManager's own
    /// callback is left out: it is entered only from inside a donation through Uniswap v4.
    /// Nobody here lets Signals move its tokens, so a donation is followed as far as its payment
    /// and no further: Halmos, left for minutes, did not finish a donation that goes through.
    /// What such a donation leaves is for the invariant runs.
    function check_noOtherCallMovesADownOrSaysAWord(address caller, address holder, uint256 hand) public {
        _noOtherCall(caller, holder, hand);
    }

    /// The same once both words were said on the Hand, and those who paid for them let Signals
    /// move nothing more: no other call takes a SIGNAL_DOWN back or lets the Hand take a word
    /// again.
    function check_noOtherCallUnsaysAWord(address caller, address holder, uint256 hand) public {
        SignedGive memory helpers = _signedGive(id, HELPER_PK, "another answer");
        _holdsAndApproves(helper, 2 * WHOLE);
        AHandSignals.Receipt memory receipt = _receipt(id, helpers.give);
        vm.startPrank(helper);
        signals.downAsker(id, _none(), helpers, "", TEXT, 1, receipt);
        usd.approve(address(signals), 0);
        vm.stopPrank();
        _holdsAndApproves(RAISER, WHOLE);
        vm.startPrank(RAISER);
        signals.downGiver(id, thanked, TEXT, 1);
        usd.approve(address(signals), 0);
        vm.stopPrank();
        (bool againstAsker, bool againstGiver) = signals.said(id);
        assert(againstAsker && againstGiver);

        _noOtherCall(caller, holder, hand);
    }

    function _noOtherCall(address caller, address holder, uint256 hand) internal {
        vm.assume(caller != POOL_MANAGER);
        bytes memory data = svm.createCalldata("AHandSignals");
        bytes4 selector = bytes4(data);
        vm.assume(selector != AHandSignals.downAsker.selector && selector != AHandSignals.downGiver.selector);
        uint256 downs = signals.balanceOf(holder, 6);
        (bool againstAsker, bool againstGiver) = signals.said(hand);

        vm.prank(caller);
        (bool ok,) = address(signals).call(data);
        ok;

        assert(signals.balanceOf(holder, 6) == downs);
        (bool askerAfter, bool giverAfter) = signals.said(hand);
        assert(askerAfter == againstAsker && giverAfter == againstGiver);
    }

    /* -------------------------------------------------------------------- the rest */

    function _see(
        address caller,
        address marked,
        address other,
        uint256 otherId,
        uint256 doneeId
    ) internal view returns (Seen memory seen) {
        seen.markedDowns = signals.balanceOf(marked, 6);
        seen.otherDowns = signals.balanceOf(other, 6);
        seen.markedSignals = signals.balanceOf(marked, otherId);
        seen.otherSignals = signals.balanceOf(other, otherId);
        seen.markedCounted = signals.counted(marked);
        seen.otherCounted = signals.counted(other);
        seen.callerUsd = usd.balanceOf(caller);
        seen.markedUsd = usd.balanceOf(marked);
        (seen.donee,) = signals.donees(doneeId);
        seen.doneeUsd = usd.balanceOf(seen.donee);
        seen.coreUsd = usd.balanceOf(address(core));
        seen.coreHand = keccak256(abi.encode(handOf(core, id), thankOf(core, id)));
        seen.corePending = core.pending(address(usd), marked);
    }

    /// What a word that went through left: one SIGNAL_DOWN more with `marked` and no other moved
    /// (S1); no count and no Signal of another id moved (S6); `toMarked` whole tokens paid by the
    /// caller to `marked` and one to the donee whose number was read, none kept by Signals (S2);
    /// Core as it was (S7).
    function _aWordLeft(
        Seen memory seen,
        address caller,
        address marked,
        address other,
        uint256 otherId,
        uint256 toMarked
    ) internal view {
        assert(signals.balanceOf(marked, 6) == seen.markedDowns + 1);
        assert(signals.balanceOf(other, 6) == seen.otherDowns);

        if (otherId != 6) {
            assert(signals.balanceOf(marked, otherId) == seen.markedSignals);
            assert(signals.balanceOf(other, otherId) == seen.otherSignals);
        }
        assert(signals.counted(marked) == seen.markedCounted);
        assert(signals.counted(other) == seen.otherCounted);

        assert(usd.balanceOf(marked) == seen.markedUsd + toMarked * WHOLE);
        assert(usd.balanceOf(seen.donee) == seen.doneeUsd + WHOLE);
        assert(usd.balanceOf(caller) + (toMarked + 1) * WHOLE == seen.callerUsd);
        assert(usd.balanceOf(address(signals)) == 0);

        assert(usd.balanceOf(address(core)) == seen.coreUsd);
        assert(keccak256(abi.encode(handOf(core, id), thankOf(core, id))) == seen.coreHand);
        assert(core.pending(address(usd), marked) == seen.corePending);
    }

    /// What a word with no receipt that went through left: nothing. No SIGNAL_DOWN and no other
    /// Signal moved, no count, no balance of the caller, of `marked`, of the donee whose number
    /// was read or of Signals, and Core as it was.
    function _aWordWithoutWeightLeft(
        Seen memory seen,
        address caller,
        address marked,
        address other,
        uint256 otherId
    ) internal view {
        assert(signals.balanceOf(marked, 6) == seen.markedDowns);
        assert(signals.balanceOf(other, 6) == seen.otherDowns);
        assert(signals.balanceOf(marked, otherId) == seen.markedSignals);
        assert(signals.balanceOf(other, otherId) == seen.otherSignals);
        assert(signals.counted(marked) == seen.markedCounted);
        assert(signals.counted(other) == seen.otherCounted);

        assert(usd.balanceOf(marked) == seen.markedUsd);
        assert(usd.balanceOf(seen.donee) == seen.doneeUsd);
        assert(usd.balanceOf(caller) == seen.callerUsd);
        assert(usd.balanceOf(address(signals)) == 0);

        assert(usd.balanceOf(address(core)) == seen.coreUsd);
        assert(keccak256(abi.encode(handOf(core, id), thankOf(core, id))) == seen.coreHand);
        assert(core.pending(address(usd), marked) == seen.corePending);
    }

    /// The address of a key is none of the accounts the checks name and none of the contracts.
    function _isAPlainKey(address account) internal view {
        vm.assume(account != RAISER && account != DONEE && account != OWNER && account != POOL_MANAGER);
        vm.assume(uint160(account) > 2 && account != address(this));
        _isNoContract(account);
    }

    /// Neither Core nor the token nor Signals itself ever calls Signals.
    function _isNoContract(address account) internal view {
        vm.assume(account != address(core) && account != address(usd) && account != address(signals));
    }

    /// The raiser raises a Hand of `reward` whose list names the inbox key, its link starting at the root key.
    function _raise(uint256 reward) internal returns (uint256 hand) {
        usd.mint(RAISER, reward);
        vm.startPrank(RAISER);
        usd.approve(address(core), reward);
        (bytes32[] memory names, bytes32[] memory values) = _list();
        hand = core.raise(
            address(usd),
            reward,
            uint40(block.timestamp + 30 days),
            vm.addr(ROOT_PK),
            200,
            0,
            keccak256(abi.encode(keccak256("aHand.data/1"), names, values))
        );
        vm.stopPrank();
    }

    function _none() internal pure returns (SignedShake[] memory) {
        return new SignedShake[](0);
    }

    /// The Give of the key's address for Hand `hand` along no Shake, with both of its signatures.
    function _signedGive(uint256 hand, uint256 key, bytes32 answer) internal view returns (SignedGive memory) {
        Give memory give = Give(vm.addr(key), vm.addr(key), 10_000, bytes32(0), answer);
        bytes32 digest = digestOf(address(core), giveStructHash(core, hand, give));
        return SignedGive(give, _sign(ROOT_PK, digest), _sign(key, digest));
    }

    /// The key's signature of the word `text` on Hand `hand` with `give`, under Signals' domain.
    function _wordSig(uint256 hand, Give memory give, bytes32 text, uint256 key) internal view returns (bytes memory) {
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256("Down(uint256 handId,bytes32 giveHash,bytes32 textHash)"),
                hand,
                giveStructHash(core, hand, give),
                text
            )
        );
        return _sign(key, _underSignals(structHash));
    }

    /// The list of every Hand here: it names the inbox key and nothing else.
    function _list() internal pure returns (bytes32[] memory names, bytes32[] memory values) {
        names = new bytes32[](1);
        values = new bytes32[](1);
        (names[0], values[0]) = ("inbox.n1", bytes32(INBOX_X));
    }

    /// The receipt for `give` on Hand `hand`: the Hand's list, the even y of its inbox key, and
    /// that key's signature of the reply.
    function _receipt(uint256 hand, Give memory give) internal view returns (AHandSignals.Receipt memory receipt) {
        bytes32 structHash = keccak256(
            abi.encode(keccak256("Reply(uint256 handId,bytes32 giveHash)"), hand, giveStructHash(core, hand, give))
        );
        (receipt.names, receipt.values) = _list();
        receipt.y = INBOX_Y;
        receipt.sig = _sign(INBOX_PK, _underSignals(structHash));
    }

    /// No receipt: no list, no y and no signature.
    function _noReceipt() internal pure returns (AHandSignals.Receipt memory receipt) {}

    /// The digest of `structHash` under Signals' EIP-712 domain.
    function _underSignals(bytes32 structHash) internal view returns (bytes32) {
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

    /// `account` holds `amount` more of the measure and lets Signals move it.
    function _holdsAndApproves(address account, uint256 amount) internal {
        usd.mint(account, amount);
        vm.prank(account);
        usd.approve(address(signals), type(uint256).max);
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }
}
