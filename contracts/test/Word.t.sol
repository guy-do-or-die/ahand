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
import {shakeStructHash, giveStructHash, handStructHash, digestOf} from "./Helpers.sol";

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
    uint256 constant INBOX_SECRET = 0x1AB0C5; // of the inbox key of the Hands here, before the sign of its point is settled
    uint256 constant P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2F; // secp256k1's field
    uint256 constant N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141; // and its order

    AHandCore core;
    AHandSignals signals;
    address owner; // the owner of Signals: it lists the donees
    MockUSD usd;
    address alice; // the raiser
    uint256 aliceKey;
    address bob; // a helper alice passes over
    uint256 bobKey;
    address carol; // the giver alice thanks
    uint256 carolKey;
    address erin; // takes no part in the Hand
    address donee; // listed under number 1
    uint40 expiry;
    bytes32 replyDomain; // Signals' EIP-712 domain, read once, so that a receipt is made with no call
    uint256 inboxX; // the inbox key as a Hand's list names it: the x of its point
    uint256 inboxY; // the even y of that point
    uint256 inboxKey; // the secret that signs for the point with the even y
    mapping(uint256 id => bytes32[]) namesOf; // each Hand's list, noted at its raise
    mapping(uint256 id => bytes32[]) valuesOf;
    mapping(uint256 id => bytes32[]) hiddenNamesOf; // the hidden list of an unlisted Hand, noted in the test that raises it
    mapping(uint256 id => bytes32[]) hiddenValuesOf;
    mapping(uint256 id => bytes32) handHashOf; // what a Give names the Hand by, noted at its raise

    function setUp() public {
        (alice, aliceKey) = makeAddrAndKey("alice");
        (inboxX, inboxY, inboxKey) = _inboxOf(INBOX_SECRET);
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
        replyDomain = _domainOf(signals);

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

    /// The inbox key of the secret `secret` as a Hand's list carries it, x-only: the x of its
    /// point, the even y that goes with it, and the secret that signs for that point, which is
    /// `secret` itself or, when its own point has an odd y, its negation.
    function _inboxOf(uint256 secret) internal returns (uint256 x, uint256 y, uint256 key) {
        Vm.Wallet memory wallet = vm.createWallet(secret);
        (x, y, key) = (wallet.publicKeyX, wallet.publicKeyY, secret);
        if (y % 2 == 1) (y, key) = (P - y, N - secret);
    }

    /// The list of a Hand described as a public one is: its content, its inbox key `inbox` and
    /// its title, sorted by name.
    function _listWith(uint256 inbox) internal pure returns (bytes32[] memory names, bytes32[] memory values) {
        names = new bytes32[](3);
        values = new bytes32[](3);
        (names[0], values[0]) = ("content", keccak256("the details"));
        (names[1], values[1]) = ("inbox.n1", bytes32(inbox));
        (names[2], values[2]) = ("title", keccak256("a title"));
    }

    /// The hash a list of statements has as a Hand's data.
    function _dataHashOf(bytes32[] memory names, bytes32[] memory values) internal pure returns (bytes32) {
        return keccak256(abi.encode(keccak256("aHand.data/1"), names, values));
    }

    /// Alice raises a Hand in USD whose list is `names` and `values`.
    function _raiseWith(bytes32[] memory names, bytes32[] memory values) internal returns (uint256 id) {
        vm.prank(alice);
        id = core.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, 0, _dataHashOf(names, values));
        _noted(id, names, values);
    }

    /// Alice raises a Hand in USD described as a public one, with the inbox key kept here.
    function _raise() internal returns (uint256) {
        (bytes32[] memory names, bytes32[] memory values) = _listWith(inboxX);
        return _raiseWith(names, values);
    }

    /// Notes the list of Hand `id`, just raised, and what a Give names the Hand by: a receipt for
    /// the Hand is then made from these notes with no call to Core.
    function _noted(uint256 id, bytes32[] memory names, bytes32[] memory values) internal {
        namesOf[id] = names;
        valuesOf[id] = values;
        handHashOf[id] = handStructHash(core, id);
    }

    /// What `which` says of its own EIP-712 domain (ERC-5267), hashed.
    function _domainOf(AHandSignals which) internal view returns (bytes32) {
        (, string memory name, string memory version, uint256 chainId, address verifying,,) = which.eip712Domain();
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes(name)),
                keccak256(bytes(version)),
                chainId,
                verifying
            )
        );
    }

    /// The digest a Hand's inbox key signs to say its raiser replied to `give` on Hand `id`, under `domain`: the
    /// Hand's number and the Give's hash as Core hashes it, from the notes of the raise.
    function _replyDigest(bytes32 domain, uint256 id, Give memory give) internal view returns (bytes32) {
        bytes32 giveHash = keccak256(
            abi.encode(
                keccak256(
                    "Give(Hand hand,address signer,address payee,uint16 claimBps,bytes32 routeHash,bytes32 dataHash)Hand(uint256 handId,address raiser,address token,address rootKey,uint16 payoutGasK,uint16 minClaimBps,bytes32 dataHash)"
                ),
                handHashOf[id],
                give.signer,
                give.payee,
                give.claimBps,
                give.routeHash,
                give.dataHash
            )
        );
        bytes32 structHash = keccak256(abi.encode(keccak256("Reply(uint256 handId,bytes32 giveHash)"), id, giveHash));
        return keccak256(abi.encodePacked("\x19\x01", domain, structHash));
    }

    /// A receipt for Hand `id` made of the Hand's list as it was noted, with its hidden list if
    /// one was, the even y of the inbox key kept here, and `sig`.
    function _receiptWith(uint256 id, bytes memory sig) internal view returns (AHandSignals.Receipt memory) {
        return AHandSignals.Receipt(namesOf[id], valuesOf[id], hiddenNamesOf[id], hiddenValuesOf[id], inboxY, sig);
    }

    /// The receipt for `give` on Hand `id`: the Hand's list and the signature of the reply by the
    /// inbox key kept here. Empty for a Hand that was not noted.
    function _receipt(uint256 id, Give memory give) internal view returns (AHandSignals.Receipt memory) {
        if (handHashOf[id] == 0) return _none();
        return _receiptWith(id, _sign(inboxKey, _replyDigest(replyDomain, id, give)));
    }

    /// No receipt: no list, no y and no signature.
    function _none() internal pure returns (AHandSignals.Receipt memory receipt) {}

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

    /// The helper passed over on a closed Hand, with a Give Core would accept and a receipt, says
    /// one word against the raiser. The receipt is the Hand's whole list, which names its inbox
    /// key by the x of its point, the even y of that point, and that key's signature of
    /// `Reply(handId, giveHash)` under Signals' domain. With it
    /// the caller pays one whole token of the measure to the raiser and one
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
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(signals.REPLY_TYPEHASH(), keccak256("Reply(uint256 handId,bytes32 giveHash)"));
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

    /// With no receipt the word has no weight: nobody pays and nobody is paid, no Signal is minted,
    /// the donee's number is not read, and the Hand's one word against its asking side is not
    /// taken. Signals says `Unweighted` and nothing else.
    function test_downAsker_withoutAReceiptTheWordHasNoWeight() public {
        uint256 id = _raise();
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        uint256 aliceBefore = usd.balanceOf(alice);
        uint256 bobBefore = usd.balanceOf(bob);

        vm.recordLogs();
        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 0, _none());
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(signals.balanceOf(alice, 6), 0);
        assertEq(usd.balanceOf(bob), bobBefore);
        assertEq(usd.balanceOf(alice), aliceBefore);
        assertEq(usd.balanceOf(donee), 0);
        (bool againstAsker,) = signals.said(id);
        assertFalse(againstAsker);
        assertEq(logs.length, 1);
        assertEq(logs[0].emitter, address(signals));
        assertEq(logs[0].topics.length, 4);
        assertEq(logs[0].topics[0], keccak256("Unweighted(uint256,address,address,bytes32)"));
        assertEq(logs[0].topics[1], bytes32(id));
        assertEq(logs[0].topics[2], bytes32(uint256(uint160(bob))));
        assertEq(logs[0].topics[3], bytes32(uint256(uint160(alice))));
        assertEq(logs[0].data, abi.encode(TEXT));
    }

    /// A word without a receipt takes no place and needs none: after it the same helper says the
    /// word with the raiser's receipt, and after that another helper, and the first again, still
    /// say one without.
    function test_downAsker_aWordWithoutAReceiptTakesNoPlaceAndNeedsNone() public {
        uint256 id = _raise();
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        (address dan, uint256 danKey) = makeAddrAndKey("dan");
        SignedGive memory dans = _signedGive(id, danKey, "dan's answer");

        vm.startPrank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _none());
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));
        vm.stopPrank();
        assertEq(signals.balanceOf(alice, 6), 1);

        vm.recordLogs();
        vm.prank(dan);
        signals.downAsker(id, _noShakes(), dans, "", TEXT, 1, _none());
        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _none());
        assertEq(vm.getRecordedLogs().length, 2);
        assertEq(signals.balanceOf(alice, 6), 1);
        assertEq(usd.balanceOf(dan), 0);
    }

    /// A word without a receipt names the one recorded as having asked, as the word with weight
    /// marks it.
    function test_downAsker_aWordWithoutAReceiptNamesTheOneRecordedAsHavingAsked() public {
        (uint256 id,, address dave) = _askedByDave();
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");

        vm.recordLogs();
        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _none());
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(logs[0].topics[3], bytes32(uint256(uint160(dave))));
    }

    /// A word without a receipt is still a helper's own word on a closed Hand: an open Hand, a
    /// Give Core would refuse, the signer the raiser thanked, another account with no signature
    /// of the word, and a word after the thirty days are refused as with a receipt.
    function test_downAsker_aWordWithoutAReceiptPassesEveryOtherCheck() public {
        uint256 open = _raise();
        SignedGive memory onOpen = _signedGive(open, bobKey, "bob's answer");
        uint256 id = _raise();
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        SignedGive memory carols = _signedGive(id, carolKey, "carol's other answer");
        SignedGive memory notSigned = SignedGive(bobs.give, bobs.keySig, carols.giverSig);

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.NotClosed.selector);
        signals.downAsker(open, _noShakes(), onOpen, "", TEXT, 1, _none());
        vm.expectRevert(AHandCore.InvalidGiverSig.selector);
        signals.downAsker(id, _noShakes(), notSigned, "", TEXT, 1, _none());
        vm.stopPrank();
        vm.prank(carol);
        vm.expectRevert(AHandSignals.SignerThanked.selector);
        signals.downAsker(id, _noShakes(), carols, "", TEXT, 1, _none());
        vm.prank(erin);
        vm.expectRevert(AHandSignals.NotOwnWord.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _none());

        vm.warp(block.timestamp + 30 days + 1);
        vm.prank(bob);
        vm.expectRevert(AHandSignals.WordTooLate.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _none());
    }

    /// A receipt that is not empty carries the signature by the Hand's inbox key of the reply to
    /// this very Give on this very Hand, under this Signals' domain, or the word is refused: the
    /// helper's own signature, the raiser's own key's, the inbox key's for another Give of the
    /// same helper, for a twin Hand, under another Signals' domain, its signature of something
    /// else, and bytes that are no signature all get `NotReplied`, and nothing is said, with
    /// weight or without.
    function test_downAsker_onlyTheInboxKeysReceiptOfThisReply() public {
        uint256 id = _raise();
        uint256 twin = _raise();
        _thank(id);
        _thank(twin);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        Give memory another = _signedGive(id, bobKey, "bob's other answer").give;
        bytes[7] memory sigs = [
            _sign(bobKey, _replyDigest(replyDomain, id, bobs.give)),
            _sign(aliceKey, _replyDigest(replyDomain, id, bobs.give)),
            _sign(inboxKey, _replyDigest(replyDomain, id, another)),
            _sign(inboxKey, _replyDigest(replyDomain, twin, bobs.give)),
            _sign(inboxKey, _replyDigest(keccak256("another domain"), id, bobs.give)),
            _sign(inboxKey, _wordDigest(id, bobs.give, TEXT)),
            bytes("no signature")
        ];

        vm.recordLogs();
        vm.startPrank(bob);
        for (uint256 index; index < sigs.length; ++index) {
            AHandSignals.Receipt memory receipt = _receiptWith(id, sigs[index]);
            vm.expectRevert(AHandSignals.NotReplied.selector);
            signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, receipt);
        }
        vm.stopPrank();
        assertEq(vm.getRecordedLogs().length, 0);
        assertEq(signals.balanceOf(alice, 6), 0);

        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));
        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// The receipt shows the Hand's whole list, sorted by name, as the Hand's data hash stands
    /// for it: a list with a value changed, with a statement left out, or with two names out of
    /// order is refused, and so is any list for a Hand raised with no data.
    function test_downAsker_theReceiptShowsTheHandsWholeList() public {
        uint256 id = _raise();
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        vm.prank(alice);
        uint256 bare = core.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, 0, bytes32(0));
        _thank(bare);
        SignedGive memory onBare = _signedGive(bare, bobKey, "bob's answer");
        AHandSignals.Receipt memory changed = _receipt(id, bobs.give);
        changed.values[2] = keccak256("another title");
        AHandSignals.Receipt memory short = _receipt(id, bobs.give);
        (short.names, short.values) = (new bytes32[](1), new bytes32[](1));
        (short.names[0], short.values[0]) = ("inbox.n1", bytes32(inboxX));
        AHandSignals.Receipt memory unsorted = _receipt(id, bobs.give);
        (unsorted.names[0], unsorted.names[1]) = (unsorted.names[1], unsorted.names[0]);
        (unsorted.values[0], unsorted.values[1]) = (unsorted.values[1], unsorted.values[0]);
        AHandSignals.Receipt memory forBare = _receipt(id, bobs.give);

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, changed);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, short);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, unsorted);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.downAsker(bare, _noShakes(), onBare, "", TEXT, 1, forBare);
        vm.stopPrank();
    }

    /// A list sorted by hand is refused all the same when its names are not in order: a raiser
    /// cannot raise a Hand whose list names the inbox twice and have either read.
    function test_downAsker_aListThatNamesTheInboxTwiceIsRefused() public {
        (uint256 otherX,,) = _inboxOf(INBOX_SECRET + 1);
        bytes32[] memory names = new bytes32[](2);
        bytes32[] memory values = new bytes32[](2);
        (names[0], values[0]) = ("inbox.n1", bytes32(otherX));
        (names[1], values[1]) = ("inbox.n1", bytes32(inboxX));
        uint256 id = _raiseWith(names, values);
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        AHandSignals.Receipt memory receipt = _receipt(id, bobs.give);

        vm.prank(bob);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, receipt);
    }

    /// A Hand described as a dark one is has one list too, with a salt in it: its receipt shows
    /// that list, salt and all, and nothing more.
    function test_downAsker_aDarkHandShowsItsOneListWithTheSalt() public {
        bytes32[] memory names = new bytes32[](4);
        bytes32[] memory values = new bytes32[](4);
        (names[0], values[0]) = ("content", keccak256("the details"));
        (names[1], values[1]) = ("inbox.n1", bytes32(inboxX));
        (names[2], values[2]) = ("salt", keccak256("thirty-two random bytes"));
        (names[3], values[3]) = ("title", keccak256("a title"));
        uint256 id = _raiseWith(names, values);
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");

        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));
        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// Alice raises a Hand described as an unlisted one is: its list has the title and, under
    /// `private`, the hash of a hidden list with the content, a salt and the inbox key `inbox`,
    /// or with no inbox key when `inbox` is zero. Both lists are noted.
    function _raiseUnlisted(uint256 inbox) internal returns (uint256 id) {
        bytes32[] memory hiddenNames = new bytes32[](inbox == 0 ? 2 : 3);
        bytes32[] memory hiddenValues = new bytes32[](hiddenNames.length);
        (hiddenNames[0], hiddenValues[0]) = ("content", keccak256("the details"));
        if (inbox != 0) (hiddenNames[1], hiddenValues[1]) = ("inbox.n1", bytes32(inbox));
        (hiddenNames[hiddenNames.length - 1], hiddenValues[hiddenNames.length - 1]) =
        ("salt", keccak256("thirty-two random bytes"));
        bytes32[] memory names = new bytes32[](2);
        bytes32[] memory values = new bytes32[](2);
        (names[0], values[0]) = ("private", _dataHashOf(hiddenNames, hiddenValues));
        (names[1], values[1]) = ("title", keccak256("a title"));

        id = _raiseWith(names, values);
        hiddenNamesOf[id] = hiddenNames;
        hiddenValuesOf[id] = hiddenValues;
    }

    /// A Hand described as an unlisted one is keeps its inbox key in a hidden list whose hash its
    /// own list names as `private`: the receipt shows both lists, and the key is read from the
    /// hidden one.
    function test_downAsker_anUnlistedHandShowsItsHiddenListToo() public {
        uint256 id = _raiseUnlisted(inboxX);
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");

        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));
        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// The hidden list is shown whole and sorted as the Hand's own list is, against the hash
    /// under `private`: one with a value changed, one out of order and none at all are refused,
    /// and a hidden list that names no inbox key gives no word with weight.
    function test_downAsker_theHiddenListIsTheOneTheHandsListNames() public {
        uint256 id = _raiseUnlisted(inboxX);
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        uint256 keyless = _raiseUnlisted(0);
        _thank(keyless);
        SignedGive memory onKeyless = _signedGive(keyless, bobKey, "bob's answer");
        AHandSignals.Receipt memory changed = _receipt(id, bobs.give);
        changed.hiddenValues[2] = keccak256("another salt");
        AHandSignals.Receipt memory unsorted = _receipt(id, bobs.give);
        (unsorted.hiddenNames[0], unsorted.hiddenNames[1]) = (unsorted.hiddenNames[1], unsorted.hiddenNames[0]);
        (unsorted.hiddenValues[0], unsorted.hiddenValues[1]) = (unsorted.hiddenValues[1], unsorted.hiddenValues[0]);
        AHandSignals.Receipt memory none = _receipt(id, bobs.give);
        (none.hiddenNames, none.hiddenValues) = (new bytes32[](0), new bytes32[](0));
        AHandSignals.Receipt memory noKey = _receipt(keyless, onKeyless.give);

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, changed);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, unsorted);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, none);
        vm.expectRevert(AHandSignals.NoInbox.selector);
        signals.downAsker(keyless, _noShakes(), onKeyless, "", TEXT, 1, noKey);
        vm.stopPrank();
    }

    /// When the Hand's own list names the inbox key, no hidden list is read: whatever the receipt
    /// brings in its place is passed over.
    function test_downAsker_noHiddenListIsReadWhenTheHandsListNamesTheInbox() public {
        uint256 id = _raise();
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        AHandSignals.Receipt memory receipt = _receipt(id, bobs.give);
        receipt.hiddenNames = new bytes32[](2);
        receipt.hiddenValues = new bytes32[](1);

        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, receipt);
        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// A Hand whose list names no inbox key takes no word with weight, whatever the receipt
    /// carries; the word without weight is still said.
    function test_downAsker_noWeightOnAHandWhoseListNamesNoInbox() public {
        bytes32[] memory names = new bytes32[](1);
        bytes32[] memory values = new bytes32[](1);
        (names[0], values[0]) = ("title", keccak256("a title"));
        uint256 id = _raiseWith(names, values);
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        AHandSignals.Receipt memory receipt = _receipt(id, bobs.give);

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.NoInbox.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, receipt);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _none());
        vm.stopPrank();
        assertEq(signals.balanceOf(alice, 6), 0);
    }

    /// The y the receipt brings is the even y of the point whose x the list names: the odd y of
    /// the same point, a y that is on no such point, and one not under the field's size are
    /// refused, though the signature is the inbox key's. So is every y for a list whose inbox is
    /// the x of no point, or is not under the field's size.
    function test_downAsker_theInboxKeyIsAPointOfTheCurveWithAnEvenY() public {
        uint256 id = _raise();
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        uint256[4] memory ys = [P - inboxY, inboxY + 2, P, type(uint256).max];
        uint256[2] memory xs = [uint256(0), type(uint256).max];

        for (uint256 index; index < ys.length; ++index) {
            AHandSignals.Receipt memory receipt = _receipt(id, bobs.give);
            receipt.y = ys[index];
            vm.prank(bob);
            vm.expectRevert(AHandSignals.NotAnInboxKey.selector);
            signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, receipt);
        }
        for (uint256 index; index < xs.length; ++index) {
            (bytes32[] memory names, bytes32[] memory values) = _listWith(xs[index]);
            uint256 pointless = _raiseWith(names, values);
            _thank(pointless);
            SignedGive memory given = _signedGive(pointless, bobKey, "bob's answer");
            AHandSignals.Receipt memory receipt = _receipt(pointless, given.give);
            vm.prank(bob);
            vm.expectRevert(AHandSignals.NotAnInboxKey.selector);
            signals.downAsker(pointless, _noShakes(), given, "", TEXT, 1, receipt);
        }
        assertEq(signals.balanceOf(alice, 6), 0);
    }

    /// An inbox key is named by its x alone, and the point read from it is the one with the even
    /// y. A secret whose own point has the odd y signs the receipt negated, as it signs anything
    /// under such a name; signed as it is, the receipt is refused. Both kinds of secret are tried.
    function test_downAsker_aSecretWhosePointHasAnOddYSignsNegated() public {
        bool[2] memory met;
        for (uint256 secret = INBOX_SECRET; !(met[0] && met[1]); ++secret) {
            bool odd = vm.createWallet(secret).publicKeyY % 2 == 1;
            if (met[odd ? 1 : 0]) continue;
            met[odd ? 1 : 0] = true;
            (inboxX, inboxY, inboxKey) = _inboxOf(secret);
            assertEq(inboxKey, odd ? N - secret : secret);
            uint256 id = _raise();
            _thank(id);
            SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
            AHandSignals.Receipt memory asItIs =
                _receiptWith(id, _sign(secret, _replyDigest(replyDomain, id, bobs.give)));
            AHandSignals.Receipt memory negated =
                _receiptWith(id, _sign(N - secret, _replyDigest(replyDomain, id, bobs.give)));

            vm.startPrank(bob);
            vm.expectRevert(AHandSignals.NotReplied.selector);
            signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, odd ? asItIs : negated);
            signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, odd ? negated : asItIs);
            vm.stopPrank();
        }
        assertEq(signals.balanceOf(alice, 6), 2);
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
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));
        vm.expectRevert(AHandSignals.NotClosed.selector);
        signals.downAsker(id + 1, _noShakes(), bobs, "", TEXT, 1, _receipt(id + 1, bobs.give));
        vm.stopPrank();

        _refund(id);
        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));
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
        signals.downAsker(first, _noShakes(), firstGive, "", TEXT, 1, _receipt(first, firstGive.give));

        vm.warp(block.timestamp + 1);
        vm.prank(bob);
        vm.expectRevert(AHandSignals.WordTooLate.selector);
        signals.downAsker(second, _noShakes(), secondGive, "", TEXT, 1, _receipt(second, secondGive.give));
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
        signals.downAsker(id, _noShakes(), noLink, "", TEXT, 1, _receipt(id, noLink.give));
        vm.expectRevert(AHandCore.InvalidGiverSig.selector);
        signals.downAsker(id, _noShakes(), notSigned, "", TEXT, 1, _receipt(id, notSigned.give));
        vm.expectRevert(abi.encodeWithSelector(AHandCore.InvalidClaim.selector, 0));
        signals.downAsker(id, _noShakes(), changed, "", TEXT, 1, _receipt(id, changed.give));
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
        signals.downAsker(id, _noShakes(), thanked, "", TEXT, 1, _receipt(id, thanked.give));
        vm.expectRevert(AHandSignals.SignerThanked.selector);
        signals.downAsker(id, _noShakes(), another, "", TEXT, 1, _receipt(id, another.give));
        vm.stopPrank();
    }

    /// The digest a helper signs to say the word `textHash` on Hand `id` with `give`: the Hand's
    /// number, the Give's hash as Core hashes it and the text's hash, under what Signals says of
    /// its own domain (ERC-5267).
    function _wordDigest(uint256 id, Give memory give, bytes32 textHash) internal view returns (bytes32) {
        bytes32 domain = _domainOf(signals);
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
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));
        vm.expectRevert(AHandSignals.NotOwnWord.selector);
        signals.downAsker(id, _noShakes(), bobs, erins, TEXT, 1, _receipt(id, bobs.give));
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
        signals.downAsker(id, _noShakes(), bobs, wordSig, TEXT, 1, _receipt(id, bobs.give));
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
        signals.downAsker(id, _noShakes(), accounts, wordSig, TEXT, 1, _receipt(id, accounts.give));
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
        signals.downAsker(id, _noShakes(), bobs, wordSig, keccak256("another text"), 1, _receipt(id, bobs.give));
        vm.expectRevert(AHandSignals.NotOwnWord.selector);
        signals.downAsker(id, _noShakes(), another, wordSig, TEXT, 1, _receipt(id, another.give));
        vm.expectRevert(AHandSignals.NotOwnWord.selector);
        signals.downAsker(twin, _noShakes(), twins, wordSig, TEXT, 1, _receipt(twin, twins.give));
        vm.expectRevert(AHandSignals.NotOwnWord.selector);
        other.downAsker(id, _noShakes(), bobs, wordSig, TEXT, 1, _receipt(id, bobs.give));

        signals.downAsker(id, _noShakes(), bobs, wordSig, TEXT, 1, _receipt(id, bobs.give));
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
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));

        vm.prank(dan);
        vm.expectRevert(AHandSignals.AlreadySaid.selector);
        signals.downAsker(id, _noShakes(), dans, "", TEXT, 1, _receipt(id, dans.give));
        vm.prank(bob);
        vm.expectRevert(AHandSignals.AlreadySaid.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));

        assertEq(signals.balanceOf(alice, 6), 1);
        assertEq(usd.balanceOf(dan), 1_000e6);
    }

    /// Alice raises a Hand whose list names dave as its author, and its inbox key, and thanks carol's Give; dave
    /// mints the thank himself, so Signals records him as the one who asked.
    function _askedByDave() internal returns (uint256 id, Give memory give, address dave) {
        dave = makeAddr("dave");
        bytes32[] memory names = new bytes32[](2);
        bytes32[] memory values = new bytes32[](2);
        (names[0], values[0]) = ("author", bytes32(uint256(uint160(dave))));
        (names[1], values[1]) = ("inbox.n1", bytes32(inboxX));

        vm.prank(alice);
        id = core.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, 0, _dataHashOf(names, values));
        _noted(id, names, values);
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
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));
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
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 0, _receipt(id, bobs.give));
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 2, _receipt(id, bobs.give));
        vm.stopPrank();

        vm.prank(owner);
        signals.removeDonee(1);
        vm.prank(bob);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));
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
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, alices, _receipt(id, bobs.give));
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
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));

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
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));

        _setMeasure(address(senderFee));
        vm.prank(bob);
        vm.expectRevert(AHandSignals.InexactTransfer.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));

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
        signals.downAsker(id, _noShakes(), bobs, wordSig, TEXT, 1, _receipt(id, bobs.give));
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
            abi.encodeCall(
                signals.downAsker, (second, _noShakes(), secondGive, "", TEXT, 1, _receipt(second, secondGive.give))
            ),
            true,
            false,
            false
        );

        vm.prank(bob);
        signals.downAsker(first, _noShakes(), firstGive, "", TEXT, 1, _receipt(first, firstGive.give));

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

    /// Alice raises a Hand in `token` with `reward`, described as a public one.
    function _raiseIn(MockUSD token, uint256 reward) internal returns (uint256 id) {
        token.mint(alice, reward);
        vm.startPrank(alice);
        token.approve(address(core), type(uint256).max);
        (bytes32[] memory names, bytes32[] memory values) = _listWith(inboxX);
        id = core.raise(address(token), reward, expiry, vm.addr(ROOT_PK), GAS_K, 0, _dataHashOf(names, values));
        vm.stopPrank();
        _noted(id, names, values);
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
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));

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

    /// A donation by the asking side does not stop the word against it: on a Hand in the measure
    /// whose raiser gave a listed donee the whole reward again, the helper passed over says it.
    function test_downAsker_aDonationByTheAskingSideDoesNotStopTheWord() public {
        uint256 id = _raise();
        Give memory give = _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        vm.prank(alice);
        signals.donate(id, give, 1, REWARD);

        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));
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
        signals.downAsker(id, _noShakes(), bobs, wordSig, TEXT, erins, _receipt(id, bobs.give));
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
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, cores, _receipt(id, bobs.give));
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
        (bytes32[] memory names, bytes32[] memory values) = _listWith(inboxX);
        vm.startPrank(erin);
        usd.approve(address(core), type(uint256).max);
        uint256 erins = core.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, 0, _dataHashOf(names, values));
        core.thank(erins, _noShakes(), _signedGive(erins, carolKey, "carol's answer"), bytes32(0));
        vm.stopPrank();
        _noted(erins, names, values);
        uint256 own = _raise();
        _thank(own);
        uint256 aliceBefore = usd.balanceOf(alice);
        SignedGive memory onErins = _signedGive(erins, bobKey, "bob's answer");
        SignedGive memory onOwn = _signedGive(own, bobKey, "bob's answer");

        vm.startPrank(bob);
        signals.downAsker(erins, _noShakes(), onErins, "", TEXT, alices, _receipt(erins, onErins.give));
        signals.downAsker(own, _noShakes(), onOwn, "", TEXT, 1, _receipt(own, onOwn.give));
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
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, daves, _receipt(id, bobs.give));
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, alices, _receipt(id, bobs.give));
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
        signals.downAsker(id, _noShakes(), carolsForErin, "", TEXT, 1, _receipt(id, carolsForErin.give));
        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobsForCarol, "", TEXT, 1, _receipt(id, bobsForCarol.give));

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
        signals.downAsker(id, _noShakes(), bobsForErin, "", TEXT, 1, _receipt(id, bobsForErin.give));
        signals.downAsker(id, _noShakes(), bobsForErin, wordSig, TEXT, 1, _receipt(id, bobsForErin.give));
        vm.stopPrank();

        assertEq(signals.balanceOf(alice, 6), 1);
    }
}
