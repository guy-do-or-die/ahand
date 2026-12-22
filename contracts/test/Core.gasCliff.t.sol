// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AHandCore, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {RouteSigner} from "./RouteSigner.sol";

/// What an attacker's contract does before it under-gasses Core: it reads what it wants warm, in
/// the same transaction, then makes the call with exactly `gas_`. It can also raise and thank, so
/// that it may be a Hand's raiser.
contract Warmer {
    function run(
        address[] calldata warm,
        bytes[] calldata reads,
        address target,
        bytes calldata data,
        uint256 gas_
    ) external returns (bool ok) {
        for (uint256 i; i < warm.length; ++i) {
            (bool read,) = warm[i].staticcall(reads[i]);
            read;
        }
        (ok,) = target.call{gas: gas_}(data);
    }
}

/// A payout that runs out of gas must not end in `pending` while the call around it goes through:
/// a caller who under-gasses a refund or a thank on purpose gets a revert, or everyone is paid.
/// The window in which a payout fails while its `catch` still fits is narrow, so each walk first
/// finds the least gas at which the call goes through (the cliff, in steps of 500), then tries
/// every gas value around it. A call the test makes itself starts cold, so the attacker's best
/// case, Core's pending slots warm (the cheapest `catch`) with the token as it comes, is made by
/// `Warmer`, which reads them first in the same transaction.
/// A Core changed to give a payout call at most 2/3 or 3/4 of the gas left fails every walk
/// here. Given 4/5 or 5/6, a payout does end in pending, and only the walks with the pending slots
/// read first see it; from 6/7 up nothing reaches pending. Core itself keeps back only the EVM's
/// 1/64.
/// Real USDC on a copy of Base mainnet at a pinned block. They need a Base RPC in `BASE_RPC_URL`;
/// without one they are skipped.
contract CoreGasCliffTest is RouteSigner {
    uint256 constant BLOCK = 71_798_000; // Base mainnet, 17.12.2026
    IERC20 constant USDC = IERC20(0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913);
    uint256 constant REWARD = 100e6;
    address alice = makeAddr("alice");
    address mallory = makeAddr("mallory");
    address s1 = makeAddr("s1");
    address s2 = makeAddr("s2");
    address carol = makeAddr("carol");
    Warmer warmer;
    uint40 expiry;

    // what the Warmer reads first
    uint8 constant NOTHING = 0;
    uint8 constant PENDING_SLOTS = 1; // only Core's pending slots: cheapest catch, dearest transfer
    uint8 constant EVERYTHING = 2; // those, the Hand, and the token's balances

    function setUp() public {
        string memory rpc = vm.envOr("BASE_RPC_URL", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc, BLOCK);
        core = new AHandCore();
        warmer = new Warmer();
        deal(address(USDC), alice, 10 * REWARD);
        deal(address(USDC), mallory, 10 * REWARD);
        deal(address(USDC), address(warmer), 10 * REWARD);
        vm.prank(alice);
        USDC.approve(address(core), type(uint256).max);
        vm.prank(mallory);
        USDC.approve(address(core), type(uint256).max);
        vm.prank(address(warmer));
        USDC.approve(address(core), type(uint256).max);
        expiry = uint40(block.timestamp + 30 days);
    }

    function _raise(address who, uint256 reward, uint16 gasK) internal returns (uint256 id) {
        vm.prank(who);
        id = core.raise(address(USDC), reward, expiry, vm.addr(ROOT_PK), gasK, 0, bytes32(0));
    }

    /// Mallory leaves one unit pending for `victim`: its pending slot is non-zero from then on.
    function _seedPending(address victim) internal {
        uint256 id = _raise(mallory, 1, 0);
        SignedShake[] memory none;
        SignedGive memory sg = _give(id, ROOT_PK, GIVER_PK, victim, 10_000, bytes32(0));
        vm.prank(mallory);
        core.thank(id, none, sg, bytes32(0));
        assertEq(core.pending(address(USDC), victim), 1);
    }

    function _reads(
        uint8 mode,
        uint256 id,
        address[] memory payees
    ) private view returns (address[] memory warm, bytes[] memory reads) {
        uint256 n = mode == NOTHING ? 0 : mode == PENDING_SLOTS ? payees.length : 2 * payees.length + 2;
        warm = new address[](n);
        reads = new bytes[](n);
        if (mode == NOTHING) return (warm, reads);
        uint256 k;
        for (uint256 i; i < payees.length; ++i) {
            warm[k] = address(core);
            reads[k++] = abi.encodeCall(core.pending, (address(USDC), payees[i]));
        }
        if (mode == PENDING_SLOTS) return (warm, reads);
        for (uint256 i; i < payees.length; ++i) {
            warm[k] = address(USDC);
            reads[k++] = abi.encodeCall(USDC.balanceOf, (payees[i]));
        }
        warm[k] = address(USDC);
        reads[k++] = abi.encodeCall(USDC.balanceOf, (address(core)));
        warm[k] = address(core);
        reads[k++] = abi.encodeCall(core.hands, (id));
    }

    struct Walk {
        uint256 cliff;
        uint256 paid;
        uint256 reverted;
        uint256 wentPending;
    }

    address[] warm_;
    bytes[] reads_;
    address[] payees_;

    /// One try at `gas_`: 0 reverted, 1 paid, 2 went through with a payee's pending other than
    /// the one seeded unit. Undone afterwards.
    function _once(bytes memory data, uint256 gas_) private returns (uint8 outcome) {
        uint256 snap = vm.snapshotState();
        if (warmer.run(warm_, reads_, address(core), data, gas_)) {
            outcome = 1;
            for (uint256 i; i < payees_.length; ++i) {
                if (core.pending(address(USDC), payees_[i]) != 1) outcome = 2;
            }
        }
        vm.revertToState(snap);
    }

    /// Tries `data` on Core through the Warmer at every gas value in a window around the least gas
    /// (in steps of 500) at which it goes through at all.
    function _walk(
        uint8 mode,
        uint256 id,
        address[] memory payees,
        bytes memory data,
        uint256 below,
        uint256 above
    ) private returns (Walk memory w) {
        (warm_, reads_) = _reads(mode, id, payees);
        payees_ = payees;
        for (uint256 g = 20_000; g < 700_000 && w.cliff == 0; g += 500) {
            if (_once(data, g) != 0) w.cliff = g;
        }
        assertGt(w.cliff, 0, "never went through");
        for (uint256 g = w.cliff - below; g < w.cliff + above; ++g) {
            uint8 outcome = _once(data, g);
            if (outcome == 0) w.reverted++;
            else if (outcome == 1) w.paid++;
            else w.wentPending++;
        }
        emit log_named_uint("what was read first (0 nothing, 1 pending slots, 2 everything)", mode);
        emit log_named_uint("  cliff, in steps of 500", w.cliff);
        emit log_named_uint("  paid", w.paid);
        emit log_named_uint("  reverted", w.reverted);
        emit log_named_uint("  WENT PENDING", w.wentPending);
    }

    function _refund(uint8 mode) private returns (uint256 cliff) {
        uint256 id = _raise(alice, REWARD, 250);
        _seedPending(alice);
        vm.warp(expiry);
        address[] memory payees = new address[](1);
        payees[0] = alice;
        Walk memory w = _walk(mode, id, payees, abi.encodeCall(core.refund, (id)), 6_000, 1_000);
        cliff = w.cliff;
        assertEq(w.wentPending, 0, "an under-gassed refund in USDC went pending");
        assertGt(w.paid, 0);
        assertGt(w.reverted, 0);
    }

    function test_cliff_refund_nothingWarm() public {
        _refund(NOTHING);
    }

    function test_cliff_refund_pendingSlotWarm() public {
        _refund(PENDING_SLOTS);
    }

    function test_cliff_refund_everythingWarm() public {
        _refund(EVERYTHING);
    }

    /// Reading first does make the call cheaper, so the three cases above are three different cases.
    function test_control_readingFirstMovesTheCliff() public {
        uint256 snap = vm.snapshotState();
        uint256 cold = _coarseRefundCliff(NOTHING);
        vm.revertToState(snap);
        uint256 slot = _coarseRefundCliff(PENDING_SLOTS);
        vm.revertToState(snap);
        uint256 all = _coarseRefundCliff(EVERYTHING);
        emit log_named_uint("refund cliff, nothing warm", cold);
        emit log_named_uint("refund cliff, pending slot warm", slot);
        emit log_named_uint("refund cliff, everything warm", all);
        assertLt(all, cold - 5_000);
    }

    function _coarseRefundCliff(uint8 mode) private returns (uint256 cliff) {
        uint256 id = _raise(alice, REWARD, 250);
        _seedPending(alice);
        vm.warp(expiry);
        address[] memory payees = new address[](1);
        payees[0] = alice;
        (warm_, reads_) = _reads(mode, id, payees);
        payees_ = payees;
        for (uint256 g = 20_000; g < 700_000 && cliff == 0; g += 500) {
            if (_once(abi.encodeCall(core.refund, (id)), g) != 0) cliff = g;
        }
    }

    /// The thank with three payouts, the raiser being the Warmer itself (only the raiser thanks).
    function _thank(uint8 mode, uint256 below, uint256 above) private {
        uint256 id = _raise(address(warmer), REWARD, 250);
        _seedPending(s1);
        _seedPending(s2);
        _seedPending(carol);
        (SignedShake[] memory shakes, SignedGive memory sg) = _route2(id, s1, s2, carol);
        address[] memory payees = new address[](3);
        payees[0] = s1;
        payees[1] = s2;
        payees[2] = carol;
        Walk memory w = _walk(mode, id, payees, abi.encodeCall(core.thank, (id, shakes, sg, bytes32(0))), below, above);
        assertEq(w.wentPending, 0, "an under-gassed thank in USDC left a payout pending");
        assertGt(w.paid, 0);
    }

    function test_cliff_thank_nothingWarm() public {
        _thank(NOTHING, 2_000, 300);
    }

    function test_cliff_thank_pendingSlotsWarm() public {
        _thank(PENDING_SLOTS, 2_000, 300);
    }

    function test_cliff_thank_everythingWarm() public {
        _thank(EVERYTHING, 2_000, 300);
    }
}
