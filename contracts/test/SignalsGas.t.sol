// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test} from "forge-std/Test.sol";
import {AHandCore, Give, Shake, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {giveStructHash, shakeStructHash, authorStructHash, digestOf} from "./Helpers.sol";

/// Signals' gas price list, kept as Core's is (`Gas.t.sol`): each number is written to
/// `snapshots/SignalsGasTest.json`, and `forge test --gas-snapshot-check true` fails on any change.
/// Each number is the gas of a whole transaction: 21 000, the calldata and the execution. A Hand
/// whose thank `mintThank` mints is raised with data that names no author, a list of one title,
/// and the call shows that list: 388 bytes of calldata whatever the length of the route. A Hand
/// donated for is raised with no data, so the raiser's donation records it as the one who asked.
contract SignalsGasTest is Test {
    uint256 constant REWARD = 1_000e6;
    uint256 constant ROOT_PK = 0xA0A0; // the link's root key
    uint256 constant GIVER_PK = 0xCA401;
    uint256 constant NEW_GIVER_PK = 0xCA402;
    uint16 constant GAS_K = 200; // payout gas, thousands

    AHandCore core;
    AHandSignals signals;
    MockUSD usd;
    address raiser;
    uint40 expiry;
    bytes32[] names; // the list of each Hand `_thankWithList` raises: one title, no author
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
        expiry = uint40(block.timestamp + 30 days);
        usd.mint(raiser, 1e30);
        vm.prank(raiser);
        usd.approve(address(core), type(uint256).max);
        names.push("title");
        values.push(keccak256("ask"));
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    /// The raiser raises a Hand with no data and thanks the Give of the giver with `giverKey`,
    /// with no Shakes.
    function _thank(uint256 giverKey) internal returns (uint256 id, Give memory give) {
        return _thank(giverKey, bytes32(0));
    }

    /// As `_thank`, the Hand raised with the list `names` and `values`: one title, no author.
    function _thankWithList(uint256 giverKey) internal returns (uint256 id, Give memory give) {
        return _thank(giverKey, keccak256(abi.encode(keccak256("aHand.data/1"), names, values)));
    }

    /// The raiser raises a Hand with `dataHash` and thanks the Give of the giver with `giverKey`.
    function _thank(uint256 giverKey, bytes32 dataHash) internal returns (uint256 id, Give memory give) {
        vm.prank(raiser);
        id = core.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, 0, dataHash);
        give = Give(vm.addr(giverKey), vm.addr(giverKey), 10_000, bytes32(0), keccak256("answer"));
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        vm.prank(raiser);
        core.thank(
            id, new SignedShake[](0), SignedGive(give, _sign(ROOT_PK, digest), _sign(giverKey, digest)), bytes32(0)
        );
    }

    /// The raiser's first `SIGNAL_THANK` and the giver's first `SIGNAL_GIVE`: two balances are
    /// written for the first time.
    function test_gas_mintThank_firstSignals() public {
        (uint256 id, Give memory give) = _thankWithList(GIVER_PK);
        vm.prank(raiser);
        signals.mintThank(id, give, names, values);
        vm.snapshotValue("mintThank_firstSignals", vm.lastFrameGas().gasTotalUsed);
    }

    /// The raiser holds a `SIGNAL_THANK` already, the giver is new.
    function test_gas_mintThank_newGiver() public {
        (uint256 first, Give memory firstGive) = _thankWithList(GIVER_PK);
        vm.prank(raiser);
        signals.mintThank(first, firstGive, names, values);
        (uint256 id, Give memory give) = _thankWithList(NEW_GIVER_PK);
        vm.prank(raiser);
        signals.mintThank(id, give, names, values);
        vm.snapshotValue("mintThank_newGiver", vm.lastFrameGas().gasTotalUsed);
    }

    /// Both hold theirs already: two balances go from one to two.
    function test_gas_mintThank_nextSignals() public {
        (uint256 first, Give memory firstGive) = _thankWithList(GIVER_PK);
        vm.prank(raiser);
        signals.mintThank(first, firstGive, names, values);
        (uint256 id, Give memory give) = _thankWithList(GIVER_PK);
        vm.prank(raiser);
        signals.mintThank(id, give, names, values);
        vm.snapshotValue("mintThank_nextSignals", vm.lastFrameGas().gasTotalUsed);
    }

    /// The giver's first `SIGNAL_GIVE`, minted alone: one balance and the Hand's slot are written
    /// for the first time.
    function test_gas_mintGive_first() public {
        (uint256 id, Give memory give) = _thank(GIVER_PK);
        signals.mintGive(id, give);
        vm.snapshotValue("mintGive_first", vm.lastFrameGas().gasTotalUsed);
    }

    /// The raiser's first `SIGNAL_RAISE`.
    function test_gas_mintRaise_first() public {
        (uint256 id,) = _thank(GIVER_PK);
        signals.mintRaise(id);
        vm.snapshotValue("mintRaise_first", vm.lastFrameGas().gasTotalUsed);
    }

    /// A payee's first `SIGNAL_SHAKE`, taken by itself along a route of three Shakes.
    function test_gas_mintShake_first() public {
        address shaker = makeAddr("shaker");
        vm.prank(raiser);
        uint256 id = core.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, 0, bytes32(0));
        SignedShake[] memory route = new SignedShake[](3);
        Shake[] memory shakes = new Shake[](3);
        uint256 key = ROOT_PK;
        for (uint256 i; i < 3; ++i) {
            shakes[i] = Shake(vm.addr(0xB0B0 + i), shaker, 10_000, 10_000, bytes32(0));
            route[i] = SignedShake(shakes[i], _sign(key, digestOf(address(core), shakeStructHash(core, id, shakes[i]))));
            key = 0xB0B0 + i;
        }
        (,, bytes32 routeHash) = core.checkRoute(id, route);
        Give memory give = Give(vm.addr(GIVER_PK), vm.addr(GIVER_PK), 10_000, routeHash, keccak256("answer"));
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        vm.prank(raiser);
        core.thank(id, route, SignedGive(give, _sign(key, digest), _sign(GIVER_PK, digest)), bytes32(0));

        vm.prank(shaker);
        signals.mintShake(id, give, shakes, 0, "");
        vm.snapshotValue("mintShake_first", vm.lastFrameGas().gasTotalUsed);
    }

    /// A Hand whose data lists an author and a title, thanked: its number, the Give and the list.
    function _thankedWithAuthor(address author)
        internal
        returns (uint256 id, Give memory give, bytes32[] memory names, bytes32[] memory values)
    {
        names = new bytes32[](2);
        values = new bytes32[](2);
        (names[0], values[0]) = ("author", bytes32(uint256(uint160(author))));
        (names[1], values[1]) = ("title", keccak256("ask"));
        bytes32 dataHash = keccak256(abi.encode(keccak256("aHand.data/1"), names, values));

        vm.prank(raiser);
        id = core.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, 0, dataHash);
        give = Give(vm.addr(GIVER_PK), vm.addr(GIVER_PK), 10_000, bytes32(0), keccak256("answer"));
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        vm.prank(raiser);
        core.thank(
            id, new SignedShake[](0), SignedGive(give, _sign(ROOT_PK, digest), _sign(GIVER_PK, digest)), bytes32(0)
        );
    }

    /// The author a Hand's data names mints its thank itself, showing the list of an author and a
    /// title: the author's first `SIGNAL_THANK` and the giver's first `SIGNAL_GIVE`.
    function test_gas_mintThankByAuthor_first() public {
        address author = makeAddr("author");
        (uint256 id, Give memory give, bytes32[] memory names, bytes32[] memory values) = _thankedWithAuthor(author);

        vm.prank(author);
        signals.mintThankByAuthor(id, give, names, values, "");
        vm.snapshotValue("mintThankByAuthor_first", vm.lastFrameGas().gasTotalUsed);
    }

    /// As `mintThankByAuthor_first`, but another account brings the author's signed consent.
    function test_gas_mintThankByAuthor_signed() public {
        (address author, uint256 authorKey) = makeAddrAndKey("author");
        (uint256 id, Give memory give, bytes32[] memory names, bytes32[] memory values) = _thankedWithAuthor(author);
        bytes32 structHash = authorStructHash(core, id);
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
        bytes memory consent = _sign(authorKey, keccak256(abi.encodePacked("\x19\x01", domain, structHash)));

        signals.mintThankByAuthor(id, give, names, values, consent);
        vm.snapshotValue("mintThankByAuthor_signed", vm.lastFrameGas().gasTotalUsed);
    }

    /// The owner lists a donee and the raiser lets Signals move its USD.
    function _listDonee() internal returns (address donee) {
        donee = makeAddr("donee");
        vm.prank(signals.owner());
        signals.addDonee(donee);
        vm.prank(raiser);
        usd.approve(address(signals), type(uint256).max);
    }

    /// A raiser's first donation in the measure, to a donee holding none of it yet: the Hand's
    /// donation, both counts and both 👍 balances are written for the first time.
    function test_gas_donate_first() public {
        address donee = _listDonee();
        (uint256 id, Give memory give) = _thank(GIVER_PK);
        vm.prank(raiser);
        signals.donate(id, give, 1);
        vm.snapshotValue("donate_first", vm.lastFrameGas().gasTotalUsed);
        assertEq(usd.balanceOf(donee), REWARD / 100);
        assertEq(signals.balanceOf(raiser, signals.SIGNAL_UP()), 2);
    }

    /// The giver's first donation for itself, in the measure, to a donee holding none of it yet:
    /// the Hand's donation, the giver's count and 👍 and its `SIGNAL_GIVE` are written for the
    /// first time.
    function test_gas_donate_byGiver_first() public {
        address donee = _listDonee();
        (uint256 id, Give memory give) = _thank(GIVER_PK);
        address giver = vm.addr(GIVER_PK);
        usd.mint(giver, 100e6);
        vm.prank(giver);
        usd.approve(address(signals), type(uint256).max);

        vm.prank(giver);
        signals.donate(id, give, 1);
        vm.snapshotValue("donate_byGiver_first", vm.lastFrameGas().gasTotalUsed);
        assertEq(usd.balanceOf(donee), REWARD / 100);
        assertEq(signals.balanceOf(giver, signals.SIGNAL_UP()), 2);
    }

    /// The same raiser and giver donate again, and each gets one more 👍: every slot was written
    /// before.
    function test_gas_donate_next() public {
        _listDonee();
        (uint256 first, Give memory firstGive) = _thank(GIVER_PK);
        vm.prank(raiser);
        signals.donate(first, firstGive, 1);
        (uint256 id, Give memory give) = _thank(GIVER_PK);
        vm.prank(raiser);
        signals.donate(id, give, 1);
        vm.snapshotValue("donate_next", vm.lastFrameGas().gasTotalUsed);
        assertEq(signals.balanceOf(raiser, signals.SIGNAL_UP()), 3);
    }
}
