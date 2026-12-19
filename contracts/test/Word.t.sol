// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test, Vm} from "forge-std/Test.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {BasicToken} from "./mocks/BasicToken.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {HookToken} from "./mocks/HookToken.sol";
import {MockDollar18, WholeUnitToken} from "./mocks/MockDollar18.sol";
import {KeyAccount} from "./mocks/KeyAccount.sol";
import {LateReceiverFeeToken, LateSenderFeeToken} from "./mocks/FeeTokens.sol";
import {shakeStructHash, giveStructHash, digestOf} from "./Helpers.sol";

/// The Down against one side of a Hand that has ended, `SIGNAL_DOWN`: `downRaiser` for a
/// giver the Hand's reply key replied to, `downGiver` for the one who asked. Each Give here
/// ends an empty route, signed by the Hand's root key.
contract WordTest is Test {
    uint256 constant REWARD = 100e6;
    uint256 constant WHOLE = 1e6; // one whole token of the measure, the six-decimal mock USD
    uint16 constant GAS_K = 200; // payout gas, thousands
    uint256 constant ROOT_PK = 0xA0A0; // the link's root key
    uint256 constant NEXT_PK = 0xB0B0; // the key the first Shake passes the Hand to; each next Shake's is one more
    uint256 constant REPLY_PK = 0x1AB0C5; // the reply key of the Hands here
    bytes32 constant TEXT = keccak256("what the Down says");
    bytes32 constant MINT = keccak256("TransferSingle(address,address,address,uint256,uint256)"); // how ERC-1155 announces a mint
    bytes32 constant REPLY = keccak256("Reply(uint256 handId,address giver,uint256 reward,bytes32 dataHash)");
    bytes32 constant DOWN =
        keccak256("Down(uint256,address,address,uint8,uint256,uint256,uint256,bool,uint256,bytes32)");

    AHandCore core;
    AHandSignals signals;
    address owner; // the owner of Signals: it lists the donees
    MockUSD usd;
    address alice; // the raiser
    uint256 aliceKey;
    address bob; // a giver alice replies to and passes over
    uint256 bobKey;
    address carol; // the giver alice thanks
    uint256 carolKey;
    address erin; // takes no part in the Hand
    address donee; // listed under number 1
    uint40 expiry;
    bytes32 replyDomain; // Signals' EIP-712 domain, read once, so that a reply is made with no call
    mapping(uint256 id => bytes32[]) namesOf; // each Hand's list, noted at its raise
    mapping(uint256 id => bytes32[]) valuesOf;

    function setUp() public {
        (alice, aliceKey) = makeAddrAndKey("alice");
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

    /// An address as a Hand's list carries it: left-padded to 32 bytes.
    function _word(address account) internal pure returns (bytes32) {
        return bytes32(uint256(uint160(account)));
    }

    /// The outer list of a Hand described as a public one is, with the reply key `key`: its
    /// content, its inbox key, its reply key and its title, sorted by name.
    function _listWith(address key) internal pure returns (bytes32[] memory names, bytes32[] memory values) {
        names = new bytes32[](4);
        values = new bytes32[](4);
        (names[0], values[0]) = ("content", keccak256("the details"));
        (names[1], values[1]) = ("inbox.n1", keccak256("an x-only inbox key"));
        (names[2], values[2]) = ("reply.a1", _word(key));
        (names[3], values[3]) = ("title", keccak256("a title"));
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

    /// Alice raises a Hand in USD described as a public one, with the reply key kept here.
    function _raise() internal returns (uint256) {
        (bytes32[] memory names, bytes32[] memory values) = _listWith(vm.addr(REPLY_PK));
        return _raiseWith(names, values);
    }

    /// Alice raises a Hand in `token` with `reward`, described as a public one.
    function _raiseIn(BasicToken token, uint256 reward) internal returns (uint256 id) {
        token.mint(alice, reward);
        vm.startPrank(alice);
        token.approve(address(core), type(uint256).max);
        (bytes32[] memory names, bytes32[] memory values) = _listWith(vm.addr(REPLY_PK));
        id = core.raise(address(token), reward, expiry, vm.addr(ROOT_PK), GAS_K, 0, _dataHashOf(names, values));
        vm.stopPrank();
        _noted(id, names, values);
    }

    /// Notes the list of Hand `id`, just raised: a reply for the Hand is then made from the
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

    /// The digest a Hand's reply key signs to say its raiser replied to `giver` on Hand `id`
    /// while the Hand's reward was `reward`, its data hash being `dataHash`, under `domain`.
    function _replyDigest(
        bytes32 domain,
        uint256 id,
        address giver,
        uint256 reward,
        bytes32 dataHash
    ) internal pure returns (bytes32) {
        bytes32 structHash = keccak256(abi.encode(REPLY, id, giver, reward, dataHash));
        return keccak256(abi.encodePacked("\x19\x01", domain, structHash));
    }

    /// The data hash of Hand `id`, from its noted list.
    function _dataHash(uint256 id) internal view returns (bytes32) {
        return _dataHashOf(namesOf[id], valuesOf[id]);
    }

    /// The reply key's signature of the reply to `giver` on Hand `id` that names `reward`.
    function _replySig(uint256 id, address giver, uint256 reward) internal view returns (bytes memory) {
        return _sign(REPLY_PK, _replyDigest(replyDomain, id, giver, reward, _dataHash(id)));
    }

    /// A reply for Hand `id` made of the Hand's list as it was noted, `reward` and `sig`.
    function _replyWith(
        uint256 id,
        uint256 reward,
        bytes memory sig
    ) internal view returns (AHandSignals.Reply memory) {
        return AHandSignals.Reply(reward, sig, namesOf[id], valuesOf[id]);
    }

    /// The reply to `giver` on Hand `id` that names the reward `reward`: the
    /// Hand's list and the signature of the reply by the reply key kept here.
    function _reply(uint256 id, address giver, uint256 reward) internal view returns (AHandSignals.Reply memory) {
        return _replyWith(id, reward, _replySig(id, giver, reward));
    }

    /// The reply to `giver` on Hand `id` while its reward was the one every Hand
    /// here is raised with.
    function _reply(uint256 id, address giver) internal view returns (AHandSignals.Reply memory) {
        return _reply(id, giver, REWARD);
    }

    /// No reply: no reward, no signature and no list.
    function _none() internal pure returns (AHandSignals.Reply memory reply) {}

    /// No Shakes: the route every Give here ends.
    function _noShakes() internal pure returns (SignedShake[] memory) {
        return new SignedShake[](0);
    }

    /// The Give of the giver with `key` for Hand `id`, with both of its signatures: it claims the
    /// whole reward for the giver itself and commits to `answer`.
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

    /// Records alice as the one who asked through Hand `id`, thanked with `give`: `mintThank` is
    /// shown the Hand's list, which names no author. A Hand with data takes no Down against
    /// its giver until someone is recorded.
    function _recordRaiser(uint256 id, Give memory give) internal {
        signals.mintThank(id, give, namesOf[id], valuesOf[id]);
    }

    /// As `_thank`, and alice is recorded as the one who asked.
    function _thankAsked(uint256 id) internal returns (Give memory give) {
        give = _thank(id);
        _recordRaiser(id, give);
    }

    /// A giver the Hand's reply key replied to downs the raiser of the closed Hand,
    /// with that reply: the reward the reply names, the reply key's signature of
    /// `Reply(handId, giver, reward, dataHash)` under Signals' domain, and the Hand's whole list,
    /// which names that key as `reply.a1`. The giver calls itself and pays 1 % of the reward the
    /// reply names to the donee and nothing to the raiser; Signals keeps nothing and counts
    /// nothing toward anyone's `SIGNAL_UP`. What was paid is the Down's weight: it is added
    /// to what is downed the raiser, in millionths of a whole token, and the raiser's
    /// `SIGNAL_DOWN` are the whole part of the square root of the whole tokens of that sum: here
    /// one whole token, and one `SIGNAL_DOWN`.
    function test_downRaiser_aHelperTheRaiserRepliedToObjects() public {
        uint256 id = _raise();
        _thank(id);
        uint256 aliceBefore = usd.balanceOf(alice);
        uint256 bobBefore = usd.balanceOf(bob);

        vm.recordLogs();
        vm.prank(bob);
        signals.downRaiser(id, _reply(id, bob), false, false, 1, TEXT);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(signals.REPLY_TYPEHASH(), REPLY);
        assertEq(signals.SIGNAL_DOWN(), 6);
        assertEq(signals.balanceOf(alice, 6), 1);
        assertEq(usd.balanceOf(bob), bobBefore - REWARD / 100);
        assertEq(usd.balanceOf(alice), aliceBefore);
        assertEq(usd.balanceOf(donee), REWARD / 100);
        assertEq(usd.balanceOf(address(signals)), 0);
        assertEq(signals.downed(alice), WHOLE);
        assertEq(signals.downed(bob), 0);
        assertEq(signals.downed(carol), 0);
        assertEq(signals.counted(alice), 0);
        assertEq(signals.counted(bob), 0);
        assertEq(signals.balanceOf(alice, 5), 0);

        assertEq(logs.length, 3);
        Vm.Log memory mint = logs[0];
        assertEq(mint.emitter, address(signals));
        assertEq(mint.topics[0], MINT);
        assertEq(mint.topics[1], _word(bob));
        assertEq(mint.topics[2], bytes32(0));
        assertEq(mint.topics[3], _word(alice));
        assertEq(mint.data, abi.encode(uint256(6), uint256(1)));
        assertEq(logs[1].emitter, address(usd));

        Vm.Log memory down = logs[2];
        assertEq(down.emitter, address(signals));
        assertEq(down.topics.length, 4);
        assertEq(down.topics[0], DOWN);
        assertEq(down.topics[1], bytes32(id));
        assertEq(down.topics[2], _word(bob));
        assertEq(down.topics[3], _word(alice));
        assertEq(down.data, abi.encode(AHandSignals.Role.Raiser, REWARD / 100, WHOLE, REWARD, false, uint256(1), TEXT));
    }

    /// Alice raises a Hand of `reward` in USD and thanks carol's Give; bob puts a Down on it with
    /// the a reply that names that reward. Returns how many mints of a Signal the
    /// Down announced.
    function _bobObjectsOnAHandOf(uint256 reward) internal returns (uint256 mints) {
        uint256 id = _raiseIn(usd, reward);
        _thank(id);

        vm.recordLogs();
        vm.prank(bob);
        signals.downRaiser(id, _reply(id, bob, reward), false, false, 1, TEXT);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        for (uint256 index; index < logs.length; ++index) {
            if (logs[index].topics[0] == MINT) ++mints;
        }
    }

    /// A Down on a small Hand is dust: on a Hand of 10 tokens it weighs a tenth of a token,
    /// which is added to the sum and shows as no `SIGNAL_DOWN`, and no mint is announced. Ten
    /// such Downs on ten Hands add up to one whole token: the tenth announces the mint of
    /// one `SIGNAL_DOWN`.
    function test_downRaiser_dustAddsUpToASignal() public {
        for (uint256 count = 1; count < 10; ++count) {
            assertEq(_bobObjectsOnAHandOf(10e6), 0);
            assertEq(signals.downed(alice), count * WHOLE / 10);
            assertEq(signals.balanceOf(alice, 6), 0);
        }

        assertEq(_bobObjectsOnAHandOf(10e6), 1);
        assertEq(signals.downed(alice), WHOLE);
        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// The `SIGNAL_DOWN` of an account are the whole part of the square root of the whole tokens
    /// downed it, as its `SIGNAL_UP` are of those it counted: with one whole token it
    /// holds one, with three still one, with four two, and a mint is announced only when the
    /// number grows. A Down that weighs twelve more whole tokens brings the sum to sixteen
    /// and mints two at once.
    function test_downRaiser_theSignalsAreTheRootOfTheWholeTokensObjected() public {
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
        signals.downRaiser(id, _reply(id, bob, 12 * REWARD), false, false, 1, TEXT);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        uint256 mints;
        for (uint256 index; index < logs.length; ++index) {
            if (logs[index].topics[0] != MINT) continue;
            ++mints;
            assertEq(logs[index].data, abi.encode(uint256(6), uint256(2)));
        }
        assertEq(mints, 1);
        assertEq(signals.downed(alice), 16 * WHOLE);
        assertEq(signals.balanceOf(alice, 6), 4);
    }

    /// With no reply there is no Down: an empty reply is refused as one that does not
    /// show the Hand's list, and the Hand's list with no signature as one the reply key did not
    /// sign. Nobody pays, no Signal is minted and no event is said.
    function test_downRaiser_withoutAReplyThereIsNoObjection() public {
        uint256 id = _raise();
        _thank(id);
        uint256 bobBefore = usd.balanceOf(bob);

        vm.recordLogs();
        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.downRaiser(id, _none(), false, false, 1, TEXT);
        vm.expectRevert(AHandSignals.NotReplied.selector);
        signals.downRaiser(id, _replyWith(id, REWARD, ""), false, false, 1, TEXT);
        vm.stopPrank();

        assertEq(vm.getRecordedLogs().length, 0);
        assertEq(signals.balanceOf(alice, 6), 0);
        assertEq(usd.balanceOf(bob), bobBefore);
    }

    /// The reply carries the signature by the Hand's reply key of the reply to this very
    /// giver on this very Hand that names this very reward and the Hand's data hash, under this
    /// Signals' domain, or the Down is refused: the giver's own signature, the raiser's
    /// own key's, the reply key's of a reply to another giver, on a twin Hand, that names
    /// another reward, that names another data hash, under another domain, and bytes that are no
    /// signature all get `NotReplied`. So does a true signature in a reply that names another
    /// reward than the one signed, and one brought by another giver than the one replied to.
    function test_downRaiser_onlyTheReplyKeysSignatureOfThisReply() public {
        uint256 id = _raise();
        uint256 twin = _raise();
        _thank(id);
        _thank(twin);
        bytes32 data = _dataHash(id);
        bytes[8] memory sigs = [
            _sign(bobKey, _replyDigest(replyDomain, id, bob, REWARD, data)),
            _sign(aliceKey, _replyDigest(replyDomain, id, bob, REWARD, data)),
            _sign(REPLY_PK, _replyDigest(replyDomain, id, erin, REWARD, data)),
            _sign(REPLY_PK, _replyDigest(replyDomain, twin, bob, REWARD, data)),
            _sign(REPLY_PK, _replyDigest(replyDomain, id, bob, REWARD - 1, data)),
            _sign(REPLY_PK, _replyDigest(replyDomain, id, bob, REWARD, keccak256("another list"))),
            _sign(REPLY_PK, _replyDigest(keccak256("another domain"), id, bob, REWARD, data)),
            bytes("no signature")
        ];

        vm.recordLogs();
        vm.startPrank(bob);
        for (uint256 index; index < sigs.length; ++index) {
            AHandSignals.Reply memory reply = _replyWith(id, REWARD, sigs[index]);
            vm.expectRevert(AHandSignals.NotReplied.selector);
            signals.downRaiser(id, reply, false, false, 1, TEXT);
        }
        AHandSignals.Reply memory anotherReward = _replyWith(id, REWARD - 1, _replySig(id, bob, REWARD));
        vm.expectRevert(AHandSignals.NotReplied.selector);
        signals.downRaiser(id, anotherReward, false, false, 1, TEXT);
        vm.stopPrank();
        AHandSignals.Reply memory bobsReply = _reply(id, bob);
        vm.prank(erin);
        vm.expectRevert(AHandSignals.NotReplied.selector);
        signals.downRaiser(id, bobsReply, false, false, 1, TEXT);
        assertEq(vm.getRecordedLogs().length, 0);
        assertEq(signals.balanceOf(alice, 6), 0);

        vm.prank(bob);
        signals.downRaiser(id, bobsReply, false, false, 1, TEXT);
        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// The reward a reply names is not more than the Hand's reward in Core: a reward only grows,
    /// so no true reply named more than the Hand holds at its end. One unit more is refused,
    /// though the reply key signed it. A reply of zero passes the checks, as a Hand of zero
    /// could be replied to, and by its own reward takes nothing (`ZeroDown`). A reply that names
    /// a quarter of the reward is taken, at the smaller price: a quarter of 1 %.
    function test_downRaiser_theReplyNamesARewardTheHandHeld() public {
        uint256 id = _raise();
        _thank(id);
        uint256 bobBefore = usd.balanceOf(bob);

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.ImpossibleReward.selector);
        signals.downRaiser(id, _reply(id, bob, REWARD + 1), false, false, 1, TEXT);
        vm.expectRevert(AHandSignals.ZeroDown.selector);
        signals.downRaiser(id, _reply(id, bob, 0), false, false, 1, TEXT);
        signals.downRaiser(id, _reply(id, bob, REWARD / 4), false, false, 1, TEXT);
        vm.stopPrank();

        assertEq(usd.balanceOf(bob), bobBefore - REWARD / 400);
        assertEq(signals.downed(alice), REWARD / 400);
    }

    /// The price is 1 % of the reward the reply names, in the measure's smallest units, rounded
    /// down, whatever the Hand's reward is: a reply that names half of it costs half as much,
    /// and one that names 12.345678 tokens costs 0.123456.
    function test_downRaiser_costsOnePercentOfTheRewardTheReplyNames() public {
        uint256 half = _raise();
        uint256 odd = _raise();
        _thank(half);
        _thank(odd);
        uint256 bobBefore = usd.balanceOf(bob);

        vm.startPrank(bob);
        signals.downRaiser(half, _reply(half, bob, REWARD / 2), false, false, 1, TEXT);
        assertEq(usd.balanceOf(donee), REWARD / 200);
        signals.downRaiser(odd, _reply(odd, bob, 12_345_678), false, false, 1, TEXT);
        vm.stopPrank();

        assertEq(usd.balanceOf(donee), REWARD / 200 + 123_456);
        assertEq(usd.balanceOf(bob), bobBefore - REWARD / 200 - 123_456);
        assertEq(signals.downed(alice), REWARD / 200 + 123_456);
    }

    /// A Down is never zero: a reply that names 99 units of the measure has a hundredth
    /// that rounds down to nothing and is refused; one that names 100 units costs one unit.
    function test_downRaiser_aHundredthThatRoundsToNothingIsRefused() public {
        uint256 id = _raise();
        _thank(id);

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.ZeroDown.selector);
        signals.downRaiser(id, _reply(id, bob, 99), false, false, 1, TEXT);
        signals.downRaiser(id, _reply(id, bob, 100), false, false, 1, TEXT);
        vm.stopPrank();

        assertEq(usd.balanceOf(donee), 1);
    }

    /// The price follows the reply, the room follows the Hand. Bob's reply came while the
    /// reward was 100 tokens; the raiser then funds the Hand up to 200 and thanks. Bob still pays
    /// 1 % of 100, one token; the room against the raiser is 1 % of 200, so dan, replied to after
    /// the funding, takes one more token, which the Hand's first reward had no room for.
    function test_downRaiser_fundingAfterAReplyKeepsItsPriceAndRaisesTheRoom() public {
        uint256 id = _raise();
        address dan = makeAddr("dan");
        _holdsAndApproves(usd, dan);
        AHandSignals.Reply memory bobs = _reply(id, bob);
        vm.prank(alice);
        core.fund(id, REWARD);
        AHandSignals.Reply memory dans = _reply(id, dan, 2 * REWARD);
        _thank(id);

        vm.prank(bob);
        signals.downRaiser(id, bobs, false, false, 1, TEXT);
        assertEq(usd.balanceOf(donee), REWARD / 100);
        vm.prank(dan);
        signals.downRaiser(id, dans, false, false, 1, TEXT);

        assertEq(usd.balanceOf(donee), 2 * REWARD / 100);
        assertEq(signals.downed(alice), 2 * WHOLE);
        (uint128 againstRaiser,) = signals.downs(id);
        assertEq(againstRaiser, 2 * REWARD / 100);
    }

    /// The raiser raises a Hand of one dollar, replies to bob while the reward stands at one
    /// dollar, funds it up to ten thousand and thanks carol. By the reply's reward bob's Down
    /// would weigh one cent; he chooses the Hand's whole reward and it weighs a hundred dollars,
    /// the whole room, paid by him to the donee. The reply cannot be used twice.
    function test_downRaiser_byWholeTheRaiserRaisesLowRepliesAndFundsLater() public {
        uint256 id = _raiseIn(usd, WHOLE);
        AHandSignals.Reply memory bobs = _reply(id, bob, WHOLE);
        vm.prank(alice);
        core.fund(id, 9_999 * WHOLE);
        _thank(id);
        uint256 bobBefore = usd.balanceOf(bob);

        vm.expectEmit(address(signals));
        emit AHandSignals.Down(
            id, bob, alice, AHandSignals.Role.Raiser, 100 * WHOLE, 100 * WHOLE, 10_000 * WHOLE, false, 1, TEXT
        );
        vm.prank(bob);
        signals.downRaiser(id, bobs, true, false, 1, TEXT);

        assertEq(bobBefore - usd.balanceOf(bob), 100 * WHOLE);
        assertEq(usd.balanceOf(donee), 100 * WHOLE);
        assertEq(signals.downed(alice), 100 * WHOLE);
        assertEq(signals.balanceOf(alice, 6), 10);
        (uint128 againstRaiser,) = signals.downs(id);
        assertEq(againstRaiser, 100 * WHOLE);
        vm.prank(bob);
        vm.expectRevert(AHandSignals.AlreadyDowned.selector);
        signals.downRaiser(id, bobs, true, false, 1, TEXT);
    }

    /// Funding raises no price the giver did not choose: on the same Hand, by the reply's
    /// reward, bob pays one cent, not the hundred dollars the funded reward would ask.
    function test_downRaiser_fundingRaisesNoPriceTheGiverDidNotChoose() public {
        uint256 id = _raiseIn(usd, WHOLE);
        AHandSignals.Reply memory bobs = _reply(id, bob, WHOLE);
        vm.prank(alice);
        core.fund(id, 9_999 * WHOLE);
        _thank(id);
        uint256 bobBefore = usd.balanceOf(bob);

        vm.expectEmit(address(signals));
        emit AHandSignals.Down(
            id, bob, alice, AHandSignals.Role.Raiser, WHOLE / 100, WHOLE / 100, WHOLE, false, 1, TEXT
        );
        vm.prank(bob);
        signals.downRaiser(id, bobs, false, false, 1, TEXT);

        assertEq(bobBefore - usd.balanceOf(bob), WHOLE / 100);
        (uint128 againstRaiser,) = signals.downs(id);
        assertEq(againstRaiser, WHOLE / 100);
    }

    /// A Hand raised with no reward, replied to at zero, funded to a hundred dollars: by its own
    /// reward the reply takes nothing, by the whole reward it takes one dollar. A reply whose
    /// reward is too small to weigh anything goes the same way.
    function test_downRaiser_byWholeAReplyOfZeroOrDustTakesTheHandsPrice() public {
        uint256 id = _raiseIn(usd, 0);
        address dan = makeAddr("dan");
        _holdsAndApproves(usd, dan);
        AHandSignals.Reply memory bobs = _reply(id, bob, 0);
        vm.prank(alice);
        core.fund(id, 50 * WHOLE);
        AHandSignals.Reply memory dans = _reply(id, dan, 99);
        vm.prank(alice);
        core.fund(id, 50 * WHOLE);
        _thank(id);

        vm.prank(dan);
        vm.expectRevert(AHandSignals.ZeroDown.selector);
        signals.downRaiser(id, dans, false, false, 1, TEXT);
        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.ZeroDown.selector);
        signals.downRaiser(id, bobs, false, false, 1, TEXT);
        signals.downRaiser(id, bobs, true, false, 1, TEXT);
        vm.stopPrank();
        vm.prank(dan); // bob took the whole room
        vm.expectRevert(AHandSignals.NoRoom.selector);
        signals.downRaiser(id, dans, true, false, 1, TEXT);

        assertEq(usd.balanceOf(donee), WHOLE);
        assertEq(signals.downed(alice), WHOLE);
    }

    /// By the whole reward a Down still needs a reply that passes every check and room. A
    /// reply to bob is not erin's; a reply that names more than the Hand held is refused; a
    /// puppet replied to at a hundred units takes the whole room only by paying all of it, on
    /// the raiser; the giver after it finds no room.
    function test_downRaiser_byWholeStillNeedsAReplyAndRoom() public {
        uint256 id = _raiseIn(usd, WHOLE);
        address puppet = makeAddr("puppet");
        _holdsAndApproves(usd, puppet);
        AHandSignals.Reply memory bobs = _reply(id, bob, WHOLE);
        AHandSignals.Reply memory puppets = _reply(id, puppet, 100);
        vm.prank(alice);
        core.fund(id, 9_999 * WHOLE);
        _thank(id);

        vm.prank(erin);
        vm.expectRevert(AHandSignals.NotReplied.selector);
        signals.downRaiser(id, bobs, true, false, 1, TEXT);
        vm.prank(bob);
        vm.expectRevert(AHandSignals.ImpossibleReward.selector);
        signals.downRaiser(id, _reply(id, bob, 10_000 * WHOLE + 1), true, false, 1, TEXT);

        uint256 puppetBefore = usd.balanceOf(puppet);
        vm.prank(puppet);
        signals.downRaiser(id, puppets, true, false, 1, TEXT);
        assertEq(puppetBefore - usd.balanceOf(puppet), 100 * WHOLE);
        assertEq(signals.downed(alice), 100 * WHOLE);
        vm.prank(bob);
        vm.expectRevert(AHandSignals.NoRoom.selector);
        signals.downRaiser(id, bobs, true, false, 1, TEXT);
    }

    /// Whatever the reply names, whatever is funded after it and whichever reward the giver
    /// chooses, the Down takes 1 % of that reward, never more than 1 % of the Hand's reward in
    /// Core, and what it takes is what the giver pays and what the raiser is downed by.
    function testFuzz_downRaiser_oneOfTwoRewards(uint256 raised, uint256 replied, uint256 funded, bool byWhole) public {
        raised = bound(raised, 0, 1e15);
        replied = bound(replied, 0, raised);
        funded = bound(funded, 0, 1e15);
        usd.mint(alice, raised + funded);
        usd.mint(bob, 1e15);
        uint256 id = _raiseIn(usd, raised);
        AHandSignals.Reply memory bobs = _reply(id, bob, replied);
        if (funded != 0) {
            vm.prank(alice);
            core.fund(id, funded);
        }
        _thank(id);
        uint256 price = (byWhole ? raised + funded : replied) / 100;
        uint256 bobBefore = usd.balanceOf(bob);

        vm.prank(bob);
        // a Hand whose 1 % is nothing leaves no room; else a price of nothing is no Down
        if ((raised + funded) / 100 == 0) vm.expectRevert(AHandSignals.NoRoom.selector);
        else if (price == 0) vm.expectRevert(AHandSignals.ZeroDown.selector);
        signals.downRaiser(id, bobs, byWhole, false, 1, TEXT);

        assertEq(bobBefore - usd.balanceOf(bob), price);
        assertEq(signals.downed(alice), price);
        (uint128 againstRaiser,) = signals.downs(id);
        assertEq(againstRaiser, price);
        assertLe(againstRaiser, (raised + funded) / 100);
    }

    /// All the Downs against a Hand's raiser together weigh at most 1 % of the Hand's
    /// reward in Core. Bob's reply names half the reward: he takes half the room. Dan's names
    /// the whole reward, whose 1 % is more than is left: he takes the rest and pays only that.
    /// Erin, replied to as well, finds no room and is refused.
    function test_downRaiser_threeHelpersShareTheRoom() public {
        uint256 id = _raise();
        _thank(id);
        address dan = makeAddr("dan");
        _holdsAndApproves(usd, dan);
        uint256 danBefore = usd.balanceOf(dan);
        uint256 erinBefore = usd.balanceOf(erin);

        vm.prank(bob);
        signals.downRaiser(id, _reply(id, bob, REWARD / 2), false, false, 1, TEXT);
        (uint128 againstRaiser,) = signals.downs(id);
        assertEq(againstRaiser, REWARD / 200);
        vm.prank(dan);
        signals.downRaiser(id, _reply(id, dan), false, false, 1, TEXT);
        (againstRaiser,) = signals.downs(id);
        assertEq(againstRaiser, REWARD / 100);
        assertEq(usd.balanceOf(dan), danBefore - REWARD / 200);
        vm.prank(erin);
        vm.expectRevert(AHandSignals.NoRoom.selector);
        signals.downRaiser(id, _reply(id, erin), false, false, 1, TEXT);

        assertEq(usd.balanceOf(erin), erinBefore);
        assertEq(usd.balanceOf(donee), REWARD / 100);
        assertEq(signals.downed(alice), WHOLE);
    }

    /// A puppet cannot take the room: a raiser that signs its own puppet a reply for 100 units
    /// lets it take one unit of the room, and bob, the giver it passed over, takes all the rest.
    function test_downRaiser_aPuppetWithATinyReplyTakesATinyPart() public {
        uint256 id = _raise();
        _thank(id);
        address puppet = makeAddr("puppet");
        _holdsAndApproves(usd, puppet);

        vm.prank(puppet);
        signals.downRaiser(id, _reply(id, puppet, 100), false, false, 1, TEXT);
        vm.prank(bob);
        signals.downRaiser(id, _reply(id, bob), false, false, 1, TEXT);

        assertEq(usd.balanceOf(donee), REWARD / 100);
        assertEq(signals.downed(alice), WHOLE);
        assertEq(usd.balanceOf(bob), 1_000e6 - (REWARD / 100 - 1));
    }

    /// A Hand whose reward is under 100 units has no room against its raiser: 1 % of it rounds
    /// down to nothing.
    function test_downRaiser_noRoomOnAHandOfUnderAHundredUnits() public {
        uint256 id = _raiseIn(usd, 99);
        _thank(id);

        vm.prank(bob);
        vm.expectRevert(AHandSignals.NoRoom.selector);
        signals.downRaiser(id, _reply(id, bob, 99), false, false, 1, TEXT);
    }

    /// The reply shows the Hand's whole list, sorted by name, as the Hand's data hash stands
    /// for it: a list with a value changed, with a statement left out, or with two names out of
    /// order is refused, and so is any list for a Hand raised with no data.
    function test_downRaiser_theReplyShowsTheHandsWholeList() public {
        uint256 id = _raise();
        _thank(id);
        vm.prank(alice);
        uint256 bare = core.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, 0, bytes32(0));
        _thank(bare);
        AHandSignals.Reply memory changed = _reply(id, bob);
        changed.values[3] = keccak256("another title");
        AHandSignals.Reply memory short = _reply(id, bob);
        (short.names, short.values) = (new bytes32[](1), new bytes32[](1));
        (short.names[0], short.values[0]) = ("reply.a1", _word(vm.addr(REPLY_PK)));
        AHandSignals.Reply memory unsorted = _reply(id, bob);
        (unsorted.names[0], unsorted.names[1]) = (unsorted.names[1], unsorted.names[0]);
        (unsorted.values[0], unsorted.values[1]) = (unsorted.values[1], unsorted.values[0]);
        AHandSignals.Reply memory forBare = _reply(id, bob);

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.downRaiser(id, changed, false, false, 1, TEXT);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.downRaiser(id, short, false, false, 1, TEXT);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.downRaiser(id, unsorted, false, false, 1, TEXT);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.downRaiser(bare, forBare, false, false, 1, TEXT);
        vm.stopPrank();
    }

    /// A list sorted by hand is refused all the same when its names are not strictly in order: a
    /// raiser cannot raise a Hand whose list names the reply key twice and have either read.
    function test_downRaiser_aListThatNamesTheReplyKeyTwiceIsRefused() public {
        bytes32[] memory names = new bytes32[](2);
        bytes32[] memory values = new bytes32[](2);
        (names[0], values[0]) = ("reply.a1", _word(makeAddr("another key")));
        (names[1], values[1]) = ("reply.a1", _word(vm.addr(REPLY_PK)));
        uint256 id = _raiseWith(names, values);
        _thank(id);
        AHandSignals.Reply memory reply = _reply(id, bob);

        vm.prank(bob);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.downRaiser(id, reply, false, false, 1, TEXT);
    }

    /// A Hand described as a dark one is has one list too, with a salt in it: its reply shows
    /// that list, salt and all.
    function test_downRaiser_aDarkHandShowsItsOneListWithTheSalt() public {
        bytes32[] memory names = new bytes32[](5);
        bytes32[] memory values = new bytes32[](5);
        (names[0], values[0]) = ("content", keccak256("the details"));
        (names[1], values[1]) = ("inbox.n1", keccak256("an x-only inbox key"));
        (names[2], values[2]) = ("reply.a1", _word(vm.addr(REPLY_PK)));
        (names[3], values[3]) = ("salt", keccak256("thirty-two random bytes"));
        (names[4], values[4]) = ("title", keccak256("a title"));
        uint256 id = _raiseWith(names, values);
        _thank(id);

        vm.prank(bob);
        signals.downRaiser(id, _reply(id, bob), false, false, 1, TEXT);
        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// A Hand whose list names no reply key takes no Down against its raiser: one with
    /// an inbox key alone, whose secret signs the reply, is refused with `NoReplyKey`, and so is
    /// a value under `reply.a1` that is no address, with bits above its lowest 20 bytes.
    function test_downRaiser_noObjectionOnAHandWhoseListNamesNoReplyKey() public {
        bytes32[] memory names = new bytes32[](2);
        bytes32[] memory values = new bytes32[](2);
        (names[0], values[0]) = ("inbox.n1", _word(vm.addr(REPLY_PK)));
        (names[1], values[1]) = ("title", keccak256("a title"));
        uint256 keyless = _raiseWith(names, values);
        _thank(keyless);
        (names[0], values[0]) = ("reply.a1", bytes32(uint256(1) << 160 | uint160(vm.addr(REPLY_PK))));
        uint256 notAnAddress = _raiseWith(names, values);
        _thank(notAnAddress);
        AHandSignals.Reply memory forKeyless = _reply(keyless, bob);
        AHandSignals.Reply memory forNotAnAddress = _reply(notAnAddress, bob);

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.NoReplyKey.selector);
        signals.downRaiser(keyless, forKeyless, false, false, 1, TEXT);
        vm.expectRevert(AHandSignals.NoReplyKey.selector);
        signals.downRaiser(notAnAddress, forNotAnAddress, false, false, 1, TEXT);
        vm.stopPrank();
        assertEq(signals.balanceOf(alice, 6), 0);
    }

    /// The reply key is read from the Hand's outer list only, the one its data hash stands
    /// for. A Hand described as an unlisted one is whose reply key stands only in the hidden
    /// list under `private` takes no Down, though the reply key signed the reply; the
    /// same Hand with the key in its outer list takes it.
    function test_downRaiser_theReplyKeyIsReadFromTheOuterListOnly() public {
        bytes32[] memory hiddenNames = new bytes32[](3);
        bytes32[] memory hiddenValues = new bytes32[](3);
        (hiddenNames[0], hiddenValues[0]) = ("content", keccak256("the details"));
        (hiddenNames[1], hiddenValues[1]) = ("reply.a1", _word(vm.addr(REPLY_PK)));
        (hiddenNames[2], hiddenValues[2]) = ("salt", keccak256("thirty-two random bytes"));
        bytes32[] memory names = new bytes32[](2);
        bytes32[] memory values = new bytes32[](2);
        (names[0], values[0]) = ("private", _dataHashOf(hiddenNames, hiddenValues));
        (names[1], values[1]) = ("title", keccak256("a title"));
        uint256 hidden = _raiseWith(names, values);
        _thank(hidden);
        names = new bytes32[](3);
        values = new bytes32[](3);
        (names[0], values[0]) = ("private", _dataHashOf(hiddenNames, hiddenValues));
        (names[1], values[1]) = ("reply.a1", _word(vm.addr(REPLY_PK)));
        (names[2], values[2]) = ("title", keccak256("a title"));
        uint256 outer = _raiseWith(names, values);
        _thank(outer);
        AHandSignals.Reply memory forHidden = _reply(hidden, bob);
        AHandSignals.Reply memory forOuter = _reply(outer, bob);

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.NoReplyKey.selector);
        signals.downRaiser(hidden, forHidden, false, false, 1, TEXT);
        signals.downRaiser(outer, forOuter, false, false, 1, TEXT);
        vm.stopPrank();
        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// Whether `reply` for Hand `id` passes `checkReply` for `giver`.
    function _passes(uint256 id, address giver, AHandSignals.Reply memory reply) internal view returns (bool) {
        return _refusal(id, giver, reply) == bytes4(0);
    }

    /// What `checkReply` says of `reply` for Hand `id` and `giver`: zero, or why not.
    function _refusal(uint256 id, address giver, AHandSignals.Reply memory reply) internal view returns (bytes4) {
        return signals.checkReply(id, giver, reply.reward, reply.sig, reply.names, reply.values);
    }

    /// `checkReply` says, with no transaction, whether a reply would pass, and if not why: the
    /// list, the reply key, the signature, the reward and the giver, as `downRaiser` checks them. It
    /// does not look at the window: it answers on an open Hand, where the giver's application
    /// asks it before it tells the substance, and long after the window has passed. The zero
    /// address is no giver, which shows on a thanked Hand, where the signer read from Core is
    /// not zero.
    function test_checkReply_saysWhetherAReplyPasses() public {
        uint256 id = _raise();
        AHandSignals.Reply memory bobs = _reply(id, bob);
        AHandSignals.Reply memory forged =
            _replyWith(id, REWARD, _sign(bobKey, _replyDigest(replyDomain, id, bob, REWARD, _dataHash(id))));
        AHandSignals.Reply memory changed = _reply(id, bob);
        changed.values[3] = keccak256("another title");

        assertTrue(_passes(id, bob, bobs));
        assertEq(_refusal(id, erin, bobs), AHandSignals.NotReplied.selector);
        assertEq(_refusal(id, bob, forged), AHandSignals.NotReplied.selector);
        assertEq(_refusal(id, bob, changed), AHandSignals.NotTheData.selector);
        assertEq(_refusal(id, bob, _reply(id, bob, REWARD + 1)), AHandSignals.ImpossibleReward.selector);
        assertTrue(_passes(id, bob, _reply(id, bob, 0)));
        assertEq(_refusal(id, alice, _reply(id, alice)), AHandSignals.CannotDownRaiser.selector);
        assertFalse(_passes(id + 1, bob, bobs));

        _thank(id);
        assertFalse(_passes(id, carol, _reply(id, carol)));
        assertFalse(_passes(id, address(0), _reply(id, address(0))));
        vm.warp(block.timestamp + 365 days);
        assertTrue(_passes(id, bob, bobs));
    }

    /// Anyone refunds Hand `id` once its expiry has come: it is closed with no thank.
    function _refund(uint256 id) internal {
        vm.warp(expiry);
        core.refund(id);
    }

    /// A Down is made only on a Hand that has ended: one that is open before its expiry,
    /// or was never raised, takes none. A Hand closed by a refund takes it as one closed by a
    /// thank does.
    function test_downRaiser_onlyOnAHandThatHasEnded() public {
        uint256 id = _raise();
        AHandSignals.Reply memory reply = _reply(id, bob);

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.NotEnded.selector);
        signals.downRaiser(id, reply, false, false, 1, TEXT);
        vm.expectRevert(AHandSignals.NotEnded.selector);
        signals.downRaiser(id + 1, reply, false, false, 1, TEXT);
        vm.stopPrank();

        _refund(id);
        vm.prank(bob);
        signals.downRaiser(id, reply, false, false, 1, TEXT);
        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// A Hand that nobody thanked ends at its expiry, refunded or not: the Down waits for
    /// no refund. One second before the expiry it is refused, at the expiry it is taken on a
    /// Hand nobody refunded, at the expiry's thirtieth day it is still taken, and one second
    /// later it is refused.
    function test_downRaiser_anExpiredHandNobodyRefundedEndsAtItsExpiry() public {
        uint256 first = _raise();
        uint256 second = _raise();
        uint256 third = _raise();

        vm.warp(expiry - 1);
        vm.prank(bob);
        vm.expectRevert(AHandSignals.NotEnded.selector);
        signals.downRaiser(first, _reply(first, bob), false, false, 1, TEXT);

        vm.warp(expiry);
        vm.prank(bob);
        signals.downRaiser(first, _reply(first, bob), false, false, 1, TEXT);

        vm.warp(expiry + 30 days);
        vm.prank(bob);
        signals.downRaiser(second, _reply(second, bob), false, false, 1, TEXT);

        vm.warp(expiry + 30 days + 1);
        vm.prank(bob);
        vm.expectRevert(AHandSignals.DownTooLate.selector);
        signals.downRaiser(third, _reply(third, bob), false, false, 1, TEXT);

        (,,, uint40 closedAt,,,,,,) = core.hands(first);
        assertEq(closedAt, 0);
        assertEq(signals.downed(alice), 2 * WHOLE);
    }

    /// The Down is made no later than 30 days after the thank: at the last second it is
    /// taken, one second later it is refused.
    function test_downRaiser_noLaterThanThirtyDaysAfterTheThank() public {
        uint256 first = _raise();
        uint256 second = _raise();
        _thank(first);
        _thank(second);
        assertEq(signals.DOWN_WINDOW(), 30 days);

        vm.warp(block.timestamp + 30 days);
        vm.prank(bob);
        signals.downRaiser(first, _reply(first, bob), false, false, 1, TEXT);

        vm.warp(block.timestamp + 1);
        vm.prank(bob);
        vm.expectRevert(AHandSignals.DownTooLate.selector);
        signals.downRaiser(second, _reply(second, bob), false, false, 1, TEXT);
    }

    /// On a refunded Hand the thirty days run from its expiry, not from the refund: a Hand
    /// refunded twenty-nine days after its expiry takes the Down for one more day, at the
    /// last second of it, and one second later it is refused, though the refund is two days old.
    function test_downRaiser_theWindowOfARefundedHandRunsFromItsExpiry() public {
        uint256 first = _raise();
        uint256 second = _raise();
        vm.warp(expiry + 29 days);
        core.refund(first);
        core.refund(second);

        vm.warp(expiry + 30 days);
        vm.prank(bob);
        signals.downRaiser(first, _reply(first, bob), false, false, 1, TEXT);

        vm.warp(expiry + 30 days + 1);
        vm.prank(bob);
        vm.expectRevert(AHandSignals.DownTooLate.selector);
        signals.downRaiser(second, _reply(second, bob), false, false, 1, TEXT);
    }

    /// The giver the raiser thanked has no Down against the raiser, though the reply key
    /// replied to it as to any giver: who was thanked is read from the signer of the thanked
    /// Give, not from its payee, so a giver the thanked Give does not name as its signer puts a Down
    /// even when another's thanked Give paid it.
    function test_downRaiser_notTheGiverThatWasThanked() public {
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
        vm.expectRevert(AHandSignals.CannotDownRaiser.selector);
        signals.downRaiser(id, _reply(id, carol), false, false, 1, TEXT);
        vm.expectRevert(AHandSignals.CannotDownRaiser.selector);
        signals.downRaiser(paidToBob, _reply(paidToBob, carol), false, false, 1, TEXT);
        vm.stopPrank();
        vm.prank(bob);
        signals.downRaiser(paidToBob, _reply(paidToBob, bob), false, false, 1, TEXT);

        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// The raiser has no Down against itself, though its reply key signed a reply to it.
    function test_downRaiser_notTheRaiser() public {
        uint256 id = _raise();
        _thank(id);

        vm.prank(alice);
        vm.expectRevert(AHandSignals.CannotDownRaiser.selector);
        signals.downRaiser(id, _reply(id, alice), false, false, 1, TEXT);
    }

    /// Each giver downs a Hand's raiser once: bob's reply names a tenth of the
    /// reward and leaves room, yet bob is refused a second time, and `checkReply` no longer
    /// passes his reply. Dan, another giver, takes the room bob left.
    function test_downRaiser_eachHelperOnceForEachHand() public {
        uint256 id = _raise();
        _thank(id);
        address dan = makeAddr("dan");
        _holdsAndApproves(usd, dan);

        vm.prank(bob);
        signals.downRaiser(id, _reply(id, bob, REWARD / 10), false, false, 1, TEXT);
        assertTrue(signals.raiserDownedBy(id, bob));
        assertFalse(_passes(id, bob, _reply(id, bob)));
        vm.prank(bob);
        vm.expectRevert(AHandSignals.AlreadyDowned.selector);
        signals.downRaiser(id, _reply(id, bob), false, false, 1, TEXT);

        vm.prank(dan);
        signals.downRaiser(id, _reply(id, dan), false, false, 1, TEXT);
        assertEq(signals.downed(alice), WHOLE);
    }

    /// Alice raises a Hand whose list names dave as its author, and its reply key, and thanks
    /// carol's Give; dave mints the thank himself, so Signals records him as the one who asked.
    function _askedByDave() internal returns (uint256 id, Give memory give, address dave) {
        dave = makeAddr("dave");
        bytes32[] memory names = new bytes32[](2);
        bytes32[] memory values = new bytes32[](2);
        (names[0], values[0]) = ("author", _word(dave));
        (names[1], values[1]) = ("reply.a1", _word(vm.addr(REPLY_PK)));

        id = _raiseWith(names, values);
        give = _thank(id);
        vm.prank(dave);
        signals.mintThankByAuthor(id, give, names, values, "");
    }

    /// The Down marks the Hand's raiser, whoever is recorded as having asked through it: the
    /// `SIGNAL_DOWN` goes to the raiser, and the account recorded gets none.
    function test_downRaiser_marksTheRaiserWhoeverIsRecordedAsHavingAsked() public {
        (uint256 id,, address dave) = _askedByDave();

        vm.prank(bob);
        signals.downRaiser(id, _reply(id, bob), false, false, 1, TEXT);

        assertEq(signals.balanceOf(alice, 6), 1);
        assertEq(signals.balanceOf(dave, 6), 0);
        assertEq(signals.downed(dave), 0);
    }

    /// The price goes only to a listed donee, as a donation does: number 0, a number nobody was
    /// listed under and a donee taken off the list are refused.
    function test_downRaiser_onlyToAListedDonee() public {
        uint256 id = _raise();
        _thank(id);
        vm.prank(owner);
        signals.addDonee(makeAddr("another donee"));

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.downRaiser(id, _reply(id, bob), false, false, 0, TEXT);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.downRaiser(id, _reply(id, bob), false, false, 3, TEXT);
        vm.stopPrank();

        vm.prank(owner);
        signals.removeDonee(1);
        vm.prank(bob);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.downRaiser(id, _reply(id, bob), false, false, 1, TEXT);
    }

    /// The donee is not the account the Down is against, even when the owner listed it: the
    /// price of a Down never reaches the account it marks.
    function test_downRaiser_theDoneeIsNotTheOneMarked() public {
        uint256 id = _raise();
        _thank(id);
        vm.prank(owner);
        uint256 alices = signals.addDonee(alice);

        vm.prank(bob);
        vm.expectRevert(AHandSignals.DoneeInvolved.selector);
        signals.downRaiser(id, _reply(id, bob), false, false, alices, TEXT);
    }

    /// `who` raises a Hand of a hundred times `donation` in USD, thanks carol and donates its 1 %,
    /// `donation`, to the donee: half of it, with the extra unit of an odd count, is counted to
    /// `who`.
    function _counts(address who, uint256 donation) internal {
        usd.mint(who, 100 * donation);
        vm.startPrank(who);
        usd.approve(address(core), type(uint256).max);
        uint256 id = core.raise(address(usd), 100 * donation, expiry, vm.addr(ROOT_PK), GAS_K, 0, bytes32(0));
        vm.stopPrank();
        SignedGive memory carols = _signedGive(id, carolKey, "carol's answer");
        vm.prank(who);
        core.thank(id, _noShakes(), carols, bytes32(0));
        vm.prank(who);
        signals.donate(id, carols.give, 1);
    }

    /// A giver may pay out of what it counted instead of in fresh units, one unit for one: bob
    /// counted four whole tokens, which give him two `SIGNAL_UP`. His Down takes one whole
    /// token out of that sum and moves no token at all: neither bob nor the donee holds more or
    /// less. The sum falls to three, whose root gives one `SIGNAL_UP`, so one is burned, as
    /// ERC-1155 announces a burn, before the raiser's `SIGNAL_DOWN` is minted. The donee number
    /// bob brings is not read, and `Down` says he paid out of counted, with no donee.
    function test_downRaiser_paysOutOfItsCountedSum() public {
        _counts(bob, 8e6);
        assertEq(signals.counted(bob), 4e6);
        assertEq(signals.balanceOf(bob, 5), 2);
        uint256 id = _raise();
        _thank(id);
        uint256 bobBefore = usd.balanceOf(bob);
        uint256 doneeBefore = usd.balanceOf(donee);

        vm.recordLogs();
        vm.prank(bob);
        signals.downRaiser(id, _reply(id, bob), false, true, 7, TEXT);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(signals.counted(bob), 3e6);
        assertEq(signals.balanceOf(bob, 5), 1);
        assertEq(signals.downed(alice), WHOLE);
        assertEq(signals.balanceOf(alice, 6), 1);
        assertEq(usd.balanceOf(bob), bobBefore);
        assertEq(usd.balanceOf(donee), doneeBefore);
        (uint128 againstRaiser,) = signals.downs(id);
        assertEq(againstRaiser, REWARD / 100);

        assertEq(logs.length, 3);
        assertEq(logs[0].topics[0], MINT);
        assertEq(logs[0].topics[1], _word(bob));
        assertEq(logs[0].topics[2], _word(bob));
        assertEq(logs[0].topics[3], bytes32(0));
        assertEq(logs[0].data, abi.encode(uint256(5), uint256(1)));
        assertEq(logs[1].topics[0], MINT);
        assertEq(logs[1].topics[3], _word(alice));
        assertEq(logs[2].topics[0], DOWN);
        assertEq(logs[2].data, abi.encode(AHandSignals.Role.Raiser, REWARD / 100, WHOLE, REWARD, true, 0, TEXT));
    }

    /// Paying out of counted, a giver cannot take more than it counted: bob counted half a whole
    /// token and is refused a Down that takes one, which leaves the room and his sum as
    /// they were. One that takes half a token empties his sum, and no `SIGNAL_UP` is burned, for
    /// he held none.
    function test_downRaiser_outOfCountedNeedsEnoughCounted() public {
        _counts(bob, 1e6);
        assertEq(signals.counted(bob), WHOLE / 2);
        uint256 id = _raise();
        _thank(id);

        vm.prank(bob);
        vm.expectRevert(AHandSignals.NotEnoughCounted.selector);
        signals.downRaiser(id, _reply(id, bob), false, true, 0, TEXT);
        (uint128 againstRaiser,) = signals.downs(id);
        assertEq(againstRaiser, 0);
        assertEq(signals.counted(bob), WHOLE / 2);

        vm.prank(bob);
        signals.downRaiser(id, _reply(id, bob, REWARD / 2), false, true, 0, TEXT);
        assertEq(signals.counted(bob), 0);
        assertEq(signals.downed(alice), WHOLE / 2);
    }

    /// In a measure of more than six decimals, what a Down takes is rounded down to whole
    /// millionths of a token, the unit of the counted sum and of the weight, so that what is
    /// paid, what fills the room and what is weighed are one amount: in an eighteen-decimal
    /// measure a reply of 1.5e14 units prices the Down at 1.5e12 units, and it takes
    /// 1e12, a millionth of a whole token, whether bob pays it to the donee or out of counted.
    function test_downRaiser_inAMeasureOfMoreDecimalsTakesWholeMillionths() public {
        _counts(bob, 8e6);
        MockDollar18 dollar = new MockDollar18();
        uint256 fresh = _raiseIn(dollar, 100e18);
        uint256 outOfCounted = _raiseIn(dollar, 100e18);
        _thank(fresh);
        _thank(outOfCounted);
        dollar.mint(bob, 5e18);
        vm.prank(bob);
        dollar.approve(address(signals), type(uint256).max);
        _setMeasure(address(dollar));

        vm.startPrank(bob);
        signals.downRaiser(fresh, _reply(fresh, bob, 1.5e14), false, false, 1, TEXT);
        signals.downRaiser(outOfCounted, _reply(outOfCounted, bob, 1.5e14), false, true, 0, TEXT);
        vm.stopPrank();

        assertEq(dollar.balanceOf(donee), 1e12);
        assertEq(signals.counted(bob), 4e6 - 1);
        (uint128 freshTaken,) = signals.downs(fresh);
        (uint128 countedTaken,) = signals.downs(outOfCounted);
        assertEq(freshTaken, 1e12);
        assertEq(countedTaken, 1e12);
        assertEq(signals.downed(alice), 2);
    }

    /// The owner names `token` as the measure.
    function _setMeasure(address token) internal {
        vm.prank(owner);
        signals.setMeasure(IERC20(token));
    }

    /// The Down against a raiser is made only on a Hand whose token is the measure: a Hand
    /// in another token is refused, and so is a Hand in a token that was the measure when it was
    /// closed, once the owner has named another.
    function test_downRaiser_onlyAHandInTheMeasure() public {
        MockUSD other = new MockUSD();
        uint256 inOther = _raiseIn(other, REWARD);
        _thank(inOther);
        uint256 inUsd = _raise();
        _thank(inUsd);

        vm.prank(bob);
        vm.expectRevert(AHandSignals.TokenNotMeasure.selector);
        signals.downRaiser(inOther, _reply(inOther, bob), false, false, 1, TEXT);

        _setMeasure(address(other));
        _holdsAndApproves(other, bob);
        vm.prank(bob);
        vm.expectRevert(AHandSignals.TokenNotMeasure.selector);
        signals.downRaiser(inUsd, _reply(inUsd, bob), false, false, 1, TEXT);
    }

    /// The price is counted in the measure's own smallest units, whatever its decimals, and the
    /// weight in millionths of a whole token: on a Hand of 100 tokens of an eighteen-decimal
    /// measure the price is 1e18 and the weight one whole token, 1e6.
    function test_downRaiser_thePriceIsInTheMeasuresOwnUnits() public {
        MockDollar18 dollar = new MockDollar18();
        uint256 id = _raiseIn(dollar, 100e18);
        _thank(id);
        dollar.mint(bob, 5e18);
        vm.prank(bob);
        dollar.approve(address(signals), type(uint256).max);
        _setMeasure(address(dollar));

        vm.prank(bob);
        signals.downRaiser(id, _reply(id, bob, 100e18), false, false, 1, TEXT);

        assertEq(dollar.balanceOf(donee), 1e18);
        assertEq(dollar.balanceOf(bob), 4e18);
        assertEq(signals.downed(alice), WHOLE);
    }

    /// A weight is never zero either: in an eighteen-decimal measure a price under a millionth of
    /// a whole token would weigh nothing, and is refused; a price of exactly a millionth weighs
    /// one unit of the sum.
    function test_downRaiser_aPriceUnderAMillionthOfATokenIsRefused() public {
        MockDollar18 dollar = new MockDollar18();
        uint256 id = _raiseIn(dollar, 100e18);
        _thank(id);
        dollar.mint(bob, 5e18);
        vm.prank(bob);
        dollar.approve(address(signals), type(uint256).max);
        _setMeasure(address(dollar));

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.ZeroDown.selector);
        signals.downRaiser(id, _reply(id, bob, 1e14 - 1), false, false, 1, TEXT);
        signals.downRaiser(id, _reply(id, bob, 1e14), false, false, 1, TEXT);
        vm.stopPrank();

        assertEq(dollar.balanceOf(donee), 1e12);
        assertEq(signals.downed(alice), 1);
    }

    /// The payment is measured on both sides, as a donation's is: when the measure takes a fee
    /// from the sender or from the receiver, there is no Down.
    function test_downRaiser_refusesAnInexactTransfer() public {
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
        signals.downRaiser(first, _reply(first, bob), false, false, 1, TEXT);

        _setMeasure(address(senderFee));
        vm.prank(bob);
        vm.expectRevert(AHandSignals.InexactTransfer.selector);
        signals.downRaiser(second, _reply(second, bob), false, false, 1, TEXT);

        assertEq(signals.balanceOf(alice, 6), 0);
    }

    /// A Down cannot be entered while one runs: a measure that calls back into Signals
    /// while it is moved, as a token with hooks can, is refused with `Reentered`, and the outer
    /// Down goes on.
    function test_downRaiser_cannotBeEnteredWhileOneRuns() public {
        HookToken hooked = new HookToken();
        uint256 first = _raiseIn(hooked, REWARD);
        uint256 second = _raiseIn(hooked, REWARD);
        _thank(first);
        _thank(second);
        _holdsAndApproves(hooked, bob);
        _setMeasure(address(hooked));
        hooked.setReentry(
            address(signals),
            abi.encodeCall(signals.downRaiser, (second, _reply(second, bob), false, false, 1, TEXT)),
            true,
            false,
            false
        );

        vm.prank(bob);
        signals.downRaiser(first, _reply(first, bob), false, false, 1, TEXT);

        assertFalse(hooked.lastReentryOk());
        assertEq(hooked.lastReentryReturn(), abi.encodeWithSelector(AHandSignals.Reentered.selector));
        assertEq(signals.downed(alice), WHOLE);
    }

    /// The raiser of a thanked Hand in the measure puts a Down once against the giver it thanked,
    /// whom the thank left the whole reward: the raiser pays 1 % of that to the donee and nothing
    /// to the giver, Signals keeps nothing and counts nothing toward anyone's `SIGNAL_UP`, and
    /// the Hand records that the Down against its giver was made. What was paid is the
    /// Down's weight, added to what is downed the giver: here one whole token,
    /// and one `SIGNAL_DOWN`. Signals announces the mint as ERC-1155 does, then says `Down` with
    /// the weight.
    function test_downGiver_theRaiserObjectsOnceAgainstTheGiverItThanked() public {
        uint256 id = _raise();
        Give memory give = _thankAsked(id);
        uint256 aliceBefore = usd.balanceOf(alice);
        uint256 carolBefore = usd.balanceOf(carol);

        vm.recordLogs();
        vm.prank(alice);
        signals.downGiver(id, give, false, 1, TEXT);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(signals.balanceOf(carol, 6), 1);
        assertEq(usd.balanceOf(alice), aliceBefore - REWARD / 100);
        assertEq(usd.balanceOf(donee), REWARD / 100);
        assertEq(usd.balanceOf(carol), carolBefore);
        assertEq(usd.balanceOf(address(signals)), 0);
        assertEq(signals.downed(carol), WHOLE);
        assertEq(signals.downed(alice), 0);
        assertEq(signals.counted(alice), 0);
        assertEq(signals.counted(carol), 0);
        (uint128 againstRaiser, bool againstGiver) = signals.downs(id);
        assertEq(againstRaiser, 0);
        assertTrue(againstGiver);

        assertEq(logs.length, 3);
        Vm.Log memory mint = logs[0];
        assertEq(mint.emitter, address(signals));
        assertEq(mint.topics[0], MINT);
        assertEq(mint.topics[1], _word(alice));
        assertEq(mint.topics[2], bytes32(0));
        assertEq(mint.topics[3], _word(carol));
        assertEq(mint.data, abi.encode(uint256(6), uint256(1)));
        assertEq(logs[1].emitter, address(usd));

        Vm.Log memory down = logs[2];
        assertEq(down.emitter, address(signals));
        assertEq(down.topics.length, 4);
        assertEq(down.topics[0], DOWN);
        assertEq(down.topics[1], bytes32(id));
        assertEq(down.topics[2], _word(alice));
        assertEq(down.topics[3], _word(carol));
        assertEq(down.data, abi.encode(AHandSignals.Role.Giver, REWARD / 100, WHOLE, REWARD, false, uint256(1), TEXT));
    }

    /// The Down against a giver takes only the Give the raiser thanked: a changed one, the
    /// Give of a giver passed over, and any Give for a Hand that is open or was refunded are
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
        signals.downGiver(id, changed, false, 1, TEXT);
        vm.expectRevert(AHandSignals.InvalidGive.selector);
        signals.downGiver(id, bobs, false, 1, TEXT);
        vm.expectRevert(AHandSignals.InvalidGive.selector);
        signals.downGiver(open, openGive, false, 1, TEXT);
        vm.stopPrank();

        _refund(refunded);
        vm.prank(alice);
        vm.expectRevert(AHandSignals.InvalidGive.selector);
        signals.downGiver(refunded, refundedGive, false, 1, TEXT);
    }

    /// On a Hand without data, while nobody is recorded as having asked, only the Hand's raiser
    /// downs its giver: the giver itself, a giver passed over and a passer-by are
    /// refused, and the raiser's Down is taken.
    function test_downGiver_handWithoutData_onlyTheRaiserWhileNobodyIsRecorded() public {
        vm.prank(alice);
        uint256 id = core.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, 0, bytes32(0));
        Give memory give = _thank(id);
        _holdsAndApproves(usd, carol);

        address[3] memory others = [carol, bob, erin];
        for (uint256 index; index < others.length; ++index) {
            vm.prank(others[index]);
            vm.expectRevert(AHandSignals.NotAsker.selector);
            signals.downGiver(id, give, false, 1, TEXT);
        }
        vm.prank(alice);
        signals.downGiver(id, give, false, 1, TEXT);
        assertEq(signals.balanceOf(carol, 6), 1);
    }

    /// On a Hand with data, nobody downs its giver until someone is recorded as having
    /// asked: the raiser, the giver, a giver and a passer-by are refused `AskerNotRecorded`.
    /// Once `mintThank`, shown the list that names no author, records the raiser, the raiser
    /// puts a Down and everyone else is refused `NotAsker`.
    function test_downGiver_handWithData_nobodyBeforeAnAsker() public {
        uint256 id = _raise();
        Give memory give = _thank(id);
        _holdsAndApproves(usd, carol);

        address[4] memory callers = [alice, carol, bob, erin];
        for (uint256 index; index < callers.length; ++index) {
            vm.prank(callers[index]);
            vm.expectRevert(AHandSignals.AskerNotRecorded.selector);
            signals.downGiver(id, give, false, 1, TEXT);
        }

        _recordRaiser(id, give);
        for (uint256 index = 1; index < callers.length; ++index) {
            vm.prank(callers[index]);
            vm.expectRevert(AHandSignals.NotAsker.selector);
            signals.downGiver(id, give, false, 1, TEXT);
        }
        vm.prank(alice);
        signals.downGiver(id, give, false, 1, TEXT);
        assertEq(signals.balanceOf(carol, 6), 1);
    }

    /// On a Hand whose data names an author, the raiser never puts a Down in the author's place:
    /// before the author is recorded it is refused `AskerNotRecorded`, and it cannot record
    /// itself by `mintThank`, `AuthorNamed`. The author, once recorded with its consent, puts a Down.
    function test_downGiver_authorsHand_theRaiserNeverInTheAuthorsPlace() public {
        address dave = makeAddr("dave");
        bytes32[] memory names = new bytes32[](2);
        bytes32[] memory values = new bytes32[](2);
        (names[0], values[0]) = ("author", _word(dave));
        (names[1], values[1]) = ("reply.a1", _word(vm.addr(REPLY_PK)));
        uint256 id = _raiseWith(names, values);
        Give memory give = _thank(id);
        _holdsAndApproves(usd, dave);

        vm.startPrank(alice);
        vm.expectRevert(AHandSignals.AskerNotRecorded.selector);
        signals.downGiver(id, give, false, 1, TEXT);
        vm.expectRevert(AHandSignals.AuthorNamed.selector);
        signals.mintThank(id, give, names, values);
        vm.stopPrank();

        vm.startPrank(dave);
        signals.mintThankByAuthor(id, give, names, values, "");
        signals.downGiver(id, give, false, 1, TEXT);
        vm.stopPrank();
        assertEq(signals.balanceOf(carol, 6), 1);
    }

    /// Once an account is recorded as having asked through the Hand, the Down against the
    /// giver is its own to make: the raiser is refused, and `Down` names the one who asked.
    function test_downGiver_theOneRecordedAsHavingAskedSaysIt() public {
        (uint256 id, Give memory give, address dave) = _askedByDave();
        _holdsAndApproves(usd, dave);

        vm.prank(alice);
        vm.expectRevert(AHandSignals.NotAsker.selector);
        signals.downGiver(id, give, false, 1, TEXT);

        vm.recordLogs();
        vm.prank(dave);
        signals.downGiver(id, give, false, 1, TEXT);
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

    /// As `_thankAlong`, and alice is recorded as the one who asked.
    function _thankAlongAsked(uint256 id, uint16[] memory claims) internal returns (Give memory give) {
        give = _thankAlong(id, claims);
        _recordRaiser(id, give);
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

    /// The Down against a giver is made only on a Hand whose token is the measure: a Hand
    /// in another token is refused, and so is a Hand in a token that was the measure when it was
    /// thanked, once the owner has named another.
    function test_downGiver_onlyAHandInTheMeasure() public {
        MockUSD other = new MockUSD();
        uint256 inOther = _raiseIn(other, REWARD);
        Give memory otherGive = _thankAsked(inOther);
        uint256 inUsd = _raise();
        Give memory usdGive = _thankAsked(inUsd);

        vm.prank(alice);
        vm.expectRevert(AHandSignals.TokenNotMeasure.selector);
        signals.downGiver(inOther, otherGive, false, 1, TEXT);

        _setMeasure(address(other));
        _holdsAndApproves(other, alice);
        vm.prank(alice);
        vm.expectRevert(AHandSignals.TokenNotMeasure.selector);
        signals.downGiver(inUsd, usdGive, false, 1, TEXT);
    }

    /// The price, and the weight, is 1 % of the Hand's whole reward, not of what the route left
    /// the giver: on a Hand of 250 tokens along a Shake that keeps a fifth, the giver got 200
    /// tokens and the Down still costs 2.5, which weigh 2.5 whole tokens against the giver.
    function test_downGiver_costsOnePercentOfTheWholeReward() public {
        uint256 id = _raiseIn(usd, 250e6);
        uint256 carolBefore = usd.balanceOf(carol);
        Give memory give = _thankAlongAsked(id, _claims(8_000));
        assertEq(usd.balanceOf(carol) - carolBefore, 200e6);
        uint256 aliceBefore = usd.balanceOf(alice);

        vm.prank(alice);
        signals.downGiver(id, give, false, 1, TEXT);

        assertEq(usd.balanceOf(alice), aliceBefore - 2.5e6);
        assertEq(usd.balanceOf(donee), 2.5e6);
        assertEq(signals.downed(carol), 2.5e6);
        assertEq(signals.balanceOf(carol, 6), 1);
    }

    /// There is a Down against a giver whatever the Hand's reward, as long as its 1 % is
    /// not zero: on a reward one unit less than a whole token the giver is downed at
    /// 1 % of that, 9 999 units, and shows as no `SIGNAL_DOWN` yet. A reward of 99 units leaves a
    /// hundredth that rounds down to nothing, and that Down is refused.
    function test_downGiver_anyGiverWhoseHundredthIsNotZero() public {
        uint256 short = _raiseIn(usd, WHOLE - 1);
        Give memory shortGive = _thankAsked(short);
        uint256 dust = _raiseIn(usd, 99);
        Give memory dustGive = _thankAsked(dust);

        vm.startPrank(alice);
        signals.downGiver(short, shortGive, false, 1, TEXT);
        vm.expectRevert(AHandSignals.ZeroDown.selector);
        signals.downGiver(dust, dustGive, false, 1, TEXT);
        vm.stopPrank();

        assertEq(usd.balanceOf(donee), 9_999);
        assertEq(signals.downed(carol), 9_999);
        assertEq(signals.balanceOf(carol, 6), 0);
    }

    /// A Down against a giver is never zero either. With six decimals a reward of a whole
    /// token always leaves a hundredth to pay; in a measure with no decimals 99 units are
    /// 99 whole tokens and their hundredth rounds down to nothing, so the Down is refused,
    /// and for 100 units it costs one.
    function test_downGiver_aHundredthThatRoundsToNothingIsRefused() public {
        WholeUnitToken units = new WholeUnitToken();
        uint256 short = _raiseIn(units, 99);
        Give memory shortGive = _thankAsked(short);
        uint256 enough = _raiseIn(units, 100);
        Give memory enoughGive = _thankAsked(enough);
        _holdsAndApproves(units, alice);
        _setMeasure(address(units));

        vm.startPrank(alice);
        vm.expectRevert(AHandSignals.ZeroDown.selector);
        signals.downGiver(short, shortGive, false, 1, TEXT);
        signals.downGiver(enough, enoughGive, false, 1, TEXT);
        vm.stopPrank();

        assertEq(units.balanceOf(donee), 1);
        assertEq(signals.downed(carol), WHOLE);
    }

    /// A giver cannot lower the price by the route it signs: along one Shake keeping half, and
    /// along two Shakes keeping a quarter each, the Down on a Hand of 1 999 998 units costs
    /// 19 999, 1 % of the reward, whatever reached the giver.
    function test_downGiver_theRouteDoesNotLowerThePrice() public {
        uint256 one = _raiseIn(usd, 1_999_998);
        Give memory oneGive = _thankAlongAsked(one, _claims(5_000));
        uint256 two = _raiseIn(usd, 1_999_998);
        Give memory twoGive = _thankAlongAsked(two, _claims(7_500, 5_000));

        vm.startPrank(alice);
        signals.downGiver(one, oneGive, false, 1, TEXT);
        assertEq(usd.balanceOf(donee), 19_999);
        signals.downGiver(two, twoGive, false, 1, TEXT);
        vm.stopPrank();
        assertEq(usd.balanceOf(donee), 2 * 19_999);
    }

    /// The one who asked may pay out of what it counted too, one unit for one: alice counted 50
    /// whole tokens by her donation on another Hand; her Down against carol takes one whole
    /// token out of that sum, moves no token, and still marks carol with one `SIGNAL_DOWN`.
    /// Seven `SIGNAL_UP` stay with her, for the root of 49 is still 7. `Down` says she paid out
    /// of counted, with no donee.
    function test_downGiver_paysOutOfItsCountedSum() public {
        _counts(alice, REWARD);
        assertEq(signals.counted(alice), 50e6);
        assertEq(signals.balanceOf(alice, 5), 7);
        uint256 id = _raise();
        Give memory give = _thankAsked(id);
        uint256 aliceBefore = usd.balanceOf(alice);
        uint256 doneeBefore = usd.balanceOf(donee);

        vm.recordLogs();
        vm.prank(alice);
        signals.downGiver(id, give, true, 0, TEXT);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(signals.counted(alice), 49e6);
        assertEq(signals.balanceOf(alice, 5), 7);
        assertEq(signals.downed(carol), WHOLE);
        assertEq(signals.balanceOf(carol, 6), 1);
        assertEq(usd.balanceOf(alice), aliceBefore);
        assertEq(usd.balanceOf(donee), doneeBefore);
        assertEq(logs.length, 2);
        assertEq(logs[1].topics[0], DOWN);
        assertEq(logs[1].data, abi.encode(AHandSignals.Role.Giver, REWARD / 100, WHOLE, REWARD, true, 0, TEXT));
    }

    /// Paying out of counted, the one who asked cannot take more than it counted: alice, who
    /// counted nothing, is refused, and the Hand still takes her Down in fresh units.
    function test_downGiver_outOfCountedNeedsEnoughCounted() public {
        uint256 id = _raise();
        Give memory give = _thankAsked(id);

        vm.startPrank(alice);
        vm.expectRevert(AHandSignals.NotEnoughCounted.selector);
        signals.downGiver(id, give, true, 0, TEXT);
        signals.downGiver(id, give, false, 1, TEXT);
        vm.stopPrank();
        assertEq(signals.downed(carol), WHOLE);
    }

    /// The Down against a giver is made no later than 30 days after the thank: at the last
    /// second it is taken, one second later it is refused.
    function test_downGiver_noLaterThanThirtyDaysAfterTheThank() public {
        uint256 first = _raise();
        uint256 second = _raise();
        Give memory firstGive = _thankAsked(first);
        Give memory secondGive = _thankAsked(second);

        vm.warp(block.timestamp + 30 days);
        vm.prank(alice);
        signals.downGiver(first, firstGive, false, 1, TEXT);

        vm.warp(block.timestamp + 1);
        vm.prank(alice);
        vm.expectRevert(AHandSignals.DownTooLate.selector);
        signals.downGiver(second, secondGive, false, 1, TEXT);
    }

    /// One Down against the giver for each Hand: a second one is refused and pays nothing.
    /// The Down against the asking side of the same Hand is another one: either is made
    /// whether or not the other was.
    function test_downGiver_onceForEachHandAndApartFromTheOtherSide() public {
        uint256 id = _raise();
        Give memory give = _thankAsked(id);

        vm.prank(alice);
        signals.downGiver(id, give, false, 1, TEXT);
        uint256 aliceAfter = usd.balanceOf(alice);
        vm.prank(alice);
        vm.expectRevert(AHandSignals.AlreadyDowned.selector);
        signals.downGiver(id, give, false, 1, keccak256("another text"));
        assertEq(usd.balanceOf(alice), aliceAfter);

        vm.prank(bob);
        signals.downRaiser(id, _reply(id, bob), false, false, 1, TEXT);

        (uint128 againstRaiser, bool againstGiver) = signals.downs(id);
        assertEq(againstRaiser, REWARD / 100);
        assertTrue(againstGiver);
        assertEq(signals.balanceOf(carol, 6), 1);
        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// The price of a Down against a giver goes only to a listed donee that is not the
    /// giver: number 0, a number nobody was listed under, the giver's own number and a donee
    /// taken off the list are refused.
    function test_downGiver_onlyToAListedDoneeThatIsNotTheGiver() public {
        uint256 id = _raise();
        Give memory give = _thankAsked(id);
        vm.prank(owner);
        uint256 carols = signals.addDonee(carol);

        vm.startPrank(alice);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.downGiver(id, give, false, 0, TEXT);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.downGiver(id, give, false, carols + 1, TEXT);
        vm.expectRevert(AHandSignals.DoneeInvolved.selector);
        signals.downGiver(id, give, false, carols, TEXT);
        vm.stopPrank();

        vm.prank(owner);
        signals.removeDonee(1);
        vm.prank(alice);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.downGiver(id, give, false, 1, TEXT);
    }

    /// The payment of a Down against a giver is measured on both sides too: when the
    /// measure takes a fee from the sender or from the receiver, there is no Down.
    function test_downGiver_refusesAnInexactTransfer() public {
        LateReceiverFeeToken receiverFee = new LateReceiverFeeToken();
        LateSenderFeeToken senderFee = new LateSenderFeeToken();
        uint256 first = _raiseIn(receiverFee, REWARD);
        Give memory firstGive = _thankAsked(first);
        uint256 second = _raiseIn(senderFee, REWARD);
        Give memory secondGive = _thankAsked(second);
        _holdsAndApproves(receiverFee, alice);
        _holdsAndApproves(senderFee, alice);
        receiverFee.setFeeOn(true);
        senderFee.setFeeOn(true);

        _setMeasure(address(receiverFee));
        vm.prank(alice);
        vm.expectRevert(AHandSignals.InexactTransfer.selector);
        signals.downGiver(first, firstGive, false, 1, TEXT);

        _setMeasure(address(senderFee));
        vm.prank(alice);
        vm.expectRevert(AHandSignals.InexactTransfer.selector);
        signals.downGiver(second, secondGive, false, 1, TEXT);

        assertEq(signals.balanceOf(carol, 6), 0);
    }

    /// No Down is entered while one runs: a measure that calls back into Signals while an
    /// Down against a giver pays is refused with `Reentered`, and the outer one goes on.
    function test_downGiver_cannotBeEnteredWhileOneRuns() public {
        HookToken hooked = new HookToken();
        uint256 first = _raiseIn(hooked, REWARD);
        Give memory firstGive = _thankAsked(first);
        uint256 second = _raiseIn(hooked, REWARD);
        Give memory secondGive = _thankAsked(second);
        _holdsAndApproves(hooked, alice);
        _setMeasure(address(hooked));
        hooked.setReentry(
            address(signals),
            abi.encodeCall(signals.downGiver, (second, secondGive, false, 1, TEXT)),
            true,
            false,
            false
        );

        vm.prank(alice);
        signals.downGiver(first, firstGive, false, 1, TEXT);

        assertFalse(hooked.lastReentryOk());
        assertEq(hooked.lastReentryReturn(), abi.encodeWithSelector(AHandSignals.Reentered.selector));
        (, bool firstSaid) = signals.downs(first);
        (, bool secondSaid) = signals.downs(second);
        assertTrue(firstSaid);
        assertFalse(secondSaid);
    }

    /// A donation and a Down are kept apart. A donation by the asking side does not stop
    /// the Down against it and adds nothing to what is downed: on a Hand whose raiser
    /// donated, a giver puts a Down, and the Down adds nothing to what the raiser counted nor to
    /// its `SIGNAL_UP`.
    function test_downRaiser_aDonationAndAnObjectionAreKeptApart() public {
        uint256 id = _raise();
        Give memory give = _thankAsked(id);
        vm.prank(alice);
        signals.donate(id, give, 1);

        uint256 countedBefore = signals.counted(alice);
        uint256 upsBefore = signals.balanceOf(alice, 5);
        assertEq(signals.downed(alice), 0);

        vm.prank(bob);
        signals.downRaiser(id, _reply(id, bob), false, false, 1, TEXT);
        assertEq(signals.balanceOf(alice, 6), 1);
        assertEq(signals.counted(alice), countedBefore);
        assertEq(signals.balanceOf(alice, 5), upsBefore);
    }

    /// The one who puts a Down is not its donee, even when the owner listed it: a giver that is a
    /// donee and a raiser that is one are refused with `DoneeInvolved`, before any token moves.
    function test_objections_theOneWhoObjectsIsNotTheDonee() public {
        uint256 id = _raise();
        Give memory give = _thankAsked(id);
        vm.startPrank(owner);
        uint256 bobs = signals.addDonee(bob);
        uint256 alices = signals.addDonee(alice);
        vm.stopPrank();

        vm.prank(bob);
        vm.expectRevert(AHandSignals.DoneeInvolved.selector);
        signals.downRaiser(id, _reply(id, bob), false, false, bobs, TEXT);
        vm.prank(alice);
        vm.expectRevert(AHandSignals.DoneeInvolved.selector);
        signals.downGiver(id, give, false, alices, TEXT);
    }

    /// The Down against a giver marks the Give's signer, whoever the Give paid. When the
    /// Give names another payee, the signer is marked though the whole reward went to that payee
    /// and the signer's own balance never moved.
    function test_downGiver_marksTheSignerThoughAnotherPayeeGotTheReward() public {
        uint256 id = _raise();
        Give memory give = Give(carol, erin, 10_000, bytes32(0), "carol's answer");
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        uint256 erinBefore = usd.balanceOf(erin);
        vm.prank(alice);
        core.thank(id, _noShakes(), SignedGive(give, _sign(ROOT_PK, digest), _sign(carolKey, digest)), bytes32(0));
        _recordRaiser(id, give);
        assertEq(usd.balanceOf(carol), 0);
        assertEq(usd.balanceOf(erin), erinBefore + REWARD);

        vm.prank(alice);
        signals.downGiver(id, give, false, 1, TEXT);
        assertEq(signals.balanceOf(carol, 6), 1);
        assertEq(signals.balanceOf(erin, 6), 0);
        assertEq(usd.balanceOf(carol), 0);
    }

    /// The Down is priced by the Hand's reward whether Core paid the payee or keeps its
    /// share pending for it. On a Hand raised with no payout gas the giver holds nothing after
    /// the thank, the whole reward waits in Core, and the Down against the giver is taken
    /// all the same.
    function test_downGiver_countsWhatCoreKeepsPendingForThePayee() public {
        vm.prank(alice);
        uint256 id = core.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), 0, 0, bytes32(0));
        Give memory give = _thank(id);
        assertEq(usd.balanceOf(carol), 0);
        assertEq(core.pending(address(usd), carol), REWARD);

        vm.prank(alice);
        signals.downGiver(id, give, false, 1, TEXT);
        assertEq(signals.balanceOf(carol, 6), 1);
        assertEq(usd.balanceOf(carol), 0);
    }

    /// A raiser the owner listed as a donee is a donee like any other on a Hand it takes no part
    /// in: the price of a Down on erin's Hand goes to alice, and marks erin, not her.
    function test_objections_aRaiserThatIsADoneeIsPaidForAnObjectionOnAnothersHand() public {
        vm.prank(owner);
        uint256 alices = signals.addDonee(alice);
        (bytes32[] memory names, bytes32[] memory values) = _listWith(vm.addr(REPLY_PK));
        vm.startPrank(erin);
        usd.approve(address(core), type(uint256).max);
        uint256 erins = core.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, 0, _dataHashOf(names, values));
        core.thank(erins, _noShakes(), _signedGive(erins, carolKey, "carol's answer"), bytes32(0));
        vm.stopPrank();
        _noted(erins, names, values);
        uint256 aliceBefore = usd.balanceOf(alice);

        vm.prank(bob);
        signals.downRaiser(erins, _reply(erins, bob), false, false, alices, TEXT);

        assertEq(signals.balanceOf(alice, 6), 0);
        assertEq(signals.balanceOf(erin, 6), 1);
        assertEq(usd.balanceOf(alice), aliceBefore + REWARD / 100);
    }

    /// The donee is not the raiser, the account marked, whoever is recorded as having asked. The
    /// account recorded is not marked, and if the owner listed it, it is a donee like any other
    /// and gets the Down's price.
    function test_downRaiser_theDoneeIsNotTheRaiserButMayBeTheOneRecordedAsHavingAsked() public {
        (uint256 id,, address dave) = _askedByDave();
        vm.startPrank(owner);
        uint256 daves = signals.addDonee(dave);
        uint256 alices = signals.addDonee(alice);
        vm.stopPrank();
        uint256 aliceBefore = usd.balanceOf(alice);

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.DoneeInvolved.selector);
        signals.downRaiser(id, _reply(id, bob), false, false, alices, TEXT);
        signals.downRaiser(id, _reply(id, bob), false, false, daves, TEXT);
        vm.stopPrank();

        assertEq(signals.balanceOf(alice, 6), 1);
        assertEq(usd.balanceOf(alice), aliceBefore);
        assertEq(usd.balanceOf(dave), REWARD / 100);
    }

    /// The donee of a Down against a giver must not be the Give's signer, the account
    /// marked. The Give's payee is another matter: when it is another account and the owner
    /// listed it, the Down's price goes to it like to any donee.
    function test_downGiver_theDoneeIsNotTheSignerButMayBeThePayee() public {
        uint256 id = _raise();
        Give memory give = Give(carol, erin, 10_000, bytes32(0), "carol's answer");
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        vm.prank(alice);
        core.thank(id, _noShakes(), SignedGive(give, _sign(ROOT_PK, digest), _sign(carolKey, digest)), bytes32(0));
        _recordRaiser(id, give);
        vm.startPrank(owner);
        uint256 carols = signals.addDonee(carol);
        uint256 erins = signals.addDonee(erin);
        vm.stopPrank();
        uint256 erinBefore = usd.balanceOf(erin);

        vm.startPrank(alice);
        vm.expectRevert(AHandSignals.DoneeInvolved.selector);
        signals.downGiver(id, give, false, carols, TEXT);
        signals.downGiver(id, give, false, erins, TEXT);
        vm.stopPrank();

        assertEq(signals.balanceOf(carol, 6), 1);
        assertEq(usd.balanceOf(erin), erinBefore + REWARD / 100);
    }

    /// A reply key is read as a key and nothing else: a Hand whose data names an account with code
    /// under `reply.a1` takes no reply, though the account would confirm the signature of its
    /// owner's key (ERC-1271). No code is called.
    function test_downRaiser_aReplyKeyWithCodeIsNotAsked() public {
        KeyAccount account = new KeyAccount(vm.addr(REPLY_PK));
        bytes32[] memory names = new bytes32[](2);
        bytes32[] memory values = new bytes32[](2);
        (names[0], values[0]) = ("reply.a1", _word(address(account)));
        (names[1], values[1]) = ("title", keccak256("a title"));
        uint256 id = _raiseWith(names, values);
        _thank(id);
        AHandSignals.Reply memory reply = _reply(id, bob);
        bytes32 digest = _replyDigest(replyDomain, id, bob, REWARD, _dataHash(id));
        assertEq(account.isValidSignature(digest, reply.sig), account.isValidSignature.selector);

        assertEq(_refusal(id, bob, reply), AHandSignals.NotReplied.selector);
        vm.prank(bob);
        vm.expectRevert(AHandSignals.NotReplied.selector);
        signals.downRaiser(id, reply, false, false, 1, TEXT);
    }

    /// The twin of a reply's signature with the high `s`, which `ecrecover` alone would take for
    /// the same key, is refused; the reply as the key signed it goes through.
    function test_downRaiser_theHighSTwinOfAReplyIsRefused() public {
        uint256 id = _raise();
        _thank(id);
        bytes32 digest = _replyDigest(replyDomain, id, bob, REWARD, _dataHash(id));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(REPLY_PK, digest);
        bytes32 high = bytes32(0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141 - uint256(s));
        uint8 other = v == 27 ? 28 : 27;
        assertEq(ecrecover(digest, other, r, high), vm.addr(REPLY_PK));

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.NotReplied.selector);
        signals.downRaiser(id, _replyWith(id, REWARD, abi.encodePacked(r, high, other)), false, false, 1, TEXT);
        signals.downRaiser(id, _replyWith(id, REWARD, abi.encodePacked(r, s, v)), false, false, 1, TEXT);
        vm.stopPrank();
        assertEq(signals.balanceOf(alice, 6), 1);
    }

    /// A Hand whose raiser moved its expiry later, and that nobody thanked, ends at the new
    /// expiry: no Down at the old one, then thirty days from the new one, both seconds included.
    function test_downRaiser_anExtendedHandEndsAtItsNewExpiry() public {
        uint256 id = _raise();
        uint40 later = expiry + 10 days;
        vm.prank(alice);
        core.extend(id, later);
        AHandSignals.Reply memory reply = _reply(id, bob);

        vm.startPrank(bob);
        vm.warp(expiry);
        vm.expectRevert(AHandSignals.NotEnded.selector);
        signals.downRaiser(id, reply, false, false, 1, TEXT);
        vm.warp(uint256(later) + 30 days + 1);
        vm.expectRevert(AHandSignals.DownTooLate.selector);
        signals.downRaiser(id, reply, false, false, 1, TEXT);
        vm.warp(uint256(later) + 30 days);
        signals.downRaiser(id, reply, false, false, 1, TEXT);
        vm.stopPrank();
        assertEq(signals.balanceOf(alice, 6), 1);
    }
}
