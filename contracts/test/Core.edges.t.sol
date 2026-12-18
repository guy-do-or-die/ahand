// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {AHandCore, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {giveStructHash, digestOf} from "./Helpers.sol";
import {RouteSigner} from "./RouteSigner.sol";

/// Two raises of nothing in one call, each funded with nothing: the second needs the lock released.
contract TwoZeroRaises {
    function go(AHandCore core, address key) external returns (uint256 a, uint256 b) {
        a = core.raise(address(0xdead), 0, uint40(block.timestamp + 1), key, 0, 0, bytes32(0));
        b = core.raise(address(0xdead), 0, uint40(block.timestamp + 1), key, 0, 0, bytes32(0));
        core.fund(a, 0);
        core.fund(b, 0);
    }
}

/// Edges of Core's checks: the lock after an early return, calldata with dirty high bits, and
/// precompiles named as a giver.
contract CoreEdgesTest is RouteSigner {
    MockUSD usd;
    address alice = makeAddr("alice");
    address carol = makeAddr("carol");
    uint256 constant REWARD = 100e6;

    function setUp() public {
        core = new AHandCore();
        usd = new MockUSD();
        usd.mint(alice, 10 * REWARD);
        vm.prank(alice);
        usd.approve(address(core), type(uint256).max);
    }

    function _raise() internal returns (uint256 id) {
        vm.prank(alice);
        id = core.raise(address(usd), REWARD, uint40(block.timestamp + 1 days), vm.addr(ROOT_PK), 250, 0, bytes32(0));
    }

    /// The early `return` of a zero raise or a zero fund still releases the lock.
    function test_earlyReturnsReleaseTheLock() public {
        (uint256 a, uint256 b) = new TwoZeroRaises().go(core, vm.addr(ROOT_PK));
        assertEq(b, a + 1);
    }

    /// Calldata with dirty high bits in an address or uint16 of a Give: never accepted as another
    /// value than the signed one. Either refused outright, or read as the clean value everywhere.
    function test_dirtyCalldataBitsCannotForkWhatIsSignedFromWhatIsPaid() public {
        uint256 id = _raise();
        SignedShake[] memory none = new SignedShake[](0);
        SignedGive memory sg = _give(id, ROOT_PK, GIVER_PK, carol, 10_000, bytes32(0));
        bytes memory data = abi.encodeCall(core.thank, (id, none, sg, bytes32(0)));

        uint256 hits;
        for (uint256 off = 4; off + 32 <= data.length; off += 32) {
            uint256 word;
            assembly {
                word := mload(add(add(data, 32), off))
            }
            if (word != uint256(uint160(carol)) && word != uint256(uint160(sg.give.signer)) && word != 10_000) {
                continue;
            }
            hits++;
            bytes memory dirty = bytes.concat(data);
            dirty[off] = 0x01; // top byte of the word
            uint256 snap = vm.snapshotState();
            vm.prank(alice);
            (bool ok,) = address(core).call(dirty);
            if (ok) {
                // read clean: paid exactly the signed payee, in full
                assertEq(usd.balanceOf(carol), REWARD);
                assertEq(usd.balanceOf(address(core)), 0);
                (,, address giver, uint16 claim,) = core.thanks(id);
                assertEq(giver, sg.give.signer);
                assertEq(claim, 10_000);
            }
            emit log_named_string("dirty word", ok ? "read clean and paid as signed" : "refused");
            vm.revertToState(snap);
        }
        assertEq(hits, 3);
    }

    /// No precompile, nor an address without code, passes as a Give's signer, whatever the bytes
    /// handed over as its signature (the identity precompile echoes the ERC-1271 call back).
    function test_precompilesNeverSignAGive() public {
        uint256 id = _raise();
        SignedShake[] memory none = new SignedShake[](0);
        bytes[] memory sigs = new bytes[](5);
        sigs[0] = "";
        sigs[1] = new bytes(65);
        sigs[2] = new bytes(128);
        sigs[3] = new bytes(213 - 100);
        sigs[4] = abi.encodePacked(bytes4(0x1626ba7e), bytes28(0), bytes32(0), bytes32(0));
        for (uint160 a = 0; a <= 0x101; ++a) {
            if (a > 0x12 && a < 0x100) continue;
            Give memory g = Give(address(a), carol, 10_000, bytes32(0), bytes32(0));
            bytes memory keySig = _sig(ROOT_PK, digestOf(address(core), giveStructHash(core, id, g)));
            for (uint256 i; i < sigs.length; ++i) {
                try core.checkGive{gas: 3_000_000}(id, none, SignedGive(g, keySig, sigs[i])) {
                    fail();
                } catch {}
            }
        }
    }
}
