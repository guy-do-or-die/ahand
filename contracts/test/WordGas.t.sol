// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {AHandCore, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {giveStructHash, digestOf} from "./Helpers.sol";

/// The gas price list of the two Downs, kept as Signals' other prices are
/// (`SignalsGas.t.sol`): each number is written to `snapshots/WordGasTest.json`. Each is the gas
/// of a whole transaction: 21 000, the calldata and the execution. The measure is the six-decimal
/// mock USD. In each case the Down is the first on its Hand and the first against its
/// account, the account it is against holds the measure already, and the donee holds none of it
/// yet.
contract WordGasTest is Test {
    uint256 constant REWARD = 100e6;
    uint256 constant ROOT_PK = 0xA0A0; // the link's root key
    uint256 constant GIVER_PK = 0xCA401; // the giver the raiser thanks
    uint256 constant HELPER_PK = 0xCA402; // a giver the raiser replies to and passes over
    uint256 constant REPLY_PK = 0xCA403; // the Hand's reply key
    uint16 constant GAS_K = 200; // payout gas, thousands
    bytes32 constant TEXT = keccak256("what the Down says");

    AHandCore core;
    AHandSignals signals;
    MockUSD usd;
    address raiser;
    address giver;
    uint40 expiry;
    bytes32[] names; // every Hand's list; as a public one is described unless a test says otherwise
    bytes32[] values;

    function setUp() public {
        core = new AHandCore();
        usd = new MockUSD();
        signals = new AHandSignals(
            core,
            makeAddr("owner"),
            IERC20(address(usd)),
            ISwapRouter02(makeAddr("swap router")),
            IPoolManager(makeAddr("pool manager")),
            IAHandSignalsMeta(makeAddr("metadata contract"))
        );
        raiser = makeAddr("raiser");
        names = [bytes32("content"), "inbox.n1", "reply.a1", "title"];
        values = [
            keccak256("the details"),
            keccak256("an x-only inbox key"),
            bytes32(uint256(uint160(vm.addr(REPLY_PK)))),
            keccak256("a title")
        ];
        giver = vm.addr(HELPER_PK);
        expiry = uint40(block.timestamp + 30 days);
        vm.prank(signals.owner());
        signals.addDonee(makeAddr("donee"));

        usd.mint(raiser, 1e30);
        vm.prank(raiser);
        usd.approve(address(core), type(uint256).max);
        _approves(raiser);
        usd.mint(giver, 100e6);
        _approves(giver);
    }

    /// `account` lets Signals move its USD.
    function _approves(address account) internal {
        vm.prank(account);
        usd.approve(address(signals), type(uint256).max);
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _dataHash() internal view returns (bytes32) {
        return keccak256(abi.encode(keccak256("aHand.data/1"), names, values));
    }

    /// The raiser raises a Hand and thanks the giver's Give, with no Shakes.
    function _thanked() internal returns (uint256 id, Give memory give) {
        vm.prank(raiser);
        id = core.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, 0, _dataHash());
        give = Give(vm.addr(GIVER_PK), vm.addr(GIVER_PK), 10_000, bytes32(0), keccak256("answer"));
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        vm.prank(raiser);
        core.thank(
            id, new SignedShake[](0), SignedGive(give, _sign(ROOT_PK, digest), _sign(GIVER_PK, digest)), bytes32(0)
        );
    }

    /// The signature by `key` of `structHash` under Signals' domain.
    function _signTyped(uint256 key, bytes32 structHash) internal view returns (bytes memory) {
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
        return _sign(key, keccak256(abi.encodePacked("\x19\x01", domain, structHash)));
    }

    /// The reply to the giver on Hand `id`: the Hand's reward, the reply key's
    /// signature of the reply, and the Hand's list.
    function _reply(uint256 id) internal view returns (AHandSignals.Reply memory) {
        bytes32 structHash = keccak256(abi.encode(signals.REPLY_TYPEHASH(), id, giver, REWARD, _dataHash()));
        return AHandSignals.Reply(REWARD, _signTyped(REPLY_PK, structHash), names, values);
    }

    /// `who` raises a Hand of a hundred times `donation` in USD, thanks the giver's Give and donates
    /// its 1 %, `donation`, to the donee: half of it is counted to `who`.
    function _counts(address who, uint256 donation) internal {
        usd.mint(who, 101 * donation);
        vm.startPrank(who);
        usd.approve(address(core), type(uint256).max);
        uint256 id = core.raise(address(usd), 100 * donation, expiry, vm.addr(ROOT_PK), GAS_K, 0, bytes32(0));
        Give memory give = Give(vm.addr(GIVER_PK), vm.addr(GIVER_PK), 10_000, bytes32(0), keccak256("answer"));
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        core.thank(
            id, new SignedShake[](0), SignedGive(give, _sign(ROOT_PK, digest), _sign(GIVER_PK, digest)), bytes32(0)
        );
        signals.donate(id, give, 1);
        vm.stopPrank();
    }

    /// The giver puts a Down on a fresh thanked Hand with its reply, priced by the reply's reward,
    /// and pays the donee in fresh units or, when `byCounted`, out of its counted sum. The gas is
    /// written down under `name`.
    function _helperObjects(bool byCounted, string memory name) internal {
        _helperObjects(byCounted, false, name);
    }

    /// As above, priced by the Hand's whole reward when `byWhole`.
    function _helperObjects(bool byCounted, bool byWhole, string memory name) internal {
        (uint256 id,) = _thanked();
        AHandSignals.Reply memory reply = _reply(id);

        vm.prank(giver);
        signals.downRaiser(id, reply, byWhole, byCounted, 1, TEXT);
        vm.snapshotValue(name, vm.lastFrameGas().gasTotalUsed);
        assertEq(signals.balanceOf(raiser, signals.SIGNAL_DOWN()), 1);
    }

    /// On a Hand described as a public one is: one list of four statements.
    function test_gas_downRaiser_fresh() public {
        _helperObjects(false, "downRaiser_fresh");
    }

    /// The same Down priced by the Hand's whole reward, which here is the reply's.
    function test_gas_downRaiser_fresh_byWhole() public {
        _helperObjects(false, true, "downRaiser_fresh_byWhole");
    }

    /// On a Hand described as a dark one is: one list of five statements, the salt among them.
    function test_gas_downRaiser_fresh_dark() public {
        names = [bytes32("content"), "inbox.n1", "reply.a1", "salt", "title"];
        values = [
            keccak256("the details"),
            keccak256("an x-only inbox key"),
            bytes32(uint256(uint160(vm.addr(REPLY_PK)))),
            keccak256("a salt"),
            keccak256("a title")
        ];
        _helperObjects(false, "downRaiser_fresh_dark");
    }

    /// Out of counted: the giver counted 50 whole tokens, and its 7 `SIGNAL_UP` stay 7.
    function test_gas_downRaiser_outOfCounted() public {
        _counts(giver, 100e6);
        _helperObjects(true, "downRaiser_outOfCounted");
        assertEq(signals.balanceOf(giver, signals.SIGNAL_UP()), 7);
    }

    /// Out of counted, when the giver's `SIGNAL_UP` drop: it counted 4 whole tokens, 2 of them,
    /// and one is burned.
    function test_gas_downRaiser_outOfCounted_upDrops() public {
        _counts(giver, 8e6);
        _helperObjects(true, "downRaiser_outOfCounted_upDrops");
        assertEq(signals.balanceOf(giver, signals.SIGNAL_UP()), 1);
    }

    /// What the giver's application pays nothing for: the reply checked by `eth_call` on an
    /// open Hand, its gas as a call would use it.
    function test_gas_checkReply() public {
        vm.prank(raiser);
        uint256 id = core.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, 0, _dataHash());
        AHandSignals.Reply memory reply = _reply(id);

        assertEq(signals.checkReply(id, giver, reply.reward, reply.sig, reply.names, reply.values), bytes4(0));
        vm.snapshotValue("checkReply", vm.lastFrameGas().gasTotalUsed);
    }

    /// The raiser downs the giver it thanked, in fresh units or, when `byCounted`, out
    /// of the 50 whole tokens it counted. It is recorded as the one who asked first, by
    /// `mintThank` shown the Hand's list, which names no author: a Hand with data takes no
    /// Down against its giver before someone is recorded.
    function _raiserObjects(bool byCounted, string memory name) internal {
        (uint256 id, Give memory give) = _thanked();
        signals.mintThank(id, give, names, values);

        vm.prank(raiser);
        signals.downGiver(id, give, byCounted, 1, TEXT);
        vm.snapshotValue(name, vm.lastFrameGas().gasTotalUsed);
        assertEq(signals.balanceOf(give.signer, signals.SIGNAL_DOWN()), 1);
    }

    function test_gas_downGiver_fresh() public {
        _raiserObjects(false, "downGiver_fresh");
    }

    function test_gas_downGiver_outOfCounted() public {
        _counts(raiser, 100e6);
        _raiserObjects(true, "downGiver_outOfCounted");
    }
}
