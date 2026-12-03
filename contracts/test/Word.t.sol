// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test, Vm} from "forge-std/Test.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {BasicToken} from "./mocks/BasicToken.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {KeyAccount} from "./mocks/KeyAccount.sol";
import {HookToken} from "./mocks/HookToken.sol";
import {MockDollar18, WholeUnitToken} from "./mocks/MockDollar18.sol";
import {LateReceiverFeeToken, LateSenderFeeToken} from "./mocks/FeeTokens.sol";
import {shakeStructHash, giveStructHash, digestOf} from "./Helpers.sol";

/// The objection against one side of a closed Hand, `SIGNAL_DOWN`: `downAsker` for a helper the
/// Hand's inbox key replied to, `downGiver` for the one who asked. Each Give here ends an empty
/// route, signed by the Hand's root key.
contract WordTest is Test {
    uint256 constant REWARD = 100e6;
    uint256 constant WHOLE = 1e6; // one whole token of the measure, the six-decimal mock USD
    uint16 constant GAS_K = 200; // payout gas, thousands
    uint256 constant ROOT_PK = 0xA0A0; // the link's root key
    uint256 constant NEXT_PK = 0xB0B0; // the key the first Shake passes the Hand to; each next Shake's is one more
    bytes32 constant TEXT = keccak256("what the objection says");
    bytes32 constant MINT = keccak256("TransferSingle(address,address,address,uint256,uint256)"); // how ERC-1155 announces a mint
    uint256 constant INBOX_SECRET = 0x1AB0C5; // of the inbox key of the Hands here, before the sign of its point is settled
    uint256 constant P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2F; // secp256k1's field
    uint256 constant N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141; // and its order

    AHandCore core;
    AHandSignals signals;
    address owner; // the owner of Signals: it lists the donees
    MockUSD usd;
    address alice; // the raiser
    uint256 aliceKey;
    address bob; // a helper alice replies to and passes over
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
    function _holdsAndApproves(BasicToken token, address account) internal {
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

    /// Alice raises a Hand in `token` with `reward`, described as a public one.
    function _raiseIn(BasicToken token, uint256 reward) internal returns (uint256 id) {
        token.mint(alice, reward);
        vm.startPrank(alice);
        token.approve(address(core), type(uint256).max);
        (bytes32[] memory names, bytes32[] memory values) = _listWith(inboxX);
        id = core.raise(address(token), reward, expiry, vm.addr(ROOT_PK), GAS_K, 0, _dataHashOf(names, values));
        vm.stopPrank();
        _noted(id, names, values);
    }

    /// Notes the list of Hand `id`, just raised: a receipt for the Hand is then made from the
    /// notes with no call to Core.
    function _noted(uint256 id, bytes32[] memory names, bytes32[] memory values) internal {
        namesOf[id] = names;
        valuesOf[id] = values;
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

    /// The digest a Hand's inbox key signs to say its raiser replied to `helper` on Hand `id`
    /// while the Hand's reward was `reward`, under `domain`.
    function _replyDigest(bytes32 domain, uint256 id, address helper, uint256 reward) internal pure returns (bytes32) {
        bytes32 structHash =
            keccak256(abi.encode(keccak256("Reply(uint256 handId,address helper,uint256 reward)"), id, helper, reward));
        return keccak256(abi.encodePacked("\x19\x01", domain, structHash));
    }

    /// A receipt for Hand `id` made of the Hand's list as it was noted, with its hidden list if
    /// one was, the even y of the inbox key kept here, `reward` and `sig`.
    function _receiptWith(
        uint256 id,
        uint256 reward,
        bytes memory sig
    ) internal view returns (AHandSignals.Receipt memory) {
        return AHandSignals.Receipt(
            namesOf[id], valuesOf[id], hiddenNamesOf[id], hiddenValuesOf[id], inboxY, reward, sig
        );
    }

    /// The receipt of the reply to `helper` on Hand `id` that names the reward `reward`: the
    /// Hand's list and the signature of the reply by the inbox key kept here.
    function _receipt(uint256 id, address helper, uint256 reward) internal view returns (AHandSignals.Receipt memory) {
        return _receiptWith(id, reward, _sign(inboxKey, _replyDigest(replyDomain, id, helper, reward)));
    }

    /// The receipt of the reply to `helper` on Hand `id` while its reward was the one every Hand
    /// here is raised with.
    function _receipt(uint256 id, address helper) internal view returns (AHandSignals.Receipt memory) {
        return _receipt(id, helper, REWARD);
    }

    /// No receipt: no list, no y, no reward and no signature.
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

    /// A helper the Hand's inbox key replied to objects once against the raiser of the closed
    /// Hand, with the receipt of that reply: the Hand's whole list, which names its inbox key by
    /// the x of its point, the even y of that point, the reward the reply names, and that key's
    /// signature of `Reply(handId, helper, reward)` under Signals' domain. The helper brings no
    /// Give. The caller pays 1 % of the reward the receipt names to the donee and nothing to the
    /// raiser, Signals keeps nothing and counts nothing toward anyone's `SIGNAL_UP`, and the Hand
    /// records that the objection against its asking side was made. What was paid is the
    /// objection's weight: it is added to what is objected against the raiser, in millionths of a
    /// whole token, and the raiser's `SIGNAL_DOWN` are the whole part of the square root of the
    /// whole tokens of that sum: here one whole token, and one `SIGNAL_DOWN`. Signals announces
    /// the mint as ERC-1155 does, then says `Down` with the weight.
    function test_downAsker_aHelperTheRaiserRepliedToObjectsOnce() public {
        uint256 id = _raise();
        _thank(id);
        uint256 aliceBefore = usd.balanceOf(alice);
        uint256 bobBefore = usd.balanceOf(bob);

        vm.recordLogs();
        vm.prank(bob);
        signals.downAsker(id, bob, "", TEXT, 1, _receipt(id, bob));
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(signals.REPLY_TYPEHASH(), keccak256("Reply(uint256 handId,address helper,uint256 reward)"));
        assertEq(signals.SIGNAL_DOWN(), 6);
        assertEq(signals.balanceOf(alice, 6), 1);
        assertEq(usd.balanceOf(bob), bobBefore - REWARD / 100);
        assertEq(usd.balanceOf(alice), aliceBefore);
        assertEq(usd.balanceOf(donee), REWARD / 100);
        assertEq(usd.balanceOf(address(signals)), 0);
        assertEq(signals.objected(alice), WHOLE);
        assertEq(signals.objected(bob), 0);
        assertEq(signals.objected(carol), 0);
        assertEq(signals.counted(alice), 0);
        assertEq(signals.counted(bob), 0);
        assertEq(signals.counted(carol), 0);
        assertEq(signals.balanceOf(alice, 5), 0);
        (bool againstAsker, bool againstGiver) = signals.said(id);
        assertTrue(againstAsker);
        assertFalse(againstGiver);

        Vm.Log memory mint = logs[logs.length - 2];
        assertEq(mint.emitter, address(signals));
        assertEq(mint.topics[0], MINT);
        assertEq(mint.topics[1], bytes32(uint256(uint160(bob))));
        assertEq(mint.topics[2], bytes32(0));
        assertEq(mint.topics[3], bytes32(uint256(uint160(alice))));
        assertEq(mint.data, abi.encode(uint256(6), uint256(1)));

        Vm.Log memory down = logs[logs.length - 1];
        assertEq(down.emitter, address(signals));
        assertEq(down.topics.length, 4);
        assertEq(down.topics[0], keccak256("Down(uint256,address,address,bytes32,uint256)"));
        assertEq(down.topics[1], bytes32(id));
        assertEq(down.topics[2], bytes32(uint256(uint160(bob))));
        assertEq(down.topics[3], bytes32(uint256(uint160(alice))));
        assertEq(down.data, abi.encode(TEXT, WHOLE));
    }

    /// Alice raises a Hand of `reward` in USD and thanks carol's Give; bob objects on it with
    /// the receipt of a reply that names that reward. Returns how many mints of a Signal the
    /// objection announced.
    function _bobObjectsOnAHandOf(uint256 reward) internal returns (uint256 mints) {
        uint256 id = _raiseIn(usd, reward);
        _thank(id);

        vm.recordLogs();
        vm.prank(bob);
        signals.downAsker(id, bob, "", TEXT, 1, _receipt(id, bob, reward));
        Vm.Log[] memory logs = vm.getRecordedLogs();

        for (uint256 index; index < logs.length; ++index) {
            if (logs[index].topics[0] == MINT) ++mints;
        }
    }

    /// An objection on a small Hand is dust: on a Hand of 10 tokens it weighs a tenth of a token,
    /// which is added to the sum and shows as no `SIGNAL_DOWN`, and no mint is announced. Ten
    /// such objections on ten Hands add up to one whole token: the tenth announces the mint of
    /// one `SIGNAL_DOWN`.
    function test_downAsker_dustAddsUpToASignal() public {
        for (uint256 count = 1; count < 10; ++count) {
            assertEq(_bobObjectsOnAHandOf(10e6), 0);
            assertEq(signals.objected(alice), count * WHOLE / 10);
            assertEq(signals.balanceOf(alice, 6), 0);
        }

        assertEq(_bobObjectsOnAHandOf(10e6), 1);
        assertEq(signals.objected(alice), WHOLE);
        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// The `SIGNAL_DOWN` of an account are the whole part of the square root of the whole tokens
    /// objected against it, as its `SIGNAL_UP` are of those it counted: with one whole token it
    /// holds one, with three still one, with four two, and a mint is announced only when the
    /// number grows. An objection that weighs twelve more whole tokens brings the sum to sixteen
    /// and mints two at once.
    function test_downAsker_theSignalsAreTheRootOfTheWholeTokensObjected() public {
        assertEq(_bobObjectsOnAHandOf(REWARD), 1);
        assertEq(_bobObjectsOnAHandOf(REWARD), 0);
        assertEq(_bobObjectsOnAHandOf(REWARD), 0);
        assertEq(signals.balanceOf(alice, 6), 1);
        assertEq(_bobObjectsOnAHandOf(REWARD), 1);
        assertEq(signals.balanceOf(alice, 6), 2);

        uint256 id = _raiseIn(usd, 12 * REWARD);
        _thank(id);
        vm.recordLogs();
        vm.prank(bob);
        signals.downAsker(id, bob, "", TEXT, 1, _receipt(id, bob, 12 * REWARD));
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(logs[logs.length - 2].topics[0], MINT);
        assertEq(logs[logs.length - 2].data, abi.encode(uint256(6), uint256(2)));
        assertEq(signals.objected(alice), 16 * WHOLE);
        assertEq(signals.balanceOf(alice, 6), 4);
    }

    /// With no receipt there is no objection: an empty receipt is refused as one that does not
    /// show the Hand's list, and the Hand's list with no signature as one the inbox key did not
    /// sign. Nobody pays, no Signal is minted and no event is said.
    function test_downAsker_withoutAReceiptThereIsNoObjection() public {
        uint256 id = _raise();
        _thank(id);
        uint256 bobBefore = usd.balanceOf(bob);

        vm.recordLogs();
        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.downAsker(id, bob, "", TEXT, 1, _none());
        vm.expectRevert(AHandSignals.NotReplied.selector);
        signals.downAsker(id, bob, "", TEXT, 1, _receiptWith(id, REWARD, ""));
        vm.stopPrank();

        assertEq(vm.getRecordedLogs().length, 0);
        assertEq(signals.balanceOf(alice, 6), 0);
        assertEq(usd.balanceOf(bob), bobBefore);
        (bool againstAsker,) = signals.said(id);
        assertFalse(againstAsker);
    }

    /// The receipt carries the signature by the Hand's inbox key of the reply to this very helper
    /// on this very Hand that names this very reward, under this Signals' domain, or the
    /// objection is refused: the helper's own signature, the raiser's own key's, the inbox key's
    /// of a reply to another helper, on a twin Hand, that names another reward, under another
    /// Signals' domain, its signature of something else, and bytes that are no signature all get
    /// `NotReplied`. So does a true signature in a receipt that names another reward than the
    /// one signed, and one brought for another helper than the one replied to.
    function test_downAsker_onlyTheInboxKeysReceiptOfThisReply() public {
        uint256 id = _raise();
        uint256 twin = _raise();
        _thank(id);
        _thank(twin);
        bytes memory replied = _sign(inboxKey, _replyDigest(replyDomain, id, bob, REWARD));
        bytes[8] memory sigs = [
            _sign(bobKey, _replyDigest(replyDomain, id, bob, REWARD)),
            _sign(aliceKey, _replyDigest(replyDomain, id, bob, REWARD)),
            _sign(inboxKey, _replyDigest(replyDomain, id, erin, REWARD)),
            _sign(inboxKey, _replyDigest(replyDomain, twin, bob, REWARD)),
            _sign(inboxKey, _replyDigest(replyDomain, id, bob, REWARD - 1)),
            _sign(inboxKey, _replyDigest(keccak256("another domain"), id, bob, REWARD)),
            _sign(inboxKey, _wordDigest(id, TEXT, 1)),
            bytes("no signature")
        ];

        vm.recordLogs();
        vm.startPrank(bob);
        for (uint256 index; index < sigs.length; ++index) {
            AHandSignals.Receipt memory receipt = _receiptWith(id, REWARD, sigs[index]);
            vm.expectRevert(AHandSignals.NotReplied.selector);
            signals.downAsker(id, bob, "", TEXT, 1, receipt);
        }
        AHandSignals.Receipt memory anotherReward = _receiptWith(id, REWARD - 1, replied);
        vm.expectRevert(AHandSignals.NotReplied.selector);
        signals.downAsker(id, bob, "", TEXT, 1, anotherReward);
        vm.stopPrank();
        AHandSignals.Receipt memory bobsReceipt = _receiptWith(id, REWARD, replied);
        vm.prank(erin);
        vm.expectRevert(AHandSignals.NotReplied.selector);
        signals.downAsker(id, erin, "", TEXT, 1, bobsReceipt);
        assertEq(vm.getRecordedLogs().length, 0);
        assertEq(signals.balanceOf(alice, 6), 0);

        vm.prank(bob);
        signals.downAsker(id, bob, "", TEXT, 1, bobsReceipt);
        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// The reward a receipt names is not more than the Hand's reward in Core: a reward only grows,
    /// so no true reply named more than the Hand holds at its close. One unit more is refused,
    /// though the inbox key signed it; the Hand's reward itself is taken.
    function test_downAsker_theReceiptNamesNoMoreThanTheHandsReward() public {
        uint256 id = _raise();
        _thank(id);

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.AboveReward.selector);
        signals.downAsker(id, bob, "", TEXT, 1, _receipt(id, bob, REWARD + 1));
        signals.downAsker(id, bob, "", TEXT, 1, _receipt(id, bob, REWARD));
        vm.stopPrank();
    }

    /// The price is 1 % of the reward the receipt names, in the measure's smallest units, rounded
    /// down, whatever the Hand's reward is: a receipt that names half of it costs half as much,
    /// and one that names 12.345678 tokens costs 0.123456.
    function test_downAsker_costsOnePercentOfTheRewardTheReceiptNames() public {
        uint256 half = _raise();
        uint256 odd = _raise();
        _thank(half);
        _thank(odd);
        uint256 bobBefore = usd.balanceOf(bob);

        vm.startPrank(bob);
        signals.downAsker(half, bob, "", TEXT, 1, _receipt(half, bob, REWARD / 2));
        assertEq(usd.balanceOf(donee), REWARD / 200);
        signals.downAsker(odd, bob, "", TEXT, 1, _receipt(odd, bob, 12_345_678));
        vm.stopPrank();

        assertEq(usd.balanceOf(donee), REWARD / 200 + 123_456);
        assertEq(usd.balanceOf(bob), bobBefore - REWARD / 200 - 123_456);
    }

    /// An objection is never zero: a receipt that names 99 units of the measure has a hundredth
    /// that rounds down to nothing and is refused; one that names 100 units costs one unit.
    function test_downAsker_aHundredthThatRoundsToNothingIsRefused() public {
        uint256 id = _raise();
        _thank(id);

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.ZeroObjection.selector);
        signals.downAsker(id, bob, "", TEXT, 1, _receipt(id, bob, 99));
        signals.downAsker(id, bob, "", TEXT, 1, _receipt(id, bob, 100));
        vm.stopPrank();

        assertEq(usd.balanceOf(donee), 1);
    }

    /// The price follows the receipt, not the Hand: when the raiser funds the Hand up tenfold
    /// after the reply, the objection still costs 1 % of the reward the reply named.
    function test_downAsker_aRewardFundedUpAfterTheReplyDoesNotRaiseThePrice() public {
        uint256 id = _raise();
        AHandSignals.Receipt memory receipt = _receipt(id, bob);
        vm.prank(alice);
        core.fund(id, 9 * REWARD);
        _thank(id);

        vm.prank(bob);
        signals.downAsker(id, bob, "", TEXT, 1, receipt);

        assertEq(usd.balanceOf(donee), REWARD / 100);
    }

    /// The receipt shows the Hand's whole list, sorted by name, as the Hand's data hash stands
    /// for it: a list with a value changed, with a statement left out, or with two names out of
    /// order is refused, and so is any list for a Hand raised with no data.
    function test_downAsker_theReceiptShowsTheHandsWholeList() public {
        uint256 id = _raise();
        _thank(id);
        vm.prank(alice);
        uint256 bare = core.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, 0, bytes32(0));
        _thank(bare);
        AHandSignals.Receipt memory changed = _receipt(id, bob);
        changed.values[2] = keccak256("another title");
        AHandSignals.Receipt memory short = _receipt(id, bob);
        (short.names, short.values) = (new bytes32[](1), new bytes32[](1));
        (short.names[0], short.values[0]) = ("inbox.n1", bytes32(inboxX));
        AHandSignals.Receipt memory unsorted = _receipt(id, bob);
        (unsorted.names[0], unsorted.names[1]) = (unsorted.names[1], unsorted.names[0]);
        (unsorted.values[0], unsorted.values[1]) = (unsorted.values[1], unsorted.values[0]);
        AHandSignals.Receipt memory forBare = _receipt(id, bob);

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.downAsker(id, bob, "", TEXT, 1, changed);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.downAsker(id, bob, "", TEXT, 1, short);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.downAsker(id, bob, "", TEXT, 1, unsorted);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.downAsker(bare, bob, "", TEXT, 1, forBare);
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
        AHandSignals.Receipt memory receipt = _receipt(id, bob);

        vm.prank(bob);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.downAsker(id, bob, "", TEXT, 1, receipt);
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

        vm.prank(bob);
        signals.downAsker(id, bob, "", TEXT, 1, _receipt(id, bob));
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

        vm.prank(bob);
        signals.downAsker(id, bob, "", TEXT, 1, _receipt(id, bob));
        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// The hidden list is shown whole and sorted as the Hand's own list is, against the hash
    /// under `private`: one with a value changed, one out of order and none at all are refused,
    /// and a hidden list that names no inbox key gives no objection.
    function test_downAsker_theHiddenListIsTheOneTheHandsListNames() public {
        uint256 id = _raiseUnlisted(inboxX);
        _thank(id);
        uint256 keyless = _raiseUnlisted(0);
        _thank(keyless);
        AHandSignals.Receipt memory changed = _receipt(id, bob);
        changed.hiddenValues[2] = keccak256("another salt");
        AHandSignals.Receipt memory unsorted = _receipt(id, bob);
        (unsorted.hiddenNames[0], unsorted.hiddenNames[1]) = (unsorted.hiddenNames[1], unsorted.hiddenNames[0]);
        (unsorted.hiddenValues[0], unsorted.hiddenValues[1]) = (unsorted.hiddenValues[1], unsorted.hiddenValues[0]);
        AHandSignals.Receipt memory none = _receipt(id, bob);
        (none.hiddenNames, none.hiddenValues) = (new bytes32[](0), new bytes32[](0));
        AHandSignals.Receipt memory noKey = _receipt(keyless, bob);

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.downAsker(id, bob, "", TEXT, 1, changed);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.downAsker(id, bob, "", TEXT, 1, unsorted);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.downAsker(id, bob, "", TEXT, 1, none);
        vm.expectRevert(AHandSignals.NoInbox.selector);
        signals.downAsker(keyless, bob, "", TEXT, 1, noKey);
        vm.stopPrank();
    }

    /// When the Hand's own list names the inbox key, no hidden list is read: whatever the receipt
    /// brings in its place is passed over.
    function test_downAsker_noHiddenListIsReadWhenTheHandsListNamesTheInbox() public {
        uint256 id = _raise();
        _thank(id);
        AHandSignals.Receipt memory receipt = _receipt(id, bob);
        receipt.hiddenNames = new bytes32[](2);
        receipt.hiddenValues = new bytes32[](1);

        vm.prank(bob);
        signals.downAsker(id, bob, "", TEXT, 1, receipt);
        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// A Hand whose list names no inbox key takes no objection against its asking side, whatever
    /// the receipt carries.
    function test_downAsker_noObjectionOnAHandWhoseListNamesNoInbox() public {
        bytes32[] memory names = new bytes32[](1);
        bytes32[] memory values = new bytes32[](1);
        (names[0], values[0]) = ("title", keccak256("a title"));
        uint256 id = _raiseWith(names, values);
        _thank(id);
        AHandSignals.Receipt memory receipt = _receipt(id, bob);

        vm.prank(bob);
        vm.expectRevert(AHandSignals.NoInbox.selector);
        signals.downAsker(id, bob, "", TEXT, 1, receipt);
        assertEq(signals.balanceOf(alice, 6), 0);
    }

    /// The y the receipt brings is the even y of the point whose x the list names: the odd y of
    /// the same point, a y that is on no such point, and one not under the field's size are
    /// refused, though the signature is the inbox key's. So is every y for a list whose inbox is
    /// the x of no point, or is not under the field's size.
    function test_downAsker_theInboxKeyIsAPointOfTheCurveWithAnEvenY() public {
        uint256 id = _raise();
        _thank(id);
        uint256[4] memory ys = [P - inboxY, inboxY + 2, P, type(uint256).max];
        uint256[2] memory xs = [uint256(0), type(uint256).max];

        for (uint256 index; index < ys.length; ++index) {
            AHandSignals.Receipt memory receipt = _receipt(id, bob);
            receipt.y = ys[index];
            vm.prank(bob);
            vm.expectRevert(AHandSignals.NotAnInboxKey.selector);
            signals.downAsker(id, bob, "", TEXT, 1, receipt);
        }
        for (uint256 index; index < xs.length; ++index) {
            (bytes32[] memory names, bytes32[] memory values) = _listWith(xs[index]);
            uint256 pointless = _raiseWith(names, values);
            _thank(pointless);
            AHandSignals.Receipt memory receipt = _receipt(pointless, bob);
            vm.prank(bob);
            vm.expectRevert(AHandSignals.NotAnInboxKey.selector);
            signals.downAsker(pointless, bob, "", TEXT, 1, receipt);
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
            bytes32 digest = _replyDigest(replyDomain, id, bob, REWARD);
            AHandSignals.Receipt memory asItIs = _receiptWith(id, REWARD, _sign(secret, digest));
            AHandSignals.Receipt memory negated = _receiptWith(id, REWARD, _sign(N - secret, digest));

            vm.startPrank(bob);
            vm.expectRevert(AHandSignals.NotReplied.selector);
            signals.downAsker(id, bob, "", TEXT, 1, odd ? asItIs : negated);
            signals.downAsker(id, bob, "", TEXT, 1, odd ? negated : asItIs);
            vm.stopPrank();
        }
        assertEq(signals.objected(alice), 2 * WHOLE);
    }

    /// Anyone refunds Hand `id` once its expiry has come: it is closed with no thank.
    function _refund(uint256 id) internal {
        vm.warp(expiry);
        core.refund(id);
    }

    /// An objection is made only on a closed Hand: one that is open, or was never raised, takes
    /// none. A Hand closed by a refund takes it as one closed by a thank does.
    function test_downAsker_onlyOnAClosedHand() public {
        uint256 id = _raise();

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.NotClosed.selector);
        signals.downAsker(id, bob, "", TEXT, 1, _receipt(id, bob));
        vm.expectRevert(AHandSignals.NotClosed.selector);
        signals.downAsker(id + 1, bob, "", TEXT, 1, _receipt(id + 1, bob));
        vm.stopPrank();

        _refund(id);
        vm.prank(bob);
        signals.downAsker(id, bob, "", TEXT, 1, _receipt(id, bob));
        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// The objection is made no later than 30 days after the Hand was closed: at the last second
    /// it is taken, one second later it is refused.
    function test_downAsker_noLaterThanThirtyDaysAfterTheClose() public {
        uint256 first = _raise();
        uint256 second = _raise();
        _thank(first);
        _thank(second);
        assertEq(signals.WORD_WINDOW(), 30 days);

        vm.warp(block.timestamp + 30 days);
        vm.prank(bob);
        signals.downAsker(first, bob, "", TEXT, 1, _receipt(first, bob));

        vm.warp(block.timestamp + 1);
        vm.prank(bob);
        vm.expectRevert(AHandSignals.WordTooLate.selector);
        signals.downAsker(second, bob, "", TEXT, 1, _receipt(second, bob));
    }

    /// On a refunded Hand the thirty days run from its expiry, not from the refund: a Hand
    /// refunded twenty-nine days after its expiry takes the objection for one more day, at the
    /// last second of it, and one second later it is refused, though the refund is two days old.
    function test_downAsker_theWindowOfARefundedHandRunsFromItsExpiry() public {
        uint256 first = _raise();
        uint256 second = _raise();
        vm.warp(expiry + 29 days);
        core.refund(first);
        core.refund(second);

        vm.warp(expiry + 30 days);
        vm.prank(bob);
        signals.downAsker(first, bob, "", TEXT, 1, _receipt(first, bob));

        vm.warp(expiry + 30 days + 1);
        vm.prank(bob);
        vm.expectRevert(AHandSignals.WordTooLate.selector);
        signals.downAsker(second, bob, "", TEXT, 1, _receipt(second, bob));
    }

    /// The giver the raiser thanked has no objection against the asking side, though the Hand's
    /// inbox key replied to it as to any helper: who was thanked is read from the signer of the
    /// thanked Give, not from its payee, so a helper the thanked Give does not name as its signer
    /// objects even when another's thanked Give paid it.
    function test_downAsker_notTheGiverThatWasThanked() public {
        uint256 id = _raise();
        _thank(id);
        _holdsAndApproves(usd, carol);
        uint256 paidToBob = _raise();
        Give memory give = Give(carol, bob, 10_000, bytes32(0), "carol's answer");
        bytes32 digest = digestOf(address(core), giveStructHash(core, paidToBob, give));
        vm.prank(alice);
        core.thank(
            paidToBob, _noShakes(), SignedGive(give, _sign(ROOT_PK, digest), _sign(carolKey, digest)), bytes32(0)
        );

        vm.startPrank(carol);
        vm.expectRevert(AHandSignals.SignerThanked.selector);
        signals.downAsker(id, carol, "", TEXT, 1, _receipt(id, carol));
        vm.expectRevert(AHandSignals.SignerThanked.selector);
        signals.downAsker(paidToBob, carol, "", TEXT, 1, _receipt(paidToBob, carol));
        vm.stopPrank();
        vm.prank(bob);
        signals.downAsker(paidToBob, bob, "", TEXT, 1, _receipt(paidToBob, bob));

        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// The digest a helper signs to object with `textHash` on Hand `id`, paying the donee under
    /// `doneeId`: the Hand's number, the text's hash and the donee's number, under what Signals
    /// says of its own domain (ERC-5267).
    function _wordDigest(uint256 id, bytes32 textHash, uint256 doneeId) internal view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(keccak256("Down(uint256 handId,bytes32 textHash,uint256 doneeId)"), id, textHash, doneeId)
        );
        return keccak256(abi.encodePacked("\x19\x01", _domainOf(signals), structHash));
    }

    /// The objection is the helper's own: another account that brings the helper's receipt with
    /// no signature of the objection, or with its own, is refused.
    function test_downAsker_onlyTheHelpersOwnObjection() public {
        uint256 id = _raise();
        _thank(id);
        (, uint256 erinKey) = makeAddrAndKey("erin");
        bytes memory erins = _sign(erinKey, _wordDigest(id, TEXT, 1));

        vm.startPrank(erin);
        vm.expectRevert(AHandSignals.NotOwnWord.selector);
        signals.downAsker(id, bob, "", TEXT, 1, _receipt(id, bob));
        vm.expectRevert(AHandSignals.NotOwnWord.selector);
        signals.downAsker(id, bob, erins, TEXT, 1, _receipt(id, bob));
        vm.stopPrank();
    }

    /// The helper signs the objection with its key; then anyone sends it and pays: the price goes
    /// from the sender, the helper pays nothing, the sender is the operator of the mint and `Down`
    /// names the helper.
    function test_downAsker_anyoneSendsAndPaysTheHelpersSignedObjection() public {
        uint256 id = _raise();
        _thank(id);
        bytes memory wordSig = _sign(bobKey, _wordDigest(id, TEXT, 1));
        uint256 bobBefore = usd.balanceOf(bob);
        uint256 erinBefore = usd.balanceOf(erin);
        assertEq(signals.DOWN_TYPEHASH(), keccak256("Down(uint256 handId,bytes32 textHash,uint256 doneeId)"));

        vm.recordLogs();
        vm.prank(erin);
        signals.downAsker(id, bob, wordSig, TEXT, 1, _receipt(id, bob));
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(signals.balanceOf(alice, 6), 1);
        assertEq(usd.balanceOf(bob), bobBefore);
        assertEq(usd.balanceOf(erin), erinBefore - REWARD / 100);
        assertEq(logs[logs.length - 2].topics[1], bytes32(uint256(uint160(erin))));
        assertEq(logs[logs.length - 1].topics[2], bytes32(uint256(uint160(bob))));
    }

    /// A helper that is a smart account signs the objection as it signs a Give: its code confirms
    /// the signature (ERC-1271).
    function test_downAsker_aSmartAccountSignsTheObjection() public {
        (address accountOwner, uint256 ownerKey) = makeAddrAndKey("account owner");
        KeyAccount account = new KeyAccount(accountOwner);
        uint256 id = _raise();
        _thank(id);
        bytes memory wordSig = _sign(ownerKey, _wordDigest(id, TEXT, 1));

        vm.prank(erin);
        signals.downAsker(id, address(account), wordSig, TEXT, 1, _receipt(id, address(account)));
        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// A signed objection counts for its own Hand, text and donee only, and for the helper that
    /// signed it: not for another text, not for another donee, not for a twin Hand, not for
    /// another helper the raiser replied to, not under another Signals' domain.
    function test_downAsker_aSignatureForThisObjectionOnly() public {
        uint256 id = _raise();
        uint256 twin = _raise();
        _thank(id);
        _thank(twin);
        bytes memory wordSig = _sign(bobKey, _wordDigest(id, TEXT, 1));
        address dan = makeAddr("dan");
        AHandSignals other = new AHandSignals(
            core,
            owner,
            IERC20(address(usd)),
            ISwapRouter02(makeAddr("swap router")),
            IPoolManager(makeAddr("pool manager")),
            IAHandSignalsMeta(makeAddr("metadata contract"))
        );
        vm.startPrank(owner);
        other.addDonee(donee);
        uint256 second = signals.addDonee(makeAddr("another donee"));
        vm.stopPrank();
        AHandSignals.Receipt memory underOther =
            _receiptWith(id, REWARD, _sign(inboxKey, _replyDigest(_domainOf(other), id, bob, REWARD)));

        vm.startPrank(erin);
        usd.approve(address(other), type(uint256).max);
        vm.expectRevert(AHandSignals.NotOwnWord.selector);
        signals.downAsker(id, bob, wordSig, keccak256("another text"), 1, _receipt(id, bob));
        vm.expectRevert(AHandSignals.NotOwnWord.selector);
        signals.downAsker(id, bob, wordSig, TEXT, second, _receipt(id, bob));
        vm.expectRevert(AHandSignals.NotOwnWord.selector);
        signals.downAsker(twin, bob, wordSig, TEXT, 1, _receipt(twin, bob));
        vm.expectRevert(AHandSignals.NotOwnWord.selector);
        signals.downAsker(id, dan, wordSig, TEXT, 1, _receipt(id, dan));
        vm.expectRevert(AHandSignals.NotOwnWord.selector);
        other.downAsker(id, bob, wordSig, TEXT, 1, underOther);

        signals.downAsker(id, bob, wordSig, TEXT, 1, _receipt(id, bob));
        vm.stopPrank();
    }

    /// One objection against the asking side for each Hand: a second helper the raiser replied to
    /// on the same Hand, and the first one again, are refused and pay nothing.
    function test_downAsker_onceForEachHand() public {
        uint256 id = _raise();
        _thank(id);
        address dan = makeAddr("dan");
        _holdsAndApproves(usd, dan);

        vm.prank(bob);
        signals.downAsker(id, bob, "", TEXT, 1, _receipt(id, bob));

        vm.prank(dan);
        vm.expectRevert(AHandSignals.AlreadySaid.selector);
        signals.downAsker(id, dan, "", TEXT, 1, _receipt(id, dan));
        vm.prank(bob);
        vm.expectRevert(AHandSignals.AlreadySaid.selector);
        signals.downAsker(id, bob, "", TEXT, 1, _receipt(id, bob));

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

        id = _raiseWith(names, values);
        give = _thank(id);
        vm.prank(dave);
        signals.mintThankByAuthor(id, give, names, values, "");
    }

    /// The objection marks the Hand's raiser, whoever is recorded as having asked through it: the
    /// `SIGNAL_DOWN` goes to the raiser, `Down` names it, and the account recorded gets none.
    function test_downAsker_marksTheRaiserWhoeverIsRecordedAsHavingAsked() public {
        (uint256 id,, address dave) = _askedByDave();

        vm.recordLogs();
        vm.prank(bob);
        signals.downAsker(id, bob, "", TEXT, 1, _receipt(id, bob));
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(signals.balanceOf(alice, 6), 1);
        assertEq(signals.balanceOf(dave, 6), 0);
        assertEq(logs[logs.length - 1].topics[3], bytes32(uint256(uint160(alice))));
    }

    /// The price goes only to a listed donee, as a donation does: number 0, a number nobody was
    /// listed under and a donee taken off the list are refused.
    function test_downAsker_onlyToAListedDonee() public {
        uint256 id = _raise();
        _thank(id);

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.downAsker(id, bob, "", TEXT, 0, _receipt(id, bob));
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.downAsker(id, bob, "", TEXT, 2, _receipt(id, bob));
        vm.stopPrank();

        vm.prank(owner);
        signals.removeDonee(1);
        vm.prank(bob);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.downAsker(id, bob, "", TEXT, 1, _receipt(id, bob));
    }

    /// The donee is not the account the objection is against, even when the owner listed it: the
    /// price of an objection never reaches the account it marks.
    function test_downAsker_theDoneeIsNotTheOneMarked() public {
        uint256 id = _raise();
        _thank(id);
        vm.prank(owner);
        uint256 alices = signals.addDonee(alice);

        vm.prank(bob);
        vm.expectRevert(AHandSignals.DoneeIsMarked.selector);
        signals.downAsker(id, bob, "", TEXT, alices, _receipt(id, bob));
    }

    /// The owner names `token` as the measure.
    function _setMeasure(address token) internal {
        vm.prank(owner);
        signals.setMeasure(IERC20(token));
    }

    /// The objection against an asking side is made only on a Hand whose token is the measure: a
    /// Hand in another token is refused, and so is a Hand in a token that was the measure when
    /// it was closed, once the owner has named another.
    function test_downAsker_onlyAHandInTheMeasure() public {
        MockUSD other = new MockUSD();
        uint256 inOther = _raiseIn(other, REWARD);
        _thank(inOther);
        uint256 inUsd = _raise();
        _thank(inUsd);

        vm.prank(bob);
        vm.expectRevert(AHandSignals.TokenNotMeasure.selector);
        signals.downAsker(inOther, bob, "", TEXT, 1, _receipt(inOther, bob));

        _setMeasure(address(other));
        _holdsAndApproves(other, bob);
        vm.prank(bob);
        vm.expectRevert(AHandSignals.TokenNotMeasure.selector);
        signals.downAsker(inUsd, bob, "", TEXT, 1, _receipt(inUsd, bob));
    }

    /// The price is counted in the measure's own smallest units, whatever its decimals, and the
    /// weight in millionths of a whole token: on a Hand of 100 tokens of an eighteen-decimal
    /// measure the price is 1e18 and the weight one whole token, 1e6.
    function test_downAsker_thePriceIsInTheMeasuresOwnUnits() public {
        MockDollar18 dollar = new MockDollar18();
        uint256 id = _raiseIn(dollar, 100e18);
        _thank(id);
        dollar.mint(bob, 5e18);
        vm.prank(bob);
        dollar.approve(address(signals), type(uint256).max);
        _setMeasure(address(dollar));

        vm.prank(bob);
        signals.downAsker(id, bob, "", TEXT, 1, _receipt(id, bob, 100e18));

        assertEq(dollar.balanceOf(donee), 1e18);
        assertEq(dollar.balanceOf(bob), 4e18);
        assertEq(signals.objected(alice), WHOLE);
    }

    /// A weight is never zero either: in an eighteen-decimal measure a price under a millionth of
    /// a whole token would weigh nothing, and is refused; a price of exactly a millionth weighs
    /// one unit of the sum.
    function test_downAsker_aPriceUnderAMillionthOfATokenIsRefused() public {
        MockDollar18 dollar = new MockDollar18();
        uint256 id = _raiseIn(dollar, 100e18);
        _thank(id);
        dollar.mint(bob, 5e18);
        vm.prank(bob);
        dollar.approve(address(signals), type(uint256).max);
        _setMeasure(address(dollar));

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.ZeroObjection.selector);
        signals.downAsker(id, bob, "", TEXT, 1, _receipt(id, bob, 1e14 - 1));
        signals.downAsker(id, bob, "", TEXT, 1, _receipt(id, bob, 1e14));
        vm.stopPrank();

        assertEq(dollar.balanceOf(donee), 1e12);
        assertEq(signals.objected(alice), 1);
    }

    /// The payment is measured on both sides, as a donation's is: when the measure takes a fee
    /// from the sender or from the receiver, there is no objection.
    function test_downAsker_refusesAnInexactTransfer() public {
        LateReceiverFeeToken receiverFee = new LateReceiverFeeToken();
        LateSenderFeeToken senderFee = new LateSenderFeeToken();
        uint256 first = _raiseIn(receiverFee, REWARD);
        _thank(first);
        uint256 second = _raiseIn(senderFee, REWARD);
        _thank(second);
        _holdsAndApproves(receiverFee, bob);
        _holdsAndApproves(senderFee, bob);
        receiverFee.setFeeOn(true);
        senderFee.setFeeOn(true);

        _setMeasure(address(receiverFee));
        vm.prank(bob);
        vm.expectRevert(AHandSignals.InexactTransfer.selector);
        signals.downAsker(first, bob, "", TEXT, 1, _receipt(first, bob));

        _setMeasure(address(senderFee));
        vm.prank(bob);
        vm.expectRevert(AHandSignals.InexactTransfer.selector);
        signals.downAsker(second, bob, "", TEXT, 1, _receipt(second, bob));

        assertEq(signals.balanceOf(alice, 6), 0);
    }

    /// An objection cannot be entered while one runs: a measure that calls back into Signals
    /// while it is moved, as a token with hooks can, is refused with `Reentered`, and the outer
    /// objection goes on.
    function test_downAsker_cannotBeEnteredWhileOneRuns() public {
        HookToken hooked = new HookToken();
        uint256 first = _raiseIn(hooked, REWARD);
        uint256 second = _raiseIn(hooked, REWARD);
        _thank(first);
        _thank(second);
        _holdsAndApproves(hooked, bob);
        _setMeasure(address(hooked));
        hooked.setReentry(
            address(signals),
            abi.encodeCall(signals.downAsker, (second, bob, "", TEXT, 1, _receipt(second, bob))),
            true,
            false,
            false
        );

        vm.prank(bob);
        signals.downAsker(first, bob, "", TEXT, 1, _receipt(first, bob));

        assertFalse(hooked.lastReentryOk());
        assertEq(hooked.lastReentryReturn(), abi.encodeWithSelector(AHandSignals.Reentered.selector));
        (bool firstSaid,) = signals.said(first);
        (bool secondSaid,) = signals.said(second);
        assertTrue(firstSaid);
        assertFalse(secondSaid);
    }

    /// The raiser of a thanked Hand in the measure objects once against the giver it thanked,
    /// whom the thank left the whole reward: the raiser pays 1 % of that to the donee and nothing
    /// to the giver, Signals keeps nothing and counts nothing toward anyone's `SIGNAL_UP`, and
    /// the Hand records that the objection against its giver was made. What was paid is the
    /// objection's weight, added to what is objected against the giver: here one whole token,
    /// and one `SIGNAL_DOWN`. Signals announces the mint as ERC-1155 does, then says `Down` with
    /// the weight.
    function test_downGiver_theRaiserObjectsOnceAgainstTheGiverItThanked() public {
        uint256 id = _raise();
        Give memory give = _thank(id);
        uint256 aliceBefore = usd.balanceOf(alice);
        uint256 carolBefore = usd.balanceOf(carol);

        vm.recordLogs();
        vm.prank(alice);
        signals.downGiver(id, give, TEXT, 1);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(signals.balanceOf(carol, 6), 1);
        assertEq(usd.balanceOf(alice), aliceBefore - REWARD / 100);
        assertEq(usd.balanceOf(donee), REWARD / 100);
        assertEq(usd.balanceOf(carol), carolBefore);
        assertEq(usd.balanceOf(address(signals)), 0);
        assertEq(signals.objected(carol), WHOLE);
        assertEq(signals.objected(alice), 0);
        assertEq(signals.counted(alice), 0);
        assertEq(signals.counted(carol), 0);
        (bool againstAsker, bool againstGiver) = signals.said(id);
        assertFalse(againstAsker);
        assertTrue(againstGiver);

        Vm.Log memory mint = logs[logs.length - 2];
        assertEq(mint.emitter, address(signals));
        assertEq(mint.topics[0], MINT);
        assertEq(mint.topics[1], bytes32(uint256(uint160(alice))));
        assertEq(mint.topics[2], bytes32(0));
        assertEq(mint.topics[3], bytes32(uint256(uint160(carol))));
        assertEq(mint.data, abi.encode(uint256(6), uint256(1)));

        Vm.Log memory down = logs[logs.length - 1];
        assertEq(down.emitter, address(signals));
        assertEq(down.topics.length, 4);
        assertEq(down.topics[0], keccak256("Down(uint256,address,address,bytes32,uint256)"));
        assertEq(down.topics[1], bytes32(id));
        assertEq(down.topics[2], bytes32(uint256(uint160(alice))));
        assertEq(down.topics[3], bytes32(uint256(uint160(carol))));
        assertEq(down.data, abi.encode(TEXT, WHOLE));
    }

    /// The objection against a giver takes only the Give the raiser thanked: a changed one, the
    /// Give of a helper passed over, and any Give for a Hand that is open or was refunded are
    /// refused.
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

    /// While nobody is recorded as having asked, only the Hand's raiser objects against its
    /// giver: the giver itself, a helper passed over and a passer-by are refused.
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

    /// Once an account is recorded as having asked through the Hand, the objection against the
    /// giver is its own to make: the raiser is refused, and `Down` names the one who asked.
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

    /// The objection against a giver is made only on a Hand whose token is the measure: a Hand
    /// in another token is refused, and so is a Hand in a token that was the measure when it was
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

    /// The price, and the weight, is 1 % of what the thank left the giver, not of the reward: on
    /// a Hand of 250 tokens along a Shake that keeps a fifth, the giver got 200 tokens and the
    /// objection costs 2, which weigh 2 whole tokens against the giver.
    function test_downGiver_costsOnePercentOfWhatTheThankLeftTheGiver() public {
        uint256 id = _raiseIn(usd, 250e6);
        uint256 carolBefore = usd.balanceOf(carol);
        Give memory give = _thankAlong(id, _claims(8_000));
        assertEq(usd.balanceOf(carol) - carolBefore, 200e6);
        uint256 aliceBefore = usd.balanceOf(alice);

        vm.prank(alice);
        signals.downGiver(id, give, TEXT, 1);

        assertEq(usd.balanceOf(alice), aliceBefore - 2e6);
        assertEq(usd.balanceOf(donee), 2e6);
        assertEq(signals.objected(carol), 2e6);
        assertEq(signals.balanceOf(carol, 6), 1);
    }

    /// There is an objection only against a giver that got one whole token of the measure for
    /// the thank: a reward one unit short of a whole token is refused, a reward of exactly one is
    /// taken, costs a hundredth of a token and shows as no `SIGNAL_DOWN` yet.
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

        assertEq(usd.balanceOf(donee), WHOLE / 100);
        assertEq(signals.objected(carol), WHOLE / 100);
        assertEq(signals.balanceOf(carol, 6), 0);
    }

    /// An objection against a giver is never zero either. With six decimals a giver that got a
    /// whole token always leaves a hundredth to pay; in a measure with no decimals 99 units are
    /// 99 whole tokens and their hundredth rounds down to nothing, so the objection is refused,
    /// and for 100 units it costs one.
    function test_downGiver_aHundredthThatRoundsToNothingIsRefused() public {
        WholeUnitToken units = new WholeUnitToken();
        uint256 short = _raiseIn(units, 99);
        Give memory shortGive = _thank(short);
        uint256 enough = _raiseIn(units, 100);
        Give memory enoughGive = _thank(enough);
        _holdsAndApproves(units, alice);
        _setMeasure(address(units));

        vm.startPrank(alice);
        vm.expectRevert(AHandSignals.ZeroObjection.selector);
        signals.downGiver(short, shortGive, TEXT, 1);
        signals.downGiver(enough, enoughGive, TEXT, 1);
        vm.stopPrank();

        assertEq(units.balanceOf(donee), 1);
        assertEq(signals.objected(carol), WHOLE);
    }

    /// What the giver got is what Core paid it, not the reward: along a Shake that keeps half,
    /// the giver of a reward of 1 999 998 units got 999 999 and there is no objection against
    /// it; of a reward of 1 999 999 units Core rounds the shaker's half down and the giver got
    /// the whole token, so the objection is taken.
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
    /// token, counted as 999 999: the objection is refused. With one unit more of reward it is
    /// taken.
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

    /// The objection against a giver is made no later than 30 days after the thank: at the last
    /// second it is taken, one second later it is refused.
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

    /// One objection against the giver for each Hand: a second one is refused and pays nothing.
    /// The objection against the asking side of the same Hand is another one: either is made
    /// whether or not the other was.
    function test_downGiver_onceForEachHandAndApartFromTheOtherSide() public {
        uint256 id = _raise();
        Give memory give = _thank(id);

        vm.prank(alice);
        signals.downGiver(id, give, TEXT, 1);
        uint256 aliceAfter = usd.balanceOf(alice);
        vm.prank(alice);
        vm.expectRevert(AHandSignals.AlreadySaid.selector);
        signals.downGiver(id, give, keccak256("another text"), 1);
        assertEq(usd.balanceOf(alice), aliceAfter);

        vm.prank(bob);
        signals.downAsker(id, bob, "", TEXT, 1, _receipt(id, bob));

        (bool againstAsker, bool againstGiver) = signals.said(id);
        assertTrue(againstAsker);
        assertTrue(againstGiver);
        assertEq(signals.balanceOf(carol, 6), 1);
        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// The price of an objection against a giver goes only to a listed donee that is not the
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

    /// The payment of an objection against a giver is measured on both sides too: when the
    /// measure takes a fee from the sender or from the receiver, there is no objection.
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

    /// No objection is entered while one runs: a measure that calls back into Signals while an
    /// objection against a giver pays is refused with `Reentered`, and the outer one goes on.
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

    /// A donation and an objection are kept apart. A donation by the asking side does not stop
    /// the objection against it and adds nothing to what is objected: on a Hand whose raiser gave
    /// a listed donee the whole reward again, a helper objects, and the objection adds nothing to
    /// what the raiser counted nor to its `SIGNAL_UP`.
    function test_downAsker_aDonationAndAnObjectionAreKeptApart() public {
        uint256 id = _raise();
        Give memory give = _thank(id);
        vm.prank(alice);
        signals.donate(id, give, 1, REWARD);

        uint256 countedBefore = signals.counted(alice);
        uint256 upsBefore = signals.balanceOf(alice, 5);
        assertEq(signals.objected(alice), 0);

        vm.prank(bob);
        signals.downAsker(id, bob, "", TEXT, 1, _receipt(id, bob));
        assertEq(signals.balanceOf(alice, 6), 1);
        assertEq(signals.counted(alice), countedBefore);
        assertEq(signals.balanceOf(alice, 5), upsBefore);
    }

    /// The one who pays for an objection is not its donee, even when the owner listed it: a
    /// payment from an account to itself is refused, for a helper's signed objection that a
    /// donee sends and for the objection of a raiser that is a donee.
    function test_objections_theOneWhoPaysIsNotTheDonee() public {
        uint256 id = _raise();
        Give memory give = _thank(id);
        vm.startPrank(owner);
        uint256 erins = signals.addDonee(erin);
        uint256 alices = signals.addDonee(alice);
        vm.stopPrank();
        bytes memory wordSig = _sign(bobKey, _wordDigest(id, TEXT, erins));

        vm.prank(erin);
        vm.expectRevert(AHandSignals.InexactTransfer.selector);
        signals.downAsker(id, bob, wordSig, TEXT, erins, _receipt(id, bob));
        vm.prank(alice);
        vm.expectRevert(AHandSignals.InexactTransfer.selector);
        signals.downGiver(id, give, TEXT, alices);
    }

    /// The objection against a giver marks the Give's signer; what the thank left is read for the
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
    /// waits in Core, and the objection against the giver is taken all the same.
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

    /// Signals takes nothing out of Core, but an objection can put tokens into it: if the owner
    /// lists Core itself as a donee, the objection's price lands in Core, pending for nobody and
    /// part of no Hand's reward. The Hand's reward stays as it was.
    function test_objections_aDoneeThatIsCoreKeepsThePriceInCore() public {
        uint256 id = _raise();
        _thank(id);
        vm.prank(owner);
        uint256 cores = signals.addDonee(address(core));
        uint256 coreBefore = usd.balanceOf(address(core));
        (,,,,,,, uint256 rewardBefore,,) = core.hands(id);

        vm.prank(bob);
        signals.downAsker(id, bob, "", TEXT, cores, _receipt(id, bob));
        assertEq(usd.balanceOf(address(core)), coreBefore + REWARD / 100);
        assertEq(core.pending(address(usd), address(core)), 0);
        (,,,,,,, uint256 rewardAfter,,) = core.hands(id);
        assertEq(rewardAfter, rewardBefore);
    }

    /// A raiser the owner listed as a donee is a donee like any other on a Hand it takes no part
    /// in: the price of an objection on erin's Hand goes to alice, and marks erin, not her.
    function test_objections_aRaiserThatIsADoneeIsPaidForAnObjectionOnAnothersHand() public {
        vm.prank(owner);
        uint256 alices = signals.addDonee(alice);
        (bytes32[] memory names, bytes32[] memory values) = _listWith(inboxX);
        vm.startPrank(erin);
        usd.approve(address(core), type(uint256).max);
        uint256 erins = core.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, 0, _dataHashOf(names, values));
        core.thank(erins, _noShakes(), _signedGive(erins, carolKey, "carol's answer"), bytes32(0));
        vm.stopPrank();
        _noted(erins, names, values);
        uint256 aliceBefore = usd.balanceOf(alice);

        vm.prank(bob);
        signals.downAsker(erins, bob, "", TEXT, alices, _receipt(erins, bob));

        assertEq(signals.balanceOf(alice, 6), 0);
        assertEq(signals.balanceOf(erin, 6), 1);
        assertEq(usd.balanceOf(alice), aliceBefore + REWARD / 100);
    }

    /// The donee is not the raiser, the account marked, whoever is recorded as having asked. The
    /// account recorded is not marked, and if the owner listed it, it is a donee like any other
    /// and gets the objection's price.
    function test_downAsker_theDoneeIsNotTheRaiserButMayBeTheOneRecordedAsHavingAsked() public {
        (uint256 id,, address dave) = _askedByDave();
        vm.startPrank(owner);
        uint256 daves = signals.addDonee(dave);
        uint256 alices = signals.addDonee(alice);
        vm.stopPrank();
        uint256 aliceBefore = usd.balanceOf(alice);

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.DoneeIsMarked.selector);
        signals.downAsker(id, bob, "", TEXT, alices, _receipt(id, bob));
        signals.downAsker(id, bob, "", TEXT, daves, _receipt(id, bob));
        vm.stopPrank();

        assertEq(signals.balanceOf(alice, 6), 1);
        assertEq(usd.balanceOf(alice), aliceBefore);
        assertEq(usd.balanceOf(dave), REWARD / 100);
    }

    /// The donee of an objection against a giver must not be the Give's signer, the account
    /// marked. The Give's payee is another matter: when it is another account and the owner
    /// listed it, the objection's price goes to it like to any donee.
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
        assertEq(usd.balanceOf(erin), erinBefore + REWARD / 100);
    }
}
