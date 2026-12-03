// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test, Vm} from "forge-std/Test.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {HookToken} from "./mocks/HookToken.sol";
import {BlacklistToken} from "./mocks/BlacklistToken.sol";
import {MockDollar18} from "./mocks/MockDollar18.sol";
import {NoReturnToken} from "./mocks/NoReturnToken.sol";
import {LateReceiverFeeToken, LateSenderFeeToken} from "./mocks/FeeTokens.sol";
import {shakeStructHash, giveStructHash, handStructHash, digestOf} from "./Helpers.sol";

/// A helper that is a contract: its code confirms its owner's signatures (ERC-1271) until the
/// owner has it disown them all, and from then on confirms none.
contract DisowningAccount {
    address public immutable owner;
    bool public disowned;

    constructor(address owner_) {
        owner = owner_;
    }

    function disown() external {
        disowned = true;
    }

    function isValidSignature(bytes32 digest, bytes calldata signature) external view returns (bytes4) {
        if (disowned) return bytes4(0);
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecoverCalldata(digest, signature);
        return err == ECDSA.RecoverError.NoError && recovered == owner ? this.isValidSignature.selector : bytes4(0);
    }
}

/// A raiser that is a contract: anyone has it call out, once told to refuse it reverts when a
/// token with hooks tells it of a payment, and its code confirms the signatures of its signer's
/// key (ERC-1271) until it is told to disown them all.
contract ContractRaiser {
    address public immutable signer;
    bool public refuses;
    bool public disowned;

    error Refused();

    constructor(address signer_) {
        signer = signer_;
    }

    function disown() external {
        disowned = true;
    }

    function isValidSignature(bytes32 digest, bytes calldata signature) external view returns (bytes4) {
        if (disowned) return bytes4(0);
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecoverCalldata(digest, signature);
        return err == ECDSA.RecoverError.NoError && recovered == signer ? this.isValidSignature.selector : bytes4(0);
    }

    function setRefuses(bool on) external {
        refuses = on;
    }

    function run(address target, bytes calldata data) external returns (bytes memory) {
        (bool ok, bytes memory result) = target.call(data);
        require(ok, "the call failed");
        return result;
    }

    function onTokenReceived(address, uint256) external view {
        if (refuses) revert Refused();
    }
}

/// A token whose `transferFrom` moves nothing and answers false.
contract SaysFalseToken is MockUSD {
    function transferFrom(address, address, uint256) public pure override returns (bool) {
        return false;
    }
}

