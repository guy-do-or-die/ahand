// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test, Vm} from "forge-std/Test.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {KeyAccount} from "./mocks/KeyAccount.sol";
import {HookToken} from "./mocks/HookToken.sol";
import {MockDollar18} from "./mocks/MockDollar18.sol";
import {LateReceiverFeeToken, LateSenderFeeToken} from "./mocks/FeeTokens.sol";
import {shakeStructHash, giveStructHash, digestOf} from "./Helpers.sol";

/// Stands in for Uniswap's SwapRouter02 with a pool that has next to nothing in it: it takes the
/// whole amount of the path's first token from its caller and pays the recipient one unit of the
/// path's last token.
contract DrainedRouter {
    function exactInput(ISwapRouter02.ExactInputParams calldata params) external payable returns (uint256) {
        bytes calldata path = params.path;
        IERC20(address(bytes20(path[:20]))).transferFrom(msg.sender, address(this), params.amountIn);
        MockUSD(address(bytes20(path[path.length - 20:]))).mint(params.recipient, 1);
        return 1;
    }
}

/// The word against one side of a closed Hand, `SIGNAL_DOWN`: `downAsker` for a helper the raiser
/// passed over, `downGiver` for the one who asked. Each Give here ends an empty route, signed by
/// the Hand's root key.
contract WordTest is Test {
    uint256 constant REWARD = 100e6;
    uint256 constant WHOLE = 1e6; // one whole token of the measure, the six-decimal mock USD
    uint16 constant GAS_K = 200; // payout gas, thousands
    uint256 constant ROOT_PK = 0xA0A0; // the link's root key
    uint256 constant NEXT_PK = 0xB0B0; // the key the first Shake passes the Hand to; each next Shake's is one more
    bytes32 constant TEXT = keccak256("what the word says");

    AHandCore core;
    AHandSignals signals;
    address owner; // the owner of Signals: it lists the donees
    MockUSD usd;
    address alice; // the raiser
    address bob; // a helper alice passes over
    uint256 bobKey;
    address carol; // the giver alice thanks
    uint256 carolKey;
    address erin; // takes no part in the Hand
    address donee; // listed under number 1
    uint40 expiry;

    function setUp() public {
        alice = makeAddr("alice");
        (bob, bobKey) = makeAddrAndKey("bob");
        (carol, carolKey) = makeAddrAndKey("carol");
        erin = makeAddr("erin");
        donee = makeAddr("donee");
        owner = makeAddr("owner");
        core = new AHandCore();
        usd = new MockUSD();
        signals = new AHandSignals(
            core,
            owner,
            IERC20(address(usd)),
            ISwapRouter02(makeAddr("swap router")),
            IPoolManager(makeAddr("pool manager")),
            IAHandSignalsMeta(makeAddr("metadata contract"))
        );
        expiry = uint40(block.timestamp + 30 days);
        vm.prank(owner);
        signals.addDonee(donee);

        usd.mint(alice, 1_000_000e6);
        vm.prank(alice);
        usd.approve(address(core), type(uint256).max);
        _holdsAndApproves(usd, alice);
        _holdsAndApproves(usd, bob);
        _holdsAndApproves(usd, erin);
    }

    /// `account` holds 1 000 whole tokens of `token` and lets Signals move them.
    function _holdsAndApproves(MockUSD token, address account) internal {
        token.mint(account, 1_000e6);
        vm.prank(account);
        token.approve(address(signals), type(uint256).max);
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    /// Alice raises a Hand in USD with no data.
    function _raise() internal returns (uint256) {
        vm.prank(alice);
        return core.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, 0, bytes32(0));
    }

    /// No Shakes: the route every Give here ends.
    function _noShakes() internal pure returns (SignedShake[] memory) {
        return new SignedShake[](0);
    }

    /// The Give of the helper with `key` for Hand `id`, with both of its signatures: it claims the
    /// whole reward for the helper itself and commits to `answer`.
    function _signedGive(uint256 id, uint256 key, bytes32 answer) internal view returns (SignedGive memory) {
        Give memory give = Give(vm.addr(key), vm.addr(key), 10_000, bytes32(0), answer);
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        return SignedGive(give, _sign(ROOT_PK, digest), _sign(key, digest));
    }

    /// Alice thanks carol's Give for Hand `id`.
    function _thank(uint256 id) internal returns (Give memory) {
        SignedGive memory carols = _signedGive(id, carolKey, "carol's answer");
        vm.prank(alice);
        core.thank(id, _noShakes(), carols, bytes32(0));
        return carols.give;
    }

    /// The helper passed over on a closed Hand, with a Give Core would accept, says one word
    /// against the raiser: the caller pays one whole token of the measure to the raiser and one
    /// to the donee, Signals keeps nothing and counts nothing for anyone, the raiser gets one
    /// `SIGNAL_DOWN`, and the Hand records that the word against its asking side was said.
    /// Signals announces the mint as ERC-1155 does, then says `Down`.
    function test_downAsker_theHelperPassedOverSaysOneWord() public {
        uint256 id = _raise();
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        uint256 aliceBefore = usd.balanceOf(alice);
        uint256 bobBefore = usd.balanceOf(bob);

        vm.recordLogs();
        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(signals.SIGNAL_DOWN(), 6);
        assertEq(signals.balanceOf(alice, 6), 1);
        assertEq(usd.balanceOf(bob), bobBefore - 2 * WHOLE);
        assertEq(usd.balanceOf(alice), aliceBefore + WHOLE);
        assertEq(usd.balanceOf(donee), WHOLE);
        assertEq(usd.balanceOf(address(signals)), 0);
        assertEq(signals.counted(alice), 0);
        assertEq(signals.counted(bob), 0);
        assertEq(signals.counted(carol), 0);
        (bool againstAsker, bool againstGiver) = signals.said(id);
        assertTrue(againstAsker);
        assertFalse(againstGiver);

        Vm.Log memory mint = logs[logs.length - 2];
        assertEq(mint.emitter, address(signals));
        assertEq(mint.topics[0], keccak256("TransferSingle(address,address,address,uint256,uint256)"));
        assertEq(mint.topics[1], bytes32(uint256(uint160(bob))));
        assertEq(mint.topics[2], bytes32(0));
        assertEq(mint.topics[3], bytes32(uint256(uint160(alice))));
        assertEq(mint.data, abi.encode(uint256(6), uint256(1)));

        Vm.Log memory down = logs[logs.length - 1];
        assertEq(down.emitter, address(signals));
        assertEq(down.topics.length, 4);
        assertEq(down.topics[0], keccak256("Down(uint256,address,address,bytes32)"));
        assertEq(down.topics[1], bytes32(id));
        assertEq(down.topics[2], bytes32(uint256(uint160(bob))));
        assertEq(down.topics[3], bytes32(uint256(uint160(alice))));
        assertEq(down.data, abi.encode(TEXT));
    }

    /// Anyone refunds Hand `id` once its expiry has come: it is closed with no thank.
    function _refund(uint256 id) internal {
        vm.warp(expiry);
        core.refund(id);
    }

    /// A word is said only on a closed Hand: one that is open, or was never raised, takes none.
    /// A Hand closed by a refund takes it as one closed by a thank does.
    function test_downAsker_onlyOnAClosedHand() public {
        uint256 id = _raise();
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.NotClosed.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1);
        vm.expectRevert(AHandSignals.NotClosed.selector);
        signals.downAsker(id + 1, _noShakes(), bobs, "", TEXT, 1);
        vm.stopPrank();

        _refund(id);
        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1);
        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// The word is said no later than 30 days after the Hand was closed: at the last second it
    /// is taken, one second later it is refused.
    function test_downAsker_noLaterThanThirtyDaysAfterTheClose() public {
        uint256 first = _raise();
        uint256 second = _raise();
        _thank(first);
        _thank(second);
        SignedGive memory firstGive = _signedGive(first, bobKey, "bob's answer");
        SignedGive memory secondGive = _signedGive(second, bobKey, "bob's answer");
        assertEq(signals.WORD_WINDOW(), 30 days);

        vm.warp(block.timestamp + 30 days);
        vm.prank(bob);
        signals.downAsker(first, _noShakes(), firstGive, "", TEXT, 1);

        vm.warp(block.timestamp + 1);
        vm.prank(bob);
        vm.expectRevert(AHandSignals.WordTooLate.selector);
        signals.downAsker(second, _noShakes(), secondGive, "", TEXT, 1);
    }

    /// The Give is one Core would accept, and Core's own refusal is passed on: a Give the link's
    /// last key did not sign, one its signer did not sign, and one that claims another share than
    /// its route leaves are refused as Core refuses them.
    function test_downAsker_onlyAGiveCoreWouldAccept() public {
        uint256 id = _raise();
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, bobs.give));

        SignedGive memory noLink = SignedGive(bobs.give, _sign(bobKey, digest), bobs.giverSig);
        SignedGive memory notSigned = SignedGive(bobs.give, bobs.keySig, _sign(carolKey, digest));
        SignedGive memory changed =
            SignedGive(Give(bob, bob, 9_999, bytes32(0), bobs.give.dataHash), bobs.keySig, bobs.giverSig);

        vm.startPrank(bob);
        vm.expectRevert(abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 0));
        signals.downAsker(id, _noShakes(), noLink, "", TEXT, 1);
        vm.expectRevert(AHandCore.InvalidGiverSig.selector);
        signals.downAsker(id, _noShakes(), notSigned, "", TEXT, 1);
        vm.expectRevert(abi.encodeWithSelector(AHandCore.InvalidClaim.selector, 0));
        signals.downAsker(id, _noShakes(), changed, "", TEXT, 1);
        vm.stopPrank();

        assertEq(signals.balanceOf(alice, 6), 0);
    }

    /// The giver the raiser thanked has no word against the asking side: not with the Give that
    /// was thanked, and not with another Give of its own for the same Hand, which Core would
    /// accept as well. Signers are compared, not Gives.
    function test_downAsker_notTheGiverThatWasThanked() public {
        uint256 id = _raise();
        _thank(id);
        _holdsAndApproves(usd, carol);
        SignedGive memory thanked = _signedGive(id, carolKey, "carol's answer");
        SignedGive memory another = _signedGive(id, carolKey, "carol's other answer");

        vm.startPrank(carol);
        vm.expectRevert(AHandSignals.SignerThanked.selector);
        signals.downAsker(id, _noShakes(), thanked, "", TEXT, 1);
        vm.expectRevert(AHandSignals.SignerThanked.selector);
        signals.downAsker(id, _noShakes(), another, "", TEXT, 1);
        vm.stopPrank();
    }

    /// The digest a helper signs to say the word `textHash` on Hand `id` with `give`: the Hand's
    /// number, the Give's hash as Core hashes it and the text's hash, under what Signals says of
    /// its own domain (ERC-5267).
    function _wordDigest(uint256 id, Give memory give, bytes32 textHash) internal view returns (bytes32) {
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
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256("Down(uint256 handId,bytes32 giveHash,bytes32 textHash)"),
                id,
                giveStructHash(core, id, give),
                textHash
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", domain, structHash));
    }

    /// The word is the helper's own: another account that brings the helper's Give with no
    /// signature of the word, or with its own, is refused.
    function test_downAsker_onlyTheHelpersOwnWord() public {
        uint256 id = _raise();
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        (, uint256 erinKey) = makeAddrAndKey("erin");
        bytes memory erins = _sign(erinKey, _wordDigest(id, bobs.give, TEXT));

        vm.startPrank(erin);
        vm.expectRevert(AHandSignals.NotOwnWord.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1);
        vm.expectRevert(AHandSignals.NotOwnWord.selector);
        signals.downAsker(id, _noShakes(), bobs, erins, TEXT, 1);
        vm.stopPrank();
    }

    /// The helper signs the word with its key; then anyone sends it and pays: both whole tokens
    /// go from the sender, the helper pays nothing, the sender is the operator of the mint and
    /// `Down` names the helper.
    function test_downAsker_anyoneSendsAndPaysTheHelpersSignedWord() public {
        uint256 id = _raise();
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        bytes memory wordSig = _sign(bobKey, _wordDigest(id, bobs.give, TEXT));
        uint256 bobBefore = usd.balanceOf(bob);
        uint256 erinBefore = usd.balanceOf(erin);
        assertEq(signals.DOWN_TYPEHASH(), keccak256("Down(uint256 handId,bytes32 giveHash,bytes32 textHash)"));

        vm.recordLogs();
        vm.prank(erin);
        signals.downAsker(id, _noShakes(), bobs, wordSig, TEXT, 1);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(signals.balanceOf(alice, 6), 1);
        assertEq(usd.balanceOf(bob), bobBefore);
        assertEq(usd.balanceOf(erin), erinBefore - 2 * WHOLE);
        assertEq(logs[logs.length - 2].topics[1], bytes32(uint256(uint160(erin))));
        assertEq(logs[logs.length - 1].topics[2], bytes32(uint256(uint160(bob))));
    }

    /// A helper that is a smart account signs the word as it signed its Give: its code confirms
    /// the signature (ERC-1271).
    function test_downAsker_aSmartAccountSignsTheWord() public {
        (address accountOwner, uint256 ownerKey) = makeAddrAndKey("account owner");
        KeyAccount account = new KeyAccount(accountOwner);
        uint256 id = _raise();
        _thank(id);
        Give memory give = Give(address(account), address(account), 10_000, bytes32(0), "the account's answer");
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        SignedGive memory accounts = SignedGive(give, _sign(ROOT_PK, digest), _sign(ownerKey, digest));
        bytes memory wordSig = _sign(ownerKey, _wordDigest(id, give, TEXT));

        vm.prank(erin);
        signals.downAsker(id, _noShakes(), accounts, wordSig, TEXT, 1);
        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// A signed word counts for its own Hand, Give and text only: not for another text, not for
    /// another Give of the same helper, not for a twin Hand, not under another Signals' domain.
    function test_downAsker_aSignatureForThisWordOnly() public {
        uint256 id = _raise();
        uint256 twin = _raise();
        _thank(id);
        _thank(twin);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        SignedGive memory another = _signedGive(id, bobKey, "bob's other answer");
        SignedGive memory twins = _signedGive(twin, bobKey, "bob's answer");
        bytes memory wordSig = _sign(bobKey, _wordDigest(id, bobs.give, TEXT));
        AHandSignals other = new AHandSignals(
            core,
            owner,
            IERC20(address(usd)),
            ISwapRouter02(makeAddr("swap router")),
            IPoolManager(makeAddr("pool manager")),
            IAHandSignalsMeta(makeAddr("metadata contract"))
        );
        vm.prank(owner);
        other.addDonee(donee);

        vm.startPrank(erin);
        usd.approve(address(other), type(uint256).max);
        vm.expectRevert(AHandSignals.NotOwnWord.selector);
        signals.downAsker(id, _noShakes(), bobs, wordSig, keccak256("another text"), 1);
        vm.expectRevert(AHandSignals.NotOwnWord.selector);
        signals.downAsker(id, _noShakes(), another, wordSig, TEXT, 1);
        vm.expectRevert(AHandSignals.NotOwnWord.selector);
        signals.downAsker(twin, _noShakes(), twins, wordSig, TEXT, 1);
        vm.expectRevert(AHandSignals.NotOwnWord.selector);
        other.downAsker(id, _noShakes(), bobs, wordSig, TEXT, 1);

        signals.downAsker(id, _noShakes(), bobs, wordSig, TEXT, 1);
        vm.stopPrank();
    }

    /// One word against the asking side for each Hand: a second helper passed over on the same
    /// Hand, and the first one again, are refused and pay nothing.
    function test_downAsker_onceForEachHand() public {
        uint256 id = _raise();
        _thank(id);
        (address dan, uint256 danKey) = makeAddrAndKey("dan");
        _holdsAndApproves(usd, dan);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        SignedGive memory dans = _signedGive(id, danKey, "dan's answer");

        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1);

        vm.prank(dan);
        vm.expectRevert(AHandSignals.AlreadySaid.selector);
        signals.downAsker(id, _noShakes(), dans, "", TEXT, 1);
        vm.prank(bob);
        vm.expectRevert(AHandSignals.AlreadySaid.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1);

        assertEq(signals.balanceOf(alice, 6), 1);
        assertEq(usd.balanceOf(dan), 1_000e6);
    }

    /// Alice raises a Hand whose data names dave as its author and thanks carol's Give; dave
    /// mints the thank himself, so Signals records him as the one who asked.
    function _askedByDave() internal returns (uint256 id, Give memory give, address dave) {
        dave = makeAddr("dave");
        bytes32[] memory names = new bytes32[](1);
        bytes32[] memory values = new bytes32[](1);
        (names[0], values[0]) = ("author", bytes32(uint256(uint160(dave))));

        vm.prank(alice);
        id = core.raise(
            address(usd),
            REWARD,
            expiry,
            vm.addr(ROOT_PK),
            GAS_K,
            0,
            keccak256(abi.encode(keccak256("aHand.data/1"), names, values))
        );
        give = _thank(id);
        vm.prank(dave);
        signals.mintThankByAuthor(id, give, names, values, "");
    }

    /// The word marks the one recorded as having asked through the Hand, when there is one, not
    /// the raiser: the `SIGNAL_DOWN` and the whole token go to that account, and `Down` names it.
    function test_downAsker_marksTheOneRecordedAsHavingAsked() public {
        (uint256 id,, address dave) = _askedByDave();
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        uint256 aliceBefore = usd.balanceOf(alice);

        vm.recordLogs();
        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(signals.balanceOf(dave, 6), 1);
        assertEq(signals.balanceOf(alice, 6), 0);
        assertEq(usd.balanceOf(dave), WHOLE);
        assertEq(usd.balanceOf(alice), aliceBefore);
        assertEq(logs[logs.length - 1].topics[3], bytes32(uint256(uint160(dave))));
    }

    /// The second whole token goes only to a listed donee, as a donation does: number 0, a number
    /// nobody was listed under and a donee taken off the list are refused.
    function test_downAsker_onlyToAListedDonee() public {
        uint256 id = _raise();
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 0);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 2);
        vm.stopPrank();

        vm.prank(owner);
        signals.removeDonee(1);
        vm.prank(bob);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1);
    }

    /// The donee is not the account the word is against, even when the owner listed it: both
    /// whole tokens would reach the same account.
    function test_downAsker_theDoneeIsNotTheOneMarked() public {
        uint256 id = _raise();
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        vm.prank(owner);
        uint256 alices = signals.addDonee(alice);

        vm.prank(bob);
        vm.expectRevert(AHandSignals.DoneeIsMarked.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, alices);
    }

    /// The owner names `token` as the measure.
    function _setMeasure(address token) internal {
        vm.prank(owner);
        signals.setMeasure(IERC20(token));
    }

    /// What is paid is one whole token of the measure as it stands when the word is said,
    /// whatever token the Hand is in: with an eighteen-decimal measure, 1e18 to each.
    function test_downAsker_paysWholeTokensOfTheMeasure() public {
        uint256 id = _raise();
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        MockDollar18 dollar = new MockDollar18();
        dollar.mint(bob, 5e18);
        vm.prank(bob);
        dollar.approve(address(signals), type(uint256).max);
        _setMeasure(address(dollar));
        uint256 bobUsdBefore = usd.balanceOf(bob);

        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1);

        assertEq(dollar.balanceOf(alice), 1e18);
        assertEq(dollar.balanceOf(donee), 1e18);
        assertEq(dollar.balanceOf(bob), 3e18);
        assertEq(usd.balanceOf(bob), bobUsdBefore);
    }

    /// Each payment is measured on both sides, as a donation's is: when the measure takes a fee
    /// from the sender or from the receiver, no word is said.
    function test_downAsker_refusesAnInexactTransfer() public {
        uint256 id = _raise();
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        LateReceiverFeeToken receiverFee = new LateReceiverFeeToken();
        LateSenderFeeToken senderFee = new LateSenderFeeToken();
        _holdsAndApproves(receiverFee, bob);
        _holdsAndApproves(senderFee, bob);
        receiverFee.setFeeOn(true);
        senderFee.setFeeOn(true);

        _setMeasure(address(receiverFee));
        vm.prank(bob);
        vm.expectRevert(AHandSignals.InexactTransfer.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1);

        _setMeasure(address(senderFee));
        vm.prank(bob);
        vm.expectRevert(AHandSignals.InexactTransfer.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1);

        assertEq(signals.balanceOf(alice, 6), 0);
    }

    /// The asking side cannot send a helper's signed word against itself: a payment from an
    /// account to itself is refused, as in a donation.
    function test_downAsker_theOneMarkedCannotSendIt() public {
        uint256 id = _raise();
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        bytes memory wordSig = _sign(bobKey, _wordDigest(id, bobs.give, TEXT));

        vm.prank(alice);
        vm.expectRevert(AHandSignals.InexactTransfer.selector);
        signals.downAsker(id, _noShakes(), bobs, wordSig, TEXT, 1);
    }

    /// A word cannot be entered while one runs: a measure that calls back into Signals while it
    /// is moved, as a token with hooks can, is refused with `Reentered`, and the outer word goes
    /// on.
    function test_downAsker_cannotBeEnteredWhileOneRuns() public {
        uint256 first = _raise();
        uint256 second = _raise();
        _thank(first);
        _thank(second);
        SignedGive memory firstGive = _signedGive(first, bobKey, "bob's answer");
        SignedGive memory secondGive = _signedGive(second, bobKey, "bob's answer");
        HookToken hooked = new HookToken();
        _holdsAndApproves(hooked, bob);
        _setMeasure(address(hooked));
        hooked.setReentry(
            address(signals),
            abi.encodeCall(signals.downAsker, (second, _noShakes(), secondGive, "", TEXT, 1)),
            true,
            false,
            false
        );

        vm.prank(bob);
        signals.downAsker(first, _noShakes(), firstGive, "", TEXT, 1);

        assertFalse(hooked.lastReentryOk());
        assertEq(hooked.lastReentryReturn(), abi.encodeWithSelector(AHandSignals.Reentered.selector));
        (bool firstSaid,) = signals.said(first);
        (bool secondSaid,) = signals.said(second);
        assertTrue(firstSaid);
        assertFalse(secondSaid);
    }

    /// The raiser of a thanked Hand in the measure, whose giver got the whole reward, says one
    /// word against that giver: the raiser pays one whole token of the measure to the donee and
    /// nothing to the giver, Signals keeps nothing and counts nothing for anyone, the giver gets
    /// one `SIGNAL_DOWN`, and the Hand records that the word against its giver was said. Signals
    /// announces the mint as ERC-1155 does, then says `Down`.
    function test_downGiver_theRaiserSaysOneWordAgainstTheGiverItThanked() public {
        uint256 id = _raise();
        Give memory give = _thank(id);
        uint256 aliceBefore = usd.balanceOf(alice);
        uint256 carolBefore = usd.balanceOf(carol);

        vm.recordLogs();
        vm.prank(alice);
        signals.downGiver(id, give, TEXT, 1);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(signals.balanceOf(carol, 6), 1);
        assertEq(usd.balanceOf(alice), aliceBefore - WHOLE);
        assertEq(usd.balanceOf(donee), WHOLE);
        assertEq(usd.balanceOf(carol), carolBefore);
        assertEq(usd.balanceOf(address(signals)), 0);
        assertEq(signals.counted(alice), 0);
        assertEq(signals.counted(carol), 0);
        (bool againstAsker, bool againstGiver) = signals.said(id);
        assertFalse(againstAsker);
        assertTrue(againstGiver);

        Vm.Log memory mint = logs[logs.length - 2];
        assertEq(mint.emitter, address(signals));
        assertEq(mint.topics[0], keccak256("TransferSingle(address,address,address,uint256,uint256)"));
        assertEq(mint.topics[1], bytes32(uint256(uint160(alice))));
        assertEq(mint.topics[2], bytes32(0));
        assertEq(mint.topics[3], bytes32(uint256(uint160(carol))));
        assertEq(mint.data, abi.encode(uint256(6), uint256(1)));

        Vm.Log memory down = logs[logs.length - 1];
        assertEq(down.emitter, address(signals));
        assertEq(down.topics.length, 4);
        assertEq(down.topics[0], keccak256("Down(uint256,address,address,bytes32)"));
        assertEq(down.topics[1], bytes32(id));
        assertEq(down.topics[2], bytes32(uint256(uint160(alice))));
        assertEq(down.topics[3], bytes32(uint256(uint160(carol))));
        assertEq(down.data, abi.encode(TEXT));
    }

    /// The word against a giver takes only the Give the raiser thanked: a changed one, the Give
    /// of a helper passed over, and any Give for a Hand that is open or was refunded are refused.
    function test_downGiver_onlyTheThankedGive() public {
        uint256 id = _raise();
        Give memory give = _thank(id);
        Give memory changed = Give(give.signer, give.payee, give.claimBps, give.routeHash, "another answer");
        Give memory bobs = _signedGive(id, bobKey, "bob's answer").give;
        uint256 open = _raise();
        Give memory openGive = _signedGive(open, carolKey, "carol's answer").give;
        uint256 refunded = _raise();
        Give memory refundedGive = _signedGive(refunded, carolKey, "carol's answer").give;

        vm.startPrank(alice);
        vm.expectRevert(AHandSignals.InvalidGive.selector);
        signals.downGiver(id, changed, TEXT, 1);
        vm.expectRevert(AHandSignals.InvalidGive.selector);
        signals.downGiver(id, bobs, TEXT, 1);
        vm.expectRevert(AHandSignals.InvalidGive.selector);
        signals.downGiver(open, openGive, TEXT, 1);
        vm.stopPrank();

        _refund(refunded);
        vm.prank(alice);
        vm.expectRevert(AHandSignals.InvalidGive.selector);
        signals.downGiver(refunded, refundedGive, TEXT, 1);
    }

    /// While nobody is recorded as having asked, only the Hand's raiser says the word against
    /// its giver: the giver itself, a helper passed over and a passer-by are refused.
    function test_downGiver_onlyTheRaiserWhileNobodyIsRecorded() public {
        uint256 id = _raise();
        Give memory give = _thank(id);
        _holdsAndApproves(usd, carol);

        address[3] memory others = [carol, bob, erin];
        for (uint256 index; index < others.length; ++index) {
            vm.prank(others[index]);
            vm.expectRevert(AHandSignals.NotAsker.selector);
            signals.downGiver(id, give, TEXT, 1);
        }
    }

    /// Once an account is recorded as having asked through the Hand, the word against the giver
    /// is its own to say: the raiser is refused, and `Down` names the one who asked.
    function test_downGiver_theOneRecordedAsHavingAskedSaysIt() public {
        (uint256 id, Give memory give, address dave) = _askedByDave();
        _holdsAndApproves(usd, dave);

        vm.prank(alice);
        vm.expectRevert(AHandSignals.NotAsker.selector);
        signals.downGiver(id, give, TEXT, 1);

        vm.recordLogs();
        vm.prank(dave);
        signals.downGiver(id, give, TEXT, 1);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(signals.balanceOf(carol, 6), 1);
        assertEq(logs[logs.length - 1].topics[2], bytes32(uint256(uint160(dave))));
    }

    /// Alice raises a Hand in `token` with `reward` and no data.
    function _raiseIn(MockUSD token, uint256 reward) internal returns (uint256 id) {
        token.mint(alice, reward);
        vm.startPrank(alice);
        token.approve(address(core), type(uint256).max);
        id = core.raise(address(token), reward, expiry, vm.addr(ROOT_PK), GAS_K, 0, bytes32(0));
        vm.stopPrank();
    }

    /// Alice thanks carol's Give at the end of a route of Shakes: the Shake at each position
    /// passes on the claim `claims[position]` and keeps the rest of what reached it for a shaker.
    function _thankAlong(uint256 id, uint16[] memory claims) internal returns (Give memory give) {
        SignedShake[] memory shakes = new SignedShake[](claims.length);
        uint16 claim = 10_000;
        uint256 key = ROOT_PK;
        for (uint256 position; position < claims.length; ++position) {
            shakes[position].shake =
                Shake(vm.addr(NEXT_PK + position), makeAddr("shaker"), claim, claims[position], bytes32(0));
            shakes[position].keySig =
                _sign(key, digestOf(address(core), shakeStructHash(core, id, shakes[position].shake)));
            claim = claims[position];
            key = NEXT_PK + position;
        }
        (,, bytes32 routeHash) = core.checkRoute(id, shakes);

        give = Give(carol, carol, claim, routeHash, "carol's answer");
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        vm.prank(alice);
        core.thank(id, shakes, SignedGive(give, _sign(key, digest), _sign(carolKey, digest)), bytes32(0));
    }

    /// The claims two Shakes pass on, in order.
    function _claims(uint16 first, uint16 second) internal pure returns (uint16[] memory claims) {
        claims = new uint16[](2);
        (claims[0], claims[1]) = (first, second);
    }

    /// The claim one Shake passes on.
    function _claims(uint16 only) internal pure returns (uint16[] memory claims) {
        claims = new uint16[](1);
        claims[0] = only;
    }

    /// The word against a giver is said only on a Hand whose token is the measure: a Hand in
    /// another token is refused, and so is a Hand in a token that was the measure when it was
    /// thanked, once the owner has named another.
    function test_downGiver_onlyAHandInTheMeasure() public {
        MockUSD other = new MockUSD();
        uint256 inOther = _raiseIn(other, REWARD);
        Give memory otherGive = _thank(inOther);
        uint256 inUsd = _raise();
        Give memory usdGive = _thank(inUsd);

        vm.prank(alice);
        vm.expectRevert(AHandSignals.TokenNotMeasure.selector);
        signals.downGiver(inOther, otherGive, TEXT, 1);

        _setMeasure(address(other));
        _holdsAndApproves(other, alice);
        vm.prank(alice);
        vm.expectRevert(AHandSignals.TokenNotMeasure.selector);
        signals.downGiver(inUsd, usdGive, TEXT, 1);
    }

    /// The word weighs only against a giver that got one whole token of the measure for the
    /// thank: a reward one unit short of a whole token is refused, a reward of exactly one is
    /// taken.
    function test_downGiver_onlyAgainstAGiverThatGotAWholeToken() public {
        uint256 short = _raiseIn(usd, WHOLE - 1);
        Give memory shortGive = _thank(short);
        uint256 whole = _raiseIn(usd, WHOLE);
        Give memory wholeGive = _thank(whole);

        vm.startPrank(alice);
        vm.expectRevert(AHandSignals.BelowWhole.selector);
        signals.downGiver(short, shortGive, TEXT, 1);
        signals.downGiver(whole, wholeGive, TEXT, 1);
        vm.stopPrank();

        assertEq(signals.balanceOf(carol, 6), 1);
    }

    /// What the giver got is what Core paid it, not the reward: along a Shake that keeps half,
    /// the giver of a reward of 1 999 998 units got 999 999 and no word weighs against it; of a
    /// reward of 1 999 999 units Core rounds the shaker's half down and the giver got the whole
    /// token, so the word is taken.
    function test_downGiver_countsWhatCorePaidTheGiver() public {
        uint256 short = _raiseIn(usd, 1_999_998);
        uint256 carolBefore = usd.balanceOf(carol);
        Give memory shortGive = _thankAlong(short, _claims(5_000));
        assertEq(usd.balanceOf(carol) - carolBefore, 999_999);
        uint256 whole = _raiseIn(usd, 1_999_999);
        Give memory wholeGive = _thankAlong(whole, _claims(5_000));
        assertEq(usd.balanceOf(carol) - carolBefore, 999_999 + WHOLE);

        vm.startPrank(alice);
        vm.expectRevert(AHandSignals.BelowWhole.selector);
        signals.downGiver(short, shortGive, TEXT, 1);
        signals.downGiver(whole, wholeGive, TEXT, 1);
        vm.stopPrank();
    }

    /// Along more Shakes than one, Signals counts the least the giver can have got: it reads the
    /// Give's claim, not the route, and each further Shake may have left the giver one unit more.
    /// Two Shakes keeping a quarter each of 1 999 998 units left the giver exactly one whole
    /// token, counted as 999 999: the word is refused. With one unit more of reward it is taken.
    function test_downGiver_alongMoreShakesCountsTheLeastTheGiverGot() public {
        uint256 edge = _raiseIn(usd, 1_999_998);
        uint256 carolBefore = usd.balanceOf(carol);
        Give memory edgeGive = _thankAlong(edge, _claims(7_500, 5_000));
        assertEq(usd.balanceOf(carol) - carolBefore, WHOLE);
        uint256 above = _raiseIn(usd, 1_999_999);
        Give memory aboveGive = _thankAlong(above, _claims(7_500, 5_000));

        vm.startPrank(alice);
        vm.expectRevert(AHandSignals.BelowWhole.selector);
        signals.downGiver(edge, edgeGive, TEXT, 1);
        signals.downGiver(above, aboveGive, TEXT, 1);
        vm.stopPrank();
    }

    /// The word against a giver is said no later than 30 days after the thank: at the last second
    /// it is taken, one second later it is refused.
    function test_downGiver_noLaterThanThirtyDaysAfterTheThank() public {
        uint256 first = _raise();
        uint256 second = _raise();
        Give memory firstGive = _thank(first);
        Give memory secondGive = _thank(second);

        vm.warp(block.timestamp + 30 days);
        vm.prank(alice);
        signals.downGiver(first, firstGive, TEXT, 1);

        vm.warp(block.timestamp + 1);
        vm.prank(alice);
        vm.expectRevert(AHandSignals.WordTooLate.selector);
        signals.downGiver(second, secondGive, TEXT, 1);
    }

    /// One word against the giver for each Hand: a second one is refused and pays nothing. The
    /// word against the asking side of the same Hand is another word: either is said whether or
    /// not the other was.
    function test_downGiver_onceForEachHandAndApartFromTheOtherSide() public {
        uint256 id = _raise();
        Give memory give = _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");

        vm.prank(alice);
        signals.downGiver(id, give, TEXT, 1);
        uint256 aliceAfter = usd.balanceOf(alice);
        vm.prank(alice);
        vm.expectRevert(AHandSignals.AlreadySaid.selector);
        signals.downGiver(id, give, keccak256("another text"), 1);
        assertEq(usd.balanceOf(alice), aliceAfter);

        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1);

        (bool againstAsker, bool againstGiver) = signals.said(id);
        assertTrue(againstAsker);
        assertTrue(againstGiver);
        assertEq(signals.balanceOf(carol, 6), 1);
        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// The whole token of a word against a giver goes only to a listed donee that is not the
    /// giver: number 0, a number nobody was listed under, the giver's own number and a donee
    /// taken off the list are refused.
    function test_downGiver_onlyToAListedDoneeThatIsNotTheGiver() public {
        uint256 id = _raise();
        Give memory give = _thank(id);
        vm.prank(owner);
        uint256 carols = signals.addDonee(carol);

        vm.startPrank(alice);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.downGiver(id, give, TEXT, 0);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.downGiver(id, give, TEXT, carols + 1);
        vm.expectRevert(AHandSignals.DoneeIsMarked.selector);
        signals.downGiver(id, give, TEXT, carols);
        vm.stopPrank();

        vm.prank(owner);
        signals.removeDonee(1);
        vm.prank(alice);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.downGiver(id, give, TEXT, 1);
    }

    /// The payment of a word against a giver is measured on both sides too: when the measure
    /// takes a fee from the sender or from the receiver, no word is said.
    function test_downGiver_refusesAnInexactTransfer() public {
        LateReceiverFeeToken receiverFee = new LateReceiverFeeToken();
        LateSenderFeeToken senderFee = new LateSenderFeeToken();
        uint256 first = _raiseIn(receiverFee, REWARD);
        Give memory firstGive = _thank(first);
        uint256 second = _raiseIn(senderFee, REWARD);
        Give memory secondGive = _thank(second);
        _holdsAndApproves(receiverFee, alice);
        _holdsAndApproves(senderFee, alice);
        receiverFee.setFeeOn(true);
        senderFee.setFeeOn(true);

        _setMeasure(address(receiverFee));
        vm.prank(alice);
        vm.expectRevert(AHandSignals.InexactTransfer.selector);
        signals.downGiver(first, firstGive, TEXT, 1);

        _setMeasure(address(senderFee));
        vm.prank(alice);
        vm.expectRevert(AHandSignals.InexactTransfer.selector);
        signals.downGiver(second, secondGive, TEXT, 1);

        assertEq(signals.balanceOf(carol, 6), 0);
    }

    /// Neither word is entered while the other runs: a measure that calls back into Signals
    /// while a word against a giver pays is refused with `Reentered`, and the outer word goes on.
    function test_downGiver_cannotBeEnteredWhileOneRuns() public {
        HookToken hooked = new HookToken();
        uint256 first = _raiseIn(hooked, REWARD);
        Give memory firstGive = _thank(first);
        uint256 second = _raiseIn(hooked, REWARD);
        Give memory secondGive = _thank(second);
        _holdsAndApproves(hooked, alice);
        _setMeasure(address(hooked));
        hooked.setReentry(
            address(signals), abi.encodeCall(signals.downGiver, (second, secondGive, TEXT, 1)), true, false, false
        );

        vm.prank(alice);
        signals.downGiver(first, firstGive, TEXT, 1);

        assertFalse(hooked.lastReentryOk());
        assertEq(hooked.lastReentryReturn(), abi.encodeWithSelector(AHandSignals.Reentered.selector));
        (, bool firstSaid) = signals.said(first);
        (, bool secondSaid) = signals.said(second);
        assertTrue(firstSaid);
        assertFalse(secondSaid);
    }

    /// A Hand in the measure whose asking side gave a listed donee 1 % of the reward carries no
    /// word against that side: the helper passed over is refused.
    function test_downAsker_noWordAgainstAnAskingSideThatDonated() public {
        uint256 id = _raise();
        Give memory give = _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        vm.prank(alice);
        signals.donate(id, give, 1, REWARD / 100);

        vm.prank(bob);
        vm.expectRevert(AHandSignals.Shielded.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1);
        assertEq(signals.balanceOf(alice, 6), 0);
    }

    /// The giver's own donation is the giver's: it does not shield the asking side.
    function test_downAsker_theGiversOwnDonationIsNoShield() public {
        uint256 id = _raise();
        Give memory give = _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        _holdsAndApproves(usd, carol);
        vm.prank(carol);
        signals.donate(id, give, 1, REWARD);

        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1);
        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// On a Hand whose token is not the measure there is no shield: once the owner has named
    /// another measure, the donation the asking side made in the Hand's token no longer stops the
    /// word.
    function test_downAsker_noShieldOnAHandNotInTheMeasure() public {
        uint256 id = _raise();
        Give memory give = _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        vm.prank(alice);
        signals.donate(id, give, 1, REWARD);
        MockUSD other = new MockUSD();
        _holdsAndApproves(other, bob);
        _setMeasure(address(other));

        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1);
        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// The shield is what the Hand's record counts, not that a record is there: a donation
    /// swapped to an earlier measure through a pool that left the donee one unit counts far
    /// under 1 % of the reward, and does not shield once the Hand's token is the measure.
    function test_downAsker_aRecordThatCountsUnderOnePercentIsNoShield() public {
        MockUSD earlier = new MockUSD();
        AHandSignals swapping = new AHandSignals(
            core,
            owner,
            IERC20(address(earlier)),
            ISwapRouter02(address(new DrainedRouter())),
            IPoolManager(makeAddr("pool manager")),
            IAHandSignalsMeta(makeAddr("metadata contract"))
        );
        vm.prank(owner);
        swapping.addDonee(donee);
        uint256 id = _raise();
        Give memory give = _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");

        vm.startPrank(alice);
        usd.approve(address(swapping), type(uint256).max);
        swapping.donateV3(
            id, give, 1, REWARD / 100, AHandSignals.V3Path(500, address(0), 0), 0, IERC20(address(earlier))
        );
        vm.stopPrank();
        (, uint128 countedOfHand) = swapping.donations(id);
        assertEq(countedOfHand, 1);
        vm.prank(owner);
        swapping.setMeasure(IERC20(address(usd)));

        vm.startPrank(bob);
        usd.approve(address(swapping), type(uint256).max);
        swapping.downAsker(id, _noShakes(), bobs, "", TEXT, 1);
        vm.stopPrank();
        assertEq(swapping.balanceOf(alice, 6), 1);
    }

    /// A Hand with no reward and no donation carries no shield either: 1 % of nothing is nothing,
    /// and it takes a record to count it.
    function test_downAsker_noShieldWithoutARecordEvenWithNoReward() public {
        uint256 id = _raiseIn(usd, 0);
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");

        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1);
        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// The one who pays for a word is not its donee, even when the owner listed it: a payment
    /// from an account to itself is refused, for a helper's signed word that a donee sends and
    /// for the word of a raiser that is a donee.
    function test_words_theOneWhoPaysIsNotTheDonee() public {
        uint256 id = _raise();
        Give memory give = _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        bytes memory wordSig = _sign(bobKey, _wordDigest(id, bobs.give, TEXT));
        vm.startPrank(owner);
        uint256 erins = signals.addDonee(erin);
        uint256 alices = signals.addDonee(alice);
        vm.stopPrank();

        vm.prank(erin);
        vm.expectRevert(AHandSignals.InexactTransfer.selector);
        signals.downAsker(id, _noShakes(), bobs, wordSig, TEXT, erins);
        vm.prank(alice);
        vm.expectRevert(AHandSignals.InexactTransfer.selector);
        signals.downGiver(id, give, TEXT, alices);
    }

    /// The word against a giver marks the Give's signer, and what the thank left is read for the
    /// Give's payee. When the Give names another payee, the signer is marked though the whole
    /// reward went to that payee and the signer's own balance never moved.
    function test_downGiver_marksTheSignerThoughAnotherPayeeGotTheReward() public {
        uint256 id = _raise();
        Give memory give = Give(carol, erin, 10_000, bytes32(0), "carol's answer");
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        uint256 erinBefore = usd.balanceOf(erin);
        vm.prank(alice);
        core.thank(id, _noShakes(), SignedGive(give, _sign(ROOT_PK, digest), _sign(carolKey, digest)), bytes32(0));
        assertEq(usd.balanceOf(carol), 0);
        assertEq(usd.balanceOf(erin), erinBefore + REWARD);

        vm.prank(alice);
        signals.downGiver(id, give, TEXT, 1);
        assertEq(signals.balanceOf(carol, 6), 1);
        assertEq(signals.balanceOf(erin, 6), 0);
        assertEq(usd.balanceOf(carol), 0);
    }

    /// What the thank left the payee counts whether Core paid it or keeps it pending for it. On a
    /// Hand raised with no payout gas the giver holds nothing after the thank, the whole reward
    /// waits in Core, and the word against the giver is taken all the same.
    function test_downGiver_countsWhatCoreKeepsPendingForThePayee() public {
        vm.prank(alice);
        uint256 id = core.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), 0, 0, bytes32(0));
        Give memory give = _thank(id);
        assertEq(usd.balanceOf(carol), 0);
        assertEq(core.pending(address(usd), carol), REWARD);

        vm.prank(alice);
        signals.downGiver(id, give, TEXT, 1);
        assertEq(signals.balanceOf(carol, 6), 1);
        assertEq(usd.balanceOf(carol), 0);
    }

    /// Signals takes nothing out of Core, but a word can put a token into it: if the owner lists
    /// Core itself as a donee, the word's whole token lands in Core, pending for nobody and part
    /// of no Hand's reward. The Hand's reward stays as it was.
    function test_words_aDoneeThatIsCoreLeavesTheWholeTokenInCore() public {
        uint256 id = _raise();
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        vm.prank(owner);
        uint256 cores = signals.addDonee(address(core));
        uint256 coreBefore = usd.balanceOf(address(core));
        (,,,,,,, uint256 rewardBefore,,) = core.hands(id);

        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, cores);
        assertEq(usd.balanceOf(address(core)), coreBefore + WHOLE);
        assertEq(core.pending(address(usd), address(core)), 0);
        (,,,,,,, uint256 rewardAfter,,) = core.hands(id);
        assertEq(rewardAfter, rewardBefore);
    }

    /// The whole tokens an account gets from words are not all for words against it: an account
    /// the owner listed as a donee gets one as the donee of a word on a Hand it takes no part in.
    /// Here alice has one word against her and two whole tokens from words.
    function test_words_anAskingSideThatIsADoneeGetsAWholeTokenWithNoWordAgainstIt() public {
        vm.prank(owner);
        uint256 alices = signals.addDonee(alice);
        vm.startPrank(erin);
        usd.approve(address(core), type(uint256).max);
        uint256 erins = core.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, 0, bytes32(0));
        core.thank(erins, _noShakes(), _signedGive(erins, carolKey, "carol's answer"), bytes32(0));
        vm.stopPrank();
        uint256 own = _raise();
        _thank(own);
        uint256 aliceBefore = usd.balanceOf(alice);

        vm.startPrank(bob);
        signals.downAsker(erins, _noShakes(), _signedGive(erins, bobKey, "bob's answer"), "", TEXT, alices);
        signals.downAsker(own, _noShakes(), _signedGive(own, bobKey, "bob's answer"), "", TEXT, 1);
        vm.stopPrank();

        assertEq(signals.balanceOf(alice, 6), 1);
        assertEq(signals.balanceOf(erin, 6), 1);
        assertEq(usd.balanceOf(alice), aliceBefore + 2 * WHOLE);
    }

    /// When another account than the raiser is recorded as having asked, it is that account the
    /// donee must not be: its own number is refused. The raiser is not the one marked then, and
    /// if the owner listed it, it is a donee like any other and gets the word's second token.
    function test_downAsker_theDoneeIsNotTheRecordedAskerButMayBeTheRaiser() public {
        (uint256 id,, address dave) = _askedByDave();
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        vm.startPrank(owner);
        uint256 daves = signals.addDonee(dave);
        uint256 alices = signals.addDonee(alice);
        vm.stopPrank();
        uint256 aliceBefore = usd.balanceOf(alice);

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.DoneeIsMarked.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, daves);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, alices);
        vm.stopPrank();

        assertEq(signals.balanceOf(dave, 6), 1);
        assertEq(usd.balanceOf(dave), WHOLE);
        assertEq(usd.balanceOf(alice), aliceBefore + WHOLE);
    }

    /// The donee of a word against a giver must not be the Give's signer, the account marked. The
    /// Give's payee is another matter: when it is another account and the owner listed it, the
    /// word's whole token goes to it like to any donee.
    function test_downGiver_theDoneeIsNotTheSignerButMayBeThePayee() public {
        uint256 id = _raise();
        Give memory give = Give(carol, erin, 10_000, bytes32(0), "carol's answer");
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        vm.prank(alice);
        core.thank(id, _noShakes(), SignedGive(give, _sign(ROOT_PK, digest), _sign(carolKey, digest)), bytes32(0));
        vm.startPrank(owner);
        uint256 carols = signals.addDonee(carol);
        uint256 erins = signals.addDonee(erin);
        vm.stopPrank();
        uint256 erinBefore = usd.balanceOf(erin);

        vm.startPrank(alice);
        vm.expectRevert(AHandSignals.DoneeIsMarked.selector);
        signals.downGiver(id, give, TEXT, carols);
        signals.downGiver(id, give, TEXT, erins);
        vm.stopPrank();

        assertEq(signals.balanceOf(carol, 6), 1);
        assertEq(usd.balanceOf(erin), erinBefore + WHOLE);
    }

    /// The Give of the account with `key` for Hand `id` that names `payee` to be paid, with both
    /// of its signatures.
    function _signedGiveFor(uint256 id, uint256 key, address payee) internal view returns (SignedGive memory) {
        Give memory give = Give(vm.addr(key), payee, 10_000, bytes32(0), "an answer");
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        return SignedGive(give, _sign(ROOT_PK, digest), _sign(key, digest));
    }

    /// Who was thanked is read from the Give's signer, never from its payee: the signer the
    /// raiser thanked has no word with a Give that names another payee, and a helper passed over
    /// says its word though its Give names the thanked signer as its payee.
    function test_downAsker_theThankedSignerIsRefusedWhateverPayeeItsGiveNames() public {
        uint256 id = _raise();
        _thank(id);
        _holdsAndApproves(usd, carol);
        SignedGive memory carolsForErin = _signedGiveFor(id, carolKey, erin);
        SignedGive memory bobsForCarol = _signedGiveFor(id, bobKey, carol);

        vm.prank(carol);
        vm.expectRevert(AHandSignals.SignerThanked.selector);
        signals.downAsker(id, _noShakes(), carolsForErin, "", TEXT, 1);
        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobsForCarol, "", TEXT, 1);

        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// The word is the signer's, not the payee's: the account a helper's Give names to be paid
    /// cannot say the word by calling, and sends it only with the helper's signature.
    function test_downAsker_theGivesPayeeDoesNotSpeakForItsSigner() public {
        uint256 id = _raise();
        _thank(id);
        SignedGive memory bobsForErin = _signedGiveFor(id, bobKey, erin);
        bytes memory wordSig = _sign(bobKey, _wordDigest(id, bobsForErin.give, TEXT));

        vm.startPrank(erin);
        vm.expectRevert(AHandSignals.NotOwnWord.selector);
        signals.downAsker(id, _noShakes(), bobsForErin, "", TEXT, 1);
        signals.downAsker(id, _noShakes(), bobsForErin, wordSig, TEXT, 1);
        vm.stopPrank();

        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// The shield reads the reward in the measure's own decimals: on a Hand in an
    /// eighteen-decimal measure, a donation of 1 % of the reward by the asking side stops the word.
    function test_downAsker_theShieldReadsTheRewardInTheMeasuresOwnDecimals() public {
        MockDollar18 dollar = new MockDollar18();
        _setMeasure(address(dollar));
        dollar.mint(alice, 101e18);
        dollar.mint(bob, 2e18);
        vm.prank(bob);
        dollar.approve(address(signals), type(uint256).max);
        vm.startPrank(alice);
        dollar.approve(address(core), type(uint256).max);
        dollar.approve(address(signals), type(uint256).max);
        uint256 id = core.raise(address(dollar), 100e18, expiry, vm.addr(ROOT_PK), GAS_K, 0, bytes32(0));
        vm.stopPrank();
        Give memory give = _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        vm.prank(alice);
        signals.donate(id, give, 1, 1e18);

        vm.prank(bob);
        vm.expectRevert(AHandSignals.Shielded.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1);
        assertEq(signals.balanceOf(alice, 6), 0);
    }
}
