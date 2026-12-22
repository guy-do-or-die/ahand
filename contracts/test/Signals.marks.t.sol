// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AHandCore, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {MockDollar18} from "./mocks/MockDollar18.sol";
import {giveStructHash, digestOf} from "./Helpers.sol";

/// What a 👍 and a 👎 cost in Signals, without any swap.
contract SignalsMarksTest is Test {
    uint256 constant ROOT_PK = 0xA0A0;
    uint256 constant REPLY_PK = 0x1AB0C5;
    bytes32 constant REPLY = keccak256("Reply(uint256 handId,address giver,uint256 reward,bytes32 dataHash)");

    AHandCore core;
    AHandSignals signals;
    MockUSD usd;
    address owner = makeAddr("owner");
    address donee = makeAddr("donee");
    uint256 up;
    uint256 down;

    function setUp() public {
        core = new AHandCore();
        usd = new MockUSD();
        signals = new AHandSignals(
            core,
            owner,
            IERC20(address(usd)),
            ISwapRouter02(makeAddr("router")),
            IPoolManager(makeAddr("manager")),
            IAHandSignalsMeta(makeAddr("meta"))
        );
        vm.prank(owner);
        signals.addDonee(donee);
        up = signals.SIGNAL_UP();
        down = signals.SIGNAL_DOWN();
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _approveAll(address account) internal {
        vm.startPrank(account);
        usd.approve(address(core), type(uint256).max);
        usd.approve(address(signals), type(uint256).max);
        vm.stopPrank();
    }

    function _raise(address raiser, uint256 reward, bytes32 dataHash) internal returns (uint256 id) {
        vm.prank(raiser);
        id = core.raise(address(usd), reward, uint40(block.timestamp + 30 days), vm.addr(ROOT_PK), 200, 0, dataHash);
    }

    function _thank(address raiser, uint256 id, uint256 giverKey) internal returns (Give memory give) {
        address giver = vm.addr(giverKey);
        give = Give(giver, giver, 10_000, bytes32(0), "an answer");
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        vm.prank(raiser);
        core.thank(
            id, new SignedShake[](0), SignedGive(give, _sign(ROOT_PK, digest), _sign(giverKey, digest)), bytes32(0)
        );
    }

    /// One self-thanked Hand of `reward` between `raiser` and its own second address, whose reward
    /// comes straight back; the raiser then donates the 1 %.
    function _selfThankAndDonate(address raiser, uint256 giverKey, uint256 reward) internal {
        uint256 id = _raise(raiser, reward, bytes32(0));
        Give memory give = _thank(raiser, id, giverKey);
        vm.prank(vm.addr(giverKey));
        usd.transfer(raiser, reward); // the reward returns: the two addresses are one person
        vm.prank(raiser);
        signals.donate(id, give, 1);
    }

    /// The square root is per account, so it prices only the marks of one account. Twenty
    /// fresh addresses of one person get one 👍 each for twenty dollars in all, while the same
    /// twenty dollars through one pair of addresses give that pair three 👍 each. Any reader that
    /// adds 👍 across accounts, or counts accounts that hold one, reads a linear price.
    function test_freshAccountsBuyUpsAtALinearPrice() public {
        uint256 pairs = 10;
        uint256 spentBySybils;
        uint256 upsOfSybils;
        for (uint256 index; index < pairs; ++index) {
            address raiser = makeAddr(string.concat("sybil raiser ", vm.toString(index)));
            uint256 giverKey = 0x5151 + index;
            usd.mint(raiser, 202e6); // the borrowed reward and the 1 %
            _approveAll(raiser);
            _selfThankAndDonate(raiser, giverKey, 200e6);
            spentBySybils += 202e6 - usd.balanceOf(raiser);
            upsOfSybils += signals.balanceOf(raiser, up) + signals.balanceOf(vm.addr(giverKey), up);
        }
        assertEq(spentBySybils, 20e6, "twenty dollars left the person");
        assertEq(usd.balanceOf(donee), 20e6);
        assertEq(upsOfSybils, 20, "twenty accounts, one Up each: a dollar an Up");

        // the same twenty dollars through one pair of addresses
        address one = makeAddr("one raiser");
        uint256 oneKey = 0x7777;
        usd.mint(one, 2_020e6);
        _approveAll(one);
        _selfThankAndDonate(one, oneKey, 2_000e6);
        assertEq(2_020e6 - usd.balanceOf(one), 20e6);
        assertEq(signals.balanceOf(one, up) + signals.balanceOf(vm.addr(oneKey), up), 6, "3 + 3");
    }

    /// Splitting on one account gains nothing. The same sum counted in `parts` donations
    /// or in one gives the same 👍: the mark is the root of the sum, not a sum of roots.
    function testFuzz_split_sameAccountGainsNothing(uint256 whole, uint256 parts) public {
        whole = bound(whole, 1, 5_000);
        parts = bound(parts, 1, 12);
        address raiser = makeAddr("splitter");
        uint256 giverKey = 0x9191;
        usd.mint(raiser, 1e18);
        _approveAll(raiser);

        uint256 each = whole * 100e6 / parts; // rewards whose 1 % sum to at most `whole` dollars
        vm.assume(each != 0);
        for (uint256 index; index < parts; ++index) {
            _selfThankAndDonate(raiser, giverKey, each);
        }
        uint256 countedSplit = signals.counted(raiser);
        uint256 upsSplit = signals.balanceOf(raiser, up);

        assertEq(upsSplit, _sqrt(countedSplit / 1e6), "Up is the root of the sum");
        // nothing is counted that did not reach the donee, however the sum is cut
        assertEq(countedSplit + signals.counted(vm.addr(giverKey)), usd.balanceOf(donee));
        assertEq(signals.balanceOf(vm.addr(giverKey), up), _sqrt(signals.counted(vm.addr(giverKey)) / 1e6));
    }

    function _sqrt(uint256 x) internal pure returns (uint256 r) {
        while ((r + 1) * (r + 1) <= x) ++r;
    }

    function _data(address key) internal pure returns (bytes32[] memory names, bytes32[] memory values) {
        names = new bytes32[](1);
        values = new bytes32[](1);
        (names[0], values[0]) = ("reply.a1", bytes32(uint256(uint160(key))));
    }

    function _reply(
        uint256 id,
        address giver,
        uint256 reward,
        bytes32[] memory names,
        bytes32[] memory values
    ) internal view returns (AHandSignals.Reply memory) {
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
        bytes32 dataHash = keccak256(abi.encode(keccak256("aHand.data/1"), names, values));
        bytes32 structHash = keccak256(abi.encode(REPLY, id, giver, reward, dataHash));
        return AHandSignals.Reply(
            reward, _sign(REPLY_PK, keccak256(abi.encodePacked("\x19\x01", domain, structHash))), names, values
        );
    }

    /// The raiser prices the Downs on itself. It raises a Hand of one dollar, replies to a helper
    /// while the reward stands at one dollar, then funds the Hand to ten thousand dollars and
    /// thanks somebody else. The helper's Down is priced by the reply: one cent, though the room
    /// is a hundred dollars. A reply at the final reward would have weighed a hundred dollars
    /// and given ten 👎.
    function test_replyPrice_theRaiserRaisesLowRepliesAndFundsLater() public {
        address raiser = makeAddr("raiser");
        address helper = makeAddr("helper");
        usd.mint(raiser, 20_000e6);
        usd.mint(helper, 1_000e6);
        _approveAll(raiser);
        _approveAll(helper);
        (bytes32[] memory names, bytes32[] memory values) = _data(vm.addr(REPLY_PK));
        bytes32 dataHash = keccak256(abi.encode(keccak256("aHand.data/1"), names, values));

        uint256 id = _raise(raiser, 1e6, dataHash);
        AHandSignals.Reply memory reply = _reply(id, helper, 1e6, names, values); // the app's reply, honest then
        assertEq(signals.checkReply(id, helper, 1e6, reply.sig, names, values), bytes4(0));
        vm.prank(raiser);
        core.fund(id, 9_999e6);
        _thank(raiser, id, 0xCA401);

        vm.prank(helper);
        signals.downRaiser(id, reply, false, false, 1, "text");

        assertEq(signals.downed(raiser), 10_000, "one cent, in millionths");
        assertEq(signals.balanceOf(raiser, down), 0, "no Down mark");
        (uint128 taken,) = signals.downs(id);
        assertEq(taken, 10_000, "of a room of 100e6");
        // and the helper has used its one Down on this Hand
        vm.prank(helper);
        vm.expectRevert(AHandSignals.AlreadyDowned.selector);
        signals.downRaiser(id, reply, false, false, 1, "text");
    }

    /// A Down is never free. In a measure of eighteen decimals the part of the price
    /// under a millionth of a token is not paid, and it is not weighed either: weight and payment
    /// stay one for one, and the room is charged only what was paid.
    function testFuzz_down_weightIsWhatWasPaid_18decimals(uint256 reward, uint256 replied) public {
        MockDollar18 dai = new MockDollar18();
        vm.prank(owner);
        signals.setMeasure(IERC20(address(dai)));
        reward = bound(reward, 100, 1e30);
        replied = bound(replied, 1, reward);
        address raiser = makeAddr("raiser");
        address helper = makeAddr("helper");
        dai.mint(raiser, reward);
        dai.mint(helper, reward);
        vm.prank(raiser);
        dai.approve(address(core), type(uint256).max);
        vm.prank(helper);
        dai.approve(address(signals), type(uint256).max);
        (bytes32[] memory names, bytes32[] memory values) = _data(vm.addr(REPLY_PK));
        vm.prank(raiser);
        uint256 id = core.raise(
            address(dai),
            reward,
            uint40(block.timestamp + 30 days),
            vm.addr(ROOT_PK),
            200,
            0,
            keccak256(abi.encode(keccak256("aHand.data/1"), names, values))
        );
        AHandSignals.Reply memory reply = _reply(id, helper, replied, names, values);
        vm.warp(block.timestamp + 30 days); // the Hand ends unthanked

        uint256 price = replied / 100;
        uint256 before = dai.balanceOf(helper);
        vm.prank(helper);
        if (price / 1e12 == 0) {
            vm.expectRevert(AHandSignals.ZeroDown.selector);
            signals.downRaiser(id, reply, false, false, 1, "text");
            return;
        }
        signals.downRaiser(id, reply, false, false, 1, "text");

        uint256 paid = before - dai.balanceOf(helper);
        assertEq(dai.balanceOf(donee), paid);
        assertEq(signals.downed(raiser) * 1e12, paid, "weight is exactly what was paid");
        (uint128 taken,) = signals.downs(id);
        assertEq(taken, paid);
        assertLe(paid, reward / 100);
    }
}
