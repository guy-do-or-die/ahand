// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AHandCore, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {RouteSigner} from "./RouteSigner.sol";

interface IUSDC is IERC20 {
    function blacklister() external view returns (address);
    function blacklist(address) external;
}

/// Core against the real USDC of Base mainnet (proxy and FiatToken implementation), not a mock, on
/// a copy of Base mainnet at a pinned block. They need a Base RPC in `BASE_RPC_URL`; without one
/// they are skipped.
contract CoreUsdcTest is RouteSigner {
    uint256 constant BLOCK = 71_798_000; // Base mainnet, 17.12.2026
    IUSDC constant USDC = IUSDC(0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913);
    uint256 constant REWARD = 100e6;
    address alice = makeAddr("alice");
    address mallory = makeAddr("mallory");
    address s1 = makeAddr("s1");
    address s2 = makeAddr("s2");
    address carol = makeAddr("carol");
    uint40 expiry;

    function setUp() public {
        string memory rpc = vm.envOr("BASE_RPC_URL", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc, BLOCK);
        core = new AHandCore();
        deal(address(USDC), alice, 10 * REWARD);
        deal(address(USDC), mallory, 10 * REWARD);
        vm.prank(alice);
        USDC.approve(address(core), type(uint256).max);
        vm.prank(mallory);
        USDC.approve(address(core), type(uint256).max);
        expiry = uint40(block.timestamp + 30 days);
    }

    function _raise(address who, uint256 reward, uint16 gasK) internal returns (uint256 id) {
        vm.prank(who);
        id = core.raise(address(USDC), reward, expiry, vm.addr(ROOT_PK), gasK, 0, bytes32(0));
    }

    /// The whole round with real USDC at the site's default payout gas: everyone is paid at once,
    /// fresh (never-funded) payees included, from cold storage.
    function test_roundPaysEveryoneAtDefaultGas() public {
        uint256 id = _raise(alice, REWARD, 250);
        (SignedShake[] memory shakes, SignedGive memory sg) = _route2(id, s1, s2, carol);
        vm.cool(address(USDC));
        vm.cool(0x2Ce6311ddAE708829bc0784C967b7d77D19FD779);
        vm.prank(alice);
        uint256 g = gasleft();
        core.thank(id, shakes, sg, bytes32(0));
        emit log_named_uint("thank gas, 2 shakes, real USDC", g - gasleft());
        assertEq(USDC.balanceOf(s1), REWARD / 10);
        assertEq(USDC.balanceOf(s2), REWARD / 20);
        assertEq(USDC.balanceOf(carol), REWARD * 85 / 100);
        assertEq(USDC.balanceOf(address(core)), 0);
    }

    /// A payee frozen by USDC's issuer: its share waits, the others are paid, the frozen payee
    /// itself can still send the money to another address, a stranger cannot.
    function test_frozenPayee_waitsAndRedirects() public {
        uint256 id = _raise(alice, REWARD, 250);
        (SignedShake[] memory shakes, SignedGive memory sg) = _route2(id, s1, s2, carol);
        vm.prank(USDC.blacklister());
        USDC.blacklist(s2);
        vm.prank(alice);
        core.thank(id, shakes, sg, bytes32(0));
        assertEq(USDC.balanceOf(s1), REWARD / 10);
        assertEq(USDC.balanceOf(carol), REWARD * 85 / 100);
        assertEq(core.pending(address(USDC), s2), REWARD / 20);
        assertEq(USDC.balanceOf(address(core)), REWARD / 20);

        vm.prank(mallory);
        vm.expectRevert(AHandCore.NotPayee.selector);
        core.withdraw(address(USDC), s2, mallory, REWARD / 20);
        vm.prank(mallory);
        vm.expectRevert(); // to the frozen payee itself: USDC refuses, nothing changes
        core.withdraw(address(USDC), s2, s2, REWARD / 20);

        address safe = makeAddr("safe");
        vm.prank(s2);
        core.withdraw(address(USDC), s2, safe, 1e6);
        vm.prank(s2);
        core.withdraw(address(USDC), s2, safe, type(uint256).max);
        assertEq(USDC.balanceOf(safe), REWARD / 20);
        assertEq(core.pending(address(USDC), s2), 0);
        assertEq(USDC.balanceOf(address(core)), 0);
    }

    /// Solvency over a mix of Hands in real USDC: balance == open rewards + pending, at every step.
    function test_balanceCoversOpenRewardsAndPending() public {
        uint256 a = _raise(alice, REWARD, 250);
        uint256 b = _raise(alice, 3 * REWARD, 0); // every payout waits
        uint256 c = _raise(mallory, 7, 250); // dust: margins round to zero
        assertEq(USDC.balanceOf(address(core)), 4 * REWARD + 7);

        (SignedShake[] memory shakes, SignedGive memory sg) = _route2(b, s1, s2, carol);
        vm.prank(alice);
        core.thank(b, shakes, sg, bytes32(0));
        uint256 pend =
            core.pending(address(USDC), s1) + core.pending(address(USDC), s2) + core.pending(address(USDC), carol);
        assertEq(pend, 3 * REWARD);
        assertEq(USDC.balanceOf(address(core)), REWARD + 7 + pend);

        (shakes, sg) = _route2(c, s1, s2, carol);
        vm.prank(mallory);
        core.thank(c, shakes, sg, bytes32(0));
        assertEq(USDC.balanceOf(address(core)), REWARD + pend); // 7 units all left: 0 + 0 + 7
        assertEq(USDC.balanceOf(carol), 7);

        vm.warp(expiry);
        core.refund(a);
        assertEq(USDC.balanceOf(address(core)), pend);
        core.withdraw(address(USDC), s1, s1, type(uint256).max);
        core.withdraw(address(USDC), s2, s2, 1);
        core.withdraw(address(USDC), s2, s2, type(uint256).max);
        core.withdraw(address(USDC), carol, carol, type(uint256).max);
        assertEq(USDC.balanceOf(address(core)), 0);
    }
}
