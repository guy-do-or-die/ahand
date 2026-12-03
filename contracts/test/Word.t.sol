// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test, Vm} from "forge-std/Test.sol";
import {AHandCore, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {giveStructHash, digestOf} from "./Helpers.sol";

/// The word against one side of a closed Hand, `SIGNAL_DOWN`: `downAsker` for a helper the raiser
/// passed over, `downGiver` for the one who asked. Each Give here ends an empty route, signed by
/// the Hand's root key.
contract WordTest is Test {
    uint256 constant REWARD = 100e6;
    uint256 constant WHOLE = 1e6; // one whole token of the measure, the six-decimal mock USD
    uint16 constant GAS_K = 200; // payout gas, thousands
    uint256 constant ROOT_PK = 0xA0A0; // the link's root key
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
        SignedGive memory changed = SignedGive(
            Give(bob, bob, 9_999, bytes32(0), bobs.give.dataHash), bobs.keySig, bobs.giverSig
        );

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
}
