// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test, Vm, stdError} from "forge-std/Test.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import {IERC1155} from "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {EchoMeta} from "./mocks/EchoMeta.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {KeyAccount} from "./mocks/KeyAccount.sol";
import {HookToken} from "./mocks/HookToken.sol";
import {MockDollar18, WholeUnitToken} from "./mocks/MockDollar18.sol";
import {LateReceiverFeeToken, LateSenderFeeToken} from "./mocks/FeeTokens.sol";
import {HookToken} from "./mocks/HookToken.sol";
import {GenerousToken} from "./mocks/OddTokens.sol";
import {Forwarder} from "./mocks/Forwarder.sol";
import {shakeStructHash, giveStructHash, digestOf, handOf, HandView} from "./Helpers.sol";

contract SignalsTest is Test {
    uint256 constant REWARD = 800e6; // 1 % of it is 8 whole tokens: 4 counted to a side, two 👍
    bytes32 constant ANSWER = keccak256("the salted answer");
    bytes32 constant ASK = keccak256("what the raiser asks for");
    uint16 constant GAS_K = 200; // payout gas, thousands
    uint256 constant ROOT_PK = 0xA0A0; // the link's root key
    uint256 constant NEXT_PK = 0xB0B0; // the key the first Shake passes the Hand to
    uint256 constant LAST_PK = 0xC0C0; // the key the second Shake passes it to

    AHandCore core;
    AHandSignals signals;
    EchoMeta meta;
    address owner; // the owner of Signals: it names the metadata contract
    MockUSD usd;
    address alice; // the raiser
    address bob; // takes no part in the Hand: only brings its Give
    address carol; // the giver
    uint256 carolKey;
    address payee; // where carol asks to be paid
    address donee; // where a donation goes, once the owner lists it
    ISwapRouter02 swapRouter = ISwapRouter02(makeAddr("swap router")); // not called here: no Hand swaps
    IPoolManager poolManager = IPoolManager(makeAddr("pool manager"));
    uint40 expiry;
    bytes32[] none; // no list: what `mintThank` is shown for a Hand without data

    function setUp() public {
        alice = makeAddr("alice");
        bob = makeAddr("bob");
        (carol, carolKey) = makeAddrAndKey("carol");
        payee = makeAddr("carol's payee");
        donee = makeAddr("donee");
        owner = makeAddr("owner");
        core = new AHandCore();
        meta = new EchoMeta("first");
        usd = new MockUSD();
        signals = new AHandSignals(core, owner, IERC20(address(usd)), swapRouter, poolManager, meta);
        expiry = uint40(block.timestamp + 30 days);
        usd.mint(alice, 1_000_000e6);
        vm.prank(alice);
        usd.approve(address(core), type(uint256).max);
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _signShake(uint256 key, uint256 id, Shake memory shake) internal view returns (bytes memory) {
        return _sign(key, digestOf(address(core), shakeStructHash(core, id, shake)));
    }

    /// Alice raises a Hand in USD with no data: anyone may mint its thank's Signals.
    function _raise() internal returns (uint256) {
        vm.prank(alice);
        return core.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, 0, bytes32(0));
    }

    /// Alice raises a Hand as `_raise` does, with data: its `dataHash` is not zero.
    function _raiseWithData() internal returns (uint256) {
        vm.prank(alice);
        return core.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, 0, ASK);
    }

    /// Alice thanks carol's Give along a route of two Shakes; the Give pays `payee`.
    function _thankAlongTwoShakes(uint256 id) internal returns (Give memory give) {
        SignedShake[] memory shakes = new SignedShake[](2);
        shakes[0].shake = Shake(vm.addr(NEXT_PK), makeAddr("first shaker"), 10_000, 9_000, bytes32(0));
        shakes[0].keySig = _signShake(ROOT_PK, id, shakes[0].shake);
        shakes[1].shake = Shake(vm.addr(LAST_PK), makeAddr("second shaker"), 9_000, 8_500, bytes32(0));
        shakes[1].keySig = _signShake(NEXT_PK, id, shakes[1].shake);
        (,, bytes32 routeHash) = core.checkRoute(id, shakes);

        give = Give(carol, payee, 8_500, routeHash, ANSWER);
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        vm.prank(alice);
        core.thank(id, shakes, SignedGive(give, _sign(LAST_PK, digest), _sign(carolKey, digest)), bytes32(0));
    }

    /// Whether `log` is Signals' announcement of a mint of `signal`, as ERC-1155 announces it.
    function _isMint(Vm.Log memory log, uint256 signal) internal view returns (bool) {
        if (log.emitter != address(signals)) return false;
        if (log.topics[0] != keccak256("TransferSingle(address,address,address,uint256,uint256)")) return false;
        (uint256 id,) = abi.decode(log.data, (uint256, uint256));
        return id == signal;
    }

    /// Alice raises a Hand in `token` with `reward`, the same way `_raise` does: with no data.
    function _raiseIn(MockUSD token, uint256 reward) internal returns (uint256) {
        token.mint(alice, reward + 1_000_000e6);
        vm.startPrank(alice);
        token.approve(address(core), type(uint256).max);
        uint256 id = core.raise(address(token), reward, expiry, vm.addr(ROOT_PK), GAS_K, 0, bytes32(0));
        vm.stopPrank();
        return id;
    }

    /// The owner lists `donee` under number 1, and alice lets Signals take `token` from her.
    function _listDoneeAndApprove(address token) internal {
        vm.prank(owner);
        signals.addDonee(donee);
        vm.prank(alice);
        IERC20(token).approve(address(signals), type(uint256).max);
    }

    /// Alice donates 1 % of the reward of her thanked Hand `id` to donee 1, bringing carol's Give.
    function _donate(uint256 id, Give memory give) internal {
        vm.prank(alice);
        signals.donate(id, give, 1);
    }

    /// `mintThank` refuses `give` for the Hand as not the Give its raiser thanked.
    function _mintThankReverts(uint256 id, Give memory give) internal {
        vm.expectRevert(AHandSignals.InvalidGive.selector);
        signals.mintThank(id, give, none, none);
    }

    /// The raiser of a thanked Hand in the measure donates to a listed donee: the 1 % goes from
    /// the raiser straight to the donee, Signals keeps nothing, the Hand remembers its donee and
    /// what was counted, and the count is shared, half to the raiser and half to the Give's
    /// signer, the extra unit of an odd count to the raiser. Signals says so by `Donated`.
    function test_donate_paysTheDoneeAndCountsHalfEach() public {
        uint256 id = _raiseIn(usd, 100e6 + 1);
        Give memory give = _thankAlongTwoShakes(id);
        _listDoneeAndApprove(address(usd));
        uint256 aliceBefore = usd.balanceOf(alice);

        vm.recordLogs();
        _donate(id, give);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(usd.balanceOf(donee), 1_000_001);
        assertEq(usd.balanceOf(alice), aliceBefore - 1_000_001);
        assertEq(usd.balanceOf(address(signals)), 0);
        (uint64 doneeId, uint128 countedOfHand) = signals.donations(id);
        assertEq(doneeId, 1);
        assertEq(countedOfHand, 1_000_001);
        assertEq(signals.counted(alice), 500_001);
        assertEq(signals.counted(carol), 500_000);
        assertEq(signals.counted(payee), 0);

        Vm.Log memory donated = logs[logs.length - 1];
        assertEq(donated.emitter, address(signals));
        assertEq(donated.topics.length, 3);
        assertEq(donated.topics[0], keccak256("Donated(uint256,uint256,uint256,uint256,address)"));
        assertEq(donated.topics[1], bytes32(id));
        assertEq(donated.topics[2], bytes32(uint256(1)));
        assertEq(donated.data, abi.encode(uint256(1_000_001), uint256(1_000_001), alice));
    }

    /// What is counted adds up over Hands: a second Hand of alice's with another giver adds to
    /// alice's count and gives that giver its half.
    function test_donate_countsAddUpOverHands() public {
        uint256 first = _raiseIn(usd, 200e6);
        Give memory firstGive = _thankAlongTwoShakes(first);
        _listDoneeAndApprove(address(usd));
        _donate(first, firstGive);
        uint256 second = _raiseIn(usd, 400e6);
        Give memory secondGive = _thankAlongTwoShakes(second);
        _donate(second, secondGive);

        assertEq(signals.counted(alice), 3e6);
        assertEq(signals.counted(carol), 3e6);
    }

    /// A side of a Hand donates once: a second donation is refused, whatever its donee.
    function test_donate_onceForEachHand() public {
        uint256 id = _raise();
        Give memory give = _thankAlongTwoShakes(id);
        _listDoneeAndApprove(address(usd));
        _donate(id, give);
        vm.prank(owner);
        signals.addDonee(makeAddr("another donee"));

        vm.startPrank(alice);
        vm.expectRevert(AHandSignals.AlreadyDonated.selector);
        signals.donate(id, give, 1);
        vm.expectRevert(AHandSignals.AlreadyDonated.selector);
        signals.donate(id, give, 2);
        vm.stopPrank();
    }

    /// Only the Give the raiser thanked is taken: a changed one, and any Give for a Hand that is
    /// open, are refused.
    function test_donate_onlyTheThankedGive() public {
        uint256 id = _raise();
        Give memory give = _thankAlongTwoShakes(id);
        _listDoneeAndApprove(address(usd));
        Give memory changed = Give(give.signer, give.payee, give.claimBps - 1, give.routeHash, give.dataHash);

        vm.prank(alice);
        vm.expectRevert(AHandSignals.InvalidGive.selector);
        signals.donate(id, changed, 1);

        uint256 open = _raise();
        vm.prank(alice);
        vm.expectRevert(AHandSignals.InvalidGive.selector);
        signals.donate(open, give, 1);
    }

    /// `donate` takes only a Hand whose token is the measure: a Hand in another token is refused,
    /// and so is a Hand in a token that was the measure when it was raised, once the owner has
    /// named another.
    function test_donate_onlyAHandInTheMeasure() public {
        MockUSD other = new MockUSD();
        uint256 inOther = _raiseIn(other, REWARD);
        Give memory otherGive = _thankAlongTwoShakes(inOther);
        uint256 inUsd = _raise();
        Give memory usdGive = _thankAlongTwoShakes(inUsd);
        _listDoneeAndApprove(address(usd));

        vm.prank(alice);
        vm.expectRevert(AHandSignals.TokenNotMeasure.selector);
        signals.donate(inOther, otherGive, 1);

        vm.prank(owner);
        signals.setMeasure(IERC20(address(other)));
        vm.prank(alice);
        vm.expectRevert(AHandSignals.TokenNotMeasure.selector);
        signals.donate(inUsd, usdGive, 1);
    }

    /// While nobody else asked, only the Hand's raiser or its giver donates: the payee and anyone
    /// else are refused.
    function testFuzz_donate_onlyTheRaiserOrTheGiver(address caller) public {
        vm.assume(caller != alice && caller != carol);
        uint256 id = _raise();
        Give memory give = _thankAlongTwoShakes(id);
        _listDoneeAndApprove(address(usd));
        usd.mint(caller, 1e6);
        vm.prank(caller);
        usd.approve(address(signals), type(uint256).max);

        vm.prank(caller);
        vm.expectRevert(AHandSignals.NotADonor.selector);
        signals.donate(id, give, 1);
    }

    /// A donation goes only to a listed donee: number 0, a number nobody was listed under, and a
    /// donee taken off the list are refused.
    function test_donate_onlyToAListedDonee() public {
        uint256 id = _raise();
        Give memory give = _thankAlongTwoShakes(id);
        _listDoneeAndApprove(address(usd));
        vm.startPrank(alice);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.donate(id, give, 0);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.donate(id, give, 2);
        vm.stopPrank();

        vm.startPrank(owner);
        signals.addDonee(makeAddr("another donee"));
        signals.removeDonee(1);
        vm.stopPrank();
        vm.prank(alice);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.donate(id, give, 1);
    }

    /// A Hand with no reward takes no donation, 1 % of nothing being nothing: both sides are
    /// refused `NoReward`, and nothing is counted or recorded. Its thank's Signals are minted as any.
    function test_donate_noneForAHandWithNoReward() public {
        uint256 id = _raiseIn(usd, 0);
        Give memory give = _thankAlongTwoShakes(id);
        _giverCanPay();

        address[2] memory sides = [alice, carol];
        for (uint256 index; index < sides.length; ++index) {
            vm.prank(sides[index]);
            vm.expectRevert(AHandSignals.NoReward.selector);
            signals.donate(id, give, 1);
            assertEq(signals.counted(sides[index]), 0);
        }
        assertEq(usd.balanceOf(donee), 0);
        (address asker, bool giveMinted) = signals.minted(id);
        assertEq(asker, address(0));
        assertFalse(giveMinted);

        signals.mintThank(id, give, none, none);
        assertEq(signals.balanceOf(alice, signals.SIGNAL_THANK()), 1);
        assertEq(signals.balanceOf(carol, signals.SIGNAL_GIVE()), 1);
    }

    /// A donation is 1 % of the Hand's reward, whichever side makes it. When the reward is not a
    /// multiple of 100 units, the 1 % is rounded up, so the least donation is one unit.
    function test_donate_onePercentOfTheRewardRoundedUp() public {
        _giverCanPay();
        uint256[5] memory rewards = [REWARD, REWARD + 1, REWARD + 99, 101, 1];
        uint256[5] memory taken = [REWARD / 100, REWARD / 100 + 1, REWARD / 100 + 1, 2, 1];

        for (uint256 index; index < rewards.length; ++index) {
            uint256 id = _raiseIn(usd, rewards[index]);
            Give memory give = _thankAlongTwoShakes(id);

            uint256 aliceBefore = usd.balanceOf(alice);
            _donate(id, give);
            assertEq(aliceBefore - usd.balanceOf(alice), taken[index]);

            uint256 carolBefore = usd.balanceOf(carol);
            vm.prank(carol);
            signals.donate(id, give, 1);
            assertEq(carolBefore - usd.balanceOf(carol), taken[index]);
        }
    }

    /// Whatever the reward, what each side pays is the least whole number of units that is not
    /// under 1 % of it, all of it reaches the donee, and both sides pay the same.
    function testFuzz_donate_onePercentOfAnyReward(uint256 reward) public {
        reward = bound(reward, 1, type(uint128).max);
        uint256 id = _raiseIn(usd, reward);
        Give memory give = _thankAlongTwoShakes(id);
        _giverCanPay();
        usd.mint(alice, reward);
        usd.mint(carol, reward);

        _donate(id, give);
        uint256 taken = usd.balanceOf(donee);
        assertGe(taken * 100, reward);
        assertLt((taken - 1) * 100, reward);

        vm.prank(carol);
        signals.donate(id, give, 1);
        assertEq(usd.balanceOf(donee), 2 * taken);
    }

    /// The call names no sum, so the allowance is what bounds it: one unit short of the 1 % and
    /// the donation is refused whole, exactly the 1 % is enough and all of it is taken.
    function test_donate_theAllowanceBoundsTheSum() public {
        uint256 id = _raise();
        Give memory give = _thankAlongTwoShakes(id);
        vm.prank(owner);
        signals.addDonee(donee);

        vm.startPrank(alice);
        usd.approve(address(signals), REWARD / 100 - 1);
        // The refusal is the token's own, its allowance going below zero.
        vm.expectRevert(stdError.arithmeticError);
        signals.donate(id, give, 1);
        usd.approve(address(signals), REWARD / 100);
        signals.donate(id, give, 1);
        vm.stopPrank();

        assertEq(usd.balanceOf(donee), REWARD / 100);
        assertEq(usd.allowance(alice, address(signals)), 0);
    }

    /// The token is checked before the caller: a passer-by bringing a Hand not in the measure to
    /// `donate` is told so first.
    function test_donate_theTokenIsCheckedBeforeTheCaller() public {
        MockUSD other = new MockUSD();
        uint256 id = _raiseIn(other, REWARD);
        Give memory give = _thankAlongTwoShakes(id);

        vm.prank(bob);
        vm.expectRevert(AHandSignals.TokenNotMeasure.selector);
        signals.donate(id, give, 1);
    }

    /// Of several wrong things, the first in the order of the checks is named: the Hand's
    /// state, its token, the caller, the donee, not listed and then the giver, and last that the
    /// Hand has no reward.
    function test_donate_firstWrongThingIsNamed() public {
        uint256 id = _raiseIn(usd, 0);
        Give memory give = _thankAlongTwoShakes(id);
        uint256 rewarded = _raise();
        Give memory rewardedGive = _thankAlongTwoShakes(rewarded);
        _listDoneeAndApprove(address(usd));
        vm.prank(owner);
        uint256 carolAsDonee = signals.addDonee(carol);
        Give memory changed = Give(give.signer, give.payee, give.claimBps, give.routeHash, bytes32(0));

        vm.startPrank(bob);
        vm.expectRevert(AHandSignals.InvalidGive.selector);
        signals.donate(id, changed, 0);
        vm.expectRevert(AHandSignals.NotADonor.selector);
        signals.donate(id, give, 0);
        vm.stopPrank();
        vm.startPrank(alice);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.donate(id, give, 0);
        vm.expectRevert(AHandSignals.DoneeIsGiver.selector);
        signals.donate(id, give, carolAsDonee);
        vm.expectRevert(AHandSignals.NoReward.selector);
        signals.donate(id, give, 1);
        signals.donate(rewarded, rewardedGive, 1);
        vm.expectRevert(AHandSignals.AlreadyDonated.selector);
        signals.donate(rewarded, changed, 0);
        vm.stopPrank();
    }

    /// The transfer is measured on both sides, as Core measures its own: when the measure takes
    /// a fee from the sender or from the donee, nothing is donated and nothing is counted.
    function test_donate_refusesAnInexactTransfer() public {
        LateReceiverFeeToken receiverFee = new LateReceiverFeeToken();
        LateSenderFeeToken senderFee = new LateSenderFeeToken();
        uint256 first = _raiseIn(receiverFee, REWARD);
        Give memory firstGive = _thankAlongTwoShakes(first);
        uint256 second = _raiseIn(senderFee, REWARD);
        Give memory secondGive = _thankAlongTwoShakes(second);
        vm.prank(owner);
        signals.addDonee(donee);
        vm.startPrank(alice);
        receiverFee.approve(address(signals), type(uint256).max);
        senderFee.approve(address(signals), type(uint256).max);
        vm.stopPrank();
        receiverFee.setFeeOn(true);
        senderFee.setFeeOn(true);

        vm.prank(owner);
        signals.setMeasure(IERC20(address(receiverFee)));
        vm.prank(alice);
        vm.expectRevert(AHandSignals.InexactTransfer.selector);
        signals.donate(first, firstGive, 1);

        vm.prank(owner);
        signals.setMeasure(IERC20(address(senderFee)));
        vm.prank(alice);
        vm.expectRevert(AHandSignals.InexactTransfer.selector);
        signals.donate(second, secondGive, 1);

        assertEq(signals.counted(alice), 0);
    }

    /// A donation cannot be entered while one runs: a measure that calls back into Signals while
    /// it is moved, as a token with hooks can, is refused with `Reentered`, and the outer
    /// donation goes on.
    function test_donate_cannotBeEnteredWhileOneRuns() public {
        HookToken hooked = new HookToken();
        uint256 first = _raiseIn(hooked, REWARD);
        Give memory firstGive = _thankAlongTwoShakes(first);
        uint256 second = _raiseIn(hooked, REWARD);
        Give memory secondGive = _thankAlongTwoShakes(second);
        vm.prank(owner);
        signals.setMeasure(IERC20(address(hooked)));
        _listDoneeAndApprove(address(hooked));
        hooked.setReentry(address(signals), abi.encodeCall(signals.donate, (second, secondGive, 1)), true, false, false);

        _donate(first, firstGive);

        assertFalse(hooked.lastReentryOk());
        assertEq(hooked.lastReentryReturn(), abi.encodeWithSelector(AHandSignals.Reentered.selector));
        (uint64 doneeId,) = signals.donations(first);
        assertEq(doneeId, 1);
        (doneeId,) = signals.donations(second);
        assertEq(doneeId, 0);
    }

    /// Donations one after another in one transaction are not stopped by the lock: an account
    /// with code that batches its calls, as an EIP-7702 account does, donates for two Hands at
    /// once.
    function test_donate_twoInOneTransaction() public {
        uint256 first = _raise();
        Give memory firstGive = _thankAlongTwoShakes(first);
        uint256 second = _raise();
        Give memory secondGive = _thankAlongTwoShakes(second);
        _listDoneeAndApprove(address(usd));
        vm.etch(alice, address(new Forwarder()).code);
        Forwarder.Call3[] memory calls = new Forwarder.Call3[](2);
        calls[0] = Forwarder.Call3(address(signals), false, abi.encodeCall(signals.donate, (first, firstGive, 1)));
        calls[1] = Forwarder.Call3(address(signals), false, abi.encodeCall(signals.donate, (second, secondGive, 1)));

        Forwarder(alice).aggregate3(calls);

        (uint64 doneeId,) = signals.donations(first);
        assertEq(doneeId, 1);
        (doneeId,) = signals.donations(second);
        assertEq(doneeId, 1);
        assertEq(usd.balanceOf(donee), 2 * REWARD / 100);
    }

    /// A Hand's one donation stands even when it counted nothing: one unit of an
    /// eighteen-decimal measure counts 0, and a second donation is still refused.
    function test_donate_onceEvenWhenItCountedNothing() public {
        MockDollar18 dollar = new MockDollar18();
        dollar.mint(alice, 10e18);
        vm.startPrank(alice);
        dollar.approve(address(core), type(uint256).max);
        uint256 id = core.raise(address(dollar), 100, expiry, vm.addr(ROOT_PK), GAS_K, 0, bytes32(0));
        vm.stopPrank();
        Give memory give = _thankAlongTwoShakes(id);
        vm.prank(owner);
        signals.setMeasure(IERC20(address(dollar)));
        _listDoneeAndApprove(address(dollar));

        _donate(id, give);
        (uint64 doneeId, uint128 counted) = signals.donations(id);
        assertEq(doneeId, 1);
        assertEq(counted, 0);

        vm.prank(alice);
        vm.expectRevert(AHandSignals.AlreadyDonated.selector);
        signals.donate(id, give, 1);
    }

    /// A token that credits the donee more than it was asked to move is refused too: the
    /// transfer must move exactly the amount, on both sides.
    function test_donate_refusesATransferThatCreditsMore() public {
        GenerousToken generous = new GenerousToken();
        uint256 id = _raiseIn(generous, REWARD);
        Give memory give = _thankAlongTwoShakes(id);
        vm.prank(owner);
        signals.setMeasure(IERC20(address(generous)));
        _listDoneeAndApprove(address(generous));
        generous.setGenerous(true);

        vm.prank(alice);
        vm.expectRevert(AHandSignals.InexactTransfer.selector);
        signals.donate(id, give, 1);
    }

    /// A raiser listed as a donee cannot donate to itself: money that comes back to the one who
    /// gave it buys no 👍. Refused with `DoneeIsRaiser`, as Core refuses a raiser's own Give.
    function test_donate_notToTheRaiserItself() public {
        uint256 id = _raise();
        Give memory give = _thankAlongTwoShakes(id);
        vm.prank(owner);
        signals.addDonee(alice);
        vm.prank(alice);
        usd.approve(address(signals), type(uint256).max);

        vm.prank(alice);
        vm.expectRevert(AHandSignals.DoneeIsRaiser.selector);
        signals.donate(id, give, 1);
    }

    /// Nor to the one recorded as having asked: the asking half would be counted to the account
    /// the money went to.
    function test_donate_theAskingSideNotToTheOneWhoAsked() public {
        (uint256 id, Give memory give, address dave) = _askedByDave();
        vm.prank(owner);
        uint256 daveAsDonee = signals.addDonee(dave);

        vm.prank(dave);
        vm.expectRevert(AHandSignals.DoneeIsAsker.selector);
        signals.donate(id, give, daveAsDonee);
    }

    /// Nor does the giver's donation go to the raiser, who paid the reward, whether or not the
    /// raiser is recorded as having asked.
    function test_donate_theGiverNotToTheRaiser() public {
        uint256 id = _raise();
        Give memory give = _thankAlongTwoShakes(id);
        _giverCanPay();
        vm.prank(owner);
        uint256 aliceAsDonee = signals.addDonee(alice);

        vm.prank(carol);
        vm.expectRevert(AHandSignals.DoneeIsRaiser.selector);
        signals.donate(id, give, aliceAsDonee);

        signals.mintThank(id, give, new bytes32[](0), new bytes32[](0));
        vm.prank(carol);
        vm.expectRevert(AHandSignals.DoneeIsRaiser.selector);
        signals.donate(id, give, aliceAsDonee);
    }

    /// The giver's donation may go to the one recorded as having asked: it is counted to the
    /// giver alone, so no money comes back to an account it counts to. The same as before the
    /// one who asked is recorded (`test_oda1280_I6_theGiversDonationMayReachALaterAsker`), so
    /// the order of the two steps changes nothing.
    function test_donate_theGiverMayDonateToTheOneWhoAsked() public {
        (uint256 id, Give memory give, address dave) = _askedByDave();
        vm.prank(owner);
        uint256 daveAsDonee = signals.addDonee(dave);
        usd.mint(carol, 1_000e6);
        vm.prank(carol);
        usd.approve(address(signals), type(uint256).max);
        uint256 daveHeld = usd.balanceOf(dave);
        uint256 daveCounted = signals.counted(dave);

        vm.prank(carol);
        signals.donate(id, give, daveAsDonee);

        assertEq(usd.balanceOf(dave) - daveHeld, 8e6);
        assertEq(signals.counted(carol), 4e6);
        assertEq(signals.counted(dave), daveCounted);
        (uint64 doneeId,) = signals.giverDonations(id);
        assertEq(doneeId, daveAsDonee);
    }

    /// Nor to the Give's signer: its half would be counted to the account the money went to,
    /// whether the raiser or the giver itself pays.
    function test_donate_notToTheGiver() public {
        uint256 id = _raise();
        Give memory give = _thankAlongTwoShakes(id);
        _giverCanPay();
        vm.prank(owner);
        uint256 carolAsDonee = signals.addDonee(carol);

        vm.prank(alice);
        vm.expectRevert(AHandSignals.DoneeIsGiver.selector);
        signals.donate(id, give, carolAsDonee);
        vm.prank(carol);
        vm.expectRevert(AHandSignals.DoneeIsGiver.selector);
        signals.donate(id, give, carolAsDonee);
    }

    /// What is counted is in millionths of one whole token of the measure, whatever its
    /// decimals: one whole eighteen-decimal dollar counts as one whole six-decimal one, and
    /// `Donated` gives the amount in the token and what was counted apart.
    function test_donate_countsInMillionthsOfAWholeToken() public {
        MockDollar18 dollar = new MockDollar18();
        dollar.mint(alice, 1_000e18);
        vm.startPrank(alice);
        dollar.approve(address(core), type(uint256).max);
        uint256 id = core.raise(address(dollar), 100e18 + 1, expiry, vm.addr(ROOT_PK), GAS_K, 0, bytes32(0));
        vm.stopPrank();
        Give memory give = _thankAlongTwoShakes(id);
        vm.prank(owner);
        signals.setMeasure(IERC20(address(dollar)));
        _listDoneeAndApprove(address(dollar));

        vm.recordLogs();
        _donate(id, give);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(logs[logs.length - 1].topics[0], keccak256("Donated(uint256,uint256,uint256,uint256,address)"));
        assertEq(logs[logs.length - 1].data, abi.encode(uint256(1e18 + 1), uint256(1e6), alice));
        assertEq(dollar.balanceOf(donee), 1e18 + 1);
        (, uint128 countedOfHand) = signals.donations(id);
        assertEq(countedOfHand, 1e6);
        assertEq(signals.counted(alice), 500_000);
        assertEq(signals.counted(carol), 500_000);
    }

    /// What an account has counted gives it 👍: the whole part of the square root of the whole
    /// tokens it has counted. A donation of 8 counts 4 for each side, so each gets 2 👍, minted as
    /// ERC-1155 mints them, with the raiser as the operator.
    function test_donate_mintsUpsByTheSquareRoot() public {
        uint256 id = _raise();
        Give memory give = _thankAlongTwoShakes(id);
        _listDoneeAndApprove(address(usd));
        assertEq(signals.SIGNAL_UP(), 5);

        vm.recordLogs();
        _donate(id, give);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(signals.balanceOf(alice, 5), 2);
        assertEq(signals.balanceOf(carol, 5), 2);
        uint256 mints;
        for (uint256 position; position < logs.length; ++position) {
            if (!_isMint(logs[position], 5)) continue;
            address to = address(uint160(uint256(logs[position].topics[3])));
            assertEq(logs[position].topics[1], bytes32(uint256(uint160(alice))));
            assertEq(logs[position].topics[2], bytes32(0));
            assertEq(logs[position].data, abi.encode(uint256(5), uint256(2)));
            assertTrue(to == alice || to == carol);
            ++mints;
        }
        assertEq(mints, 2);
    }

    /// 👍 follow what was counted over all of an account's donations, by the difference of the
    /// square roots: counts of 4 and then 9 give 2 and then 1 more.
    function test_donate_upsFollowTheWholeCount() public {
        uint256 first = _raise();
        Give memory firstGive = _thankAlongTwoShakes(first);
        _listDoneeAndApprove(address(usd));
        _donate(first, firstGive);
        uint256 second = _raiseIn(usd, 1_000e6);
        Give memory secondGive = _thankAlongTwoShakes(second);
        _donate(second, secondGive);

        assertEq(signals.counted(alice), 9e6);
        assertEq(signals.balanceOf(alice, 5), 3);
        assertEq(signals.balanceOf(carol, 5), 3);
    }

    /// Below one whole token counted, an account has no 👍 yet, and no 👍 is announced; the
    /// count stays and gives 👍 once it reaches a whole one.
    function test_donate_noUpBelowOneWholeToken() public {
        uint256 first = _raiseIn(usd, 100e6 + 1);
        Give memory firstGive = _thankAlongTwoShakes(first);
        _listDoneeAndApprove(address(usd));

        vm.recordLogs();
        _donate(first, firstGive);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 position; position < logs.length; ++position) {
            assertFalse(_isMint(logs[position], 5));
        }
        assertEq(signals.balanceOf(alice, 5), 0);

        uint256 second = _raiseIn(usd, 100e6);
        Give memory secondGive = _thankAlongTwoShakes(second);
        _donate(second, secondGive);

        assertEq(signals.counted(alice), 1e6 + 1);
        assertEq(signals.counted(carol), 1e6);
        assertEq(signals.balanceOf(alice, 5), 1);
        assertEq(signals.balanceOf(carol, 5), 1);
    }

    /// 👍 are read like any Signal, in one call with the others, here with the `SIGNAL_THANK`
    /// the same donation minted.
    function test_donate_upsAreReadInABatch() public {
        uint256 id = _raiseIn(usd, 5_000e6);
        Give memory give = _thankAlongTwoShakes(id);
        _listDoneeAndApprove(address(usd));
        _donate(id, give);

        address[] memory accounts = new address[](3);
        uint256[] memory ids = new uint256[](3);
        (accounts[0], ids[0]) = (alice, 5);
        (accounts[1], ids[1]) = (carol, 5);
        (accounts[2], ids[2]) = (alice, 4);
        uint256[] memory balances = signals.balanceOfBatch(accounts, ids);
        assertEq(balances[0], 5);
        assertEq(balances[1], 5);
        assertEq(balances[2], 1);
    }

    /// What a Hand's donation counted must fit its record: a measure with no decimals and an
    /// reward so large that 1 % of it counts more than 2^128 millionths is refused, not cut short.
    function test_donate_refusesACountTooLargeForTheRecord() public {
        WholeUnitToken whole = new WholeUnitToken();
        uint256 amount = (uint256(1) << 128) / 1e6 + 1;
        whole.mint(alice, 101 * amount);
        vm.startPrank(alice);
        whole.approve(address(core), type(uint256).max);
        uint256 id = core.raise(address(whole), 100 * amount, expiry, vm.addr(ROOT_PK), GAS_K, 0, bytes32(0));
        vm.stopPrank();
        Give memory give = _thankAlongTwoShakes(id);
        vm.prank(owner);
        signals.setMeasure(IERC20(address(whole)));
        _listDoneeAndApprove(address(whole));

        vm.prank(alice);
        vm.expectRevert(bytes4(keccak256("SafeCastOverflow()")));
        signals.donate(id, give, 1);
    }

    /// A donation mints the two Signals of the thank too, as `mintThank` mints them, with the
    /// raiser as the operator: one `SIGNAL_THANK` for the raiser and one `SIGNAL_GIVE` for the
    /// Give's signer. After that they are minted: `mintThank` refuses the Hand.
    function test_donate_mintsTheThanksSignals() public {
        uint256 id = _raise();
        Give memory give = _thankAlongTwoShakes(id);
        _listDoneeAndApprove(address(usd));

        vm.recordLogs();
        _donate(id, give);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        (address asker, bool giveMinted) = signals.minted(id);
        assertEq(asker, alice);
        assertTrue(giveMinted);
        assertEq(signals.balanceOf(alice, signals.SIGNAL_THANK()), 1);
        assertEq(signals.balanceOf(carol, signals.SIGNAL_GIVE()), 1);
        uint256 thanks;
        uint256 gives;
        for (uint256 position; position < logs.length; ++position) {
            Vm.Log memory log = logs[position];
            if (_isMint(log, 4)) {
                _assertMintLog(log, alice, alice, 4);
                ++thanks;
            }
            if (_isMint(log, 3)) {
                _assertMintLog(log, alice, carol, 3);
                ++gives;
            }
        }
        assertEq(thanks, 1);
        assertEq(gives, 1);

        vm.expectRevert(AHandSignals.AlreadyMinted.selector);
        signals.mintThank(id, give, none, none);
    }

    /// When the two Signals of the thank were minted before, a donation goes through and mints
    /// them no more: nobody can stop a donation by minting first.
    function test_donate_skipsTheThanksSignalsMintedBefore() public {
        uint256 id = _raise();
        Give memory give = _thankAlongTwoShakes(id);
        _listDoneeAndApprove(address(usd));
        vm.prank(bob);
        signals.mintThank(id, give, none, none);

        vm.recordLogs();
        _donate(id, give);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(signals.balanceOf(alice, signals.SIGNAL_THANK()), 1);
        assertEq(signals.balanceOf(carol, signals.SIGNAL_GIVE()), 1);
        assertEq(signals.balanceOf(alice, signals.SIGNAL_UP()), 2);
        for (uint256 position; position < logs.length; ++position) {
            assertFalse(_isMint(logs[position], 3));
            assertFalse(_isMint(logs[position], 4));
        }
    }

    /// A Hand whose data names dave as its author, thanked, with dave's thank minted by dave:
    /// dave is the one who asked. Dave holds USD and lets Signals move it, and donee 1 is listed.
    function _askedByDave() internal returns (uint256 id, Give memory give, address dave) {
        dave = makeAddr("dave");
        (bytes32[] memory names, bytes32[] memory values) = _listNaming(bytes32(uint256(uint160(dave))));
        (id, give) = _thankedWithList(names, values);
        vm.prank(dave);
        signals.mintThankByAuthor(id, give, names, values, "");
        _listDoneeAndApprove(address(usd));
        usd.mint(dave, 1_000e6);
        vm.prank(dave);
        usd.approve(address(signals), type(uint256).max);
    }

    /// The one who asked donates itself: the money goes from it, and the asking half is
    /// counted to it, none to the raiser.
    function test_donate_theAskerDonatesAndIsCounted() public {
        (uint256 id, Give memory give, address dave) = _askedByDave();
        uint256 aliceHeld = usd.balanceOf(alice);

        vm.prank(dave);
        signals.donate(id, give, 1);

        assertEq(usd.balanceOf(donee), 8e6);
        assertEq(usd.balanceOf(dave), 992e6);
        assertEq(usd.balanceOf(alice), aliceHeld);
        assertEq(signals.counted(dave), 4e6);
        assertEq(signals.counted(carol), 4e6);
        assertEq(signals.counted(alice), 0);
        assertEq(signals.balanceOf(dave, signals.SIGNAL_UP()), 2);
    }

    /// Once someone else is recorded as having asked, the raiser no longer donates on the asking
    /// side: it is refused `NotADonor`, nothing moves and the side stays open for the one who
    /// asked, who then donates and is counted.
    function test_donate_theRaiserDoesNotDonateForTheAsker() public {
        (uint256 id, Give memory give, address dave) = _askedByDave();
        uint256 aliceHeld = usd.balanceOf(alice);

        vm.prank(alice);
        vm.expectRevert(AHandSignals.NotADonor.selector);
        signals.donate(id, give, 1);
        assertEq(usd.balanceOf(alice), aliceHeld);
        (uint64 doneeId,) = signals.donations(id);
        assertEq(doneeId, 0);

        vm.prank(dave);
        signals.donate(id, give, 1);
        assertEq(signals.counted(dave), 4e6);
        assertEq(signals.counted(alice), 0);
    }

    /// Before anyone is recorded as the one who asked through a Hand with data, nobody donates on
    /// its asking side: the author, the raiser and a passer-by are refused `AskerNotRecorded`,
    /// and the raiser is not recorded in the author's place. The giver still donates for itself.
    /// Once the author mints its thank, the author donates and is counted.
    function test_donate_handWithData_nobodyOnTheAskingSideBeforeAnAsker() public {
        address dave = makeAddr("dave");
        (bytes32[] memory names, bytes32[] memory values) = _listNaming(bytes32(uint256(uint160(dave))));
        (uint256 id, Give memory give) = _thankedWithList(names, values);
        _giverCanPay();
        usd.mint(dave, 1_000e6);
        vm.prank(dave);
        usd.approve(address(signals), type(uint256).max);

        address[3] memory callers = [dave, alice, bob];
        for (uint256 index; index < callers.length; ++index) {
            vm.prank(callers[index]);
            vm.expectRevert(AHandSignals.AskerNotRecorded.selector);
            signals.donate(id, give, 1);
        }
        vm.prank(carol);
        signals.donate(id, give, 1);
        (address asker,) = signals.minted(id);
        assertEq(asker, address(0));

        vm.startPrank(dave);
        signals.mintThankByAuthor(id, give, names, values, "");
        signals.donate(id, give, 1);
        vm.stopPrank();
        assertEq(signals.counted(dave), 4e6);
        assertEq(signals.counted(alice), 0);
    }

    /// The same holds for a Hand whose data names no author until its raiser is recorded by
    /// `mintThank` with the list: then the raiser donates and is counted.
    function test_donate_handWithData_theRaiserAfterMintThankWithTheList() public {
        (bytes32[] memory names, bytes32[] memory values) = _listWithoutAuthor();
        (uint256 id, Give memory give) = _thankedWithList(names, values);
        _listDoneeAndApprove(address(usd));

        vm.prank(alice);
        vm.expectRevert(AHandSignals.AskerNotRecorded.selector);
        signals.donate(id, give, 1);

        signals.mintThank(id, give, names, values);
        _donate(id, give);
        assertEq(signals.counted(alice), 4e6);
        assertEq(signals.counted(carol), 4e6);
    }

    /// Nobody else donates: a passer-by is refused, once someone asked as before.
    function test_donate_onlyTheAskerOrTheGiver() public {
        (uint256 id, Give memory give,) = _askedByDave();
        vm.prank(bob);
        vm.expectRevert(AHandSignals.NotADonor.selector);
        signals.donate(id, give, 1);
    }

    /// Carol, the giver, holds USD and lets Signals move it; donee 1 is listed.
    function _giverCanPay() internal {
        _listDoneeAndApprove(address(usd));
        usd.mint(carol, 1_000e6);
        vm.prank(carol);
        usd.approve(address(signals), type(uint256).max);
    }

    /// The giver donates for itself on a thanked Hand nobody donated for: it pays, and is
    /// counted its usual half, as much as a donation by the raiser would have counted to it;
    /// nothing is counted on the asking side. The Hand records that the giver paid, and the
    /// giver's `SIGNAL_GIVE` is minted, the raiser's `SIGNAL_THANK` is not, and nobody is
    /// recorded as having asked. `Donated` names the giver as the one who paid.
    function test_donate_theGiverDonatesForItself() public {
        uint256 id = _raiseIn(usd, REWARD + 1);
        Give memory give = _thankAlongTwoShakes(id);
        _giverCanPay();
        uint256 aliceHeld = usd.balanceOf(alice);

        vm.recordLogs();
        vm.prank(carol);
        signals.donate(id, give, 1);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(usd.balanceOf(donee), 8e6 + 1);
        assertEq(usd.balanceOf(carol), 992e6 - 1);
        assertEq(usd.balanceOf(alice), aliceHeld);
        assertEq(signals.counted(carol), 4e6);
        assertEq(signals.counted(alice), 0);
        assertEq(signals.balanceOf(carol, signals.SIGNAL_UP()), 2);
        assertEq(signals.balanceOf(alice, signals.SIGNAL_UP()), 0);
        (uint64 doneeId, uint128 countedOfHand) = signals.giverDonations(id);
        assertEq(doneeId, 1);
        assertEq(countedOfHand, 8e6 + 1);
        (doneeId,) = signals.donations(id);
        assertEq(doneeId, 0);
        (address asker, bool giveMinted) = signals.minted(id);
        assertEq(asker, address(0));
        assertTrue(giveMinted);
        assertEq(signals.balanceOf(carol, signals.SIGNAL_GIVE()), 1);
        assertEq(signals.balanceOf(alice, signals.SIGNAL_THANK()), 0);
        assertEq(logs[logs.length - 1].data, abi.encode(uint256(8e6 + 1), uint256(8e6 + 1), carol));
    }

    /// Each side has its own donation: the giver's does not close the asking side's, nor the
    /// asking side's the giver's. When both donate, the giver is counted its own half of each.
    /// A second donation by either side is refused.
    function test_donate_eachSideDonatesOnce() public {
        uint256 id = _raise();
        Give memory give = _thankAlongTwoShakes(id);
        _giverCanPay();

        vm.prank(carol);
        signals.donate(id, give, 1);
        _donate(id, give);

        assertEq(signals.counted(carol), 8e6);
        assertEq(signals.counted(alice), 4e6);
        (uint64 asking,) = signals.donations(id);
        (uint64 giving,) = signals.giverDonations(id);
        assertEq(asking, 1);
        assertEq(giving, 1);
        assertEq(signals.balanceOf(alice, signals.SIGNAL_THANK()), 1);
        assertEq(signals.balanceOf(carol, signals.SIGNAL_GIVE()), 1);

        vm.prank(carol);
        vm.expectRevert(AHandSignals.AlreadyDonated.selector);
        signals.donate(id, give, 1);
        vm.prank(alice);
        vm.expectRevert(AHandSignals.AlreadyDonated.selector);
        signals.donate(id, give, 1);
    }

    /// A donation of dust closes only its own side, whichever side makes its own first: on a Hand
    /// of one unit, the giver's unit, which counts nothing to it, leaves the raiser free to
    /// donate, and the raiser's leaves the giver free.
    function test_donate_dustClosesOnlyItsOwnSide() public {
        _giverCanPay();
        address[2] memory sides = [carol, alice];
        for (uint256 first; first < sides.length; ++first) {
            uint256 id = _raiseIn(usd, 1);
            Give memory give = _thankAlongTwoShakes(id);

            vm.prank(sides[first]);
            signals.donate(id, give, 1);
            vm.prank(sides[1 - first]);
            signals.donate(id, give, 1);

            (, uint128 asking) = signals.donations(id);
            (, uint128 giving) = signals.giverDonations(id);
            assertEq(asking, 1);
            assertEq(giving, 1);
        }
        assertEq(signals.counted(alice), 2);
        assertEq(signals.counted(carol), 0);
    }

    /// When the giver's Signal was minted before, the giver's donation mints no second one.
    function test_donate_theGiversDonationAfterMintGive() public {
        uint256 id = _raise();
        Give memory give = _thankAlongTwoShakes(id);
        _giverCanPay();
        vm.prank(bob);
        signals.mintGive(id, give);

        vm.recordLogs();
        vm.prank(carol);
        signals.donate(id, give, 1);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(signals.balanceOf(carol, signals.SIGNAL_GIVE()), 1);
        for (uint256 position; position < logs.length; ++position) {
            assertFalse(_isMint(logs[position], 3));
            assertFalse(_isMint(logs[position], 4));
        }
    }

    /// When the one who asked pays, `Donated` names it, and the donation is the asking side's.
    function test_donate_namesTheAskerAsPayer() public {
        (uint256 id, Give memory give, address dave) = _askedByDave();

        vm.recordLogs();
        vm.prank(dave);
        signals.donate(id, give, 1);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(logs[logs.length - 1].data, abi.encode(uint256(8e6), uint256(8e6), dave));
        (uint64 asking,) = signals.donations(id);
        (uint64 giving,) = signals.giverDonations(id);
        assertEq(asking, 1);
        assertEq(giving, 0);
    }

    /// A Hand in a hooked token, which is also the measure: the token calls `data` on Signals while
    /// a donation moves it, and records whether the call went through, without stopping the
    /// donation. Donee 1 is listed and alice lets Signals move the token.
    function _hookedHand(bytes32 dataHash) internal returns (uint256 id, Give memory give, HookToken token) {
        token = new HookToken();
        vm.prank(owner);
        signals.setMeasure(IERC20(address(token)));
        token.mint(alice, 1_000_000e6);
        vm.startPrank(alice);
        token.approve(address(core), type(uint256).max);
        id = core.raise(address(token), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, 0, dataHash);
        vm.stopPrank();
        give = _thankAlongTwoShakes(id);
        _listDoneeAndApprove(address(token));
    }

    /// No Signal of a thank is minted while a donation runs: `mintThank` and `mintGive` called by
    /// the token in the middle of a donation are refused, and the donation mints each Signal
    /// once itself.
    function test_mints_refusedWhileADonationRuns() public {
        for (uint256 index; index < 4; ++index) {
            (uint256 id, Give memory give, HookToken token) = _hookedHand(bytes32(0));
            bytes[4] memory mints = [
                abi.encodeCall(AHandSignals.mintThank, (id, give, none, none)),
                abi.encodeCall(AHandSignals.mintGive, (id, give)),
                abi.encodeCall(AHandSignals.mintRaise, (id)),
                abi.encodeCall(AHandSignals.mintShake, (id, give, new Shake[](2), 0, ""))
            ];
            token.setReentry(address(signals), mints[index], true, false, false);

            vm.recordLogs();
            _donate(id, give);
            Vm.Log[] memory logs = vm.getRecordedLogs();

            assertFalse(token.lastReentryOk());
            assertEq(token.lastReentryReturn(), abi.encodeWithSelector(AHandSignals.Reentered.selector));
            uint256 thanks;
            uint256 gives;
            for (uint256 position; position < logs.length; ++position) {
                if (_isMint(logs[position], 4)) ++thanks;
                if (_isMint(logs[position], 3)) ++gives;
            }
            assertEq(thanks, 1);
            assertEq(gives, 1);
        }
    }

    /// A token that insists its call back goes through gets no Signal minted twice either: its
    /// `mintThank` or `mintGive` is refused with `Reentered` and takes the whole donation with it.
    /// Nothing is minted, counted or recorded, and the Hand can still be donated for once the
    /// token stops calling back.
    function test_mints_insistedOnWhileADonationRunsRevertTheDonation() public {
        for (uint256 index; index < 2; ++index) {
            (uint256 id, Give memory give, HookToken token) = _hookedHand(bytes32(0));
            bytes memory mint = index == 0
                ? abi.encodeCall(AHandSignals.mintThank, (id, give, none, none))
                : abi.encodeCall(AHandSignals.mintGive, (id, give));
            token.setReentry(address(signals), mint, true, false, true);
            uint256 countedBefore = signals.counted(alice);
            uint256 thanksBefore = signals.balanceOf(alice, signals.SIGNAL_THANK());
            uint256 givesBefore = signals.balanceOf(carol, signals.SIGNAL_GIVE());

            vm.prank(alice);
            vm.expectRevert(AHandSignals.Reentered.selector);
            signals.donate(id, give, 1);

            (address asker,) = signals.minted(id);
            assertEq(asker, address(0));
            (uint64 doneeId,) = signals.donations(id);
            assertEq(doneeId, 0);
            assertEq(signals.counted(alice), countedBefore);
            assertEq(signals.balanceOf(alice, signals.SIGNAL_THANK()), thanksBefore);
            assertEq(signals.balanceOf(carol, signals.SIGNAL_GIVE()), givesBefore);
            assertEq(token.balanceOf(donee), 0);

            token.setReentry(address(0), "", false, false, false);
            _donate(id, give);

            (asker,) = signals.minted(id);
            assertEq(asker, alice);
            (doneeId,) = signals.donations(id);
            assertEq(doneeId, 1);
            assertEq(token.balanceOf(donee), REWARD / 100);
            assertEq(signals.balanceOf(alice, signals.SIGNAL_THANK()), thanksBefore + 1);
            assertEq(signals.balanceOf(carol, signals.SIGNAL_GIVE()), givesBefore + 1);
        }
    }

    /// Nor can the author be recorded while a donation runs, the giver's here: the token's call
    /// is refused `Reentered`, and the author mints its thank afterwards.
    function test_mintThankByAuthor_refusedWhileADonationRuns() public {
        (address dave, uint256 daveKey) = makeAddrAndKey("dave");
        (bytes32[] memory names, bytes32[] memory values) = _listNaming(bytes32(uint256(uint160(dave))));
        bytes32 dataHash = _dataHashOf(names, values);
        (uint256 id, Give memory give, HookToken token) = _hookedHand(dataHash);
        bytes memory consent = _sign(daveKey, _consentDigest(id, dataHash));
        token.mint(carol, 1_000e6);
        vm.prank(carol);
        token.approve(address(signals), type(uint256).max);
        token.setReentry(
            address(signals),
            abi.encodeCall(AHandSignals.mintThankByAuthor, (id, give, names, values, consent)),
            true,
            false,
            false
        );

        vm.prank(carol);
        signals.donate(id, give, 1);

        assertFalse(token.lastReentryOk());
        assertEq(token.lastReentryReturn(), abi.encodeWithSelector(AHandSignals.Reentered.selector));
        (address asker,) = signals.minted(id);
        assertEq(asker, address(0));
        assertEq(signals.balanceOf(dave, signals.SIGNAL_THANK()), 0);

        signals.mintThankByAuthor(id, give, names, values, consent);
        (asker,) = signals.minted(id);
        assertEq(asker, dave);
    }

    /// Anyone brings the Give the raiser thanked, without its route or its signatures: the raiser
    /// gets one `SIGNAL_THANK` and the Give's signer one `SIGNAL_GIVE`. The Give's payee and the
    /// one who brought it get nothing.
    function test_mintThank_raiserAndGiverGetTheirSignals() public {
        uint256 id = _raise();
        Give memory give = _thankAlongTwoShakes(id);

        vm.prank(bob);
        signals.mintThank(id, give, none, none);

        assertEq(signals.balanceOf(alice, signals.SIGNAL_THANK()), 1);
        assertEq(signals.balanceOf(carol, signals.SIGNAL_GIVE()), 1);
        assertEq(signals.balanceOf(payee, signals.SIGNAL_GIVE()), 0);
        assertEq(signals.balanceOf(bob, signals.SIGNAL_THANK()), 0);
        assertEq(signals.balanceOf(bob, signals.SIGNAL_GIVE()), 0);
        assertEq(signals.balanceOf(carol, signals.SIGNAL_THANK()), 0);
        assertEq(signals.balanceOf(alice, signals.SIGNAL_GIVE()), 0);
    }

    /// Each of the two Signals is announced as ERC-1155 announces a mint: `TransferSingle` from the
    /// zero address to the account, one Signal, with the one who brought the Give as the operator.
    /// The raiser's comes first, and the mint logs nothing else. A second Hand's mint is announced
    /// the same way: one Signal each, whatever the two accounts hold already.
    function test_mintThank_announcesEachSignalAsAnERC1155Mint() public {
        for (uint256 hand; hand < 2; ++hand) {
            uint256 id = _raise();
            Give memory give = _thankAlongTwoShakes(id);

            vm.recordLogs();
            vm.prank(bob);
            signals.mintThank(id, give, none, none);
            Vm.Log[] memory logs = vm.getRecordedLogs();

            assertEq(logs.length, 2);
            _assertMintLog(logs[0], bob, alice, signals.SIGNAL_THANK());
            _assertMintLog(logs[1], bob, carol, signals.SIGNAL_GIVE());
        }
    }

    /// `log` is Signals' `TransferSingle` of one Signal of `id` from the zero address to `to`,
    /// with `operator` as the operator.
    function _assertMintLog(Vm.Log memory log, address operator, address to, uint256 id) internal view {
        assertEq(log.emitter, address(signals));
        assertEq(log.topics.length, 4);
        assertEq(log.topics[0], keccak256("TransferSingle(address,address,address,uint256,uint256)"));
        assertEq(log.topics[1], bytes32(uint256(uint160(operator))));
        assertEq(log.topics[2], bytes32(0));
        assertEq(log.topics[3], bytes32(uint256(uint160(to))));
        assertEq(log.data, abi.encode(id, uint256(1)));
    }

    /// The two Signals of one Hand's thank are minted once; a second Hand adds to them.
    function test_mintThank_onceForEachHand() public {
        uint256 first = _raise();
        Give memory give = _thankAlongTwoShakes(first);
        signals.mintThank(first, give, none, none);

        vm.expectRevert(AHandSignals.AlreadyMinted.selector);
        signals.mintThank(first, give, none, none);

        uint256 second = _raise();
        signals.mintThank(second, _thankAlongTwoShakes(second), none, none);
        assertEq(signals.balanceOf(alice, signals.SIGNAL_THANK()), 2);
        assertEq(signals.balanceOf(carol, signals.SIGNAL_GIVE()), 2);
    }

    /// A Give changed in any one of its five fields is not the Give the raiser thanked. Each
    /// changed Give is built anew: a memory struct assigned to another is the same struct.
    function test_mintThank_changedGiveProvesNothing() public {
        uint256 id = _raise();
        Give memory give = _thankAlongTwoShakes(id);

        _mintThankReverts(id, Give(bob, give.payee, give.claimBps, give.routeHash, give.dataHash));
        _mintThankReverts(id, Give(give.signer, bob, give.claimBps, give.routeHash, give.dataHash));
        _mintThankReverts(id, Give(give.signer, give.payee, 8_499, give.routeHash, give.dataHash));
        _mintThankReverts(id, Give(give.signer, give.payee, give.claimBps, bytes32(0), give.dataHash));
        _mintThankReverts(id, Give(give.signer, give.payee, give.claimBps, give.routeHash, keccak256("another answer")));

        // the Give of one Hand proves nothing about another
        uint256 other = _raise();
        _thankAlongTwoShakes(other);
        _mintThankReverts(other, give);

        // unchanged, it is still the Give the raiser thanked
        signals.mintThank(id, give, none, none);
    }

    /// Core keeps a second hash for a thanked Hand: whatever the raiser stated with the thank.
    /// Stated there, the hash of a Give that names someone else as its signer proves nothing.
    /// The route here is empty: the root key signs the Give.
    function test_mintThank_raisersStatementProvesNothing() public {
        uint256 id = _raise();
        Give memory give = Give(carol, payee, 10_000, bytes32(0), ANSWER);
        Give memory forged = Give(bob, payee, 10_000, bytes32(0), ANSWER);
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        bytes32 forgedHash = giveStructHash(core, id, forged);
        vm.prank(alice);
        core.thank(
            id, new SignedShake[](0), SignedGive(give, _sign(ROOT_PK, digest), _sign(carolKey, digest)), forgedHash
        );

        _mintThankReverts(id, forged);
        signals.mintThank(id, give, none, none);
        assertEq(signals.balanceOf(carol, signals.SIGNAL_GIVE()), 1);
        assertEq(signals.balanceOf(bob, signals.SIGNAL_GIVE()), 0);
    }

    /// Nothing is called on the raiser or on the giver: code there that refuses every call
    /// cannot stop the mint.
    function test_mintThank_callsNeitherAccount() public {
        uint256 id = _raise();
        Give memory give = _thankAlongTwoShakes(id);
        vm.etch(alice, hex"fe");
        vm.etch(carol, hex"fe");

        signals.mintThank(id, give, none, none);
        assertEq(signals.balanceOf(alice, signals.SIGNAL_THANK()), 1);
        assertEq(signals.balanceOf(carol, signals.SIGNAL_GIVE()), 1);
    }

    /// With both things wrong, the error names the first in the order of the checks: whether the
    /// Hand's two Signals were minted already, then the Give.
    function test_mintThank_firstWrongThingIsNamed() public {
        uint256 id = _raise();
        Give memory give = _thankAlongTwoShakes(id);
        signals.mintThank(id, give, none, none);

        vm.expectRevert(AHandSignals.AlreadyMinted.selector);
        signals.mintThank(id, Give(bob, give.payee, give.claimBps, give.routeHash, give.dataHash), none, none);
    }

    /// A Hand that was never raised, is still open or was refunded has no Give its raiser thanked.
    function test_mintThank_onlyAThankedHand() public {
        Give memory give = Give(carol, payee, 10_000, bytes32(0), ANSWER);
        _mintThankReverts(1, give);

        uint256 id = _raise();
        _mintThankReverts(id, give);

        vm.warp(expiry);
        core.refund(id);
        _mintThankReverts(id, give);
    }

    /// A list of a title alone, sorted: a Hand's data that names no author.
    function _listWithoutAuthor() internal pure returns (bytes32[] memory names, bytes32[] memory values) {
        names = new bytes32[](1);
        values = new bytes32[](1);
        (names[0], values[0]) = ("title", keccak256("what the raiser asks for"));
    }

    /// A Hand raised with data that names no author: anyone who shows its whole list mints the
    /// thank's Signals, the giver too, and the raiser is recorded as the one who asked, as for a
    /// Hand without data. No author can come later: the list shows there is none.
    function test_mintThank_handWithData_aListWithoutAnAuthor() public {
        (bytes32[] memory names, bytes32[] memory values) = _listWithoutAuthor();
        (uint256 id, Give memory give) = _thankedWithList(names, values);

        vm.prank(carol);
        signals.mintThank(id, give, names, values);
        (address asker, bool giveMinted) = signals.minted(id);
        assertEq(asker, alice);
        assertTrue(giveMinted);
        assertEq(signals.balanceOf(alice, signals.SIGNAL_THANK()), 1);
        assertEq(signals.balanceOf(carol, signals.SIGNAL_GIVE()), 1);
        assertEq(signals.balanceOf(carol, signals.SIGNAL_THANK()), 0);
    }

    /// On a Hand with data, `mintThank` reads the Hand's whole list: no list, a changed one, the
    /// list of another Hand and an unsorted one are all refused `NotTheData`.
    function test_mintThank_handWithData_onlyItsWholeList() public {
        (bytes32[] memory names, bytes32[] memory values) = _listWithoutAuthor();
        (uint256 id, Give memory give) = _thankedWithList(names, values);
        bytes32[] memory changed = new bytes32[](1);
        changed[0] = keccak256("another title");
        uint256 asked = _raiseWithData();
        Give memory askedGive = _thankAlongTwoShakes(asked);

        vm.startPrank(alice);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.mintThank(id, give, none, none);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.mintThank(id, give, names, changed);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.mintThank(asked, askedGive, names, values);
        vm.stopPrank();

        (bytes32[] memory twoNames, bytes32[] memory twoValues) = _listNaming(keccak256("no account"));
        (twoNames[0], twoNames[1]) = (twoNames[1], twoNames[0]);
        (twoValues[0], twoValues[1]) = (twoValues[1], twoValues[0]);
        (uint256 unsorted, Give memory unsortedGive) = _thankedWithList(twoNames, twoValues);
        vm.prank(alice);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.mintThank(unsorted, unsortedGive, twoNames, twoValues);
    }

    /// A Hand whose data names an author gives its thank to that author alone: the raiser, the
    /// giver and a passer-by showing the whole list are refused `AuthorNamed`, and nobody is
    /// recorded. The name refuses whatever its value, an account or not. The author then mints
    /// with its consent and is recorded.
    function test_mintThank_handWithData_neverTheRaiserInTheAuthorsPlace() public {
        address dave = makeAddr("dave");
        (bytes32[] memory names, bytes32[] memory values) = _listNaming(bytes32(uint256(uint160(dave))));
        (uint256 id, Give memory give) = _thankedWithList(names, values);

        address[3] memory others = [alice, carol, bob];
        for (uint256 index; index < others.length; ++index) {
            vm.prank(others[index]);
            vm.expectRevert(AHandSignals.AuthorNamed.selector);
            signals.mintThank(id, give, names, values);
        }
        (address asker,) = signals.minted(id);
        assertEq(asker, address(0));

        (bytes32[] memory zeroNames, bytes32[] memory zeroValues) = _listNaming(bytes32(0));
        (uint256 zero, Give memory zeroGive) = _thankedWithList(zeroNames, zeroValues);
        vm.prank(alice);
        vm.expectRevert(AHandSignals.AuthorNamed.selector);
        signals.mintThank(zero, zeroGive, zeroNames, zeroValues);

        vm.prank(dave);
        signals.mintThankByAuthor(id, give, names, values, "");
        (asker,) = signals.minted(id);
        assertEq(asker, dave);
        assertEq(signals.balanceOf(alice, signals.SIGNAL_THANK()), 0);
    }

    /// Core takes any `dataHash` at the raise. A Hand whose data is no list in the form Signals
    /// reads, here a hash of words, has no one recorded as having asked, ever: every list shown
    /// is refused `NotTheData`, by `mintThank` and `mintThankByAuthor` alike, so on its asking
    /// side nobody donates and nobody downs its giver, `AskerNotRecorded`, for the
    /// whole window. The giver's Signal is still minted.
    function test_mintThank_handWithData_dataThatIsNoListRecordsNobody() public {
        uint256 id = _raiseWithData();
        Give memory give = _thankAlongTwoShakes(id);
        _listDoneeAndApprove(address(usd));
        (bytes32[] memory names, bytes32[] memory values) = _listWithoutAuthor();
        (bytes32[] memory authorNames, bytes32[] memory authorValues) = _listNaming(bytes32(uint256(uint160(bob))));

        vm.startPrank(alice);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.mintThank(id, give, none, none);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.mintThank(id, give, names, values);
        vm.stopPrank();
        vm.prank(bob);
        vm.expectRevert(AHandSignals.NotTheData.selector);
        signals.mintThankByAuthor(id, give, authorNames, authorValues, "");

        for (uint256 day; day < 30; day += 14) {
            vm.startPrank(alice);
            vm.expectRevert(AHandSignals.AskerNotRecorded.selector);
            signals.donate(id, give, 1);
            vm.expectRevert(AHandSignals.AskerNotRecorded.selector);
            signals.downGiver(id, give, false, 1, bytes32(0));
            vm.stopPrank();
            vm.warp(block.timestamp + 14 days);
        }
        (address asker,) = signals.minted(id);
        assertEq(asker, address(0));

        signals.mintGive(id, give);
        assertEq(signals.balanceOf(carol, signals.SIGNAL_GIVE()), 1);
    }

    /// For a Hand raised with no data, the list `mintThank` is shown is not read: any list
    /// mints, the raiser is recorded.
    function test_mintThank_handWithoutData_theListIsNotRead() public {
        uint256 id = _raise();
        Give memory give = _thankAlongTwoShakes(id);
        (bytes32[] memory names, bytes32[] memory values) = _listNaming(bytes32(uint256(uint160(bob))));

        vm.prank(bob);
        signals.mintThank(id, give, names, values);
        (address asker,) = signals.minted(id);
        assertEq(asker, alice);
    }

    /// A Hand raised with no data names no author: anyone mints the thank's Signals, and the
    /// raiser is recorded as the one who asked.
    function test_mintThank_handWithoutData_anyone() public {
        uint256 id = _raise();
        Give memory give = _thankAlongTwoShakes(id);

        vm.prank(bob);
        signals.mintThank(id, give, none, none);
        (address asker,) = signals.minted(id);
        assertEq(asker, alice);
        assertEq(signals.balanceOf(alice, signals.SIGNAL_THANK()), 1);
        assertEq(signals.balanceOf(bob, signals.SIGNAL_THANK()), 0);
    }

    /// The giver's Signal waits for no one, data or not: anyone mints it on a Hand with data.
    function test_mintGive_handWithData_anyone() public {
        uint256 id = _raiseWithData();
        Give memory give = _thankAlongTwoShakes(id);

        vm.prank(bob);
        signals.mintGive(id, give);
        assertEq(signals.balanceOf(carol, signals.SIGNAL_GIVE()), 1);
    }

    /// The Hand's data as aHand.data/1 lists it: names sorted, each 32 bytes, an author whose value
    /// is `author` and a title.
    function _listNaming(bytes32 author) internal pure returns (bytes32[] memory names, bytes32[] memory values) {
        names = new bytes32[](2);
        values = new bytes32[](2);
        (names[0], values[0]) = ("author", author);
        (names[1], values[1]) = ("title", keccak256("what the raiser asks for"));
    }

    /// The `dataHash` of a list, as the SDK hashes it.
    function _dataHashOf(bytes32[] memory names, bytes32[] memory values) internal pure returns (bytes32) {
        return keccak256(abi.encode(keccak256("aHand.data/1"), names, values));
    }

    /// Alice raises a Hand whose data is `names` and `values`, and thanks carol's Give.
    function _thankedWithList(
        bytes32[] memory names,
        bytes32[] memory values
    ) internal returns (uint256 id, Give memory give) {
        vm.prank(alice);
        id = core.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, 0, _dataHashOf(names, values));
        give = _thankAlongTwoShakes(id);
    }

    /// The author the Hand's data names calls and shows the whole list: it gets the thank's
    /// `SIGNAL_THANK` and is recorded as the one who asked; the raiser gets none. The giver's
    /// `SIGNAL_GIVE` comes with it. Each is announced as a mint with the author as the operator.
    function test_mintThankByAuthor_theAuthorGetsTheThank() public {
        address dave = makeAddr("dave");
        (bytes32[] memory names, bytes32[] memory values) = _listNaming(bytes32(uint256(uint160(dave))));
        (uint256 id, Give memory give) = _thankedWithList(names, values);

        vm.recordLogs();
        vm.prank(dave);
        signals.mintThankByAuthor(id, give, names, values, "");
        Vm.Log[] memory logs = vm.getRecordedLogs();

        (address asker, bool giveMinted) = signals.minted(id);
        assertEq(asker, dave);
        assertTrue(giveMinted);
        assertEq(signals.balanceOf(dave, signals.SIGNAL_THANK()), 1);
        assertEq(signals.balanceOf(alice, signals.SIGNAL_THANK()), 0);
        assertEq(signals.balanceOf(carol, signals.SIGNAL_GIVE()), 1);
        assertEq(logs.length, 2);
        _assertMintLog(logs[0], dave, dave, signals.SIGNAL_THANK());
        _assertMintLog(logs[1], dave, carol, signals.SIGNAL_GIVE());
    }

    /// Without the author's consent nobody else mints it: not the raiser, not the giver, not a
    /// passer-by bringing the list.
    function test_mintThankByAuthor_onlyTheAuthorCalls() public {
        address dave = makeAddr("dave");
        (bytes32[] memory names, bytes32[] memory values) = _listNaming(bytes32(uint256(uint160(dave))));
        (uint256 id, Give memory give) = _thankedWithList(names, values);

        address[3] memory others = [alice, carol, bob];
        for (uint256 index; index < others.length; ++index) {
            vm.prank(others[index]);
            vm.expectRevert(AHandSignals.NoConsent.selector);
            signals.mintThankByAuthor(id, give, names, values, "");
        }
    }

    /// `dave` calls `mintThankByAuthor` with `names` and `values` and is refused with `selector`.
    function _authorMintReverts(
        uint256 id,
        Give memory give,
        bytes32[] memory names,
        bytes32[] memory values,
        bytes4 selector
    ) internal {
        vm.prank(makeAddr("dave"));
        vm.expectRevert(selector);
        signals.mintThankByAuthor(id, give, names, values, "");
    }

    /// A list naming dave as the author, as `_listNaming` builds it.
    function _listNamingDave() internal returns (bytes32[] memory names, bytes32[] memory values) {
        return _listNaming(bytes32(uint256(uint160(makeAddr("dave")))));
    }

    /// The list must be the Hand's whole data: with one value changed, it proves nothing.
    function test_mintThankByAuthor_aChangedListProvesNothing() public {
        (bytes32[] memory names, bytes32[] memory values) = _listNamingDave();
        (uint256 id, Give memory give) = _thankedWithList(names, values);

        bytes32[] memory changed = new bytes32[](2);
        (changed[0], changed[1]) = (values[0], keccak256("another title"));
        _authorMintReverts(id, give, names, changed, AHandSignals.NotTheData.selector);
    }

    /// The list of one Hand proves nothing about another.
    function test_mintThankByAuthor_anotherHandsListProvesNothing() public {
        (bytes32[] memory names, bytes32[] memory values) = _listNamingDave();
        _thankedWithList(names, values);

        uint256 other = _raiseWithData();
        Give memory otherGive = _thankAlongTwoShakes(other);
        _authorMintReverts(other, otherGive, names, values, AHandSignals.NotTheData.selector);
    }

    /// A list not sorted by name, raised as it is, names no author: a reader could not tell it
    /// from a list where a name stands twice.
    function test_mintThankByAuthor_anUnsortedListIsNotTheData() public {
        (bytes32[] memory names, bytes32[] memory values) = _listNamingDave();
        bytes32[] memory backNames = new bytes32[](2);
        bytes32[] memory backValues = new bytes32[](2);
        (backNames[0], backNames[1]) = (names[1], names[0]);
        (backValues[0], backValues[1]) = (values[1], values[0]);
        (uint256 id, Give memory give) = _thankedWithList(backNames, backValues);

        _authorMintReverts(id, give, backNames, backValues, AHandSignals.NotTheData.selector);
    }

    /// A list where the author stands twice, raised as it is, names no author.
    function test_mintThankByAuthor_aNameTwiceIsNotTheData() public {
        (bytes32[] memory names, bytes32[] memory values) = _listNamingDave();
        bytes32[] memory twice = new bytes32[](2);
        bytes32[] memory twoAuthors = new bytes32[](2);
        (twice[0], twice[1]) = (names[0], names[0]);
        (twoAuthors[0], twoAuthors[1]) = (values[0], bytes32(uint256(uint160(bob))));
        (uint256 id, Give memory give) = _thankedWithList(twice, twoAuthors);

        _authorMintReverts(id, give, twice, twoAuthors, AHandSignals.NotTheData.selector);
    }

    /// A list with fewer values than names, raised as it is, names no author.
    function test_mintThankByAuthor_fewerValuesThanNamesIsNotTheData() public {
        (bytes32[] memory names, bytes32[] memory values) = _listNamingDave();
        bytes32[] memory one = new bytes32[](1);
        one[0] = values[0];
        (uint256 id, Give memory give) = _thankedWithList(names, one);

        _authorMintReverts(id, give, names, one, AHandSignals.NotTheData.selector);
    }

    /// The author is found wherever its name sorts in the list: here after `answer`.
    function test_mintThankByAuthor_theAuthorAnywhereInTheList() public {
        address dave = makeAddr("dave");
        bytes32[] memory names = new bytes32[](3);
        bytes32[] memory values = new bytes32[](3);
        (names[0], values[0]) = ("answer", keccak256("an earlier answer"));
        (names[1], values[1]) = ("author", bytes32(uint256(uint160(dave))));
        (names[2], values[2]) = ("title", keccak256("what the raiser asks for"));
        (uint256 id, Give memory give) = _thankedWithList(names, values);

        vm.prank(dave);
        signals.mintThankByAuthor(id, give, names, values, "");
        assertEq(signals.balanceOf(dave, signals.SIGNAL_THANK()), 1);
    }

    /// Core's Hand type, which Signals' `Author` type names the Hand by.
    string constant HAND_TYPE =
        "Hand(uint256 handId,address raiser,address token,address rootKey,uint16 payoutGasK,uint16 minClaimBps,bytes32 dataHash)";

    /// `structHash` under Signals' domain, built from what Signals says of its own domain
    /// (ERC-5267).
    function _signalsDigest(bytes32 structHash) internal view returns (bytes32) {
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
        return keccak256(abi.encodePacked("\x19\x01", domain, structHash));
    }

    /// The digest the author signs to consent to get the thank of Hand `id`: `Author(hand)`, the
    /// Hand as Core keeps it with its data hash read as `dataHash`.
    function _consentDigest(uint256 id, bytes32 dataHash) internal view returns (bytes32) {
        HandView memory hand = handOf(core, id);
        bytes32 handHash = keccak256(
            abi.encode(
                keccak256(bytes(HAND_TYPE)),
                id,
                hand.raiser,
                hand.token,
                hand.rootKey,
                hand.payoutGasK,
                hand.minClaimBps,
                dataHash
            )
        );
        return
            _signalsDigest(keccak256(abi.encode(keccak256(abi.encodePacked("Author(Hand hand)", HAND_TYPE)), handHash)));
    }

    /// The author's consent names the Hand by Core's own Hand type: Signals' type string is
    /// `Author(Hand hand)` followed by Core's Hand type, which hashes to Core's `HAND_TYPEHASH`.
    function test_mintThankByAuthor_theConsentTypeNamesTheHand() public view {
        assertEq(
            signals.AUTHOR_TYPEHASH(),
            keccak256(
                "Author(Hand hand)Hand(uint256 handId,address raiser,address token,address rootKey,uint16 payoutGasK,uint16 minClaimBps,bytes32 dataHash)"
            )
        );
        assertEq(keccak256(bytes(HAND_TYPE)), core.handTypeHash());
    }

    /// A consent signed in the earlier form, `Author(uint256 handId,bytes32 dataHash)`, which
    /// named the Hand by its number and data alone, is no consent.
    function test_mintThankByAuthor_theNumberAndDataAloneAreNoConsent() public {
        (address dave, uint256 daveKey) = makeAddrAndKey("dave");
        (bytes32[] memory names, bytes32[] memory values) = _listNaming(bytes32(uint256(uint160(dave))));
        (uint256 id, Give memory give) = _thankedWithList(names, values);
        bytes32 old =
            keccak256(abi.encode(keccak256("Author(uint256 handId,bytes32 dataHash)"), id, _dataHashOf(names, values)));
        bytes memory consent = _sign(daveKey, _signalsDigest(old));

        vm.prank(bob);
        vm.expectRevert(AHandSignals.NoConsent.selector);
        signals.mintThankByAuthor(id, give, names, values, consent);
    }

    /// Signals names its signing domain as Core does: aHand, its own version, this chain and
    /// its own address.
    function test_eip712Domain_namesSignals() public view {
        (bytes1 fields, string memory name, string memory version, uint256 chainId, address verifying,,) =
            signals.eip712Domain();
        assertEq(fields, hex"0f");
        assertEq(name, "aHand");
        assertEq(version, "signals");
        assertEq(chainId, block.chainid);
        assertEq(verifying, address(signals));
    }

    /// The author signs its consent with its key; then anyone brings the signature and the list,
    /// and the thank goes to the author, the one who brought it being the operator.
    function test_mintThankByAuthor_anyoneWithTheAuthorsSignature() public {
        (address dave, uint256 daveKey) = makeAddrAndKey("dave");
        (bytes32[] memory names, bytes32[] memory values) = _listNaming(bytes32(uint256(uint160(dave))));
        (uint256 id, Give memory give) = _thankedWithList(names, values);
        bytes memory consent = _sign(daveKey, _consentDigest(id, _dataHashOf(names, values)));

        vm.recordLogs();
        vm.prank(bob);
        signals.mintThankByAuthor(id, give, names, values, consent);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        (address asker,) = signals.minted(id);
        assertEq(asker, dave);
        assertEq(signals.balanceOf(dave, signals.SIGNAL_THANK()), 1);
        assertEq(signals.balanceOf(bob, signals.SIGNAL_THANK()), 0);
        _assertMintLog(logs[0], bob, dave, signals.SIGNAL_THANK());
    }

    /// A smart account as the author consents by ERC-1271.
    function test_mintThankByAuthor_aSmartAccountConsents() public {
        (address owner_, uint256 ownerKey) = makeAddrAndKey("account owner");
        KeyAccount account = new KeyAccount(owner_);
        (bytes32[] memory names, bytes32[] memory values) = _listNaming(bytes32(uint256(uint160(address(account)))));
        (uint256 id, Give memory give) = _thankedWithList(names, values);

        bytes memory consent = _sign(ownerKey, _consentDigest(id, _dataHashOf(names, values)));
        vm.prank(bob);
        signals.mintThankByAuthor(id, give, names, values, consent);
        assertEq(signals.balanceOf(address(account), signals.SIGNAL_THANK()), 1);
    }

    /// An author whose account is delegated by EIP-7702 (0xef0100 and an address, 23 bytes) to code
    /// that does not answer ERC-1271 still consents with its key, as Core lets a giver sign.
    function test_mintThankByAuthor_aDelegatedAccountConsentsWithItsKey() public {
        (address dave, uint256 daveKey) = makeAddrAndKey("dave");
        (bytes32[] memory names, bytes32[] memory values) = _listNaming(bytes32(uint256(uint160(dave))));
        (uint256 id, Give memory give) = _thankedWithList(names, values);
        vm.etch(dave, abi.encodePacked(hex"ef0100", makeAddr("delegate without ERC-1271")));

        bytes memory consent = _sign(daveKey, _consentDigest(id, _dataHashOf(names, values)));
        vm.prank(bob);
        signals.mintThankByAuthor(id, give, names, values, consent);
        assertEq(signals.balanceOf(dave, signals.SIGNAL_THANK()), 1);
    }

    /// An author whose address holds other code is a contract: its code decides, not a key, as in
    /// Core. Code that does not answer ERC-1271 gives no consent, whatever key signed.
    function test_mintThankByAuthor_otherCodeDecidesNotAKey() public {
        (address dave, uint256 daveKey) = makeAddrAndKey("dave");
        (bytes32[] memory names, bytes32[] memory values) = _listNaming(bytes32(uint256(uint160(dave))));
        (uint256 id, Give memory give) = _thankedWithList(names, values);
        vm.etch(dave, hex"00");

        bytes memory consent = _sign(daveKey, _consentDigest(id, _dataHashOf(names, values)));
        vm.prank(bob);
        vm.expectRevert(AHandSignals.NoConsent.selector);
        signals.mintThankByAuthor(id, give, names, values, consent);
    }

    /// A consent counts for its own Hand only: not for a twin raised with the same data, not for
    /// other data, not when another key signed it, not under another Signals' domain.
    function test_mintThankByAuthor_aConsentForThisHandOnly() public {
        (address dave, uint256 daveKey) = makeAddrAndKey("dave");
        (bytes32[] memory names, bytes32[] memory values) = _listNaming(bytes32(uint256(uint160(dave))));
        bytes32 dataHash = _dataHashOf(names, values);
        (uint256 id, Give memory give) = _thankedWithList(names, values);
        (uint256 twin,) = _thankedWithList(names, values);

        bytes[4] memory wrong = [
            _sign(daveKey, _consentDigest(twin, dataHash)),
            _sign(daveKey, _consentDigest(id, keccak256("other data"))),
            _sign(carolKey, _consentDigest(id, dataHash)),
            bytes("")
        ];
        for (uint256 index; index < wrong.length; ++index) {
            vm.prank(bob);
            vm.expectRevert(AHandSignals.NoConsent.selector);
            signals.mintThankByAuthor(id, give, names, values, wrong[index]);
        }

        AHandSignals other = new AHandSignals(core, owner, IERC20(address(usd)), swapRouter, poolManager, meta);
        AHandSignals here = signals;
        signals = other;
        bytes memory elsewhere = _sign(daveKey, _consentDigest(id, dataHash));
        signals = here;
        vm.prank(bob);
        vm.expectRevert(AHandSignals.NoConsent.selector);
        signals.mintThankByAuthor(id, give, names, values, elsewhere);
    }

    /// A list with no author names no one to get the thank.
    function test_mintThankByAuthor_aListWithoutAnAuthor() public {
        bytes32[] memory names = new bytes32[](1);
        bytes32[] memory values = new bytes32[](1);
        (names[0], values[0]) = ("title", keccak256("what the raiser asks for"));
        (uint256 id, Give memory give) = _thankedWithList(names, values);

        vm.prank(bob);
        vm.expectRevert(AHandSignals.NoAuthor.selector);
        signals.mintThankByAuthor(id, give, names, values, "");
    }

    /// The author's value must be an account: not zero, and nothing above its lowest 20 bytes.
    function test_mintThankByAuthor_theAuthorIsAnAccount() public {
        address dave = makeAddr("dave");
        bytes32[2] memory notAccounts = [bytes32(0), bytes32(uint256(uint160(dave)) | (1 << 160))];
        for (uint256 index; index < notAccounts.length; ++index) {
            (bytes32[] memory names, bytes32[] memory values) = _listNaming(notAccounts[index]);
            (uint256 id, Give memory give) = _thankedWithList(names, values);
            vm.prank(dave);
            vm.expectRevert(AHandSignals.NotAnAddress.selector);
            signals.mintThankByAuthor(id, give, names, values, "");
        }
    }

    /// The giver cannot be the author: it would get the thank of its own help.
    function test_mintThankByAuthor_theAuthorIsNotTheGiver() public {
        (bytes32[] memory names, bytes32[] memory values) = _listNaming(bytes32(uint256(uint160(carol))));
        (uint256 id, Give memory give) = _thankedWithList(names, values);

        vm.prank(carol);
        vm.expectRevert(AHandSignals.AuthorIsGiver.selector);
        signals.mintThankByAuthor(id, give, names, values, "");
    }

    /// A Hand whose data names as its author the signer of the Give the raiser thanked has no one
    /// recorded as having asked, ever: the author is refused `AuthorIsGiver`, `mintThank` with
    /// the list is refused `AuthorNamed` whoever calls, so on its asking side nobody donates and
    /// nobody downs its giver, `AskerNotRecorded`, for the whole window. The giver
    /// still donates for itself, once, and records nobody.
    function test_mintThankByAuthor_theAuthorIsTheGiver_nobodyEverAsks() public {
        (bytes32[] memory names, bytes32[] memory values) = _listNaming(bytes32(uint256(uint160(carol))));
        (uint256 id, Give memory give) = _thankedWithList(names, values);
        _giverCanPay();

        vm.prank(carol);
        vm.expectRevert(AHandSignals.AuthorIsGiver.selector);
        signals.mintThankByAuthor(id, give, names, values, "");
        address[2] memory others = [alice, bob];
        for (uint256 index; index < others.length; ++index) {
            vm.prank(others[index]);
            vm.expectRevert(AHandSignals.AuthorNamed.selector);
            signals.mintThank(id, give, names, values);
        }

        vm.startPrank(alice);
        vm.expectRevert(AHandSignals.AskerNotRecorded.selector);
        signals.donate(id, give, 1);
        vm.expectRevert(AHandSignals.AskerNotRecorded.selector);
        signals.downGiver(id, give, false, 1, bytes32(0));
        vm.stopPrank();

        vm.startPrank(carol);
        signals.donate(id, give, 1);
        vm.expectRevert(AHandSignals.AlreadyDonated.selector);
        signals.donate(id, give, 1);
        vm.stopPrank();
        (address asker,) = signals.minted(id);
        assertEq(asker, address(0));
        (uint64 doneeId,) = signals.donations(id);
        assertEq(doneeId, 0);

        vm.warp(block.timestamp + 1 days);
        vm.prank(alice);
        vm.expectRevert(AHandSignals.AskerNotRecorded.selector);
        signals.downGiver(id, give, false, 1, bytes32(0));
        vm.prank(carol);
        vm.expectRevert(AHandSignals.AuthorIsGiver.selector);
        signals.mintThankByAuthor(id, give, names, values, "");
    }

    /// The thank goes to one who asked, once: after the author minted it, neither the author
    /// nor `mintThank` mints it again. The Give must be the one the raiser thanked.
    function test_mintThankByAuthor_onceAndForTheThankedGive() public {
        address dave = makeAddr("dave");
        (bytes32[] memory names, bytes32[] memory values) = _listNaming(bytes32(uint256(uint160(dave))));
        (uint256 first, Give memory firstGive) = _thankedWithList(names, values);
        (uint256 second, Give memory secondGive) = _thankedWithList(names, values);

        vm.startPrank(dave);
        vm.expectRevert(AHandSignals.InvalidGive.selector);
        signals.mintThankByAuthor(second, firstGive, names, values, "");
        signals.mintThankByAuthor(second, secondGive, names, values, "");
        vm.expectRevert(AHandSignals.AlreadyMinted.selector);
        signals.mintThankByAuthor(second, secondGive, names, values, "");
        vm.stopPrank();
        vm.prank(alice);
        vm.expectRevert(AHandSignals.AlreadyMinted.selector);
        signals.mintThank(second, secondGive, names, values);

        vm.prank(dave);
        signals.mintThankByAuthor(first, firstGive, names, values, "");
        assertEq(signals.balanceOf(dave, signals.SIGNAL_THANK()), 2);
        assertEq(signals.balanceOf(alice, signals.SIGNAL_THANK()), 0);
    }

    /// After the giver's Signal was minted alone, the author's call mints only the thank.
    function test_mintThankByAuthor_afterMintGiveOnlyTheThank() public {
        address dave = makeAddr("dave");
        (bytes32[] memory names, bytes32[] memory values) = _listNaming(bytes32(uint256(uint160(dave))));
        (uint256 id, Give memory give) = _thankedWithList(names, values);
        vm.prank(bob);
        signals.mintGive(id, give);

        vm.prank(dave);
        signals.mintThankByAuthor(id, give, names, values, "");
        assertEq(signals.balanceOf(dave, signals.SIGNAL_THANK()), 1);
        assertEq(signals.balanceOf(carol, signals.SIGNAL_GIVE()), 1);
    }

    /// Anyone brings the Give the raiser thanked and mints its signer's `SIGNAL_GIVE` alone,
    /// announced as a mint with the caller as the operator. The raiser's `SIGNAL_THANK` is not
    /// minted with it: the giver's Signal does not wait for the raiser's.
    function test_mintGive_anyoneMintsTheHelpersSignalAlone() public {
        uint256 id = _raise();
        Give memory give = _thankAlongTwoShakes(id);

        vm.recordLogs();
        vm.prank(bob);
        signals.mintGive(id, give);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(logs.length, 1);
        _assertMintLog(logs[0], bob, carol, signals.SIGNAL_GIVE());
        assertEq(signals.balanceOf(carol, signals.SIGNAL_GIVE()), 1);
        assertEq(signals.balanceOf(alice, signals.SIGNAL_THANK()), 0);
        (address asker, bool giveMinted) = signals.minted(id);
        assertEq(asker, address(0));
        assertTrue(giveMinted);
    }

    /// The `SIGNAL_GIVE` of a Hand is minted once, whichever way: alone, then not again, and not
    /// alone after `mintThank` minted both.
    function test_mintGive_onceForEachHand() public {
        uint256 id = _raise();
        Give memory give = _thankAlongTwoShakes(id);
        signals.mintGive(id, give);
        vm.expectRevert(AHandSignals.AlreadyMinted.selector);
        signals.mintGive(id, give);

        uint256 other = _raise();
        Give memory otherGive = _thankAlongTwoShakes(other);
        signals.mintThank(other, otherGive, none, none);
        vm.expectRevert(AHandSignals.AlreadyMinted.selector);
        signals.mintGive(other, otherGive);

        assertEq(signals.balanceOf(carol, signals.SIGNAL_GIVE()), 2);
    }

    /// After the giver's Signal was minted alone, `mintThank` mints the raiser's only, and a
    /// donation does the same.
    function test_mintGive_thenTheThankMintsOnlyTheRaisers() public {
        uint256 id = _raise();
        Give memory give = _thankAlongTwoShakes(id);
        signals.mintGive(id, give);

        vm.recordLogs();
        vm.prank(bob);
        signals.mintThank(id, give, none, none);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(logs.length, 1);
        _assertMintLog(logs[0], bob, alice, signals.SIGNAL_THANK());

        uint256 other = _raise();
        Give memory otherGive = _thankAlongTwoShakes(other);
        signals.mintGive(other, otherGive);
        _listDoneeAndApprove(address(usd));
        _donate(other, otherGive);

        assertEq(signals.balanceOf(alice, signals.SIGNAL_THANK()), 2);
        assertEq(signals.balanceOf(carol, signals.SIGNAL_GIVE()), 2);
    }

    /// Only the Give the raiser thanked mints its signer's Signal: a changed one, or one of a
    /// Hand that is open, is refused as `mintThank` refuses it.
    function test_mintGive_onlyTheThankedGive() public {
        uint256 id = _raise();
        Give memory give = Give(carol, payee, 10_000, bytes32(0), ANSWER);
        vm.expectRevert(AHandSignals.InvalidGive.selector);
        signals.mintGive(id, give);

        Give memory thanked = _thankAlongTwoShakes(id);
        vm.expectRevert(AHandSignals.InvalidGive.selector);
        signals.mintGive(id, Give(bob, thanked.payee, thanked.claimBps, thanked.routeHash, thanked.dataHash));
    }

    /// Many balances are read in one call: the balance of each account for the id at the same
    /// place in `ids`, in the order asked. An account may be asked about more than once. Two
    /// Hands are thanked, so that the answers differ from place to place and exceed one.
    function test_balanceOfBatch_answersEachPairInOrder() public {
        for (uint256 hand; hand < 2; ++hand) {
            uint256 id = _raise();
            signals.mintThank(id, _thankAlongTwoShakes(id), none, none);
        }
        uint256 thankId = signals.SIGNAL_THANK();
        uint256 giveId = signals.SIGNAL_GIVE();

        address[] memory accounts = new address[](5);
        uint256[] memory ids = new uint256[](5);
        (accounts[0], ids[0]) = (carol, giveId);
        (accounts[1], ids[1]) = (alice, thankId);
        (accounts[2], ids[2]) = (alice, giveId);
        (accounts[3], ids[3]) = (bob, thankId);
        (accounts[4], ids[4]) = (alice, thankId);

        uint256[] memory balances = signals.balanceOfBatch(accounts, ids);

        assertEq(balances.length, 5);
        assertEq(balances[0], 2);
        assertEq(balances[1], 2);
        assertEq(balances[2], 0);
        assertEq(balances[3], 0);
        assertEq(balances[4], 2);
        assertEq(signals.balanceOfBatch(new address[](0), new uint256[](0)).length, 0);
    }

    /// Lists of different lengths are refused, whichever is the longer.
    function test_balanceOfBatch_refusesListsOfDifferentLengths() public {
        vm.expectRevert(AHandSignals.LengthMismatch.selector);
        signals.balanceOfBatch(new address[](2), new uint256[](1));

        vm.expectRevert(AHandSignals.LengthMismatch.selector);
        signals.balanceOfBatch(new address[](0), new uint256[](1));
    }

    /// A Signal cannot be moved: both ERC-1155 transfers are refused for its account, for anyone
    /// else, and for an amount of zero, and no balance changes.
    function test_transfers_areRefused() public {
        uint256 id = _raise();
        signals.mintThank(id, _thankAlongTwoShakes(id), none, none);
        uint256 thankId = signals.SIGNAL_THANK();
        uint256[] memory ids = new uint256[](1);
        uint256[] memory values = new uint256[](1);
        (ids[0], values[0]) = (thankId, 1);

        address[2] memory callers = [alice, bob];
        for (uint256 position; position < callers.length; ++position) {
            vm.startPrank(callers[position]);
            vm.expectRevert(AHandSignals.Soulbound.selector);
            signals.safeTransferFrom(alice, bob, thankId, 1, "");
            vm.expectRevert(AHandSignals.Soulbound.selector);
            signals.safeTransferFrom(alice, bob, thankId, 0, "");
            vm.expectRevert(AHandSignals.Soulbound.selector);
            signals.safeBatchTransferFrom(alice, bob, ids, values, "");
            vm.expectRevert(AHandSignals.Soulbound.selector);
            signals.safeBatchTransferFrom(alice, bob, new uint256[](0), new uint256[](0), "");
            vm.stopPrank();
        }

        assertEq(signals.balanceOf(alice, thankId), 1);
        assertEq(signals.balanceOf(bob, thankId), 0);
    }

    /// Nobody can be let to move another's Signals: giving and taking back the approval are both
    /// refused, and nobody is ever approved, an account for itself included.
    function test_approvals_areRefused() public {
        vm.startPrank(alice);
        vm.expectRevert(AHandSignals.Soulbound.selector);
        signals.setApprovalForAll(bob, true);
        vm.expectRevert(AHandSignals.Soulbound.selector);
        signals.setApprovalForAll(bob, false);
        vm.stopPrank();

        assertFalse(signals.isApprovedForAll(alice, bob));
        assertFalse(signals.isApprovedForAll(alice, alice));
    }

    /// Whoever asks and whatever is asked, both transfers and the approval are refused.
    function testFuzz_transfersAndApprovals_areRefusedWhateverIsAsked(
        address caller,
        address from,
        address to,
        uint256 id,
        uint256 value,
        bytes calldata data,
        bool approved
    ) public {
        uint256[] memory ids = new uint256[](1);
        uint256[] memory values = new uint256[](1);
        (ids[0], values[0]) = (id, value);

        vm.startPrank(caller);
        vm.expectRevert(AHandSignals.Soulbound.selector);
        signals.safeTransferFrom(from, to, id, value, data);
        vm.expectRevert(AHandSignals.Soulbound.selector);
        signals.safeBatchTransferFrom(from, to, ids, values, data);
        vm.expectRevert(AHandSignals.Soulbound.selector);
        signals.setApprovalForAll(to, approved);
        vm.expectRevert(AHandSignals.Soulbound.selector);
        signals.setApprovalForAll(caller, approved);
        vm.stopPrank();
    }

    /// Signals says it has the ERC-165 interface, the ERC-1155 one and the one of ERC-1155's
    /// metadata, by their numbers in the standards, and no other: not ERC-1155's receiver, and
    /// not the number ERC-165 says nobody has.
    function test_supportsInterface_saysERC165ERC1155AndItsMetadata() public view {
        assertTrue(signals.supportsInterface(0x01ffc9a7));
        assertTrue(signals.supportsInterface(0xd9b67a26));
        assertTrue(signals.supportsInterface(0x0e89341c));
        assertEq(type(IERC165).interfaceId, bytes4(0x01ffc9a7));
        assertEq(type(IERC1155).interfaceId, bytes4(0xd9b67a26));

        assertFalse(signals.supportsInterface(0xffffffff));
        assertFalse(signals.supportsInterface(0x00000000));
        assertFalse(signals.supportsInterface(0x4e2312e0));
        assertFalse(signals.supportsInterface(0x80ac58cd)); // ERC-721
        assertFalse(signals.supportsInterface(0x7f5828d0)); // ERC-173: Signals has an owner and does not say so here
        assertFalse(signals.supportsInterface(0x6b61a747)); // ERC-6982: only its part for a whole collection is here
    }

    /// Signals is read through the ERC-1155 interface itself: every function the interface
    /// names is there, or this would not build.
    function test_interface_signalsIsReadAsERC1155() public {
        uint256 id = _raise();
        signals.mintThank(id, _thankAlongTwoShakes(id), none, none);

        IERC1155 token = signals;

        assertEq(token.balanceOf(alice, signals.SIGNAL_THANK()), 1);
        assertFalse(token.isApprovedForAll(alice, bob));
    }

    /// At its deployment, whatever Core and measure it is given, Signals says four things and
    /// nothing else: who its owner is, as OpenZeppelin's Ownable says it; that none of its Signals
    /// can be moved, by `DefaultLocked(true)`, as a marketplace reads it; which token donations
    /// are measured in; and which metadata contract it asks. `defaultLocked` answers the same at any
    /// time, and the Core, the measure and the two Uniswap contracts are read as given.
    function testFuzz_deployment_saysOwnerLockAndMetadataContract(AHandCore anyCore, IERC20 anyMeasure) public {
        vm.recordLogs();
        AHandSignals deployed = new AHandSignals(anyCore, owner, anyMeasure, swapRouter, poolManager, meta);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(logs.length, 4);
        for (uint256 position; position < logs.length; ++position) {
            assertEq(logs[position].emitter, address(deployed));
        }

        assertEq(logs[0].topics.length, 3);
        assertEq(logs[0].topics[0], keccak256("OwnershipTransferred(address,address)"));
        assertEq(logs[0].topics[1], bytes32(0));
        assertEq(logs[0].topics[2], bytes32(uint256(uint160(owner))));
        assertEq(logs[0].data.length, 0);

        assertEq(logs[1].topics.length, 1);
        assertEq(logs[1].topics[0], keccak256("DefaultLocked(bool)"));
        assertEq(logs[1].data, abi.encode(true));

        assertEq(logs[2].topics.length, 2);
        assertEq(logs[2].topics[0], keccak256("MeasureSet(address)"));
        assertEq(logs[2].topics[1], bytes32(uint256(uint160(address(anyMeasure)))));
        assertEq(logs[2].data.length, 0);

        assertEq(logs[3].topics.length, 2);
        assertEq(logs[3].topics[0], keccak256("MetaSet(address)"));
        assertEq(logs[3].topics[1], bytes32(uint256(uint160(address(meta)))));
        assertEq(logs[3].data.length, 0);

        assertEq(deployed.owner(), owner);
        assertEq(address(deployed.meta()), address(meta));
        assertTrue(deployed.defaultLocked());
        assertEq(address(deployed.core()), address(anyCore));
        assertEq(address(deployed.measure()), address(anyMeasure));
        assertEq(address(deployed.swapRouter()), address(swapRouter));
        assertEq(address(deployed.poolManager()), address(poolManager));
        assertEq(
            address(
                new AHandSignals(anyCore, owner, anyMeasure, swapRouter, poolManager, IAHandSignalsMeta(address(0)))
                    .meta()
            ),
            address(0)
        );

        uint256 id = _raise();
        signals.mintThank(id, _thankAlongTwoShakes(id), none, none);
        assertTrue(signals.defaultLocked());
    }

    /// The owner names another metadata contract, and Signals says so by `MetaSet`. Any address
    /// is taken: one with no code, and the zero address too.
    function testFuzz_setMeta_ownerNamesAnyAddress(IAHandSignalsMeta next) public {
        vm.recordLogs();
        vm.prank(owner);
        signals.setMeta(next);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(address(signals.meta()), address(next));
        assertEq(logs.length, 1);
        assertEq(logs[0].emitter, address(signals));
        assertEq(logs[0].topics.length, 2);
        assertEq(logs[0].topics[0], keccak256("MetaSet(address)"));
        assertEq(logs[0].topics[1], bytes32(uint256(uint160(address(next)))));
        assertEq(logs[0].data.length, 0);
    }

    /// Nobody but the owner names the metadata contract.
    function testFuzz_setMeta_onlyTheOwner(address caller, IAHandSignalsMeta next) public {
        vm.assume(caller != owner);

        vm.prank(caller);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, caller));
        signals.setMeta(next);

        assertEq(address(signals.meta()), address(meta));
    }

    /// The owner names another measure, and Signals says so by `MeasureSet`. Any address is
    /// taken: one with no code, and the zero address too.
    function testFuzz_setMeasure_ownerNamesAnyAddress(IERC20 next) public {
        vm.recordLogs();
        vm.prank(owner);
        signals.setMeasure(next);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(address(signals.measure()), address(next));
        assertEq(logs.length, 1);
        assertEq(logs[0].emitter, address(signals));
        assertEq(logs[0].topics.length, 2);
        assertEq(logs[0].topics[0], keccak256("MeasureSet(address)"));
        assertEq(logs[0].topics[1], bytes32(uint256(uint160(address(next)))));
        assertEq(logs[0].data.length, 0);
    }

    /// Nobody but the owner names the measure.
    function testFuzz_setMeasure_onlyTheOwner(address caller, IERC20 next) public {
        vm.assume(caller != owner);

        vm.prank(caller);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, caller));
        signals.setMeasure(next);

        assertEq(address(signals.measure()), address(usd));
    }

    /// The owner lists a donee: it gets the next number, from 1, is listed, and Signals says so
    /// by `DoneeAdded`. The number means the same address for good: another donee gets another
    /// number, and the same address listed again gets a new one too.
    function test_addDonee_ownerListsUnderTheNextNumber() public {
        address first = makeAddr("first donee");
        address second = makeAddr("second donee");
        assertEq(signals.doneesCount(), 0);

        vm.recordLogs();
        vm.prank(owner);
        assertEq(signals.addDonee(first), 1);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(signals.doneesCount(), 1);
        (address account, bool listed) = signals.donees(1);
        assertEq(account, first);
        assertTrue(listed);
        assertEq(logs.length, 1);
        assertEq(logs[0].emitter, address(signals));
        assertEq(logs[0].topics.length, 3);
        assertEq(logs[0].topics[0], keccak256("DoneeAdded(uint256,address)"));
        assertEq(logs[0].topics[1], bytes32(uint256(1)));
        assertEq(logs[0].topics[2], bytes32(uint256(uint160(first))));
        assertEq(logs[0].data.length, 0);

        vm.startPrank(owner);
        assertEq(signals.addDonee(second), 2);
        assertEq(signals.addDonee(first), 3);
        vm.stopPrank();

        assertEq(signals.doneesCount(), 3);
        (account, listed) = signals.donees(1);
        assertEq(account, first);
        assertTrue(listed);
        (account, listed) = signals.donees(2);
        assertEq(account, second);
        assertTrue(listed);
        (account, listed) = signals.donees(3);
        assertEq(account, first);
        assertTrue(listed);
    }

    /// A number nobody was listed under reads as no donee: the zero address, not listed.
    function testFuzz_donees_unknownNumberIsNoDonee(uint256 doneeId) public {
        vm.prank(owner);
        signals.addDonee(makeAddr("donee"));
        vm.assume(doneeId != 1);

        (address account, bool listed) = signals.donees(doneeId);
        assertEq(account, address(0));
        assertFalse(listed);
    }

    /// An address a payment cannot reach is never listed: the zero address, and addresses 1 and 2,
    /// which Uniswap's SwapRouter02 reads as "the caller" and "the router itself". Address 3 is
    /// listed as any other.
    function test_addDonee_refusesAddressesAPaymentCannotReach() public {
        vm.startPrank(owner);
        for (uint160 account; account <= 2; ++account) {
            vm.expectRevert(AHandSignals.UnpayableDonee.selector);
            signals.addDonee(address(account));
        }
        assertEq(signals.doneesCount(), 0);
        assertEq(signals.addDonee(address(3)), 1);
        vm.stopPrank();
    }

    /// Signals itself is never listed: it has no way to pay anything on, so a donation or an
    /// Down paid to it would stay in Signals for good. Found by the Down's invariant run,
    /// where the owner listed Signals and a donation's measure stayed in it.
    function test_addDonee_neverSignalsItself() public {
        vm.prank(owner);
        vm.expectRevert(AHandSignals.UnpayableDonee.selector);
        signals.addDonee(address(signals));

        assertEq(signals.doneesCount(), 0);
        assertEq(signals.listedDonees(), 0);
    }

    /// Core is never listed: it has no owner and nothing to sweep with, so a donation or a Down
    /// paid to it would stay in Core for good, pending for nobody, while the donor's 👍 counted it.
    function test_addDonee_neverCore() public {
        vm.prank(owner);
        vm.expectRevert(AHandSignals.UnpayableDonee.selector);
        signals.addDonee(address(core));

        assertEq(signals.doneesCount(), 0);
        assertEq(signals.listedDonees(), 0);
    }

    /// Nobody but the owner lists a donee.
    function testFuzz_addDonee_onlyTheOwner(address caller, address account) public {
        vm.assume(caller != owner);

        vm.prank(caller);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, caller));
        signals.addDonee(account);

        assertEq(signals.doneesCount(), 0);
    }

    /// The owner takes a donee off the list: its number keeps its address and is no longer
    /// listed, the other donees stay as they were, and Signals says so by `DoneeRemoved`.
    function test_removeDonee_ownerTakesOffTheList() public {
        address first = makeAddr("first donee");
        address second = makeAddr("second donee");
        vm.startPrank(owner);
        signals.addDonee(first);
        signals.addDonee(second);
        vm.stopPrank();

        vm.recordLogs();
        vm.prank(owner);
        signals.removeDonee(1);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        (address account, bool listed) = signals.donees(1);
        assertEq(account, first);
        assertFalse(listed);
        (account, listed) = signals.donees(2);
        assertEq(account, second);
        assertTrue(listed);
        assertEq(signals.doneesCount(), 2);
        assertEq(logs.length, 1);
        assertEq(logs[0].emitter, address(signals));
        assertEq(logs[0].topics.length, 2);
        assertEq(logs[0].topics[0], keccak256("DoneeRemoved(uint256)"));
        assertEq(logs[0].topics[1], bytes32(uint256(1)));
        assertEq(logs[0].data.length, 0);
    }

    /// Only a listed donee is taken off: one taken off already, and a number nobody was
    /// listed under, are refused.
    function test_removeDonee_onlyAListedDonee() public {
        vm.startPrank(owner);
        signals.addDonee(makeAddr("donee"));
        signals.addDonee(makeAddr("another donee"));
        signals.removeDonee(1);

        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.removeDonee(1);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.removeDonee(0);
        vm.expectRevert(AHandSignals.UnlistedDonee.selector);
        signals.removeDonee(3);
        vm.stopPrank();
    }

    /// The list of donees never empties while the owner keeps it: the last listed donee is not
    /// taken off, whether it is the only one ever listed or the one left after others were
    /// taken off. Listing another lets the owner take the old one off. `listedDonees` counts
    /// the donees listed now.
    function test_removeDonee_neverTheLastListedDonee() public {
        vm.startPrank(owner);
        signals.addDonee(makeAddr("donee"));
        vm.expectRevert(AHandSignals.LastDonee.selector);
        signals.removeDonee(1);

        signals.addDonee(makeAddr("another donee"));
        assertEq(signals.listedDonees(), 2);
        signals.removeDonee(1);
        assertEq(signals.listedDonees(), 1);
        vm.expectRevert(AHandSignals.LastDonee.selector);
        signals.removeDonee(2);
        vm.stopPrank();

        (, bool listed) = signals.donees(2);
        assertTrue(listed);
    }

    /// Nobody but the owner takes a donee off the list.
    function testFuzz_removeDonee_onlyTheOwner(address caller) public {
        vm.assume(caller != owner);
        vm.prank(owner);
        signals.addDonee(makeAddr("donee"));

        vm.prank(caller);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, caller));
        signals.removeDonee(1);

        (, bool listed) = signals.donees(1);
        assertTrue(listed);
    }

    /// The owner hands Signals over in two steps: the one it names becomes the owner only by
    /// accepting, and until then the first still names the metadata contract.
    function test_owner_handsOverInTwoSteps() public {
        EchoMeta next = new EchoMeta("next");

        vm.prank(owner);
        signals.transferOwnership(bob);
        assertEq(signals.owner(), owner);
        assertEq(signals.pendingOwner(), bob);

        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, bob));
        signals.setMeta(next);

        vm.prank(bob);
        signals.acceptOwnership();
        assertEq(signals.owner(), bob);

        vm.prank(bob);
        signals.setMeta(next);
        assertEq(address(signals.meta()), address(next));
    }

    /// Signals answers `uri` and `name` with what its metadata contract answers, and after the
    /// owner names another, with what that one answers.
    function test_uriAndName_areTheMetadataContractsAnswers() public {
        assertEq(signals.uri(3), "first uri 3");
        assertEq(signals.uri(4), "first uri 4");
        assertEq(
            signals.uri(type(uint256).max),
            "first uri 115792089237316195423570985008687907853269984665640564039457584007913129639935"
        );
        assertEq(signals.name(), "first name");

        EchoMeta next = new EchoMeta("next");
        vm.prank(owner);
        signals.setMeta(next);

        assertEq(signals.uri(4), "next uri 4");
        assertEq(signals.name(), "next name");
    }

    /// Whatever the metadata contract is, a mint goes as before: `mintThank` does not ask it and
    /// does not even read which one it is. Here it is an address with no code, and then code that
    /// refuses every call; `uri` and `name` are refused with both.
    function test_mintThank_doesNotAskTheMetadataContract() public {
        address broken = makeAddr("broken metadata contract");
        vm.prank(owner);
        signals.setMeta(IAHandSignalsMeta(broken));

        uint256 first = _raise();
        signals.mintThank(first, _thankAlongTwoShakes(first), none, none);
        vm.expectRevert();
        signals.uri(3);
        vm.expectRevert();
        signals.name();

        vm.etch(broken, hex"fe");
        uint256 second = _raise();
        Give memory give = _thankAlongTwoShakes(second);
        bytes32 metaSlot = bytes32(uint256(5)); // where `meta` is kept: checked here, so it cannot go stale
        assertEq(vm.load(address(signals), metaSlot), bytes32(uint256(uint160(broken))));
        vm.record();
        signals.mintThank(second, give, none, none);
        (bytes32[] memory reads,) = vm.accesses(address(signals));
        for (uint256 position; position < reads.length; ++position) {
            assertTrue(reads[position] != metaSlot);
        }

        assertEq(signals.balanceOf(alice, signals.SIGNAL_THANK()), 2);
        assertEq(signals.balanceOf(carol, signals.SIGNAL_GIVE()), 2);
        vm.expectRevert();
        signals.uri(3);
        vm.expectRevert();
        signals.name();
    }

    /// The owner gives Signals up for good: after that it has no owner, and nobody names another
    /// metadata contract or measure or lists a donee, neither the one who gave it up nor one
    /// named before and not yet accepted; Signals goes on asking the last one named.
    function test_owner_givesSignalsUpForGood() public {
        EchoMeta next = new EchoMeta("next");

        vm.startPrank(owner);
        signals.transferOwnership(bob);
        signals.renounceOwnership();
        vm.stopPrank();
        assertEq(signals.owner(), address(0));
        assertEq(signals.pendingOwner(), address(0));

        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, owner));
        signals.setMeta(next);

        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, bob));
        signals.acceptOwnership();

        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, owner));
        signals.addDonee(makeAddr("donee"));

        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, owner));
        signals.setMeasure(IERC20(makeAddr("another measure")));
        assertEq(address(signals.measure()), address(usd));

        assertEq(address(signals.meta()), address(meta));
        assertEq(signals.name(), "first name");
    }
}
