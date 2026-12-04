// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test} from "forge-std/Test.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {BlacklistToken} from "./mocks/BlacklistToken.sol";
import {shakeStructHash, giveStructHash, digestOf} from "./Helpers.sol";

/// Core's gas price list: what a network charges for each transaction, written to
/// `snapshots/GasTest.json`. The file is in git, so a change of any price shows in the diff, and
/// `forge test --gas-snapshot-check true` fails on any change. Each number is the gas forge reports
/// for a call made straight from the test, which counts it as a whole transaction: 21 000, the
/// calldata and the execution. Checked against real transactions on a local node (anvil): they
/// differ by a dozen gas at most, from different bytes in the calldata. The gas of the call frame
/// alone (`snapshotGasLastFrame`) is lower by 4 800 for `thank` and `refund`, so it is not used.
contract GasTest is Test {
    uint256 constant REWARD = 100e6;
    uint256 constant ROOT_PK = 0xA0A0; // the link's root key
    uint256 constant NEXT_PK = 0xB0B0; // the first key a Shake passes the Hand to
    uint256 constant GIVER_PK = 0xCA401;
    uint16 constant GAS_K = 200; // payout gas, thousands

    AHandCore core;
    MockUSD usd;
    address raiser;
    address giver;
    uint40 expiry;

    function setUp() public {
        core = new AHandCore();
        usd = new MockUSD();
        raiser = makeAddr("raiser");
        giver = vm.addr(GIVER_PK);
        expiry = uint40(block.timestamp + 30 days);
        _fund(usd);
    }

    function _fund(MockUSD token) internal {
        token.mint(raiser, 1e30);
        vm.prank(raiser);
        token.approve(address(core), type(uint256).max);
    }

    function _raise(MockUSD token, uint256 reward) internal returns (uint256 id) {
        vm.prank(raiser);
        id = core.raise(address(token), reward, expiry, vm.addr(ROOT_PK), GAS_K, 0, keccak256("ask"));
    }

    /// Thanks along a route of `routeLength` Shakes, each keeping 1 % for a payee who has never held the
    /// token; the giver gets the rest. With the thank the raiser states `stated`.
    function _thank(uint256 id, uint256 routeLength, bytes32 stated) internal {
        _thankBy(id, routeLength, stated, GIVER_PK);
    }

    function _thankBy(uint256 id, uint256 routeLength, bytes32 stated, uint256 giverPk) internal {
        SignedShake[] memory shakes = new SignedShake[](routeLength);
        bytes32 routeHash;
        uint256 key = ROOT_PK;
        uint16 claim = 10_000;
        for (uint256 position; position < routeLength; ++position) {
            Shake memory shake = Shake(
                vm.addr(NEXT_PK + position), address(uint160(0x5000 + position)), claim, claim - 100, keccak256("why")
            );
            bytes32 shakeHash = shakeStructHash(core, id, shake);
            shakes[position] = SignedShake(shake, _sign(key, digestOf(address(core), shakeHash)));
            routeHash = keccak256(abi.encode(routeHash, shakeHash));
            key = NEXT_PK + position;
            claim -= 100;
        }
        Give memory give = Give(vm.addr(giverPk), vm.addr(giverPk), claim, routeHash, keccak256("answer"));
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        bytes memory keySig = _sign(key, digest);
        bytes memory giverSig = _sign(giverPk, digest);
        vm.prank(raiser);
        core.thank(id, shakes, SignedGive(give, keySig, giverSig), stated);
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    /// The very first Hand: Core's counter and its balance of the token are written for the first time.
    function test_gas_raise_firstHand() public {
        _raise(usd, REWARD);
        vm.snapshotValue("raise_firstHand", vm.lastFrameGas().gasTotalUsed);
    }

    function test_gas_raise_nextHand() public {
        _raise(usd, REWARD);
        _raise(usd, REWARD);
        vm.snapshotValue("raise_nextHand", vm.lastFrameGas().gasTotalUsed);
    }

    function test_gas_raise_withoutReward() public {
        _raise(usd, REWARD);
        _raise(usd, 0);
        vm.snapshotValue("raise_withoutReward", vm.lastFrameGas().gasTotalUsed);
    }

    /// One Hand thanked and one refunded, so that neither of Core's two counts is written for the
    /// first time by the call measured next.
    function _closeTwoHands() internal {
        uint256 thanked = _raise(usd, REWARD);
        uint256 refunded = _raise(usd, REWARD);
        _thankBy(thanked, 0, bytes32(0), 0xCA402); // another giver: the one measured has never held the token
        vm.warp(expiry);
        core.refund(refunded);
        expiry = uint40(block.timestamp + 30 days);
    }

    /// The very first thank: Core's count of thanks is written for the first time.
    function test_gas_thank_firstThank() public {
        uint256 id = _raise(usd, REWARD);
        _thank(id, 0, bytes32(0));
        vm.snapshotValue("thank_firstThank", vm.lastFrameGas().gasTotalUsed);
    }

    /// The very first refund: Core's count of refunds is written for the first time.
    function test_gas_refund_firstRefund() public {
        uint256 id = _raise(usd, REWARD);
        vm.warp(expiry);
        core.refund(id);
        vm.snapshotValue("refund_firstRefund", vm.lastFrameGas().gasTotalUsed);
    }

    function test_gas_thank_direct() public {
        _closeTwoHands();
        uint256 id = _raise(usd, REWARD);
        _thank(id, 0, bytes32(0));
        vm.snapshotValue("thank_direct", vm.lastFrameGas().gasTotalUsed);
    }

    /// The raiser states something with the thank: one more slot is written.
    function test_gas_thank_directStating() public {
        _closeTwoHands();
        uint256 id = _raise(usd, REWARD);
        _thank(id, 0, keccak256("thanks"));
        vm.snapshotValue("thank_directStating", vm.lastFrameGas().gasTotalUsed);
    }

    function test_gas_thank_oneShake() public {
        _closeTwoHands();
        uint256 id = _raise(usd, REWARD);
        _thank(id, 1, bytes32(0));
        vm.snapshotValue("thank_oneShake", vm.lastFrameGas().gasTotalUsed);
    }

    function test_gas_thank_threeShakes() public {
        _closeTwoHands();
        uint256 id = _raise(usd, REWARD);
        _thank(id, 3, bytes32(0));
        vm.snapshotValue("thank_threeShakes", vm.lastFrameGas().gasTotalUsed);
    }

    function test_gas_thank_tenShakes() public {
        _closeTwoHands();
        uint256 id = _raise(usd, REWARD);
        _thank(id, 10, bytes32(0));
        vm.snapshotValue("thank_tenShakes", vm.lastFrameGas().gasTotalUsed);
    }

    /// The raiser moves the expiry a month later.
    function test_gas_extend() public {
        uint256 id = _raise(usd, REWARD);
        vm.prank(raiser);
        core.extend(id, expiry + 30 days);
        vm.snapshotValue("extend", vm.lastFrameGas().gasTotalUsed);
    }

    /// The raiser adds as much again to the reward.
    function test_gas_fund() public {
        uint256 id = _raise(usd, REWARD);
        vm.prank(raiser);
        core.fund(id, REWARD);
        vm.snapshotValue("fund", vm.lastFrameGas().gasTotalUsed);
    }

    function test_gas_refund() public {
        _closeTwoHands();
        uint256 id = _raise(usd, REWARD);
        vm.warp(expiry);
        core.refund(id);
        vm.snapshotValue("refund", vm.lastFrameGas().gasTotalUsed);
    }

    /// The giver's payout waits while the token blocks the giver; once unblocked, anyone delivers it.
    function test_gas_withdraw() public {
        BlacklistToken token = new BlacklistToken();
        _fund(token);
        uint256 id = _raise(token, REWARD);
        token.setBlocked(giver, true);
        _thank(id, 0, bytes32(0));
        token.setBlocked(giver, false);
        core.withdraw(address(token), giver, giver, REWARD);
        vm.snapshotValue("withdraw", vm.lastFrameGas().gasTotalUsed);
    }

    /// The same, the giver taking a part: the rest stays pending.
    function test_gas_withdrawPart() public {
        BlacklistToken token = new BlacklistToken();
        _fund(token);
        uint256 id = _raise(token, REWARD);
        token.setBlocked(giver, true);
        _thank(id, 0, bytes32(0));
        token.setBlocked(giver, false);
        vm.prank(giver);
        core.withdraw(address(token), giver, giver, REWARD / 2);
        vm.snapshotValue("withdraw_part", vm.lastFrameGas().gasTotalUsed);
    }
}
