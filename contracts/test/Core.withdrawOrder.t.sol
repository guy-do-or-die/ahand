// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test} from "forge-std/Test.sol";
import {AHandCore} from "../src/AHandCore.sol";
import {HookToken, IHookRecipient} from "./mocks/HookToken.sol";

/// A payee that raises its own Hand, can refuse what it is sent, and reads what Core still holds
/// for it at the moment a transfer reaches it.
contract PendingReader is IHookRecipient {
    AHandCore immutable core;
    HookToken immutable token;
    bool public refusing;
    uint256 public readInTransfer = type(uint256).max;

    constructor(AHandCore core_, HookToken token_) {
        core = core_;
        token = token_;
    }

    function raise(uint256 reward, uint40 expiry) external returns (uint256) {
        token.approve(address(core), reward);
        return core.raise(address(token), reward, expiry, address(0xDEAD), 250, 0, bytes32(0));
    }

    function refuse(bool yes) external {
        refusing = yes;
    }

    function withdraw(uint256 amount) external {
        core.withdraw(address(token), address(this), address(this), amount);
    }

    function onTokenReceived(address, uint256) external {
        require(!refusing, "REFUSED");
        readInTransfer = core.pending(address(token), address(this));
    }
}

/// `withdraw` lowers the payee's pending sum before the token moves, so anything the
/// transfer calls (a hooked token, the payee itself) already reads what is left, never the sum
/// before. The lock keeps Core's own functions out either way; this pins the order for readers.
contract CoreWithdrawOrderTest is Test {
    AHandCore core;
    HookToken token;
    PendingReader payee;

    function setUp() public {
        core = new AHandCore();
        token = new HookToken();
        payee = new PendingReader(core, token);
        token.setHooked(address(payee), true);
    }

    function test_withdraw_aTransferAlreadyReadsWhatIsLeft() public {
        token.mint(address(payee), 100e6);
        uint40 expiry = uint40(block.timestamp + 1 days);
        uint256 id = payee.raise(100e6, expiry);
        payee.refuse(true);
        vm.warp(expiry);
        core.refund(id);
        assertEq(core.pending(address(token), address(payee)), 100e6);

        payee.refuse(false);
        payee.withdraw(30e6);
        assertEq(payee.readInTransfer(), 70e6);
        assertEq(core.pending(address(token), address(payee)), 70e6);

        payee.withdraw(type(uint256).max);
        assertEq(payee.readInTransfer(), 0);
        assertEq(core.pending(address(token), address(payee)), 0);
        assertEq(token.balanceOf(address(payee)), 100e6);
    }
}
