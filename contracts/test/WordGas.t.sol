// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test, Vm} from "forge-std/Test.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {shakeStructHash, giveStructHash, digestOf} from "./Helpers.sol";

/// The gas price list of the two words, kept as Signals' other prices are (`SignalsGas.t.sol`):
/// each number is written to `snapshots/WordGasTest.json`. Each is the gas of a whole transaction:
/// 21 000, the calldata and the execution. The measure is the six-decimal mock USD. In each case
/// the word is the first on its Hand and the first against its account, the account it is against
/// holds the measure already, and the donee holds none of it yet.
contract WordGasTest is Test {
    uint256 constant REWARD = 100e6;
    uint256 constant ROOT_PK = 0xA0A0; // the link's root key
    uint256 constant NEXT_PK = 0xB0B0; // the key the first Shake passes the Hand to; the second's is one more
    uint256 constant GIVER_PK = 0xCA401; // the giver the raiser thanks
    uint256 constant HELPER_PK = 0xCA402; // a helper the raiser passes over
    uint256 constant INBOX_SECRET = 0xCA403; // of the Hand's inbox key, before the sign of its point is settled
    uint256 constant P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2F; // secp256k1's field
    uint256 constant N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141; // and its order
    uint16 constant GAS_K = 200; // payout gas, thousands
    bytes32 constant TEXT = keccak256("what the word says");

    AHandCore core;
    AHandSignals signals;
    MockUSD usd;
    address raiser;
    address helper;
    address sender; // sends a helper's signed word and pays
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

    /// The Give of the helper passed over on Hand `id`, at the end of a route of `routeLength`
    /// Shakes, each keeping 1 % for a payee, with the route.
    function _helpersGive(
        uint256 id,
        uint256 routeLength
    ) internal returns (SignedShake[] memory shakes, SignedGive memory signedGive) {
        shakes = new SignedShake[](routeLength);
        uint256 key = ROOT_PK;
        uint16 claim = 10_000;
        for (uint256 position; position < routeLength; ++position) {
            shakes[position].shake =
                Shake(vm.addr(NEXT_PK + position), makeAddr("shaker"), claim, claim - 100, bytes32(0));
            shakes[position].keySig =
                _sign(key, digestOf(address(core), shakeStructHash(core, id, shakes[position].shake)));
            key = NEXT_PK + position;
            claim -= 100;
        }
        (,, bytes32 routeHash) = core.checkRoute(id, shakes);

        Give memory give = Give(helper, helper, claim, routeHash, keccak256("the helper's answer"));
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        signedGive = SignedGive(give, _sign(key, digest), _sign(HELPER_PK, digest));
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

    /// The helper's signature of the word on Hand `id` with `give`.
    function _wordSig(uint256 id, Give memory give) internal view returns (bytes memory) {
        return
            _signTyped(
                HELPER_PK, keccak256(abi.encode(signals.DOWN_TYPEHASH(), id, giveStructHash(core, id, give), TEXT))
            );
    }

    /// The receipt for `give` on Hand `id`: the Hand's list, its hidden list if it has one, the
    /// even y of its inbox key, and that key's signature of the reply.
    function _receipt(uint256 id, Give memory give) internal view returns (AHandSignals.Receipt memory) {
        bytes32 structHash = keccak256(abi.encode(signals.REPLY_TYPEHASH(), id, giveStructHash(core, id, give)));
        return AHandSignals.Receipt(names, values, hiddenNames, hiddenValues, inboxY, _signTyped(inboxKey, structHash));
    }

    /// A helper's word on a fresh thanked Hand, its Give at the end of a route of `routeLength`
    /// Shakes: the helper sends it itself, or, when `signed`, another account sends the word the
    /// helper signed with its key, and pays. With a receipt, the Hand's list of three statements
    /// and its inbox key's signature, it is the word with weight; with an empty one, unless
    /// `withReceipt`, the word without. The gas is written down under `name`.
    function _helperSays(uint256 routeLength, bool signed, bool withReceipt, string memory name) internal {
        (uint256 id,) = _thanked();
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _helpersGive(id, routeLength);
        bytes memory wordSig = signed ? _wordSig(id, signedGive.give) : bytes("");
        AHandSignals.Receipt memory receipt;
        if (withReceipt) receipt = _receipt(id, signedGive.give);

        vm.prank(signed ? sender : helper);
        signals.downAsker(id, shakes, signedGive, wordSig, TEXT, 1, receipt);
        vm.snapshotValue(name, vm.lastFrameGas().gasTotalUsed);
        assertEq(signals.balanceOf(raiser, signals.SIGNAL_DOWN()), withReceipt ? 1 : 0);
    }

    function test_gas_downAsker_emptyRoute_byHelper() public {
        _helperSays(0, false, false, "downAsker_emptyRoute_byHelper");
    }

    function test_gas_downAsker_emptyRoute_signed() public {
        _helperSays(0, true, false, "downAsker_emptyRoute_signed");
    }

    function test_gas_downAsker_twoShakes_byHelper() public {
        _helperSays(2, false, false, "downAsker_twoShakes_byHelper");
    }

    function test_gas_downAsker_twoShakes_signed() public {
        _helperSays(2, true, false, "downAsker_twoShakes_signed");
    }

    function test_gas_downAsker_emptyRoute_byHelper_receipt() public {
        _helperSays(0, false, true, "downAsker_emptyRoute_byHelper_receipt");
    }

    function test_gas_downAsker_emptyRoute_signed_receipt() public {
        _helperSays(0, true, true, "downAsker_emptyRoute_signed_receipt");
    }

    function test_gas_downAsker_twoShakes_byHelper_receipt() public {
        _helperSays(2, false, true, "downAsker_twoShakes_byHelper_receipt");
    }

    function test_gas_downAsker_twoShakes_signed_receipt() public {
        _helperSays(2, true, true, "downAsker_twoShakes_signed_receipt");
    }

    /// The word with weight on a Hand described as a dark one is: one list of four statements,
    /// the salt among them.
    function test_gas_downAsker_emptyRoute_byHelper_receipt_dark() public {
        names = [bytes32("content"), "inbox.n1", "salt", "title"];
        values = [keccak256("the details"), bytes32(inboxX), keccak256("a salt"), keccak256("a title")];
        _helperSays(0, false, true, "downAsker_emptyRoute_byHelper_receipt_dark");
    }

    /// The word with weight on a Hand described as an unlisted one is: a list of two statements,
    /// one of them the hash of a hidden list of three, where the inbox key stands.
    function test_gas_downAsker_emptyRoute_byHelper_receipt_unlisted() public {
        hiddenNames = [bytes32("content"), "inbox.n1", "salt"];
        hiddenValues = [keccak256("the details"), bytes32(inboxX), keccak256("a salt")];
        names = [bytes32("private"), "title"];
        values = [keccak256(abi.encode(keccak256("aHand.data/1"), hiddenNames, hiddenValues)), keccak256("a title")];
        _helperSays(0, false, true, "downAsker_emptyRoute_byHelper_receipt_unlisted");
    }

    /// The raiser says the word against the giver it thanked.
    function test_gas_downGiver() public {
        (uint256 id, Give memory give) = _thanked();

        vm.prank(raiser);
        signals.downGiver(id, give, TEXT, 1);
        vm.snapshotValue("downGiver", vm.lastFrameGas().gasTotalUsed);
        assertEq(signals.balanceOf(give.signer, signals.SIGNAL_DOWN()), 1);
    }
}
