// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test} from "forge-std/Test.sol";
import {AHandCore} from "../src/AHandCore.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// Symbolic checks for Halmos; `forge test` skips them. Every argument of a `check_`
/// function stands for all of its values at once. Run as the checks of Core are run:
///     FOUNDRY_DYNAMIC_TEST_LINKING=false halmos --contract SignalsSymbolic
contract SignalsSymbolic is Test {
    AHandSignals signals;

    function setUp() public {
        signals = new AHandSignals(
            new AHandCore(),
            address(0x0A11CE),
            IERC20(address(0)),
            ISwapRouter02(address(0)),
            IPoolManager(address(0)),
            IAHandSignalsMeta(address(0))
        );
    }

    /// Whoever asks, Signals says that no Signal can be moved.
    function check_defaultLocked_whoeverAsks(address caller) public {
        vm.prank(caller);
        assertTrue(signals.defaultLocked());
    }

    /// Signals says it has ERC-165's interface, ERC-1155's and the one of ERC-1155's metadata,
    /// and no other, whatever number is asked.
    function check_supportsInterface_theThreeAndNoOther(bytes4 interfaceId) public view {
        assertEq(
            signals.supportsInterface(interfaceId),
            interfaceId == 0x01ffc9a7 || interfaceId == 0xd9b67a26 || interfaceId == 0x0e89341c
        );
    }
}
