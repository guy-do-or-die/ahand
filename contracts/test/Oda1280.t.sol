// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test, stdError} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {BasicToken} from "./mocks/BasicToken.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {MockDollar18} from "./mocks/MockDollar18.sol";
import {shakeStructHash, giveStructHash, authorStructHash, digestOf} from "./Helpers.sol";

/// A contract account that confirms any digest at all (ERC-1271), until it is told to stop.
contract YesAccount {
    bool public no;

    function stop() external {
        no = true;
    }

    function isValidSignature(bytes32, bytes calldata) external view returns (bytes4) {
        return no ? bytes4(0) : this.isValidSignature.selector;
    }
}

/// A token of any balance, for a Hand whose reward is beyond what any real token holds.
contract HugeToken is BasicToken {
    uint8 public constant decimals = 18;
}

/// Claims of an outside review of AHandSignals, each checked against the code: a test that fails
/// shows a harm the code allows; a test named `_pinned` pins a behaviour that is meant.
contract Oda1280Test is Test {
    uint256 constant REWARD = 100e6;
    uint16 constant GAS_K = 200;
    uint256 constant ROOT_PK = 0xA0A0;
    uint256 constant NEXT_PK = 0xB0B0;
    uint256 constant RECEIPT_PK = 0x1AB0C5;
    bytes32 constant TEXT = keccak256("what the objection says");
    bytes32 constant REPLY = keccak256("Reply(uint256 handId,address helper,uint256 reward,bytes32 dataHash)");

    AHandCore core;
    AHandSignals signals;
    MockUSD usd;
    address owner = makeAddr("owner");
    address alice; // the raiser
    address bob; // a helper
    address carol; // the giver
    uint256 carolKey;
    address dave; // the author a Hand's data names
    uint256 daveKey;
    address erin; // another raiser
    address donee = makeAddr("donee");
    ISwapRouter02 swapRouter = ISwapRouter02(makeAddr("swap router"));
    IPoolManager poolManager = IPoolManager(makeAddr("pool manager"));
    uint40 expiry;
    bytes32[] none; // no list: what `mintThank` is shown for a Hand without data

    function setUp() public {
        alice = makeAddr("alice");
        bob = makeAddr("bob");
        erin = makeAddr("erin");
        (carol, carolKey) = makeAddrAndKey("carol");
        (dave, daveKey) = makeAddrAndKey("dave");
        core = new AHandCore();
        usd = new MockUSD();
        signals = new AHandSignals(
            core, owner, IERC20(address(usd)), swapRouter, poolManager, IAHandSignalsMeta(makeAddr("meta"))
        );
        expiry = uint40(block.timestamp + 30 days);
        vm.prank(owner);
        signals.addDonee(donee);
        address[5] memory all = [alice, bob, carol, dave, erin];
        for (uint256 index; index < all.length; ++index) {
            _holds(usd, all[index]);
        }
    }

    function _holds(BasicToken token, address account) internal {
        token.mint(account, 1_000_000e6);
        vm.startPrank(account);
        token.approve(address(core), type(uint256).max);
        token.approve(address(signals), type(uint256).max);
        vm.stopPrank();
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _word(address account) internal pure returns (bytes32) {
        return bytes32(uint256(uint160(account)));
    }

    function _dataHashOf(bytes32[] memory names, bytes32[] memory values) internal pure returns (bytes32) {
        return keccak256(abi.encode(keccak256("aHand.data/1"), names, values));
    }

    /// A list naming `author` and the receipt key `key`, sorted.
    function _list(
        address author,
        address key
    ) internal pure returns (bytes32[] memory names, bytes32[] memory values) {
        names = new bytes32[](2);
        values = new bytes32[](2);
        (names[0], values[0]) = ("author", _word(author));
        (names[1], values[1]) = ("reply.a1", _word(key));
    }

    function _signalsDomain() internal view returns (bytes32) {
        (, string memory name, string memory version, uint256 chainId, address verifying,,) = signals.eip712Domain();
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

    function _signed712(uint256 key, bytes32 structHash) internal view returns (bytes memory) {
        return _sign(key, keccak256(abi.encodePacked("\x19\x01", _signalsDomain(), structHash)));
    }

    /// Dave's consent to get the thank of Hand `id`: `Author(hand)`, the Hand as Core keeps it.
    function _consent(uint256 id) internal view returns (bytes memory) {
        return _signed712(daveKey, authorStructHash(core, id));
    }

    function _receipt(
        uint256 id,
        address helper,
        uint256 reward,
        bytes32[] memory names,
        bytes32[] memory values
    ) internal view returns (AHandSignals.Receipt memory) {
        bytes memory sig = _signed712(
            RECEIPT_PK, keccak256(abi.encode(REPLY, id, helper, reward, _dataHashOf(names, values)))
        );
        return AHandSignals.Receipt(reward, sig, names, values);
    }

    /// `raiser` raises a Hand in `token` with `reward` and data `dataHash`.
    function _raise(address raiser, address token, uint256 reward, bytes32 dataHash) internal returns (uint256 id) {
        vm.prank(raiser);
        id = core.raise(token, reward, expiry, vm.addr(ROOT_PK), GAS_K, 0, dataHash);
    }

    /// `raiser` thanks `signer`'s Give, paying `payee`, at the end of an empty route.
    function _thank(
        address raiser,
        uint256 id,
        address signer,
        uint256 signerKey,
        address payee
    ) internal returns (Give memory give) {
        give = Give(signer, payee, 10_000, bytes32(0), "an answer");
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        bytes memory giverSig = signerKey == 0 ? bytes("") : _sign(signerKey, digest);
        vm.prank(raiser);
        core.thank(id, new SignedShake[](0), SignedGive(give, _sign(ROOT_PK, digest), giverSig), bytes32(0));
    }

    // ---------------------------------------------------------------------------------------
    // L-1: downGiver is priced on the whole reward

    /// The giver signed a claim of one basis point; the raiser funded the Hand tenfold after the
    /// Give was signed and kept the rest through its own Shake. The objection against the giver
    /// still costs, and weighs, 1 % of the whole reward: a hundred times what the thank left it.
    /// The whitepaper and the NatSpec of `downGiver` say this; the contract header, `Down`'s
    /// `base` and `_checkGiverObjection`'s @dev still say "what the thank left the giver".
    function test_oda1280_L1_downGiverPricedOnTheWholeReward_pinned() public {
        uint256 id = _raise(alice, address(usd), REWARD, bytes32(0));
        SignedShake[] memory shakes = new SignedShake[](1);
        shakes[0].shake = Shake(vm.addr(NEXT_PK), makeAddr("alice's second address"), 10_000, 1, bytes32(0));
        shakes[0].keySig = _sign(ROOT_PK, digestOf(address(core), shakeStructHash(core, id, shakes[0].shake)));
        (,, bytes32 routeHash) = core.checkRoute(id, shakes);
        Give memory give = Give(carol, carol, 1, routeHash, "an answer");
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        SignedGive memory signedGive = SignedGive(give, _sign(NEXT_PK, digest), _sign(carolKey, digest));

        vm.startPrank(alice);
        core.fund(id, 900e6);
        uint256 carolBefore = usd.balanceOf(carol);
        core.thank(id, shakes, signedGive, bytes32(0));
        signals.downGiver(id, give, false, 1, TEXT);
        vm.stopPrank();

        assertEq(usd.balanceOf(carol) - carolBefore, 1_000e6 / 10_000); // what the thank left her: 0.1
        assertEq(usd.balanceOf(donee), 10e6); // what the objection cost: 1 % of 1 000
        assertEq(signals.objected(carol), 10e6);
        assertEq(signals.balanceOf(carol, 6), 3);
    }

    // ---------------------------------------------------------------------------------------
    // L-2: the price of an objection against a raiser is the reward its receipt names

    /// A receipt naming 99 units checks as valid, and can never carry weight: `downAsker`
    /// refuses it with `ZeroObjection`. `checkReceipt` is not asked about the price, as its
    /// NatSpec says; the helper sees the reward it accepts.
    function test_oda1280_L2_checkReceiptPassesAWeightlessReceipt_pinned() public {
        (bytes32[] memory names, bytes32[] memory values) = _list(dave, vm.addr(RECEIPT_PK));
        uint256 id = _raise(alice, address(usd), REWARD, _dataHashOf(names, values));
        AHandSignals.Receipt memory receipt = _receipt(id, bob, 99, names, values);

        assertEq(signals.checkReceipt(id, bob, 99, receipt.sig, names, values), bytes4(0));

        _thank(alice, id, carol, carolKey, carol);
        vm.prank(bob);
        vm.expectRevert(AHandSignals.ZeroObjection.selector);
        signals.downAsker(id, receipt, false, 1, TEXT);
    }

    // ---------------------------------------------------------------------------------------
    // L-3: the asker is first-come

    /// Anyone holding the author's consent records the author before the raiser's donation and
    /// objection land: the raiser's donation is refused `NotADonor` and its objection against
    /// the giver `NotAsker`, and the asking side waits for the author, who donates and is
    /// counted. The Hand's data named the author, and the author consented: the raiser chose
    /// this.
    function test_oda1280_L3_theAuthorIsRecordedFirst_pinned() public {
        (bytes32[] memory names, bytes32[] memory values) = _list(dave, vm.addr(RECEIPT_PK));
        uint256 id = _raise(alice, address(usd), REWARD, _dataHashOf(names, values));
        Give memory give = _thank(alice, id, carol, carolKey, carol);
        bytes memory consent = _consent(id);

        vm.prank(carol); // the giver relays the author's consent first
        signals.mintThankByAuthor(id, give, names, values, consent);

        vm.startPrank(alice);
        vm.expectRevert(AHandSignals.NotADonor.selector);
        signals.donate(id, give, 1, 8e6);
        vm.expectRevert(AHandSignals.NotAsker.selector);
        signals.downGiver(id, give, false, 1, TEXT);
        vm.stopPrank();
        vm.prank(dave);
        signals.donate(id, give, 1, 8e6);

        assertEq(signals.counted(dave), 4e6);
        assertEq(signals.counted(alice), 0);
    }

    // ---------------------------------------------------------------------------------------
    // L-4: Author and Reply name the Hand by number and data hash only

    /// The author signs its consent for Hand N with data D, raised by alice. The raise is undone
    /// by a reorg; erin copies D and gets N, thanks a Give of her own and relays the consent. The
    /// consent names alice's Hand itself, so it does not pass on erin's twin: refused
    /// `NoConsent`, and nobody is recorded there.
    function test_oda1280_L4_authorConsentFailsOnAReorgedTwin() public {
        (bytes32[] memory names, bytes32[] memory values) = _list(dave, vm.addr(RECEIPT_PK));
        bytes32 dataHash = _dataHashOf(names, values);
        uint256 before = vm.snapshotState();
        uint256 id = _raise(alice, address(usd), REWARD, dataHash);
        bytes memory consent = _consent(id);
        vm.revertToState(before);

        (address erinsGiver, uint256 erinsGiverKey) = makeAddrAndKey("erin's second address");
        uint256 twin = _raise(erin, address(usd), 0, dataHash);
        assertEq(twin, id);
        Give memory give = _thank(erin, twin, erinsGiver, erinsGiverKey, erinsGiver);

        vm.prank(erin);
        vm.expectRevert(AHandSignals.NoConsent.selector);
        signals.mintThankByAuthor(twin, give, names, values, consent);
        (address asker,) = signals.minted(twin);
        assertEq(asker, address(0));
    }

    /// The other side of L-4: the consent dave signs for erin's own Hand, by the same type,
    /// passes there, relayed by anyone, and records dave.
    function test_oda1280_L4_authorConsentPassesOnItsOwnHand() public {
        (bytes32[] memory names, bytes32[] memory values) = _list(dave, vm.addr(RECEIPT_PK));
        (address erinsGiver, uint256 erinsGiverKey) = makeAddrAndKey("erin's second address");
        uint256 id = _raise(erin, address(usd), 0, _dataHashOf(names, values));
        Give memory give = _thank(erin, id, erinsGiver, erinsGiverKey, erinsGiver);

        bytes memory consent = _consent(id);

        vm.prank(erin);
        signals.mintThankByAuthor(id, give, names, values, consent);

        (address asker,) = signals.minted(id);
        assertEq(asker, dave);
        assertEq(signals.balanceOf(dave, 4), 1);
    }

    /// The receipt half of L-4: a receipt carried to a twin with the same number and data passes
    /// there, but it marks only the twin's raiser, who copied the whole list, the receipt key of
    /// another raiser included. Nobody else is marked.
    function test_oda1280_L4_aReceiptOnATwinMarksOnlyTheCopier() public {
        (bytes32[] memory names, bytes32[] memory values) = _list(dave, vm.addr(RECEIPT_PK));
        bytes32 dataHash = _dataHashOf(names, values);
        uint256 before = vm.snapshotState();
        uint256 id = _raise(alice, address(usd), REWARD, dataHash);
        AHandSignals.Receipt memory receipt = _receipt(id, bob, REWARD, names, values);
        vm.revertToState(before);

        uint256 twin = _raise(erin, address(usd), REWARD, dataHash);
        _thank(erin, twin, carol, carolKey, carol);
        vm.prank(bob);
        signals.downAsker(twin, receipt, false, 1, TEXT);

        assertEq(signals.balanceOf(erin, 6), 1);
        assertEq(signals.objected(alice), 0);
    }

    // ---------------------------------------------------------------------------------------
    // L-7: setMeasure is instant; sums mix units across measures

    /// Alice counted 1 whole token of the six-decimal measure. The owner names an eighteen-decimal
    /// measure; alice, the raiser of a Hand of 100 whole tokens in it, objects against its giver
    /// out of counted: the objection costs 1 whole new token and is paid with her 1 whole old one.
    function test_oda1280_L7_oldCountedPaysANewMeasureObjection_pinned() public {
        uint256 first = _raise(alice, address(usd), 0, bytes32(0));
        Give memory firstGive = _thank(alice, first, carol, carolKey, carol);
        vm.prank(alice);
        signals.donate(first, firstGive, 1, 2e6);
        assertEq(signals.counted(alice), 1e6);

        MockDollar18 dollar = new MockDollar18();
        dollar.mint(alice, 100e18);
        vm.prank(alice);
        dollar.approve(address(core), type(uint256).max);
        vm.prank(owner);
        signals.setMeasure(IERC20(address(dollar)));
        uint256 id = _raise(alice, address(dollar), 100e18, bytes32(0));
        Give memory give = _thank(alice, id, carol, carolKey, carol);

        vm.prank(alice);
        signals.downGiver(id, give, true, 0, TEXT);

        assertEq(signals.counted(alice), 0);
        assertEq(signals.objected(carol), 1e6);
        assertEq(dollar.balanceOf(donee), 0);
    }

    // ---------------------------------------------------------------------------------------
    // Informational

    /// I-1 (1278 I-6): the raiser signs its own puppet a receipt for the whole reward and takes
    /// the whole room the moment the Hand ends; the helper it passed over is refused `NoRoom`.
    /// The full 1 % still marks the raiser.
    function test_oda1280_I1_theRaiserFillsTheRoomWithItsOwnReceipt_pinned() public {
        (bytes32[] memory names, bytes32[] memory values) = _list(dave, vm.addr(RECEIPT_PK));
        uint256 id = _raise(alice, address(usd), REWARD, _dataHashOf(names, values));
        _thank(alice, id, carol, carolKey, carol);
        address puppet = makeAddr("puppet");
        _holds(usd, puppet);

        AHandSignals.Receipt memory puppets = _receipt(id, puppet, REWARD, names, values);
        AHandSignals.Receipt memory bobs = _receipt(id, bob, REWARD, names, values);

        vm.prank(puppet);
        signals.downAsker(id, puppets, false, 1, TEXT);
        vm.prank(bob);
        vm.expectRevert(AHandSignals.NoRoom.selector);
        signals.downAsker(id, bobs, false, 1, TEXT);

        assertEq(signals.objected(alice), 1e6);
    }

    /// I-2: a list whose receipt key is zero takes no receipt. An empty signature, one that does
    /// not read and real signatures by other keys are all refused `NotReplied`: ECDSA never
    /// recovers the zero address without an error.
    function test_oda1280_I2_aZeroReceiptKeyTakesNoReceipt() public {
        (bytes32[] memory names, bytes32[] memory values) = _list(dave, address(0));
        uint256 id = _raise(alice, address(usd), REWARD, _dataHashOf(names, values));
        bytes32 structHash = keccak256(abi.encode(REPLY, id, bob, REWARD, _dataHashOf(names, values)));
        bytes[4] memory sigs = [
            bytes(""),
            abi.encodePacked(bytes32(0), bytes32(0), uint8(27)),
            abi.encodePacked(bytes32(uint256(1)), bytes32(uint256(1)), uint8(28)),
            _signed712(RECEIPT_PK, structHash)
        ];
        for (uint256 index; index < sigs.length; ++index) {
            assertEq(
                signals.checkReceipt(id, bob, REWARD, sigs[index], names, values), AHandSignals.NotReplied.selector
            );
        }
    }

    /// I-3: a metadata address with no code makes `uri` and `name` revert, and nothing else.
    function test_oda1280_I3_aMetadataAddressWithNoCodeStopsOnlyTheViews_pinned() public {
        vm.prank(owner);
        signals.setMeta(IAHandSignalsMeta(makeAddr("no code")));
        uint256 id = _raise(alice, address(usd), REWARD, bytes32(0));
        Give memory give = _thank(alice, id, carol, carolKey, carol);

        signals.mintThank(id, give, none, none);
        assertEq(signals.balanceOf(alice, 4), 1);
        vm.expectRevert();
        signals.uri(4);
        vm.expectRevert();
        signals.name();
    }

    /// I-4: tokens sent to Signals by mistake stay there: donations neither use nor move them.
    function test_oda1280_I4_tokensSentToSignalsStay_pinned() public {
        vm.prank(bob);
        usd.transfer(address(signals), 5e6);
        uint256 id = _raise(alice, address(usd), REWARD, bytes32(0));
        Give memory give = _thank(alice, id, carol, carolKey, carol);

        vm.prank(alice);
        signals.donate(id, give, 1, 1e6);

        assertEq(usd.balanceOf(address(signals)), 5e6);
    }

    /// I-5 (1278 L-8): a contract that confirms any digest can be named a giver by a raiser
    /// that holds the root key, and marked by that raiser; once thanked, Signals never asks it
    /// again, so its later "no" changes nothing.
    function test_oda1280_I5_aPermissiveContractGiverIsMarked_pinned() public {
        YesAccount yes = new YesAccount();
        uint256 id = _raise(alice, address(usd), REWARD, bytes32(0));
        Give memory give = _thank(alice, id, address(yes), 0, makeAddr("alice's second address"));
        yes.stop();

        signals.mintGive(id, give);
        vm.prank(alice);
        signals.downGiver(id, give, false, 1, TEXT);

        assertEq(signals.balanceOf(address(yes), 3), 1);
        assertEq(signals.balanceOf(address(yes), 6), 1);
    }

    /// I-6 (1280): the giver donates to a listed donee that the Hand's data names as its author;
    /// the author is recorded afterwards, so the giver's money went to the one who asked.
    function test_oda1280_I6_theGiversDonationReachesALaterAsker_pinned() public {
        vm.prank(owner);
        uint256 daves = signals.addDonee(dave);
        (bytes32[] memory names, bytes32[] memory values) = _list(dave, vm.addr(RECEIPT_PK));
        uint256 id = _raise(alice, address(usd), REWARD, _dataHashOf(names, values));
        Give memory give = _thank(alice, id, carol, carolKey, carol);
        uint256 daveBefore = usd.balanceOf(dave);

        vm.prank(carol);
        signals.donate(id, give, daves, 8e6);
        vm.prank(dave);
        signals.mintThankByAuthor(id, give, names, values, "");

        (address asker,) = signals.minted(id);
        assertEq(asker, dave);
        assertEq(usd.balanceOf(dave) - daveBefore, 8e6);
        assertEq(signals.counted(carol), 4e6);
    }

    /// I-7: an account that counted 120 whole tokens pays a 20-token objection out of counted and
    /// keeps all its 10 👍, while the giver gets 4 👎.
    function test_oda1280_I7_squareRootSteps_pinned() public {
        uint256 first = _raise(alice, address(usd), 0, bytes32(0));
        Give memory firstGive = _thank(alice, first, carol, carolKey, carol);
        vm.prank(alice);
        signals.donate(first, firstGive, 1, 240e6);
        assertEq(signals.balanceOf(alice, 5), 10);

        (address frank, uint256 frankKey) = makeAddrAndKey("frank");
        uint256 id = _raise(alice, address(usd), 2_000e6, bytes32(0));
        Give memory give = _thank(alice, id, frank, frankKey, frank);
        vm.prank(alice);
        signals.downGiver(id, give, true, 0, TEXT);

        assertEq(signals.counted(alice), 100e6);
        assertEq(signals.balanceOf(alice, 5), 10);
        assertEq(signals.balanceOf(frank, 6), 4);
    }

    /// I-10 (a) (1278 I-2): a Hand whose reward is beyond 2^256 / 100, possible only in a token
    /// with no real supply behind it, panics in the 1 % floor instead of `BelowMinDonation`. It
    /// takes no donation; nothing else is touched.
    function test_oda1280_I10_aHugeRewardPanicsInTheFloor_pinned() public {
        HugeToken huge = new HugeToken();
        uint256 reward = type(uint256).max / 50;
        huge.mint(alice, reward);
        vm.prank(alice);
        huge.approve(address(core), type(uint256).max);
        uint256 id = _raise(alice, address(huge), reward, bytes32(0));
        Give memory give = _thank(alice, id, carol, carolKey, carol);

        vm.prank(alice);
        vm.expectRevert(stdError.arithmeticError);
        signals.donateV3(id, give, 1, 1, AHandSignals.V3Path(500, address(0), 0), 0, IERC20(address(usd)));
    }

    /// I-10 (b): a Hand with no reward never touches its token, so its token may be an address
    /// with no code. Every donation path for it reverts at the first call to the token.
    function test_oda1280_I10_aRewardlessHandInNoTokenTakesNoDonation_pinned() public {
        address nothing = makeAddr("no token");
        uint256 id = _raise(alice, nothing, 0, bytes32(0));
        Give memory give = _thank(alice, id, carol, carolKey, carol);

        vm.prank(alice);
        vm.expectRevert();
        signals.donateV3(id, give, 1, 1, AHandSignals.V3Path(500, address(0), 0), 0, IERC20(address(usd)));
        vm.prank(carol);
        vm.expectRevert();
        signals.donateV3(id, give, 1, 1, AHandSignals.V3Path(500, address(0), 0), 0, IERC20(address(usd)));
    }

    /// 1278 I-5: when the only listed donee is a party of a Hand, that Hand takes no donation
    /// until the owner lists another; after `renounceOwnership`, for good.
    function test_oda1278_I5_theOnlyDoneeAPartyFreezesTheHand_pinned() public {
        AHandSignals lone = new AHandSignals(
            core, owner, IERC20(address(usd)), swapRouter, poolManager, IAHandSignalsMeta(makeAddr("meta"))
        );
        vm.startPrank(owner);
        lone.addDonee(alice);
        lone.renounceOwnership();
        vm.stopPrank();
        uint256 id = _raise(alice, address(usd), REWARD, bytes32(0));
        Give memory give = _thank(alice, id, carol, carolKey, carol);
        vm.prank(alice);
        usd.approve(address(lone), type(uint256).max);

        vm.prank(alice);
        vm.expectRevert(AHandSignals.DoneeIsRaiser.selector);
        lone.donate(id, give, 1, 1e6);
    }

    /// 1278 I-10: in a measure of more than six decimals, a room left under one millionth of a
    /// whole token is refused `ZeroObjection`, where `NoRoom` is meant.
    function test_oda1278_I10_aRoomUnderAMillionthIsZeroObjection_pinned() public {
        MockDollar18 dollar = new MockDollar18();
        vm.prank(owner);
        signals.setMeasure(IERC20(address(dollar)));
        _holds(dollar, alice);
        dollar.mint(alice, 1e18);
        _holds(dollar, bob);
        address puppet = makeAddr("puppet");
        _holds(dollar, puppet);
        (bytes32[] memory names, bytes32[] memory values) = _list(dave, vm.addr(RECEIPT_PK));
        uint256 reward = 100 * (1e12 + 5);
        uint256 id = _raise(alice, address(dollar), reward, _dataHashOf(names, values));
        _thank(alice, id, carol, carolKey, carol);

        AHandSignals.Receipt memory puppets = _receipt(id, puppet, reward, names, values);
        AHandSignals.Receipt memory bobs = _receipt(id, bob, reward, names, values);

        vm.prank(puppet);
        signals.downAsker(id, puppets, false, 1, TEXT);
        (uint128 againstRaiser,) = signals.said(id);
        assertEq(reward / 100 - againstRaiser, 5);

        vm.prank(bob);
        vm.expectRevert(AHandSignals.ZeroObjection.selector);
        signals.downAsker(id, bobs, false, 1, TEXT);
    }
}
