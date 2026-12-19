// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AHandCore, Give, SignedShake, SignedGive, HAND_TYPEHASH} from "../src/AHandCore.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {KeyAccount} from "./mocks/KeyAccount.sol";
import {giveStructHash, digestOf} from "./Helpers.sol";

/// The surfaces of Signals around its rules: the Down window at its edges, the consent and reply
/// signatures across deployments and chains, the measure switched while a Down is on its way, and
/// what a reader of events can and cannot take for granted.
contract SignalsSurfacesTest is Test {
    uint256 constant ROOT_PK = 0xA0A0;
    uint256 constant REPLY_PK = 0x1AB0C5;
    uint256 constant AUTHOR_PK = 0xA07401;
    bytes32 constant REPLY = keccak256("Reply(uint256 handId,address giver,uint256 reward,bytes32 dataHash)");
    bytes32 constant DOMAIN_TYPE =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");

    AHandCore core;
    AHandSignals signals;
    AHandSignals twin; // a second Signals over the same Core
    MockUSD usd;
    MockUSD other;
    address owner = makeAddr("owner");
    address donee = makeAddr("donee");
    address raiser = makeAddr("raiser");
    address helper = makeAddr("helper");
    uint256 constant THANKED_PK = 0xCA401;

    function setUp() public {
        vm.warp(1_800_000_000);
        core = new AHandCore();
        usd = new MockUSD();
        other = new MockUSD();
        signals = _newSignals();
        twin = _newSignals();
        usd.mint(raiser, 1_000_000e6);
        usd.mint(helper, 1_000e6);
        _approveAll(raiser);
        _approveAll(helper);
    }

    function _newSignals() internal returns (AHandSignals s) {
        s = new AHandSignals(
            core,
            owner,
            IERC20(address(usd)),
            ISwapRouter02(makeAddr("router")),
            IPoolManager(makeAddr("manager")),
            IAHandSignalsMeta(makeAddr("meta"))
        );
        vm.prank(owner);
        s.addDonee(donee);
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _approveAll(address account) internal {
        vm.startPrank(account);
        usd.approve(address(core), type(uint256).max);
        usd.approve(address(signals), type(uint256).max);
        usd.approve(address(twin), type(uint256).max);
        vm.stopPrank();
    }

    function _domain(address at, uint256 chainId) internal pure returns (bytes32) {
        return keccak256(abi.encode(DOMAIN_TYPE, keccak256("aHand"), keccak256("signals"), chainId, at));
    }

    function _data(address author) internal pure returns (bytes32[] memory names, bytes32[] memory values, bytes32 h) {
        uint256 n = author == address(0) ? 1 : 2;
        names = new bytes32[](n);
        values = new bytes32[](n);
        if (author != address(0)) {
            names[0] = "author";
            values[0] = bytes32(uint256(uint160(author)));
        }
        names[n - 1] = "reply.a1";
        values[n - 1] = bytes32(uint256(uint160(vm.addr(REPLY_PK))));
        h = keccak256(abi.encode(keccak256("aHand.data/1"), names, values));
    }

    function _raise(uint256 reward, bytes32 dataHash, uint40 expiry) internal returns (uint256 id) {
        vm.prank(raiser);
        id = core.raise(address(usd), reward, expiry, vm.addr(ROOT_PK), 200, 0, dataHash);
    }

    function _signedGive(uint256 id, uint256 giverKey) internal view returns (SignedGive memory) {
        address giver = vm.addr(giverKey);
        Give memory give = Give(giver, giver, 10_000, bytes32(0), "an answer");
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        return SignedGive(give, _sign(ROOT_PK, digest), _sign(giverKey, digest));
    }

    function _thank(uint256 id, uint256 giverKey) internal returns (Give memory give) {
        SignedGive memory sg = _signedGive(id, giverKey);
        vm.prank(raiser);
        core.thank(id, new SignedShake[](0), sg, bytes32(0));
        return sg.give;
    }

    function _reply(
        AHandSignals at,
        uint256 chainId,
        uint256 id,
        address giver,
        uint256 reward,
        bytes32[] memory names,
        bytes32[] memory values,
        bytes32 dataHash
    ) internal pure returns (AHandSignals.Reply memory) {
        bytes32 structHash = keccak256(abi.encode(REPLY, id, giver, reward, dataHash));
        return AHandSignals.Reply(
            reward,
            _sign(REPLY_PK, keccak256(abi.encodePacked("\x19\x01", _domain(address(at), chainId), structHash))),
            names,
            values
        );
    }

    function _consent(
        AHandSignals at,
        uint256 chainId,
        uint256 key,
        uint256 id,
        bytes32 dataHash
    ) internal view returns (bytes memory) {
        bytes32 handHash = keccak256(
            abi.encode(HAND_TYPEHASH, id, raiser, address(usd), vm.addr(ROOT_PK), uint16(200), uint16(0), dataHash)
        );
        bytes32 structHash = keccak256(abi.encode(at.AUTHOR_TYPEHASH(), handHash));
        return _sign(key, keccak256(abi.encodePacked("\x19\x01", _domain(address(at), chainId), structHash)));
    }

    /// Who is recorded as having asked through Hand `id`.
    function _asker(uint256 id) internal view returns (address asker) {
        (asker,) = signals.minted(id);
    }

    /// No second of a Hand's life lets it both take a Down and be thanked, extended or
    /// funded. In the last second before the expiry a Down is `NotEnded` and the raiser can still
    /// act; from the expiry second on the Down passes and Core refuses all three, so nothing
    /// moves a Hand's end or reward after a Down ("extend after a Down" cannot happen). Blocks
    /// that share a second, as Base's do, share one answer.
    function test_window_expirySecondIsOneOrTheOther() public {
        (bytes32[] memory names, bytes32[] memory values, bytes32 dataHash) = _data(address(0));
        uint40 expiry = uint40(block.timestamp + 10 days);
        uint256 id = _raise(100e6, dataHash, expiry);
        AHandSignals.Reply memory reply = _reply(signals, block.chainid, id, helper, 100e6, names, values, dataHash);

        vm.warp(expiry - 1);
        vm.prank(helper);
        vm.expectRevert(AHandSignals.NotEnded.selector);
        signals.downRaiser(id, reply, false, false, 1, 0);

        vm.warp(expiry);
        vm.roll(block.number + 1);
        SignedGive memory sg = _signedGive(id, THANKED_PK);
        vm.startPrank(raiser);
        vm.expectRevert(AHandCore.Expired.selector);
        core.thank(id, new SignedShake[](0), sg, bytes32(0));
        vm.expectRevert(AHandCore.Expired.selector);
        core.extend(id, expiry + 1 days);
        vm.expectRevert(AHandCore.Expired.selector);
        core.fund(id, 1e6);
        vm.stopPrank();

        vm.prank(helper);
        signals.downRaiser(id, reply, false, false, 1, 0);
        assertEq(signals.downed(raiser), 1e6);

        // after the Down: still nothing but a refund, which does not move the end
        vm.roll(block.number + 1);
        vm.startPrank(raiser);
        vm.expectRevert(AHandCore.Expired.selector);
        core.extend(id, expiry + 1 days);
        vm.expectRevert(AHandCore.Expired.selector);
        core.fund(id, 1e6);
        vm.stopPrank();
        vm.warp(expiry + 20 days);
        core.refund(id);

        // a second giver: last second passes, the next does not, though the refund came at +20 days
        address late = makeAddr("late");
        usd.mint(late, 10e6);
        vm.prank(late);
        usd.approve(address(signals), type(uint256).max);
        AHandSignals.Reply memory lateReply = _reply(signals, block.chainid, id, late, 100e6, names, values, dataHash);
        vm.warp(uint256(expiry) + 30 days + 1);
        vm.prank(late);
        vm.expectRevert(AHandSignals.DownTooLate.selector);
        signals.downRaiser(id, lateReply, false, false, 1, 0);
        vm.warp(uint256(expiry) + 30 days);
        vm.prank(late);
        vm.expectRevert(AHandSignals.NoRoom.selector); // the window is open; the first Down took the whole 1 %
        signals.downRaiser(id, lateReply, false, false, 1, 0);
    }

    /// A thank in the very last second before the expiry ends the Hand at that second,
    /// and both Downs open in the same second and close 30 days after it, not after the expiry.
    function test_window_thankInTheLastSecond() public {
        (bytes32[] memory names, bytes32[] memory values, bytes32 dataHash) = _data(address(0));
        uint40 expiry = uint40(block.timestamp + 10 days);
        uint256 id = _raise(100e6, dataHash, expiry);
        AHandSignals.Reply memory reply = _reply(signals, block.chainid, id, helper, 100e6, names, values, dataHash);
        vm.warp(expiry - 1);
        Give memory give = _thank(id, THANKED_PK);
        vm.prank(raiser);
        signals.mintThank(id, give, names, values);

        uint256 snap = vm.snapshotState();
        vm.prank(helper);
        signals.downRaiser(id, reply, false, false, 1, 0); // the same second as the thank
        vm.prank(raiser);
        signals.downGiver(id, give, false, 1, 0);
        vm.revertToState(snap);

        vm.warp(uint256(expiry) - 1 + 30 days + 1);
        vm.prank(helper);
        vm.expectRevert(AHandSignals.DownTooLate.selector);
        signals.downRaiser(id, reply, false, false, 1, 0);
        vm.prank(raiser);
        vm.expectRevert(AHandSignals.DownTooLate.selector);
        signals.downGiver(id, give, false, 1, 0);
    }

    /// An author's consent and a reply key's reply pass only on the Signals and the
    /// chain they were signed for. A second Signals over the same Core, or the same Signals'
    /// address on another chain id, refuses both.
    function test_signatures_noReplayAcrossSignalsOrChains() public {
        address author = vm.addr(AUTHOR_PK);
        (bytes32[] memory names, bytes32[] memory values, bytes32 dataHash) = _data(author);
        uint256 id = _raise(100e6, dataHash, uint40(block.timestamp + 10 days));
        Give memory give = _thank(id, THANKED_PK);
        bytes memory consent = _consent(signals, block.chainid, AUTHOR_PK, id, dataHash);
        AHandSignals.Reply memory reply = _reply(signals, block.chainid, id, helper, 100e6, names, values, dataHash);

        // the twin Signals reads the same Hand in the same Core
        vm.expectRevert(AHandSignals.NoConsent.selector);
        twin.mintThankByAuthor(id, give, names, values, consent);
        vm.prank(helper);
        vm.expectRevert(AHandSignals.NotReplied.selector);
        twin.downRaiser(id, reply, false, false, 1, 0);

        // the same address on another chain id (a fork that keeps the state)
        uint256 home = block.chainid;
        vm.chainId(home + 1);
        vm.expectRevert(AHandSignals.NoConsent.selector);
        signals.mintThankByAuthor(id, give, names, values, consent);
        vm.prank(helper);
        vm.expectRevert(AHandSignals.NotReplied.selector);
        signals.downRaiser(id, reply, false, false, 1, 0);
        vm.chainId(home);

        signals.mintThankByAuthor(id, give, names, values, consent);
        vm.prank(helper);
        signals.downRaiser(id, reply, false, false, 1, 0);
        (address asker,) = signals.minted(id);
        assertEq(asker, author);
    }

    /// Two smart accounts of one owner, each confirming that owner's signature of the
    /// bare digest (no account in it). A consent for a Hand whose data names the first account
    /// records nobody on the same Hand id whose data names the second: the two signed Hands
    /// differ only in the data hash, and the data only in the author, so the author alone moves
    /// the digest. The owner's consent for the first account's own Hand, another id too, is
    /// refused there as well, and the second account's own consent passes.
    function test_consent_oneOwnerTwoAccounts() public {
        KeyAccount first = new KeyAccount(vm.addr(AUTHOR_PK));
        KeyAccount second = new KeyAccount(vm.addr(AUTHOR_PK));
        (bytes32[] memory n1, bytes32[] memory v1, bytes32 h1) = _data(address(first));
        (bytes32[] memory n2, bytes32[] memory v2, bytes32 h2) = _data(address(second));
        uint256 id1 = _raise(100e6, h1, uint40(block.timestamp + 10 days));
        uint256 id2 = _raise(100e6, h2, uint40(block.timestamp + 10 days));
        Give memory g1 = _thank(id1, THANKED_PK);
        Give memory g2 = _thank(id2, THANKED_PK);

        // Hand id2 as signed with the first account named: all else equal
        bytes memory consent = _consent(signals, block.chainid, AUTHOR_PK, id2, h1);
        vm.expectRevert(AHandSignals.NoConsent.selector);
        signals.mintThankByAuthor(id2, g2, n2, v2, consent);

        consent = _consent(signals, block.chainid, AUTHOR_PK, id1, h1);
        vm.expectRevert(AHandSignals.NoConsent.selector);
        signals.mintThankByAuthor(id2, g2, n2, v2, consent);
        signals.mintThankByAuthor(id1, g1, n1, v1, consent);

        consent = _consent(signals, block.chainid, AUTHOR_PK, id2, h2);
        signals.mintThankByAuthor(id2, g2, n2, v2, consent);
        assertEq(_asker(id2), address(second));
    }

    /// A Down sent while the owner switches the measure. The call names no measure, but
    /// a Down passes only on a Hand whose own token is the measure of the moment, so it is paid
    /// and weighed in the Hand's token or not at all. When the owner names the old measure again
    /// inside the window, the Hand takes Downs again and its room remembers what was taken.
    function test_measure_aDownInFlightAcrossASwitch() public {
        (bytes32[] memory names, bytes32[] memory values, bytes32 dataHash) = _data(address(0));
        uint40 expiry = uint40(block.timestamp + 10 days);
        uint256 id = _raise(1_000e6, dataHash, expiry);
        AHandSignals.Reply memory half = _reply(signals, block.chainid, id, helper, 500e6, names, values, dataHash);
        address second = makeAddr("second");
        usd.mint(second, 100e6);
        other.mint(second, 100e6);
        vm.startPrank(second);
        usd.approve(address(signals), type(uint256).max);
        other.approve(address(signals), type(uint256).max);
        vm.stopPrank();
        AHandSignals.Reply memory whole = _reply(signals, block.chainid, id, second, 1_000e6, names, values, dataHash);
        vm.warp(expiry);

        vm.prank(helper);
        signals.downRaiser(id, half, false, false, 1, 0); // 5 of a room of 10

        vm.prank(owner);
        signals.setMeasure(IERC20(address(other)));
        uint256 otherBefore = other.balanceOf(second);
        vm.prank(second);
        vm.expectRevert(AHandSignals.TokenNotMeasure.selector);
        signals.downRaiser(id, whole, false, false, 1, 0);
        assertEq(other.balanceOf(second), otherBefore, "nothing of the new measure moved");

        vm.prank(owner);
        signals.setMeasure(IERC20(address(usd)));
        vm.prank(second);
        signals.downRaiser(id, whole, false, false, 1, 0);
        (uint128 taken,) = signals.downs(id);
        assertEq(taken, 10e6, "the room: 5 before the switch, 5 after, never more than 1 %");
        assertEq(signals.downed(raiser), 10e6);
    }

    /// Nothing in a Signals event names the Core or the Signals a reader should trust; the
    /// emitting address is all there is. A second Signals over the same Core records the same
    /// Hand again in full, with the same event bodies: the thank's two marks, the donation of
    /// each side and both Downs. A reader that matches Signals events by signature and Hand
    /// number alone, without the address, counts a Hand twice or takes another deployment's
    /// record for this one.
    function test_reader_aSecondSignalsRecordsTheSameHandAgain() public {
        (bytes32[] memory names, bytes32[] memory values, bytes32 dataHash) = _data(address(0));
        uint256 id = _raise(100e6, dataHash, uint40(block.timestamp + 10 days));
        Give memory give = _thank(id, THANKED_PK);
        AHandSignals[2] memory both = [signals, twin];
        for (uint256 i; i < 2; ++i) {
            AHandSignals s = both[i];
            vm.startPrank(raiser);
            s.mintThank(id, give, names, values);
            s.donate(id, give, 1);
            s.downGiver(id, give, false, 1, 0);
            vm.stopPrank();
            AHandSignals.Reply memory reply = _reply(s, block.chainid, id, helper, 100e6, names, values, dataHash);
            vm.prank(helper);
            s.downRaiser(id, reply, false, false, 1, 0);
            assertEq(s.balanceOf(raiser, 4), 1);
            assertEq(s.balanceOf(give.signer, 3), 1);
            assertEq(s.downed(raiser), 1e6);
            assertEq(s.downed(give.signer), 1e6);
        }
    }
}
