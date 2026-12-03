// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test} from "forge-std/Test.sol";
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
    uint16 constant GAS_K = 200; // payout gas, thousands
    bytes32 constant TEXT = keccak256("what the word says");

    AHandCore core;
    AHandSignals signals;
    MockUSD usd;
    address raiser;
    address helper;
    address sender; // sends a helper's signed word and pays
    uint40 expiry;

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
        id = core.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, 0, keccak256("ask"));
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

    /// The helper's signature of the word on Hand `id` with `give`, under Signals' domain.
    function _wordSig(uint256 id, Give memory give) internal view returns (bytes memory) {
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
        bytes32 structHash =
            keccak256(abi.encode(signals.DOWN_TYPEHASH(), id, giveStructHash(core, id, give), TEXT));
        return _sign(HELPER_PK, keccak256(abi.encodePacked("\x19\x01", domain, structHash)));
    }

    /// The helper sends its own word, its Give at the end of an empty route.
    function test_gas_downAsker_emptyRoute_byHelper() public {
        (uint256 id,) = _thanked();
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _helpersGive(id, 0);

        vm.prank(helper);
        signals.downAsker(id, shakes, signedGive, "", TEXT, 1);
        vm.snapshotValue("downAsker_emptyRoute_byHelper", vm.lastFrameGas().gasTotalUsed);
        assertEq(signals.balanceOf(raiser, signals.SIGNAL_DOWN()), 1);
    }

    /// Another account sends the word the helper signed with its key, and pays.
    function test_gas_downAsker_emptyRoute_signed() public {
        (uint256 id,) = _thanked();
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _helpersGive(id, 0);
        bytes memory wordSig = _wordSig(id, signedGive.give);

        vm.prank(sender);
        signals.downAsker(id, shakes, signedGive, wordSig, TEXT, 1);
        vm.snapshotValue("downAsker_emptyRoute_signed", vm.lastFrameGas().gasTotalUsed);
        assertEq(signals.balanceOf(raiser, signals.SIGNAL_DOWN()), 1);
    }

    /// The helper sends its own word, its Give at the end of a route of two Shakes.
    function test_gas_downAsker_twoShakes_byHelper() public {
        (uint256 id,) = _thanked();
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _helpersGive(id, 2);

        vm.prank(helper);
        signals.downAsker(id, shakes, signedGive, "", TEXT, 1);
        vm.snapshotValue("downAsker_twoShakes_byHelper", vm.lastFrameGas().gasTotalUsed);
        assertEq(signals.balanceOf(raiser, signals.SIGNAL_DOWN()), 1);
    }

    /// Another account sends the signed word of a helper at the end of a route of two Shakes.
    function test_gas_downAsker_twoShakes_signed() public {
        (uint256 id,) = _thanked();
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _helpersGive(id, 2);
        bytes memory wordSig = _wordSig(id, signedGive.give);

        vm.prank(sender);
        signals.downAsker(id, shakes, signedGive, wordSig, TEXT, 1);
        vm.snapshotValue("downAsker_twoShakes_signed", vm.lastFrameGas().gasTotalUsed);
        assertEq(signals.balanceOf(raiser, signals.SIGNAL_DOWN()), 1);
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
