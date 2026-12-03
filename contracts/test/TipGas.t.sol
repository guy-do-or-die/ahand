// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test} from "forge-std/Test.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandTip} from "../src/AHandTip.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {shakeStructHash, giveStructHash, digestOf} from "./Helpers.sol";

/// Tip's gas price list, kept as Core's is (`Gas.t.sol`): each number is written to
/// `snapshots/TipGasTest.json`, and `forge test --gas-snapshot-check true` fails on any change.
/// Each number is the gas of a whole transaction: 21 000, the calldata and the execution. Every
/// payee is paid for the first time, so each share writes a balance from zero, as for a payee who
/// never held the token.
contract TipGasTest is Test {
    uint256 constant REWARD = 100e6;
    uint256 constant ROOT_PK = 0xA0A0; // the link's root key
    uint256 constant GIVER_PK = 0xCA401;
    uint16 constant GAS_K = 200; // payout gas, thousands

    AHandCore core;
    AHandTip tip;
    MockUSD usd;
    address raiser;
    address tipper;
    uint256 id;

    function setUp() public {
        core = new AHandCore();
        tip = new AHandTip(core);
        usd = new MockUSD();
        raiser = makeAddr("raiser");
        tipper = makeAddr("tipper");
        usd.mint(raiser, 1e30);
        usd.mint(tipper, 1e30);
        vm.prank(raiser);
        usd.approve(address(core), type(uint256).max);
        vm.prank(tipper);
        usd.approve(address(tip), type(uint256).max);
        vm.prank(raiser);
        id = core.raise(address(usd), REWARD, uint40(block.timestamp + 30 days), vm.addr(ROOT_PK), GAS_K, 0, "ask");
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    /// A route of `length` Shakes, each keeping 1 % for a payee of its own; and the last key.
    function _route(uint256 length) internal view returns (SignedShake[] memory shakes, uint256 key) {
        shakes = new SignedShake[](length);
        key = ROOT_PK;
        uint16 claim = 10_000;
        for (uint256 position; position < length; ++position) {
            Shake memory shake =
                Shake(vm.addr(key + 1), address(uint160(0x5000 + position)), claim, claim - 100, keccak256("why"));
            shakes[position] = SignedShake(shake, _sign(key, digestOf(address(core), shakeStructHash(core, id, shake))));
            key += 1;
            claim -= 100;
        }
    }

    /// The giver's Give at the end of a route of `length` Shakes.
    function _routeAndGive(uint256 length) internal view returns (SignedShake[] memory shakes, SignedGive memory) {
        uint256 key;
        (shakes, key) = _route(length);
        (, uint16 claimBps, bytes32 routeHash) = core.checkRoute(id, shakes);
        Give memory give = Give(vm.addr(GIVER_PK), vm.addr(GIVER_PK), claimBps, routeHash, keccak256("answer"));
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        return (shakes, SignedGive(give, _sign(key, digest), _sign(GIVER_PK, digest)));
    }

    function _tip(uint256 length, string memory name) internal {
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _routeAndGive(length);
        vm.prank(tipper);
        tip.tip(id, shakes, signedGive, 10e6);
        vm.snapshotValue(name, vm.lastFrameGas().gasTotalUsed);
    }

    function test_gas_tip_0() public {
        _tip(0, "tip_0");
    }

    function test_gas_tip_1() public {
        _tip(1, "tip_1");
    }

    function test_gas_tip_3() public {
        _tip(3, "tip_3");
    }
}
