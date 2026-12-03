// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test, Vm} from "forge-std/Test.sol";
import {AHandCore, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {giveStructHash, digestOf} from "./Helpers.sol";

/// The gas price list of the two objections, kept as Signals' other prices are
/// (`SignalsGas.t.sol`): each number is written to `snapshots/WordGasTest.json`. Each is the gas
/// of a whole transaction: 21 000, the calldata and the execution. The measure is the six-decimal
/// mock USD. In each case the objection is the first on its Hand and the first against its
/// account, the account it is against holds the measure already, and the donee holds none of it
/// yet.
contract WordGasTest is Test {
    uint256 constant REWARD = 100e6;
    uint256 constant ROOT_PK = 0xA0A0; // the link's root key
    uint256 constant GIVER_PK = 0xCA401; // the giver the raiser thanks
    uint256 constant HELPER_PK = 0xCA402; // a helper the raiser replies to and passes over
    uint256 constant INBOX_SECRET = 0xCA403; // of the Hand's inbox key, before the sign of its point is settled
    uint256 constant P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2F; // secp256k1's field
    uint256 constant N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141; // and its order
    uint16 constant GAS_K = 200; // payout gas, thousands
    bytes32 constant TEXT = keccak256("what the objection says");

    AHandCore core;
    AHandSignals signals;
    MockUSD usd;
    address raiser;
    address helper;
    address sender; // sends a helper's signed objection and pays
    uint40 expiry;
    uint256 inboxY; // the even y of the inbox key's point
    uint256 inboxKey; // the secret that signs for that point
    uint256 inboxX; // the x of that point: the inbox key as a list names it
    bytes32[] names; // every Hand's list; as a public one is described unless a test says otherwise: content, inbox key, title
    bytes32[] values;
    bytes32[] hiddenNames; // the hidden list of a Hand described as an unlisted one is
    bytes32[] hiddenValues;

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
        Vm.Wallet memory inbox = vm.createWallet(INBOX_SECRET);
        (inboxY, inboxKey) = (inbox.publicKeyY, INBOX_SECRET);
        if (inboxY % 2 == 1) (inboxY, inboxKey) = (P - inboxY, N - INBOX_SECRET);
        inboxX = inbox.publicKeyX;
        names = [bytes32("content"), "inbox.n1", "title"];
        values = [keccak256("the details"), bytes32(inboxX), keccak256("a title")];
        helper = vm.addr(HELPER_PK);
        sender = makeAddr("sender");
        expiry = uint40(block.timestamp + 30 days);
        vm.prank(signals.owner());
        signals.addDonee(makeAddr("donee"));

        usd.mint(raiser, 1e30);
        vm.prank(raiser);
        usd.approve(address(core), type(uint256).max);
        _approves(raiser);
        usd.mint(helper, 100e6);
        _approves(helper);
        usd.mint(sender, 100e6);
        _approves(sender);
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

    /// The raiser raises a Hand and thanks the giver's Give, with no Shakes.
    function _thanked() internal returns (uint256 id, Give memory give) {
        vm.prank(raiser);
        id = core.raise(
            address(usd),
            REWARD,
            expiry,
            vm.addr(ROOT_PK),
            GAS_K,
            0,
            keccak256(abi.encode(keccak256("aHand.data/1"), names, values))
        );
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

    /// The helper's signature of its objection on Hand `id`, paying the donee under number 1.
    function _wordSig(uint256 id) internal view returns (bytes memory) {
        return _signTyped(HELPER_PK, keccak256(abi.encode(signals.DOWN_TYPEHASH(), id, TEXT, uint256(1))));
    }

    /// The receipt of the reply to the helper on Hand `id`: the Hand's list, its hidden list if
    /// it has one, the even y of its inbox key, the Hand's reward, and that key's signature of
    /// the reply.
    function _receipt(uint256 id) internal view returns (AHandSignals.Receipt memory) {
        bytes32 structHash = keccak256(abi.encode(signals.REPLY_TYPEHASH(), id, helper, REWARD));
        return AHandSignals.Receipt(
            names, values, hiddenNames, hiddenValues, inboxY, REWARD, _signTyped(inboxKey, structHash)
        );
    }

    /// A helper's objection on a fresh thanked Hand, with its receipt: the helper sends it
    /// itself, or, when `signed`, another account sends the objection the helper signed with its
    /// key, and pays. The gas is written down under `name`.
    function _helperObjects(bool signed, string memory name) internal {
        (uint256 id,) = _thanked();
        bytes memory wordSig = signed ? _wordSig(id) : bytes("");
        AHandSignals.Receipt memory receipt = _receipt(id);

        vm.prank(signed ? sender : helper);
        signals.downAsker(id, helper, wordSig, TEXT, 1, receipt);
        vm.snapshotValue(name, vm.lastFrameGas().gasTotalUsed);
        assertEq(signals.balanceOf(raiser, signals.SIGNAL_DOWN()), 1);
    }

    /// On a Hand described as a public one is: one list of three statements.
    function test_gas_downAsker_byHelper() public {
        _helperObjects(false, "downAsker_byHelper");
    }

    function test_gas_downAsker_signed() public {
        _helperObjects(true, "downAsker_signed");
    }

    /// On a Hand described as a dark one is: one list of four statements, the salt among them.
    function test_gas_downAsker_byHelper_dark() public {
        names = [bytes32("content"), "inbox.n1", "salt", "title"];
        values = [keccak256("the details"), bytes32(inboxX), keccak256("a salt"), keccak256("a title")];
        _helperObjects(false, "downAsker_byHelper_dark");
    }

    function test_gas_downAsker_signed_dark() public {
        names = [bytes32("content"), "inbox.n1", "salt", "title"];
        values = [keccak256("the details"), bytes32(inboxX), keccak256("a salt"), keccak256("a title")];
        _helperObjects(true, "downAsker_signed_dark");
    }

    /// The lists of a Hand described as an unlisted one is: a list of two statements, one of them
    /// the hash of a hidden list of three, where the inbox key stands.
    function _unlisted() internal {
        hiddenNames = [bytes32("content"), "inbox.n1", "salt"];
        hiddenValues = [keccak256("the details"), bytes32(inboxX), keccak256("a salt")];
        names = [bytes32("private"), "title"];
        values = [keccak256(abi.encode(keccak256("aHand.data/1"), hiddenNames, hiddenValues)), keccak256("a title")];
    }

    function test_gas_downAsker_byHelper_unlisted() public {
        _unlisted();
        _helperObjects(false, "downAsker_byHelper_unlisted");
    }

    function test_gas_downAsker_signed_unlisted() public {
        _unlisted();
        _helperObjects(true, "downAsker_signed_unlisted");
    }

    /// The raiser objects against the giver it thanked.
    function test_gas_downGiver() public {
        (uint256 id, Give memory give) = _thanked();

        vm.prank(raiser);
        signals.downGiver(id, give, TEXT, 1);
        vm.snapshotValue("downGiver", vm.lastFrameGas().gasTotalUsed);
        assertEq(signals.balanceOf(give.signer, signals.SIGNAL_DOWN()), 1);
    }
}
