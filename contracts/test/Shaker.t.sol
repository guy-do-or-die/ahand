// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC1155} from "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandSignals, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {EchoMeta} from "./mocks/EchoMeta.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {KeyAccount} from "./mocks/KeyAccount.sol";
import {RouteSigner} from "./RouteSigner.sol";
import {shakerStructHash} from "./Helpers.sol";

/// `mintShake`, the 🤝 of the one who passed a thanked Hand on, and `mintRaise`, the ✋ of a raiser.
contract ShakerTest is RouteSigner {
    uint256 constant K3_PK = 0xB0B3;

    AHandSignals signals;
    MockUSD usd;
    address raiser = makeAddr("raiser");
    address stranger = makeAddr("stranger");
    address sam; // keeps 10 %
    uint256 samKey;
    address zoe; // keeps nothing and names herself
    uint256 zoeKey;

    function setUp() public {
        (sam, samKey) = makeAddrAndKey("sam");
        (zoe, zoeKey) = makeAddrAndKey("zoe");
        core = new AHandCore();
        usd = new MockUSD();
        signals = new AHandSignals(
            core,
            makeAddr("owner"),
            IERC20(address(usd)),
            ISwapRouter02(makeAddr("swap router")),
            IPoolManager(makeAddr("pool manager")),
            new EchoMeta("first")
        );
        usd.mint(raiser, 1e12);
        vm.prank(raiser);
        usd.approve(address(core), type(uint256).max);
    }

    function _raise() internal returns (uint256) {
        vm.prank(raiser);
        return core.raise(address(usd), 100e6, uint40(block.timestamp + 30 days), vm.addr(ROOT_PK), 200, 0, bytes32(0));
    }

    /// Root, `first` at 10 %, `second` at 0 %, `third` at 0 %, the giver; thanked by the raiser.
    function _thanked(
        uint256 id,
        address first,
        address second,
        address third
    ) internal returns (Shake[] memory shakes, Give memory give) {
        SignedShake[] memory route = new SignedShake[](3);
        (route[0],) = _shake(id, ROOT_PK, K1_PK, first, 10_000, 9_000);
        (route[1],) = _shake(id, K1_PK, K2_PK, second, 9_000, 9_000);
        (route[2],) = _shake(id, K2_PK, K3_PK, third, 9_000, 9_000);
        (,, bytes32 routeHash) = core.checkRoute(id, route);
        SignedGive memory signed = _give(id, K3_PK, GIVER_PK, vm.addr(GIVER_PK), 9_000, routeHash);
        vm.prank(raiser);
        core.thank(id, route, signed, bytes32(0));

        shakes = new Shake[](3);
        for (uint256 i; i < 3; ++i) {
            shakes[i] = route[i].shake;
        }
        give = signed.give;
    }

    function _consent(uint256 key, uint256 id, uint256 position, address nextKey) internal view returns (bytes memory) {
        return _consentFor(vm.addr(key), key, id, position, nextKey);
    }

    function _consentFor(
        address account,
        uint256 key,
        uint256 id,
        uint256 position,
        address nextKey
    ) internal view returns (bytes memory) {
        bytes32 hash = shakerStructHash(core, id, account, position, nextKey);
        (, string memory name, string memory version, uint256 chainId, address at,,) = signals.eip712Domain();
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes(name)),
                keccak256(bytes(version)),
                chainId,
                at
            )
        );
        return _sig(key, keccak256(abi.encodePacked(hex"1901", domain, hash)));
    }

    function _shakes(address account) internal view returns (uint256) {
        return signals.balanceOf(account, signals.SIGNAL_SHAKE());
    }

    function test_mintShake_thePayeeTakesItItself_once() public {
        uint256 id = _raise();
        (Shake[] memory shakes, Give memory give) = _thanked(id, sam, zoe, address(0));

        vm.expectEmit(address(signals));
        emit IERC1155.TransferSingle(sam, address(0), sam, 2, 1);
        vm.prank(sam);
        signals.mintShake(id, give, shakes, 0, "");
        assertEq(_shakes(sam), 1);
        assertEq(_shakes(zoe), 0);

        vm.prank(sam);
        vm.expectRevert(AHandSignals.AlreadyMinted.selector);
        signals.mintShake(id, give, shakes, 0, "");
    }

    /// Who kept nothing and named itself gets the same Signal.
    function test_mintShake_noMarginCountsToo() public {
        uint256 id = _raise();
        (Shake[] memory shakes, Give memory give) = _thanked(id, sam, zoe, address(0));
        vm.prank(zoe);
        signals.mintShake(id, give, shakes, 1, "");
        assertEq(_shakes(zoe), 1);
    }

    function test_mintShake_anyoneBringsAConsent() public {
        uint256 id = _raise();
        bytes memory consent = _consent(zoeKey, id, 1, vm.addr(K2_PK)); // signed as she passed it on
        (Shake[] memory shakes, Give memory give) = _thanked(id, sam, zoe, address(0));
        vm.prank(stranger);
        signals.mintShake(id, give, shakes, 1, consent);
        assertEq(_shakes(zoe), 1);
    }

    /// Anybody can write any address into a Shake: without its word nothing is minted to it.
    function test_mintShake_refusesWithoutConsent() public {
        uint256 id = _raise();
        (Shake[] memory shakes, Give memory give) = _thanked(id, sam, zoe, address(0));
        bytes[4] memory wrong = [
            bytes(""),
            _consent(samKey, id, 1, vm.addr(K2_PK)), // another's signature
            _consent(zoeKey, id, 0, vm.addr(K2_PK)), // for another place
            _consent(zoeKey, id, 1, vm.addr(K3_PK)) // for another branch
        ];
        for (uint256 i; i < wrong.length; ++i) {
            vm.prank(stranger);
            vm.expectRevert(AHandSignals.NoConsent.selector);
            signals.mintShake(id, give, shakes, 1, wrong[i]);
        }
        uint256 other = _raise();
        bytes memory elsewhere = _consent(zoeKey, other, 1, vm.addr(K2_PK));
        vm.expectRevert(AHandSignals.NoConsent.selector);
        signals.mintShake(id, give, shakes, 1, elsewhere);
    }

    /// An account on several places of a route gets one, whichever place it shows: passing a Hand
    /// to oneself again and again adds nothing.
    function test_mintShake_oneForAnAccountOnAHand() public {
        uint256 id = _raise();
        (Shake[] memory shakes, Give memory give) = _thanked(id, sam, zoe, sam);
        vm.startPrank(sam);
        signals.mintShake(id, give, shakes, 0, "");
        vm.expectRevert(AHandSignals.AlreadyMinted.selector);
        signals.mintShake(id, give, shakes, 2, "");
        vm.stopPrank();
        assertEq(_shakes(sam), 1);

        uint256 other = _raise();
        (shakes, give) = _thanked(other, zoe, zoe, sam);
        vm.prank(sam);
        signals.mintShake(other, give, shakes, 2, "");
        assertEq(_shakes(sam), 2);
    }

    function test_mintShake_noneForNobodyOrTheRaiser() public {
        uint256 id = _raise();
        (Shake[] memory shakes, Give memory give) = _thanked(id, raiser, zoe, address(0));
        vm.prank(raiser);
        vm.expectRevert(AHandSignals.NoShaker.selector);
        signals.mintShake(id, give, shakes, 0, "");
        vm.expectRevert(AHandSignals.NoShaker.selector);
        signals.mintShake(id, give, shakes, 2, "");
    }

    function test_mintShake_onlyTheThankedRoute() public {
        uint256 id = _raise();
        (Shake[] memory shakes, Give memory give) = _thanked(id, sam, zoe, address(0));

        Shake[] memory shorter = new Shake[](2);
        (shorter[0], shorter[1]) = (shakes[0], shakes[1]);
        vm.startPrank(stranger);
        vm.expectRevert(AHandSignals.InvalidRoute.selector);
        signals.mintShake(id, give, shorter, 0, "");
        vm.expectRevert(AHandSignals.InvalidRoute.selector);
        signals.mintShake(id, give, shakes, 3, "");
        vm.expectRevert(AHandSignals.InvalidRoute.selector);
        signals.mintShake(id, give, new Shake[](0), 0, "");

        shakes[1].payee = stranger;
        vm.expectRevert(AHandSignals.InvalidRoute.selector);
        signals.mintShake(id, give, shakes, 1, "");

        shakes[1].payee = zoe;
        give.routeHash = bytes32(0);
        vm.expectRevert(AHandSignals.InvalidGive.selector);
        signals.mintShake(id, give, shakes, 1, "");
        vm.stopPrank();
    }

    /// Each field of a Shake is part of what is shown.
    function testFuzz_mintShake_everyFieldOfAShakeIsHeld(uint256 which, uint256 field) public {
        uint256 id = _raise();
        (Shake[] memory shakes, Give memory give) = _thanked(id, sam, zoe, address(0));
        which = bound(which, 0, 2);
        field = bound(field, 0, 4);
        if (field == 0) shakes[which].nextKey = stranger;
        if (field == 1) shakes[which].payee = stranger;
        if (field == 2) shakes[which].claimBps ^= 1;
        if (field == 3) shakes[which].nextClaimBps ^= 1;
        if (field == 4) shakes[which].dataHash = bytes32(uint256(1));
        vm.prank(stranger);
        vm.expectRevert(AHandSignals.InvalidRoute.selector);
        signals.mintShake(id, give, shakes, which, "");
    }

    function test_mintShake_nothingBeforeTheThank() public {
        uint256 id = _raise();
        Shake[] memory shakes = new Shake[](1);
        shakes[0] = Shake(vm.addr(K1_PK), sam, 10_000, 9_000, bytes32(0));
        Give memory give = Give(vm.addr(GIVER_PK), vm.addr(GIVER_PK), 9_000, bytes32(0), bytes32(0));
        vm.prank(sam);
        vm.expectRevert(AHandSignals.InvalidGive.selector);
        signals.mintShake(id, give, shakes, 0, "");
    }

    /// An account with code confirms by ERC-1271, as everywhere in Signals.
    function test_mintShake_aContractAccountConsents() public {
        KeyAccount account = new KeyAccount(sam);
        uint256 id = _raise();
        (Shake[] memory shakes, Give memory give) = _thanked(id, address(account), zoe, address(0));
        // What Sam signed for his own address does not pass for another account he owns.
        bytes memory own = _consent(samKey, id, 0, vm.addr(K1_PK));
        vm.expectRevert(AHandSignals.NoConsent.selector);
        signals.mintShake(id, give, shakes, 0, own);

        signals.mintShake(id, give, shakes, 0, _consentFor(address(account), samKey, id, 0, vm.addr(K1_PK)));
        assertEq(_shakes(address(account)), 1);
    }

    /// The type string ends with Core's own Hand type.
    function test_shakerType() public view {
        assertEq(
            signals.SHAKER_TYPEHASH(),
            keccak256(
                bytes.concat(
                    "Shaker(Hand hand,address account,uint256 position,address nextKey)",
                    "Hand(uint256 handId,address raiser,address token,address rootKey,uint16 payoutGasK,uint16 minClaimBps,bytes32 dataHash)"
                )
            )
        );
    }

    /// 🤝 touches no 👍, no 👎 and no thank.
    function test_mintShake_changesNothingElse() public {
        uint256 id = _raise();
        (Shake[] memory shakes, Give memory give) = _thanked(id, sam, zoe, address(0));
        vm.prank(sam);
        signals.mintShake(id, give, shakes, 0, "");
        (address asker, bool gave) = signals.minted(id);
        assertEq(asker, address(0));
        assertFalse(gave);
        assertEq(signals.counted(sam), 0);
        for (uint256 other = 3; other <= 6; ++other) {
            assertEq(signals.balanceOf(sam, other), 0);
        }
        signals.mintThank(id, give, new bytes32[](0), new bytes32[](0));
        assertEq(signals.balanceOf(raiser, signals.SIGNAL_THANK()), 1);
    }

    /// ✋: anyone mints it once, for the raiser, while the Hand is open as after its thank.
    function test_mintRaise_onceForTheRaiser() public {
        uint256 id = _raise();
        vm.expectEmit(address(signals));
        emit IERC1155.TransferSingle(stranger, address(0), raiser, 1, 1);
        vm.prank(stranger);
        signals.mintRaise(id);
        assertTrue(signals.raiseMinted(id));
        assertEq(signals.balanceOf(raiser, signals.SIGNAL_RAISE()), 1);

        vm.expectRevert(AHandSignals.AlreadyMinted.selector);
        signals.mintRaise(id);
        _thanked(id, sam, zoe, address(0));
        vm.expectRevert(AHandSignals.AlreadyMinted.selector);
        signals.mintRaise(id);
    }

    function test_mintRaise_aRefundedHandCounts() public {
        uint256 id = _raise();
        vm.warp(block.timestamp + 31 days);
        core.refund(id);
        signals.mintRaise(id);
        assertEq(signals.balanceOf(raiser, signals.SIGNAL_RAISE()), 1);
    }

    function testFuzz_mintRaise_onlyAHandThatWasRaised(uint256 id) public {
        uint256 raised = _raise();
        vm.assume(id != raised);
        vm.expectRevert(AHandSignals.NotRaised.selector);
        signals.mintRaise(id);
    }
}
