// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {AHandCore, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandTip} from "../src/AHandTip.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {giveStructHash, digestOf} from "./Helpers.sol";
import {RouteSigner} from "./RouteSigner.sol";

/// What a signature is bound to: its Hand, its type (Shake or Give) and its one encoding; and a
/// route whose calldata points two places at one Shake. Each test first shows the honest
/// signatures pass, so a refusal is the check's own and not a signature that never fit, or
/// hands Core the one input only the check under test can refuse.
contract CoreSignaturesTest is RouteSigner {
    MockUSD usd;
    AHandTip tip;
    address alice = makeAddr("alice");
    address carol = makeAddr("carol");
    address shaker = makeAddr("shaker");
    address tipper = makeAddr("tipper");
    uint256 constant REWARD = 100e6;
    uint256 constant N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;

    function setUp() public {
        core = new AHandCore();
        tip = new AHandTip(core);
        usd = new MockUSD();
        usd.mint(alice, 10 * REWARD);
        usd.mint(tipper, REWARD);
        vm.prank(alice);
        usd.approve(address(core), type(uint256).max);
        vm.prank(tipper);
        usd.approve(address(tip), type(uint256).max);
    }

    function _raise() internal returns (uint256 id) {
        vm.prank(alice);
        id = core.raise(address(usd), REWARD, uint40(block.timestamp + 1 days), vm.addr(ROOT_PK), 250, 0, bytes32(0));
    }

    /// A route and a direct Give signed for Hand a pass on Hand a, and on no twin of it (same
    /// raiser, token, root key, gas, minimum and data): the number is signed. Without the pass on
    /// Hand a, a Core that left the number out of the hash would fail the twin all the same.
    function test_twinHand_signaturesPassOnTheirOwnHandAndOnlyThere() public {
        uint256 a = _raise();
        uint256 b = _raise();
        (SignedShake[] memory shakes, SignedGive memory sg) = _route2(a, carol, carol, carol);
        SignedShake[] memory none = new SignedShake[](0);
        SignedGive memory direct = _give(a, ROOT_PK, GIVER_PK, carol, 10_000, bytes32(0));

        uint256 snap = vm.snapshotState();
        vm.prank(alice);
        core.thank(a, shakes, sg, bytes32(0));
        assertEq(usd.balanceOf(carol), REWARD, "control: the route passes on its own Hand");
        vm.revertToState(snap);
        vm.prank(alice);
        core.thank(a, none, direct, bytes32(0));
        assertEq(usd.balanceOf(carol), REWARD, "control: the direct Give passes on its own Hand");
        vm.revertToState(snap);

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 0));
        core.thank(b, shakes, sg, bytes32(0));
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 0));
        core.thank(b, none, direct, bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 0));
        tip.tip(b, shakes, sg, 1e6);
    }

    /// A Shake and a Give encode to the same seven words when the Shake passes nothing on
    /// (nextClaimBps 0 == routeHash 0), so only the type hash keeps them apart.
    function test_aShakeSignatureIsNoGiveSignatureAndBack() public {
        uint256 id = _raise();
        // The root key signs a Shake: next key = giver's address, payee carol, keeps everything.
        (SignedShake memory ss, bytes32 shakeHash) = _shake(id, ROOT_PK, GIVER_PK, carol, 10_000, 0);
        SignedShake[] memory one = new SignedShake[](1);
        one[0] = ss;
        (address lastKey, uint16 claim,) = core.checkRoute(id, one);
        assertEq(lastKey, vm.addr(GIVER_PK), "control: it is a valid Shake");
        assertEq(claim, 0);

        // The same words read as a Give: signer = giver, payee carol, claim 100 %, empty route.
        Give memory g = Give(vm.addr(GIVER_PK), carol, 10_000, bytes32(0), bytes32(0));
        bytes32 giveDigest = digestOf(address(core), giveStructHash(core, id, g));
        bytes memory refusal = abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 0);

        _thankDirect(id, SignedGive(g, ss.keySig, _sig(GIVER_PK, giveDigest)), refusal);
        // also when the giver signs the Shake's digest itself
        _thankDirect(id, SignedGive(g, ss.keySig, _sig(GIVER_PK, digestOf(address(core), shakeHash))), refusal);

        // And back: the root key's signature of that Give is no signature of the twin Shake.
        one[0].keySig = _sig(ROOT_PK, giveDigest);
        vm.expectRevert(refusal);
        core.checkRoute(id, one);

        // control: the Give with its own two signatures passes
        _thankDirect(id, SignedGive(g, _sig(ROOT_PK, giveDigest), _sig(GIVER_PK, giveDigest)), "");
        assertEq(usd.balanceOf(carol), REWARD);
    }

    /// The raiser thanks a Give on an empty route; `refusal` empty means it must go through.
    function _thankDirect(uint256 id, SignedGive memory sg, bytes memory refusal) private {
        SignedShake[] memory none = new SignedShake[](0);
        vm.prank(alice);
        if (refusal.length != 0) vm.expectRevert(refusal);
        core.thank(id, none, sg, bytes32(0));
    }

    /// The high-s twin and the 64-byte compact form of a signature that passes are refused, for
    /// the key's signature and the giver's.
    function test_highSAndCompactTwinsAreRefused_keyAndGiver() public {
        uint256 id = _raise();
        SignedShake[] memory none = new SignedShake[](0);
        SignedGive memory sg = _give(id, ROOT_PK, GIVER_PK, carol, 10_000, bytes32(0));

        uint256 snap = vm.snapshotState();
        vm.prank(alice);
        core.thank(id, none, sg, bytes32(0));
        assertEq(usd.balanceOf(carol), REWARD, "control");
        vm.revertToState(snap);

        bytes memory goodKey = sg.keySig;
        bytes memory goodGiver = sg.giverSig;

        sg.keySig = _highS(goodKey);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 0));
        core.thank(id, none, sg, bytes32(0));
        sg.keySig = _compact(goodKey);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 0));
        core.thank(id, none, sg, bytes32(0));

        sg.keySig = goodKey;
        sg.giverSig = _highS(goodGiver);
        vm.prank(alice);
        vm.expectRevert(AHandCore.InvalidGiverSig.selector);
        core.thank(id, none, sg, bytes32(0));
        sg.giverSig = _compact(goodGiver);
        vm.prank(alice);
        vm.expectRevert(AHandCore.InvalidGiverSig.selector);
        core.thank(id, none, sg, bytes32(0));
    }

    /// Calldata whose two route entries point at the same bytes. The Shake names its own key as
    /// the next one, so the copy is signed by the right key, and only the claim check stands
    /// between the tipper's (or the raiser's) calldata and a margin paid twice.
    function test_aliasedSelfLoopShakeWithAMarginIsRefusedByTheClaimAlone() public {
        uint256 id = _raise();
        // root -> root, payee shaker, keeps 10 %
        (SignedShake memory ss, bytes32 h) = _shake(id, ROOT_PK, ROOT_PK, shaker, 10_000, 9_000);
        SignedShake[] memory one = new SignedShake[](1);
        one[0] = ss;
        SignedShake[] memory two = new SignedShake[](2);
        two[0] = ss;
        two[1] = ss;
        bytes32 rh1 = keccak256(abi.encode(bytes32(0), h));
        bytes32 rh2 = keccak256(abi.encode(rh1, h));
        SignedGive memory give1 = _give(id, ROOT_PK, GIVER_PK, carol, 9_000, rh1);
        SignedGive memory give2 = _give(id, ROOT_PK, GIVER_PK, carol, 9_000, rh2);

        // control: once, the Shake and its Give are fine
        vm.prank(tipper);
        tip.tip(id, one, give1, 10e6);
        assertEq(usd.balanceOf(shaker), 1e6);
        assertEq(usd.balanceOf(carol), 9e6);

        bytes memory viaTip = _alias(abi.encodeCall(tip.tip, (id, two, give2, 10e6)));
        bytes memory viaCore = _alias(abi.encodeCall(core.thank, (id, two, give2, bytes32(0))));
        bytes memory refusal = abi.encodeWithSelector(AHandCore.InvalidClaim.selector, 1);

        vm.prank(tipper);
        (bool ok, bytes memory ret) = address(tip).call(viaTip);
        assertFalse(ok, "Tip paid a margin twice");
        assertEq(ret, refusal);
        vm.prank(alice);
        (ok, ret) = address(core).call(viaCore);
        assertFalse(ok, "Core paid a margin twice");
        assertEq(ret, refusal);
        assertEq(usd.balanceOf(shaker), 1e6);
        assertEq(usd.balanceOf(address(core)), REWARD);
    }

    /// Entry 1 of the SignedShake[] (second argument) made to point at entry 0's bytes.
    function _alias(bytes memory data) private pure returns (bytes memory) {
        assembly {
            let lenAt := add(data, add(mload(add(data, 0x44)), 0x24))
            if iszero(eq(mload(lenAt), 2)) { revert(0, 0) }
            mstore(add(lenAt, 0x40), mload(add(lenAt, 0x20)))
        }
        return data;
    }

    function _split(bytes memory sig) private pure returns (bytes32 r, bytes32 s, uint8 v) {
        assembly {
            r := mload(add(sig, 32))
            s := mload(add(sig, 64))
            v := byte(0, mload(add(sig, 96)))
        }
    }

    function _highS(bytes memory sig) private pure returns (bytes memory) {
        (bytes32 r, bytes32 s, uint8 v) = _split(sig);
        return abi.encodePacked(r, bytes32(N - uint256(s)), v == 27 ? uint8(28) : uint8(27));
    }

    function _compact(bytes memory sig) private pure returns (bytes memory) {
        (bytes32 r, bytes32 s, uint8 v) = _split(sig);
        return abi.encodePacked(r, v == 28 ? bytes32(uint256(s) | (1 << 255)) : s);
    }
}