/// What someone who does not play fair gets out of the two words, `downAsker` and `downGiver`.
/// Each test is one attempt and pins what happens: the attempt is refused, or it goes through and
/// the test says what it cost and what the other side got, in whole tokens of the measure, the
/// six-decimal mock USD. The gas of the calls that matter is written to
/// `snapshots/WordAttackTest.json`, each the gas of a whole transaction as in `WordGas.t.sol`. An
/// attempt that goes through is kept here as a fact about the rule, not as a fault of the code.
/// Unless a test says otherwise, every Hand here names an inbox key in its list and every word
/// against an asking side comes with that key's receipt: the raiser replied to that Give, whoever
/// signed it.
contract WordAttackTest is Test {
    uint256 constant REWARD = 100e6;
    uint256 constant WHOLE = 1e6; // one whole token of the measure
    uint256 constant HELD = 1_000e6; // what each account that pays starts with
    uint16 constant GAS_K = 200; // payout gas, thousands
    uint256 constant ROOT_PK = 0xA0A0; // the link's root key: whoever has the link has it
    uint256 constant NEXT_PK = 0xB0B0; // the key the first Shake passes the Hand to
    uint256 constant DOWN = 6;
    bytes32 constant TEXT = keccak256("what the word says");
    uint256 constant INBOX_SECRET = 0x1AB0C5; // of the inbox key of the Hands here, before the sign of its point is settled
    uint256 constant P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2F; // secp256k1's field
    uint256 constant N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141; // and its order

    AHandCore core;
    AHandSignals signals;
    address owner; // the owner of Signals: it lists the donees and names the measure
    MockUSD usd;
    address alice; // the raiser
    address bob; // a helper alice passes over
    uint256 bobKey;
    address carol; // the giver alice thanks
    uint256 carolKey;
    address shill; // has the link and gave no answer
    uint256 shillKey;
    address erin; // takes no part in the Hand
    address donee; // listed under number 1
    uint40 expiry;
    bytes32 replyDomain; // Signals' EIP-712 domain, read once, so that a receipt is made with no call
    uint256 inboxX; // the inbox key as a Hand's list names it: the x of its point
    uint256 inboxY; // the even y of that point
    uint256 inboxKey; // the secret that signs for the point with the even y
    mapping(uint256 id => bytes32[]) namesOf; // each Hand's list, noted at its raise
    mapping(uint256 id => bytes32[]) valuesOf;
    mapping(uint256 id => bytes32) handHashOf; // what a Give names the Hand by, noted at its raise

    function setUp() public {
        alice = makeAddr("alice");
        Vm.Wallet memory inbox = vm.createWallet(INBOX_SECRET);
        (inboxX, inboxY, inboxKey) = (inbox.publicKeyX, inbox.publicKeyY, INBOX_SECRET);
        if (inboxY % 2 == 1) (inboxY, inboxKey) = (P - inboxY, N - INBOX_SECRET);
        (bob, bobKey) = makeAddrAndKey("bob");
        (carol, carolKey) = makeAddrAndKey("carol");
        (shill, shillKey) = makeAddrAndKey("shill");
        erin = makeAddr("erin");
        donee = makeAddr("donee");
        owner = makeAddr("owner");
        core = new AHandCore();
        usd = new MockUSD();
        signals = _signalsWith(ISwapRouter02(makeAddr("swap router")));
        replyDomain = _domainOf(address(signals), "aHand", "signals");
        expiry = uint40(block.timestamp + 30 days);

        usd.mint(alice, 1_000_000e6);
        vm.prank(alice);
        usd.approve(address(core), type(uint256).max);
        _holdsAndApproves(usd, alice);
        _holdsAndApproves(usd, bob);
        _holdsAndApproves(usd, shill);
        _holdsAndApproves(usd, erin);
    }

    /// A Signals over the same Core with USD as its measure, `router` as its swap router and the
    /// donee listed under number 1.
    function _signalsWith(ISwapRouter02 router) internal returns (AHandSignals made) {
        made = new AHandSignals(
            core,
            owner,
            IERC20(address(usd)),
            router,
            IPoolManager(makeAddr("pool manager")),
            IAHandSignalsMeta(makeAddr("metadata contract"))
        );
        vm.prank(owner);
        made.addDonee(donee);
    }

    /// `account` holds 1 000 whole tokens of `token` and lets Signals move them.
    function _holdsAndApproves(MockUSD token, address account) internal {
        token.mint(account, HELD);
        vm.prank(account);
        token.approve(address(signals), type(uint256).max);
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    /// The gas of the call just made, as a whole transaction, written down under `name`.
    function _spent(string memory name) internal returns (uint256 gas) {
        gas = vm.lastFrameGas().gasTotalUsed;
        vm.snapshotValue(name, gas);
    }

    /// `sender` sends `data` to Signals and is refused with the error `refusal`; the gas the
    /// refused call took, as a whole transaction, is written down under `name`.
    function _refused(address sender, bytes memory data, bytes4 refusal, string memory name) internal {
        vm.prank(sender);
        (bool ok, bytes memory answer) = address(signals).call(data);
        uint256 gas = vm.lastFrameGas().gasTotalUsed;

        assertFalse(ok);
        assertEq(bytes4(answer), refusal);
        vm.snapshotValue(name, gas);
    }

    /// Alice raises a Hand of `reward` in `token` whose list names the inbox key and, unless it
    /// is the zero address, `author` as the one who asks.
    function _raise(MockUSD token, uint256 reward, address author) internal returns (uint256 id) {
        (bytes32[] memory names, bytes32[] memory values, bytes32 dataHash) = _dataNaming(author);
        if (address(token) != address(usd)) {
            token.mint(alice, reward);
            vm.prank(alice);
            token.approve(address(core), type(uint256).max);
        }
        vm.prank(alice);
        id = core.raise(address(token), reward, expiry, vm.addr(ROOT_PK), GAS_K, 0, dataHash);
        _noted(id, names, values);
    }

    /// Notes the list of Hand `id`, just raised, and what a Give names the Hand by: a receipt for
    /// the Hand is then made from these notes with no call to Core.
    function _noted(uint256 id, bytes32[] memory names, bytes32[] memory values) internal {
        namesOf[id] = names;
        valuesOf[id] = values;
        handHashOf[id] = handStructHash(core, id);
    }

    /// The EIP-712 domain of `verifying`, named `name` in version `version`, hashed.
    function _domainOf(address verifying, string memory name, string memory version) internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes(name)),
                keccak256(bytes(version)),
                block.chainid,
                verifying
            )
        );
    }

    /// The digest a Hand's inbox key signs to say its raiser replied to `give` on Hand `id`, under Signals' domain:
    /// the Hand's number and the Give's hash as Core hashes it, from the notes of the raise.
    function _replyDigest(uint256 id, Give memory give) internal view returns (bytes32) {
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
        return keccak256(abi.encodePacked("\x19\x01", replyDomain, structHash));
    }

    /// A receipt for Hand `id` made of the Hand's list as it was noted, the even y of the inbox
    /// key kept here, and `sig`.
    function _receiptWith(uint256 id, bytes memory sig) internal view returns (AHandSignals.Receipt memory) {
        return AHandSignals.Receipt(namesOf[id], valuesOf[id], new bytes32[](0), new bytes32[](0), inboxY, sig);
    }

    /// The receipt for `give` on Hand `id`: the Hand's list and the signature of the reply by the
    /// inbox key kept here. Empty for a Hand that was not noted.
    function _receipt(uint256 id, Give memory give) internal view returns (AHandSignals.Receipt memory) {
        if (handHashOf[id] == 0) return _none();
        return _receiptWith(id, _sign(inboxKey, _replyDigest(id, give)));
    }

    /// No receipt: no list, no y and no signature.
    function _none() internal pure returns (AHandSignals.Receipt memory receipt) {}

    /// Alice raises a Hand of 100 whole tokens of USD whose list names the inbox key alone.
    function _raise() internal returns (uint256) {
        return _raise(usd, REWARD, address(0));
    }

    function _noShakes() internal pure returns (SignedShake[] memory) {
        return new SignedShake[](0);
    }

    /// The Give of the account with `key` for Hand `id` at the end of an empty route, with both
    /// signatures: all it takes is that key and the link's root key. It claims the whole reward.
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

    /// Alice thanks carol's Give at the end of one Shake that passes on the claim `claim` and
    /// keeps the rest for `shaker`.
    function _thankAlongOneShake(uint256 id, uint16 claim, address shaker) internal returns (Give memory give) {
        SignedShake[] memory shakes = new SignedShake[](1);
        shakes[0].shake = Shake(vm.addr(NEXT_PK), shaker, 10_000, claim, bytes32(0));
        shakes[0].keySig = _sign(ROOT_PK, digestOf(address(core), shakeStructHash(core, id, shakes[0].shake)));
        (,, bytes32 routeHash) = core.checkRoute(id, shakes);

        give = Give(carol, carol, claim, routeHash, "carol's answer");
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        vm.prank(alice);
        core.thank(id, shakes, SignedGive(give, _sign(NEXT_PK, digest), _sign(carolKey, digest)), bytes32(0));
    }

    /// The digest a helper signs to say the word `textHash` on Hand `id` with `give`, under the
    /// domain of `verifying`, named `name` in version `version`.
    function _downDigest(
        uint256 id,
        Give memory give,
        bytes32 textHash,
        string memory name,
        string memory version,
        address verifying
    ) internal view returns (bytes32) {
        bytes32 domain = _domainOf(verifying, name, version);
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

    /// The digest a helper signs to say the word `textHash` on Hand `id` with `give`, under what
    /// Signals says of its own domain (ERC-5267).
    function _wordDigest(uint256 id, Give memory give, bytes32 textHash) internal view returns (bytes32) {
        (, string memory name, string memory version,, address verifying,,) = signals.eip712Domain();
        return _downDigest(id, give, textHash, name, version, verifying);
    }

    /// The list of a Hand that names the inbox key kept here and, unless it is the zero address,
    /// `author` as the one who asks, as names and values and hashed.
    function _dataNaming(address author)
        internal
        view
        returns (bytes32[] memory names, bytes32[] memory values, bytes32 dataHash)
    {
        uint256 authored = author == address(0) ? 0 : 1;
        names = new bytes32[](authored + 1);
        values = new bytes32[](authored + 1);
        if (authored == 1) (names[0], values[0]) = ("author", bytes32(uint256(uint160(author))));
        (names[authored], values[authored]) = ("inbox.n1", bytes32(inboxX));
        dataHash = keccak256(abi.encode(keccak256("aHand.data/1"), names, values));
    }

    /// A shill has the link and nothing else: it gave no answer, alice never replied to it, and
    /// she thanked a real helper. With the link's root key and its own it signs a Give Core would
    /// accept, but it has no receipt of hers. Its word has no weight: alice gets no 👎 and no
    /// token, and the shill is out the gas alone. The Hand's list, with the inbox key in it, is
    /// in the public link too, but not the key's secret: a receipt the shill signs itself, and
    /// the receipt for the Give of a helper alice did reply to, are refused with its Give.
    function test_attack_aShillWithOnlyTheLinkSaysAWordWithoutWeight() public {
        uint256 id = _raise();
        _thank(id);
        SignedGive memory made = _signedGive(id, shillKey, "no answer at all");
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        AHandSignals.Receipt memory forged = _receiptWith(id, _sign(shillKey, _replyDigest(id, made.give)));
        AHandSignals.Receipt memory bobsReceipt = _receipt(id, bobs.give);
        uint256 aliceBefore = usd.balanceOf(alice);

        vm.startPrank(shill);
        signals.downAsker(id, _noShakes(), made, "", TEXT, 1, _none());
        _spent("shill_wordWithoutWeight");
        vm.expectRevert(AHandSignals.NotReplied.selector);
        signals.downAsker(id, _noShakes(), made, "", TEXT, 1, forged);
        vm.expectRevert(AHandSignals.NotReplied.selector);
        signals.downAsker(id, _noShakes(), made, "", TEXT, 1, bobsReceipt);
        vm.stopPrank();

        assertEq(signals.balanceOf(alice, DOWN), 0);
        assertEq(usd.balanceOf(shill), HELD);
        assertEq(usd.balanceOf(alice), aliceBefore);
        (bool againstAsker,) = signals.said(id);
        assertFalse(againstAsker);
    }

    /// The receipt is the raiser's to give. Alice read bob's answer, used it, signed nothing with
    /// the inbox key and thanked another account: bob has a Give Core would accept and no
    /// receipt, so his word has no weight. A raiser that never signs a reply takes no 👎 from
    /// anyone; neither does one whose Hand names no inbox key, or names one nobody has.
    function test_attack_aRaiserThatSignsNoReceiptTakesNoWordWithWeight() public {
        uint256 id = _raise();
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");

        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _none());

        assertEq(signals.balanceOf(alice, DOWN), 0);
        assertEq(usd.balanceOf(bob), HELD);
    }

    /// A raiser that is a contract cannot take its receipts back: the receipt is its Hand's inbox
    /// key's, and no account's code is asked. Told to confirm no signature any more, the raiser
    /// is marked all the same with the receipt bob holds.
    function test_attack_aContractRaiserThatDisownsItsSignaturesKeepsItsReceiptsGiven() public {
        ContractRaiser raiser = new ContractRaiser(alice);
        uint256 id = _raisedAndThankedBy(raiser, usd);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        AHandSignals.Receipt memory receipt = _receipt(id, bobs.give);

        raiser.disown();
        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, receipt);

        assertEq(signals.balanceOf(address(raiser), DOWN), 1);
    }

    /// A shill has the link and gave no answer, but alice replied to what it sent, so it holds
    /// her receipt for its Give; she thanked a real helper. The shill marks alice.
    /// It spends two whole tokens and the gas; alice gets one whole token and one 👎 she can
    /// neither refuse nor take off. The helper she thanked is not touched.
    function test_attack_aShillTheRaiserRepliedToMarksAnHonestRaiser() public {
        uint256 id = _raise();
        _thank(id);
        SignedGive memory made = _signedGive(id, shillKey, "no answer at all");
        uint256 aliceBefore = usd.balanceOf(alice);

        vm.prank(shill);
        signals.downAsker(id, _noShakes(), made, "", TEXT, 1, _receipt(id, made.give));
        _spent("shill_marksAnHonestRaiser");

        assertEq(signals.balanceOf(alice, DOWN), 1);
        assertEq(usd.balanceOf(shill), HELD - 2 * WHOLE);
        assertEq(usd.balanceOf(alice), aliceBefore + WHOLE);
        assertEq(usd.balanceOf(donee), WHOLE);
        assertEq(signals.balanceOf(carol, DOWN), 0);
        assertEq(signals.balanceOf(shill, DOWN), 0);
    }

    /// The same shill gets no second word on the same Hand, not with another text, not with
    /// another Give and not through another key of its own: the Hand took its one word against
    /// the asking side. Each refused attempt costs gas and no token.
    function test_attack_theShillGetsNoSecondWordOnTheSameHand() public {
        uint256 id = _raise();
        _thank(id);
        (address second, uint256 secondKey) = makeAddrAndKey("the shill's second account");
        _holdsAndApproves(usd, second);
        SignedGive memory made = _signedGive(id, shillKey, "no answer at all");
        SignedGive memory another = _signedGive(id, shillKey, "no answer again");
        SignedGive memory secondGive = _signedGive(id, secondKey, "no answer at all");
        vm.prank(shill);
        signals.downAsker(id, _noShakes(), made, "", TEXT, 1, _receipt(id, made.give));

        _refused(
            shill,
            abi.encodeCall(
                signals.downAsker, (id, _noShakes(), made, "", keccak256("another text"), 1, _receipt(id, made.give))
            ),
            AHandSignals.AlreadySaid.selector,
            "shill_secondWordRefused"
        );
        vm.prank(shill);
        vm.expectRevert(AHandSignals.AlreadySaid.selector);
        signals.downAsker(id, _noShakes(), another, "", TEXT, 1, _receipt(id, another.give));
        vm.prank(second);
        vm.expectRevert(AHandSignals.AlreadySaid.selector);
        signals.downAsker(id, _noShakes(), secondGive, "", TEXT, 1, _receipt(id, secondGive.give));

        assertEq(signals.balanceOf(alice, DOWN), 1);
        assertEq(usd.balanceOf(shill), HELD - 2 * WHOLE);
        assertEq(usd.balanceOf(second), HELD);
    }

    /// One 👎 for each Hand is no limit for each raiser: a hundred keys nobody ever saw, one for
    /// each of alice's hundred Hands, sign a hundred words, and one account sends them all and
    /// pays. Alice ends with a hundred 👎 and a hundred whole tokens; the one who paid spent two
    /// hundred and the gas of a hundred words. One key would do as well: nothing counts how many
    /// Hands an account says its word on.
    function test_attack_aHundredShillsOnAHundredHandsMarkOneRaiserAHundredTimes() public {
        uint256 aliceBefore = usd.balanceOf(alice) - 100 * REWARD;
        uint256 gas;

        for (uint256 number; number < 100; ++number) {
            uint256 id = _raise();
            _thank(id);
            uint256 key = uint256(keccak256(abi.encode("a shill", number)));
            SignedGive memory made = _signedGive(id, key, "no answer at all");
            bytes memory wordSig = _sign(key, _wordDigest(id, made.give, TEXT));

            vm.prank(shill);
            signals.downAsker(id, _noShakes(), made, wordSig, TEXT, 1, _receipt(id, made.give));
            gas += vm.lastFrameGas().gasTotalUsed;
        }
        vm.snapshotValue("shills_aHundredWords", gas);

        assertEq(signals.balanceOf(alice, DOWN), 100);
        assertEq(usd.balanceOf(alice), aliceBefore + 100 * WHOLE);
        assertEq(usd.balanceOf(shill), HELD - 200 * WHOLE);
        assertEq(usd.balanceOf(donee), 100 * WHOLE);
    }

    /// No word is said on an open Hand, and a Hand past its expiry is open until someone refunds
    /// it. The attempt costs gas and no token.
    function test_attack_noWordOnAnOpenHand() public {
        uint256 id = _raise();
        SignedGive memory made = _signedGive(id, shillKey, "no answer at all");

        _refused(
            shill,
            abi.encodeCall(signals.downAsker, (id, _noShakes(), made, "", TEXT, 1, _receipt(id, made.give))),
            AHandSignals.NotClosed.selector,
            "shill_openHandRefused"
        );

        vm.warp(uint256(expiry) + 1 days);
        vm.prank(shill);
        vm.expectRevert(AHandSignals.NotClosed.selector);
        signals.downAsker(id, _noShakes(), made, "", TEXT, 1, _receipt(id, made.give));

        assertEq(signals.balanceOf(alice, DOWN), 0);
        assertEq(usd.balanceOf(shill), HELD);
    }

    /// On day 31 after the thank neither word is said any more: not the helper's against the
    /// asking side, not the raiser's against the giver.
    function test_attack_noWordOnDayThirtyOne() public {
        uint256 id = _raise();
        Give memory give = _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");

        vm.warp(block.timestamp + 31 days);
        vm.prank(bob);
        vm.expectRevert(AHandSignals.WordTooLate.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));
        vm.prank(alice);
        vm.expectRevert(AHandSignals.WordTooLate.selector);
        signals.downGiver(id, give, TEXT, 1);

        assertEq(signals.balanceOf(alice, DOWN), 0);
        assertEq(signals.balanceOf(carol, DOWN), 0);
    }

    /// The helper alice thanked has no word against her: not sent by itself, not signed and sent
    /// by another, not with another Give. But the rule knows accounts, not people: carol's second
    /// account, with a Give of its own made from the same link, says the word like any shill, for
    /// the same two whole tokens.
    function test_attack_theThankedHelperHasNoWordButItsSecondAccountDoes() public {
        uint256 id = _raise();
        _thank(id);
        _holdsAndApproves(usd, carol);
        SignedGive memory thanked = _signedGive(id, carolKey, "carol's answer");
        SignedGive memory another = _signedGive(id, carolKey, "carol's other answer");
        bytes memory wordSig = _sign(carolKey, _wordDigest(id, another.give, TEXT));

        vm.prank(carol);
        vm.expectRevert(AHandSignals.SignerThanked.selector);
        signals.downAsker(id, _noShakes(), thanked, "", TEXT, 1, _receipt(id, thanked.give));
        vm.prank(carol);
        vm.expectRevert(AHandSignals.SignerThanked.selector);
        signals.downAsker(id, _noShakes(), another, "", TEXT, 1, _receipt(id, another.give));
        vm.prank(erin);
        vm.expectRevert(AHandSignals.SignerThanked.selector);
        signals.downAsker(id, _noShakes(), another, wordSig, TEXT, 1, _receipt(id, another.give));
        assertEq(signals.balanceOf(alice, DOWN), 0);

        (address second, uint256 secondKey) = makeAddrAndKey("carol's second account");
        _holdsAndApproves(usd, second);
        SignedGive memory secondGive = _signedGive(id, secondKey, "carol's answer");
        vm.prank(second);
        signals.downAsker(id, _noShakes(), secondGive, "", TEXT, 1, _receipt(id, secondGive.give));

        assertEq(signals.balanceOf(alice, DOWN), 1);
        assertEq(usd.balanceOf(second), HELD - 2 * WHOLE);
        assertEq(usd.balanceOf(carol), HELD + REWARD);
    }

    /// Bob signed one word for one Hand. Whoever holds that signature cannot say it on another of
    /// alice's Hands, even with bob's own Give for that Hand, and cannot say another text on the
    /// same Hand. It can send the word bob signed, as it stands.
    function test_attack_aSignedWordIsNotReplayedOnAnotherHandOrWithAnotherText() public {
        uint256 id = _raise();
        uint256 other = _raise();
        _thank(id);
        _thank(other);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        SignedGive memory bobsOther = _signedGive(other, bobKey, "bob's answer");
        bytes memory wordSig = _sign(bobKey, _wordDigest(id, bobs.give, TEXT));

        vm.startPrank(erin);
        vm.expectRevert(AHandSignals.NotOwnWord.selector);
        signals.downAsker(other, _noShakes(), bobsOther, wordSig, TEXT, 1, _receipt(other, bobsOther.give));
        vm.expectRevert(AHandSignals.NotOwnWord.selector);
        signals.downAsker(id, _noShakes(), bobs, wordSig, keccak256("another text"), 1, _receipt(id, bobs.give));
        // bob's Give for the first Hand is no Give for the other: Core refuses it there
        vm.expectRevert(abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 0));
        signals.downAsker(other, _noShakes(), bobs, wordSig, TEXT, 1, _receipt(other, bobs.give));
        assertEq(signals.balanceOf(alice, DOWN), 0);

        signals.downAsker(id, _noShakes(), bobs, wordSig, TEXT, 1, _receipt(id, bobs.give));
        vm.expectRevert(AHandSignals.AlreadySaid.selector);
        signals.downAsker(id, _noShakes(), bobs, wordSig, TEXT, 1, _receipt(id, bobs.give));
        vm.stopPrank();

        assertEq(signals.balanceOf(alice, DOWN), 1);
        assertEq(usd.balanceOf(erin), HELD - 2 * WHOLE);
    }

    /// Nobody speaks for bob without bob's key. A signature by another key, bob's signature of the
    /// same word under Core's domain or under Signals' name with Core's address, the signature bob
    /// put on his Give, a signature cut short, one with its last byte changed, empty bytes and
    /// plain noise all say nothing.
    function test_attack_aForgedOrWrongKeySignatureSaysNothing() public {
        uint256 id = _raise();
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        bytes memory good = _sign(bobKey, _wordDigest(id, bobs.give, TEXT));
        bytes memory cut = new bytes(64);
        bytes memory bent = bytes.concat(good);
        for (uint256 index; index < 64; ++index) {
            cut[index] = good[index];
        }
        bent[64] = bytes1(uint8(bent[64]) ^ 1);

        bytes[8] memory forged = [
            _sign(shillKey, _wordDigest(id, bobs.give, TEXT)),
            _sign(bobKey, _downDigest(id, bobs.give, TEXT, "aHand", "core", address(core))),
            _sign(bobKey, _downDigest(id, bobs.give, TEXT, "aHand", "signals", address(core))),
            bobs.giverSig,
            cut,
            bent,
            bytes(""),
            abi.encodePacked(keccak256("noise"), keccak256("more noise"), uint8(27))
        ];
        for (uint256 index; index < forged.length; ++index) {
            vm.prank(shill);
            vm.expectRevert(AHandSignals.NotOwnWord.selector);
            signals.downAsker(id, _noShakes(), bobs, forged[index], TEXT, 1, _receipt(id, bobs.give));
        }

        assertEq(signals.balanceOf(alice, DOWN), 0);
        assertEq(usd.balanceOf(shill), HELD);
        vm.prank(shill);
        signals.downAsker(id, _noShakes(), bobs, good, TEXT, 1, _receipt(id, bobs.give));
        assertEq(signals.balanceOf(alice, DOWN), 1);
    }

    /// A helper that is a contract confirms its owner's signatures, a word is said with them, and
    /// then the contract disowns every signature. The word stands: alice keeps the 👎 and the
    /// whole token, and nothing takes the word back, though Core would no longer accept the same
    /// Give and the same word could not be said again on a twin Hand.
    function test_attack_aContractHelperThatDisownsItsSignaturesAfterTheWordLeavesTheWordStanding() public {
        (address accountOwner, uint256 ownerKey) = makeAddrAndKey("account owner");
        DisowningAccount account = new DisowningAccount(accountOwner);
        uint256 id = _raise();
        uint256 twin = _raise();
        _thank(id);
        _thank(twin);
        SignedGive memory accounts = _accountsGive(id, address(account), ownerKey);
        SignedGive memory twins = _accountsGive(twin, address(account), ownerKey);
        bytes memory wordSig = _sign(ownerKey, _wordDigest(id, accounts.give, TEXT));
        bytes memory twinSig = _sign(ownerKey, _wordDigest(twin, twins.give, TEXT));
        uint256 aliceBefore = usd.balanceOf(alice);

        vm.prank(erin);
        signals.downAsker(id, _noShakes(), accounts, wordSig, TEXT, 1, _receipt(id, accounts.give));
        account.disown();

        assertEq(signals.balanceOf(alice, DOWN), 1);
        assertEq(usd.balanceOf(alice), aliceBefore + WHOLE);
        (bool againstAsker,) = signals.said(id);
        assertTrue(againstAsker);
        vm.expectRevert(AHandCore.InvalidGiverSig.selector);
        core.checkGive(id, _noShakes(), accounts);
        vm.prank(erin);
        vm.expectRevert(AHandCore.InvalidGiverSig.selector);
        signals.downAsker(twin, _noShakes(), twins, twinSig, TEXT, 1, _receipt(twin, twins.give));
    }

    /// The Give of the contract `account` for Hand `id`, signed for it with `ownerKey`.
    function _accountsGive(uint256 id, address account, uint256 ownerKey) internal view returns (SignedGive memory) {
        Give memory give = Give(account, account, 10_000, bytes32(0), "the account's answer");
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        return SignedGive(give, _sign(ROOT_PK, digest), _sign(ownerKey, digest));
    }

    /// Nobody gave alice a good answer, the Hand ran out and was refunded. The shill with the
    /// link marks her all the same, for the same two whole tokens.
    function test_attack_aRefundedHandWithNoGoodAnswerTakesAWord() public {
        uint256 id = _raise();
        SignedGive memory made = _signedGive(id, shillKey, "no answer at all");
        vm.warp(expiry);
        core.refund(id);
        uint256 aliceBefore = usd.balanceOf(alice);

        vm.prank(shill);
        signals.downAsker(id, _noShakes(), made, "", TEXT, 1, _receipt(id, made.give));
        _spent("shill_marksARefundedHand");

        assertEq(signals.balanceOf(alice, DOWN), 1);
        assertEq(usd.balanceOf(alice), aliceBefore + WHOLE);
        assertEq(usd.balanceOf(shill), HELD - 2 * WHOLE);
    }

    /// The thirty days run from the close, and a Hand past its expiry is closed only when someone
    /// refunds it, which anyone may do at any time. A Hand alice left unrefunded for a year is
    /// refunded by the shill, who then has thirty days for its word. A Hand she refunded at its
    /// expiry takes no word thirty-one days later.
    function test_attack_theWindowOfAnExpiredHandStartsWhenAnyoneRefundsIt() public {
        uint256 left = _raise();
        uint256 refunded = _raise();
        SignedGive memory leftGive = _signedGive(left, shillKey, "no answer at all");
        SignedGive memory refundedGive = _signedGive(refunded, shillKey, "no answer at all");
        vm.warp(expiry);
        core.refund(refunded);

        vm.warp(uint256(expiry) + 365 days);
        vm.startPrank(shill);
        vm.expectRevert(AHandSignals.WordTooLate.selector);
        signals.downAsker(refunded, _noShakes(), refundedGive, "", TEXT, 1, _receipt(refunded, refundedGive.give));
        core.refund(left);
        vm.warp(block.timestamp + 30 days);
        signals.downAsker(left, _noShakes(), leftGive, "", TEXT, 1, _receipt(left, leftGive.give));
        vm.stopPrank();

        assertEq(signals.balanceOf(alice, DOWN), 1);
    }

    /// A raiser that is a contract cannot keep a plain token from reaching it: it is marked like
    /// any other account.
    function test_attack_aRaiserThatIsAContractIsMarkedLikeAnyOther() public {
        ContractRaiser raiser = new ContractRaiser(alice);
        uint256 id = _raisedAndThankedBy(raiser, usd);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        raiser.setRefuses(true);

        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));

        assertEq(signals.balanceOf(address(raiser), DOWN), 1);
        assertEq(usd.balanceOf(address(raiser)), WHOLE);
    }

    /// The contract `raiser` raises a Hand of 100 whole tokens of `token`, whose list names the
    /// inbox key, and thanks carol's Give.
    function _raisedAndThankedBy(ContractRaiser raiser, MockUSD token) internal returns (uint256 id) {
        (bytes32[] memory names, bytes32[] memory values, bytes32 dataHash) = _dataNaming(address(0));
        token.mint(address(raiser), REWARD);
        raiser.run(address(token), abi.encodeCall(token.approve, (address(core), REWARD)));
        id = abi.decode(
            raiser.run(
                address(core),
                abi.encodeCall(core.raise, (address(token), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, 0, dataHash))
            ),
            (uint256)
        );
        _noted(id, names, values);
        SignedGive memory carols = _signedGive(id, carolKey, "carol's answer");
        raiser.run(address(core), abi.encodeCall(core.thank, (id, _noShakes(), carols, bytes32(0))));
    }

    /// The whole token for the marked account is a condition of the word, so an account that the
    /// measure will not pay cannot be marked. With a measure that tells the receiver of a payment,
    /// a raiser that is a contract refuses the token and with it every word against it.
    function test_attack_aRaiserThatRefusesTheMeasureInItsHookCannotBeMarked() public {
        HookToken hooked = new HookToken();
        vm.prank(owner);
        signals.setMeasure(IERC20(address(hooked)));
        ContractRaiser raiser = new ContractRaiser(alice);
        uint256 id = _raisedAndThankedBy(raiser, hooked);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        _holdsAndApproves(hooked, bob);
        hooked.setHooked(address(raiser), true);
        raiser.setRefuses(true);

        vm.prank(bob);
        vm.expectRevert(ContractRaiser.Refused.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));

        assertEq(signals.balanceOf(address(raiser), DOWN), 0);
        assertEq(hooked.balanceOf(bob), HELD);
    }

    /// A measure that keeps a list of blocked accounts, as the large dollar tokens do, will not
    /// pay a raiser on that list: no word is said against it while it is blocked, and the thirty
    /// days go on meanwhile. Unblocked within them, it is marked.
    function test_attack_aRaiserTheMeasureBlocksCannotBeMarkedWhileBlocked() public {
        BlacklistToken listing = new BlacklistToken();
        vm.prank(owner);
        signals.setMeasure(IERC20(address(listing)));
        uint256 id = _raise(listing, REWARD, address(0));
        uint256 late = _raise(listing, REWARD, address(0));
        _thank(id);
        _thank(late);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        SignedGive memory bobsLate = _signedGive(late, bobKey, "bob's answer");
        _holdsAndApproves(listing, bob);
        listing.setBlocked(alice, true);

        vm.prank(bob);
        vm.expectRevert(bytes("BLACKLISTED"));
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));
        assertEq(signals.balanceOf(alice, DOWN), 0);

        vm.warp(block.timestamp + 30 days);
        listing.setBlocked(alice, false);
        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));
        assertEq(signals.balanceOf(alice, DOWN), 1);

        listing.setBlocked(alice, true);
        vm.warp(block.timestamp + 1);
        listing.setBlocked(alice, false);
        vm.prank(bob);
        vm.expectRevert(AHandSignals.WordTooLate.selector);
        signals.downAsker(late, _noShakes(), bobsLate, "", TEXT, 1, _receipt(late, bobsLate.give));
    }

    /// While the owner's measure is a token that takes a fee, or one that answers false and moves
    /// nothing, no word is said by anyone, and nobody pays. The thirty days go on meanwhile: a
    /// Hand closed under such a measure for that long never takes its words. A measure that
    /// answers nothing and moves the amount is taken.
    function test_attack_aMeasureThatTakesAFeeOrAnswersFalseTakesNoWord() public {
        uint256 id = _raise();
        Give memory give = _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        LateReceiverFeeToken receiverFee = new LateReceiverFeeToken();
        LateSenderFeeToken senderFee = new LateSenderFeeToken();
        SaysFalseToken saysFalse = new SaysFalseToken();
        _holdsAndApproves(receiverFee, bob);
        _holdsAndApproves(senderFee, bob);
        _holdsAndApproves(saysFalse, bob);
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
        _setMeasure(address(saysFalse));
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(SafeERC20.SafeERC20FailedOperation.selector, address(saysFalse)));
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));
        assertEq(receiverFee.balanceOf(bob), HELD);
        assertEq(senderFee.balanceOf(bob), HELD);

        vm.warp(block.timestamp + 30 days + 1);
        _setMeasure(address(usd));
        vm.prank(bob);
        vm.expectRevert(AHandSignals.WordTooLate.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));
        vm.prank(alice);
        vm.expectRevert(AHandSignals.WordTooLate.selector);
        signals.downGiver(id, give, TEXT, 1);
        assertEq(signals.balanceOf(alice, DOWN), 0);
    }

    /// A measure whose `transferFrom` answers nothing, as some old dollar tokens do, is taken:
    /// the word is said and both whole tokens arrive.
    function test_attack_aMeasureThatAnswersNothingTakesTheWord() public {
        uint256 id = _raise();
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        NoReturnToken silent = new NoReturnToken();
        silent.mint(bob, 2 * WHOLE);
        vm.prank(bob);
        silent.approve(address(signals), 2 * WHOLE);
        _setMeasure(address(silent));

        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));

        assertEq(signals.balanceOf(alice, DOWN), 1);
        assertEq(silent.balanceOf(alice), WHOLE);
        assertEq(silent.balanceOf(donee), WHOLE);
        assertEq(silent.balanceOf(bob), 0);
    }

    /// The owner names `token` as the measure.
    function _setMeasure(address token) internal {
        vm.prank(owner);
        signals.setMeasure(IERC20(token));
    }

    /// The owner names another measure between the thank and the words. Bob's word is paid in
    /// the new measure, one whole token of it to each side whatever it is worth. And alice has
    /// lost her word against carol: the Hand is not in the measure any more.
    function test_attack_aMeasureNamedAfterTheThankDropsTheWordAgainstTheGiver() public {
        uint256 id = _raise();
        Give memory give = _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");

        MockDollar18 dollar = new MockDollar18();
        dollar.mint(bob, 2e18);
        dollar.mint(alice, 1e18);
        vm.prank(bob);
        dollar.approve(address(signals), type(uint256).max);
        vm.prank(alice);
        dollar.approve(address(signals), type(uint256).max);
        _setMeasure(address(dollar));

        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));
        vm.prank(alice);
        vm.expectRevert(AHandSignals.TokenNotMeasure.selector);
        signals.downGiver(id, give, TEXT, 1);

        assertEq(signals.balanceOf(alice, DOWN), 1);
        assertEq(signals.balanceOf(carol, DOWN), 0);
        assertEq(dollar.balanceOf(bob), 0);
        assertEq(dollar.balanceOf(alice), 2e18);
        assertEq(dollar.balanceOf(donee), 1e18);
        assertEq(usd.balanceOf(bob), HELD);
    }

    /// A donee taken off the list stops only the words sent to it: the same word goes to another
    /// listed donee. With no donee left on the list no word is said by anyone, which is the
    /// owner's to decide.
    function test_attack_aDoneeTakenOffTheListStopsOnlyWordsToIt() public {
        uint256 id = _raise();
        uint256 next = _raise();
        Give memory give = _thank(id);
        _thank(next);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        SignedGive memory bobsNext = _signedGive(next, bobKey, "bob's answer");
        address anotherDonee = makeAddr("another donee");
        vm.startPrank(owner);
        uint256 another = signals.addDonee(anotherDonee);
        signals.removeDonee(1);
        vm.stopPrank();

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, another, _receipt(id, bobs.give));
        vm.stopPrank();
        assertEq(usd.balanceOf(donee), 0);
        assertEq(usd.balanceOf(anotherDonee), WHOLE);

        vm.prank(owner);
        signals.removeDonee(another);
        vm.prank(bob);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.downAsker(next, _noShakes(), bobsNext, "", TEXT, another, _receipt(next, bobsNext.give));
        vm.prank(alice);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.downGiver(id, give, TEXT, another);
    }

    /// The one who sends a word is never its donee, but the helper can be: when the owner listed
    /// bob as a donee and another account sends the word bob signed, the second whole token comes
    /// to bob. With both accounts his own, his word costs him one whole token, not two.
    function test_attack_theDoneeIsNeverTheSenderButMayBeTheHelper() public {
        uint256 id = _raise();
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        bytes memory wordSig = _sign(bobKey, _wordDigest(id, bobs.give, TEXT));
        vm.startPrank(owner);
        uint256 bobsNumber = signals.addDonee(bob);
        uint256 erinsNumber = signals.addDonee(erin);
        vm.stopPrank();

        vm.prank(bob);
        vm.expectRevert(AHandSignals.InexactTransfer.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, bobsNumber, _receipt(id, bobs.give));
        vm.prank(erin);
        vm.expectRevert(AHandSignals.InexactTransfer.selector);
        signals.downAsker(id, _noShakes(), bobs, wordSig, TEXT, erinsNumber, _receipt(id, bobs.give));

        vm.prank(erin);
        signals.downAsker(id, _noShakes(), bobs, wordSig, TEXT, bobsNumber, _receipt(id, bobs.give));

        assertEq(signals.balanceOf(alice, DOWN), 1);
        assertEq(usd.balanceOf(erin), HELD - 2 * WHOLE);
        assertEq(usd.balanceOf(bob), HELD + WHOLE);
        assertEq(usd.balanceOf(bob) + usd.balanceOf(erin), 2 * HELD - WHOLE);
    }

    /// The signed word names no donee and no sender: whoever sees it first can send it, pays for
    /// it, and chooses which listed donee gets the second whole token. Bob's own sending of it
    /// then fails, and he pays nothing.
    function test_attack_whoeverSendsASignedWordFirstChoosesItsDonee() public {
        uint256 id = _raise();
        _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        bytes memory wordSig = _sign(bobKey, _wordDigest(id, bobs.give, TEXT));
        address anotherDonee = makeAddr("another donee");
        vm.prank(owner);
        uint256 another = signals.addDonee(anotherDonee);

        vm.prank(erin);
        signals.downAsker(id, _noShakes(), bobs, wordSig, TEXT, another, _receipt(id, bobs.give));
        vm.prank(bob);
        vm.expectRevert(AHandSignals.AlreadySaid.selector);
        signals.downAsker(id, _noShakes(), bobs, wordSig, TEXT, 1, _receipt(id, bobs.give));

        assertEq(usd.balanceOf(anotherDonee), WHOLE);
        assertEq(usd.balanceOf(donee), 0);
        assertEq(usd.balanceOf(erin), HELD - 2 * WHOLE);
        assertEq(usd.balanceOf(bob), HELD);
    }

    /// A raiser marks an honest helper for a thank of exactly one whole token: the reward, one
    /// whole token to a donee and the gas of a raise, a thank and a word. For a thank one unit
    /// short of a whole token there is no word. The helper cannot keep clear by answering only
    /// Hands under one whole token: the raiser adds to the reward before the thank.
    function test_attack_theRaiserMarksAnHonestHelperForAThankOfExactlyOneWholeToken() public {
        uint256 aliceBefore = usd.balanceOf(alice);
        vm.prank(alice);
        uint256 id = core.raise(address(usd), WHOLE, expiry, vm.addr(ROOT_PK), GAS_K, 0, bytes32(0));
        uint256 gas = vm.lastFrameGas().gasTotalUsed;
        SignedGive memory carols = _signedGive(id, carolKey, "carol's answer");
        vm.prank(alice);
        core.thank(id, _noShakes(), carols, bytes32(0));
        gas += vm.lastFrameGas().gasTotalUsed;
        vm.prank(alice);
        signals.downGiver(id, carols.give, TEXT, 1);
        gas += vm.lastFrameGas().gasTotalUsed;
        vm.snapshotValue("raiser_raiseThankAndMarkTheHelper", gas);

        assertEq(signals.balanceOf(carol, DOWN), 1);
        assertEq(usd.balanceOf(carol), WHOLE);
        assertEq(usd.balanceOf(alice), aliceBefore - 2 * WHOLE);
        assertEq(usd.balanceOf(donee), WHOLE);

        uint256 short = _raise(usd, WHOLE - 1, address(0));
        Give memory shortGive = _thank(short);
        vm.prank(alice);
        vm.expectRevert(AHandSignals.BelowWhole.selector);
        signals.downGiver(short, shortGive, TEXT, 1);

        uint256 topped = _raise(usd, WHOLE - 1, address(0));
        vm.prank(alice);
        core.fund(topped, 1);
        Give memory toppedGive = _thank(topped);
        vm.prank(alice);
        signals.downGiver(topped, toppedGive, TEXT, 1);
        assertEq(signals.balanceOf(carol, DOWN), 2);
    }

    /// A route whose shaker keeps almost everything leaves the helper under one whole token, and
    /// no word weighs against it, however large the reward. When the shaker keeps 99 % of a
    /// hundred, the helper got exactly one whole token and is marked; with the shaker the raiser's
    /// own account, that word cost the raiser two whole tokens of the hundred, as on a Hand of one.
    function test_attack_aRouteThatLeavesTheHelperUnderOneWholeTokenTakesNoWordAgainstIt() public {
        address alicesShaker = makeAddr("alice's other account");
        uint256 under = _raise();
        Give memory underGive = _thankAlongOneShake(under, 99, alicesShaker);
        assertEq(usd.balanceOf(carol), 990_000);
        uint256 exact = _raise();
        Give memory exactGive = _thankAlongOneShake(exact, 100, alicesShaker);
        assertEq(usd.balanceOf(carol), 990_000 + WHOLE);
        uint256 aliceBefore = usd.balanceOf(alice);

        vm.startPrank(alice);
        vm.expectRevert(AHandSignals.BelowWhole.selector);
        signals.downGiver(under, underGive, TEXT, 1);
        signals.downGiver(exact, exactGive, TEXT, 1);
        vm.stopPrank();

        assertEq(signals.balanceOf(carol, DOWN), 1);
        assertEq(usd.balanceOf(alicesShaker), 99_010_000 + 99 * WHOLE);
        assertEq(usd.balanceOf(alice), aliceBefore - WHOLE);
    }

    /// The word marks whoever stands for the asking side when it is said. Alice's Hand names dave
    /// as its author, but dave is not recorded yet when bob speaks: alice is marked and paid. Dave
    /// is recorded afterwards, the mark stays on alice, and the Hand takes no second word that
    /// would reach dave.
    function test_attack_anAuthorRecordedAfterTheWordLeavesTheMarkOnTheRaiser() public {
        address dave = makeAddr("dave");
        (bytes32[] memory names, bytes32[] memory values,) = _dataNaming(dave);
        uint256 id = _raise(usd, REWARD, dave);
        Give memory give = _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        SignedGive memory shills = _signedGive(id, shillKey, "no answer at all");
        uint256 aliceBefore = usd.balanceOf(alice);

        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));
        vm.prank(dave);
        signals.mintThankByAuthor(id, give, names, values, "");
        vm.prank(shill);
        vm.expectRevert(AHandSignals.AlreadySaid.selector);
        signals.downAsker(id, _noShakes(), shills, "", TEXT, 1, _receipt(id, shills.give));

        assertEq(signals.balanceOf(alice, DOWN), 1);
        assertEq(signals.balanceOf(dave, DOWN), 0);
        assertEq(usd.balanceOf(alice), aliceBefore + WHOLE);
        assertEq(usd.balanceOf(dave), 0);
    }

    /// A raiser keeps every 👎 off its own account by naming an account it will never use again
    /// as the Hand's author. It sees bob's word waiting, has that account take the thank's Signals
    /// first, and bob's word marks that account: the raiser's account stays clean, and bob's
    /// whole token lands in the raiser's other pocket. It costs the raiser the gas of one mint and
    /// the 🙏 of this Hand, which goes to the same account.
    function test_attack_aThrowawayAuthorRecordedFirstTakesTheMarkInsteadOfTheRaiser() public {
        address throwaway = makeAddr("alice's throwaway account");
        (bytes32[] memory names, bytes32[] memory values,) = _dataNaming(throwaway);
        uint256 id = _raise(usd, REWARD, throwaway);
        Give memory give = _thank(id);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        uint256 aliceBefore = usd.balanceOf(alice);

        vm.prank(throwaway);
        signals.mintThankByAuthor(id, give, names, values, "");
        _spent("raiser_recordsAThrowawayAuthor");
        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));

        assertEq(signals.balanceOf(alice, DOWN), 0);
        assertEq(signals.balanceOf(throwaway, DOWN), 1);
        assertEq(usd.balanceOf(throwaway), WHOLE);
        assertEq(usd.balanceOf(alice), aliceBefore);
        assertEq(usd.balanceOf(bob), HELD - 2 * WHOLE);
        assertEq(signals.balanceOf(throwaway, signals.SIGNAL_THANK()), 1);
        assertEq(signals.balanceOf(alice, signals.SIGNAL_THANK()), 0);
    }

    /// The asking side fills the Hand's one place itself: alice has the link, so an account of
    /// hers signs a Give and says a word of her choosing against her. She still gets the 👎, one
    /// of the two whole tokens comes back to her, and the helper she passed over finds the place
    /// taken: his text is never said. It cost her one whole token and the gas.
    function test_attack_theAskingSideTakesTheOnePlaceWithAWordOfItsOwn() public {
        uint256 id = _raise();
        _thank(id);
        (address puppet, uint256 puppetKey) = makeAddrAndKey("alice's other account");
        _holdsAndApproves(usd, puppet);
        SignedGive memory puppets = _signedGive(id, puppetKey, "nothing");
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        uint256 both = usd.balanceOf(alice) + usd.balanceOf(puppet);

        vm.prank(puppet);
        signals.downAsker(id, _noShakes(), puppets, "", bytes32(0), 1, _receipt(id, puppets.give));
        vm.prank(bob);
        vm.expectRevert(AHandSignals.AlreadySaid.selector);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));

        assertEq(signals.balanceOf(alice, DOWN), 1);
        assertEq(usd.balanceOf(alice) + usd.balanceOf(puppet), both - WHOLE);
        assertEq(usd.balanceOf(bob), HELD);
    }

    /// Both words on one Hand, with two helpers passed over and the raiser: bob's word marks
    /// alice, dan's is refused, alice's marks carol, and a second one of hers is refused. The
    /// Hand ends with one 👎 on each side; bob is out two whole tokens, alice one on balance, the
    /// donee has two, and dan and carol paid nothing.
    function test_attack_bothWordsOnOneHandByTwoHelpersAndTheAsker() public {
        uint256 id = _raise();
        Give memory give = _thank(id);
        (address dan, uint256 danKey) = makeAddrAndKey("dan");
        _holdsAndApproves(usd, dan);
        SignedGive memory bobs = _signedGive(id, bobKey, "bob's answer");
        SignedGive memory dans = _signedGive(id, danKey, "dan's answer");
        uint256 aliceBefore = usd.balanceOf(alice);

        vm.prank(bob);
        signals.downAsker(id, _noShakes(), bobs, "", TEXT, 1, _receipt(id, bobs.give));
        vm.prank(dan);
        vm.expectRevert(AHandSignals.AlreadySaid.selector);
        signals.downAsker(id, _noShakes(), dans, "", TEXT, 1, _receipt(id, dans.give));
        vm.prank(alice);
        signals.downGiver(id, give, TEXT, 1);
        _spent("raiser_marksTheGiverAfterBeingMarked");
        vm.prank(alice);
        vm.expectRevert(AHandSignals.AlreadySaid.selector);
        signals.downGiver(id, give, keccak256("another text"), 1);

        assertEq(signals.balanceOf(alice, DOWN), 1);
        assertEq(signals.balanceOf(carol, DOWN), 1);
        assertEq(signals.balanceOf(bob, DOWN), 0);
        assertEq(signals.balanceOf(dan, DOWN), 0);
        assertEq(usd.balanceOf(bob), HELD - 2 * WHOLE);
        assertEq(usd.balanceOf(dan), HELD);
        assertEq(usd.balanceOf(alice), aliceBefore);
        assertEq(usd.balanceOf(carol), REWARD);
        assertEq(usd.balanceOf(donee), 2 * WHOLE);
    }
}
