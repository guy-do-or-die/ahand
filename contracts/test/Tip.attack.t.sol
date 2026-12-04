// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test, Vm} from "forge-std/Test.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandTip} from "../src/AHandTip.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {HookToken} from "./mocks/HookToken.sol";
import {NoReturnToken} from "./mocks/NoReturnToken.sol";
import {LateSenderFeeToken} from "./mocks/FeeTokens.sol";
import {IdleToken, GenerousToken, CheapToken} from "./mocks/OddTokens.sol";
import {shakeStructHash, giveStructHash, digestOf, handOf, thankOf} from "./Helpers.sol";

/// A payee contract for a HookToken: on each receipt it runs one configured call, once, and keeps
/// what came back; in `refuse` mode it reverts every receipt.
contract HookPayee {
    address public target;
    bytes public data;
    bool public refuse;
    bool public fired;
    bool public lastOk;
    bytes public lastReturn;

    function set(address target_, bytes calldata data_, bool refuse_) external {
        target = target_;
        data = data_;
        refuse = refuse_;
        fired = false;
    }

    function onTokenReceived(address, uint256) external {
        if (refuse) revert("REFUSED");
        if (fired || target == address(0)) return;
        fired = true;
        (lastOk, lastReturn) = target.call(data);
    }
}

/// An ERC-1271 giver whose owner can switch its answer off: while `on`, a 65-byte signature by its
/// owner is valid; afterwards nothing is.
contract SwitchGiver {
    address public immutable owner;
    bool public on = true;

    constructor(address owner_) {
        owner = owner_;
    }

    function setOn(bool on_) external {
        on = on_;
    }

    function isValidSignature(bytes32 digest, bytes calldata signature) external view returns (bytes4) {
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecoverCalldata(digest, signature);
        return
            on && err == ECDSA.RecoverError.NoError && recovered == owner ? this.isValidSignature.selector : bytes4(0);
    }
}

/// A token whose `transferFrom` answers `false` without moving anything.
contract FalseFromToken is MockUSD {
    function transferFrom(address, address, uint256) public pure override returns (bool) {
        return false;
    }
}

/// A token whose `transferFrom` moves the amount and then answers with 1 MiB of returndata.
contract BombFromToken is MockUSD {
    function transferFrom(address from, address to, uint256 amount) public override returns (bool) {
        super.transferFrom(from, to, amount);
        assembly ("memory-safe") {
            let ptr := mload(0x40)
            mstore(ptr, 1)
            return(ptr, 0x100000)
        }
    }
}

/// A token that takes one unit more from the sender on a move to `dearer` and one unit less on a
/// move to `cheaper`; every receiver is credited the whole amount.
contract SkewToken is MockUSD {
    address public dearer;
    address public cheaper;

    function setSkew(address dearer_, address cheaper_) external {
        dearer = dearer_;
        cheaper = cheaper_;
    }

    function _move(address from, address to, uint256 amount) internal override {
        super._move(from, to, amount);
        if (to == dearer) {
            balanceOf[from] -= 1;
            totalSupply -= 1;
        }
        if (to == cheaper) {
            balanceOf[from] += 1;
            totalSupply += 1;
        }
    }
}

/// A stand-in Core that accepts any route and Give and names any token: what an AHandTip deployed
/// by someone else over a Core of its own reads.
contract FakeCore {
    address public token;

    constructor(address token_) {
        token = token_;
    }

    function checkGive(uint256, SignedShake[] calldata, SignedGive calldata) external pure returns (bytes32) {
        return keccak256("any Give");
    }

    function hands(uint256)
        external
        view
        returns (address, uint40, uint40, uint40, address, uint16, uint16, uint256, address, bytes32)
    {
        return (address(0), 0, 1, 0, token, 0, 0, 0, address(0), bytes32(0));
    }
}

/// An attacker's look at AHandTip: each test says the attack and the verdict. `test_harm_...`
/// passes while showing a harm still open; `test_accepted_...` shows a known, accepted limit;
/// `test_holds_...` shows the contract refusing or holding.
contract TipAttackTest is Test {
    uint256 constant REWARD = 100e6;
    bytes32 constant ASK = keccak256("what the raiser asks for");
    uint16 constant GAS_K = 200;
    uint16 constant MIN_CLAIM = 5_000;
    uint256 constant ROOT_PK = 0xA0A0;
    uint256 constant NEXT_PK = 0xB0B0;
    uint256 constant LAST_PK = 0xC0C0;
    uint256 constant MALLORY_ROOT_PK = 0xE0E0;
    uint256 constant SECP256K1_N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;

    AHandCore core;
    AHandTip tip;
    MockUSD usd;
    address alice; // the raiser
    address dave; // an honest tipper
    address mallory; // the attacker
    uint256 malloryKey;
    address carol; // the giver
    uint256 carolKey;
    address payee;
    address firstShaker;
    address secondShaker;
    uint40 expiry;

    function setUp() public {
        alice = makeAddr("alice");
        dave = makeAddr("dave");
        (mallory, malloryKey) = makeAddrAndKey("mallory");
        (carol, carolKey) = makeAddrAndKey("carol");
        payee = makeAddr("carol's payee");
        firstShaker = makeAddr("first shaker");
        secondShaker = makeAddr("second shaker");
        core = new AHandCore();
        tip = new AHandTip(core);
        usd = new MockUSD();
        expiry = uint40(block.timestamp + 30 days);
        _fund(usd);
    }

    // ---------------------------------------------------------------- helpers

    function _fund(MockUSD token) internal {
        token.mint(alice, 1_000_000e6);
        token.mint(dave, 1_000_000e6);
        vm.prank(alice);
        token.approve(address(core), type(uint256).max);
        vm.prank(dave);
        token.approve(address(tip), type(uint256).max);
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _signShake(uint256 key, uint256 id, Shake memory shake) internal view returns (bytes memory) {
        return _sign(key, digestOf(address(core), shakeStructHash(core, id, shake)));
    }

    function _raiseIn(address token, uint256 reward) internal returns (uint256) {
        vm.prank(alice);
        return core.raise(token, reward, expiry, vm.addr(ROOT_PK), GAS_K, MIN_CLAIM, ASK);
    }

    function _raise() internal returns (uint256) {
        return _raiseIn(address(usd), REWARD);
    }

    /// A Hand mallory raises from a second address of hers, under a root key of her own, with no
    /// reward and no minimum for the giver.
    function _mallorysHand() internal returns (uint256) {
        vm.prank(makeAddr("mallory's second address"));
        return core.raise(address(usd), 0, expiry, vm.addr(MALLORY_ROOT_PK), GAS_K, 0, bytes32(0));
    }

    /// Two Shakes: 10 % for the first shaker, 5 % for the second, 85 % left at the last key.
    function _route(uint256 id) internal view returns (SignedShake[] memory shakes) {
        shakes = new SignedShake[](2);
        shakes[0].shake = Shake(vm.addr(NEXT_PK), firstShaker, 10_000, 9_000, bytes32(0));
        shakes[0].keySig = _signShake(ROOT_PK, id, shakes[0].shake);
        shakes[1].shake = Shake(vm.addr(LAST_PK), secondShaker, 9_000, 8_500, bytes32(0));
        shakes[1].keySig = _signShake(NEXT_PK, id, shakes[1].shake);
    }

    /// `_route` with its two shakers' payees named: `first` keeps 10 %, `second` 5 %.
    function _routeTo(uint256 id, address first, address second) internal view returns (SignedShake[] memory shakes) {
        shakes = new SignedShake[](2);
        shakes[0].shake = Shake(vm.addr(NEXT_PK), first, 10_000, 9_000, bytes32(0));
        shakes[0].keySig = _signShake(ROOT_PK, id, shakes[0].shake);
        shakes[1].shake = Shake(vm.addr(LAST_PK), second, 9_000, 8_500, bytes32(0));
        shakes[1].keySig = _signShake(NEXT_PK, id, shakes[1].shake);
    }

    /// One Shake from the root key: `who` keeps 10 %, 90 % is left at NEXT_PK.
    function _oneShake(uint256 id, address who) internal view returns (SignedShake[] memory shakes) {
        shakes = new SignedShake[](1);
        shakes[0].shake = Shake(vm.addr(NEXT_PK), who, 10_000, 9_000, bytes32(0));
        shakes[0].keySig = _signShake(ROOT_PK, id, shakes[0].shake);
    }

    function _give(
        uint256 id,
        SignedShake[] memory shakes,
        uint256 lastKey,
        address signer,
        uint256 signerKey,
        address to
    ) internal view returns (SignedGive memory) {
        (, uint16 claimBps, bytes32 routeHash) = core.checkRoute(id, shakes);
        Give memory give = Give(signer, to, claimBps, routeHash, bytes32(0));
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        return SignedGive(give, _sign(lastKey, digest), _sign(signerKey, digest));
    }

    /// Carol's Give at the end of `_route`, signed by LAST_PK, paid to `payee`.
    function _carolsGive(uint256 id, SignedShake[] memory shakes) internal view returns (SignedGive memory) {
        return _give(id, shakes, LAST_PK, carol, carolKey, payee);
    }

    /// Carol's Give at the end of `_oneShake`, signed by NEXT_PK.
    function _carolsGiveAfterOne(uint256 id, SignedShake[] memory shakes) internal view returns (SignedGive memory) {
        return _give(id, shakes, NEXT_PK, carol, carolKey, payee);
    }

    function _countTipLogs(Vm.Log[] memory logs, address emitter) internal pure returns (uint256 count) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == emitter) ++count;
        }
    }

    function _countTransfers(Vm.Log[] memory logs, address token) internal pure returns (uint256 count) {
        bytes32 transferTopic = keccak256("Transfer(address,address,uint256)");
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == token && logs[i].topics[0] == transferTopic) ++count;
        }
    }

    function _tippedAmount(Vm.Log[] memory logs) internal view returns (uint256 amount) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(tip) || logs[i].topics[0] != AHandTip.Tipped.selector) continue;
            (amount,) = abi.decode(logs[i].data, (uint256, bytes32));
            return amount;
        }
        revert("no Tipped");
    }

    // ============================================================ records

    /// ATTACK: a Tipped record for any amount with nothing moved. Mallory, holding no token and
    /// having let Tip move nothing, raises a Hand with no reward in a real token under a root key
    /// of her own, signs one Shake keeping the whole claim for herself, ends it with a Give of
    /// claim 0 to a bystander, and tips it for 10^30.
    /// VERDICT: HOLDS. Her own share is not moved, the giver's rest is zero, nothing would reach
    /// anyone else: refused with `NothingPaid`, no `Tipped` is logged.
    function test_holds_aTipThatPaysOnlyTheTipperIsRefused_shares() public {
        uint256 id = _mallorysHand();
        SignedShake[] memory shakes = new SignedShake[](1);
        shakes[0].shake = Shake(mallory, mallory, 10_000, 0, bytes32(0));
        shakes[0].keySig = _signShake(MALLORY_ROOT_PK, id, shakes[0].shake);
        SignedGive memory signedGive = _give(id, shakes, malloryKey, mallory, malloryKey, makeAddr("bystander"));

        vm.expectRevert(AHandTip.NothingPaid.selector);
        vm.prank(mallory);
        tip.tip(id, shakes, signedGive, 1e30);
    }

    /// ATTACK: the same through the Give. Mallory's empty route ends at her own root key; she
    /// signs a Give as giver with herself as payee and tips it for 2^255.
    /// VERDICT: HOLDS: refused with `NothingPaid`.
    function test_holds_aTipThatPaysOnlyTheTipperIsRefused_give() public {
        uint256 id = _mallorysHand();
        SignedShake[] memory none = new SignedShake[](0);
        SignedGive memory signedGive = _give(id, none, MALLORY_ROOT_PK, mallory, malloryKey, mallory);

        vm.expectRevert(AHandTip.NothingPaid.selector);
        vm.prank(mallory);
        tip.tip(id, none, signedGive, 1 << 255);
    }

    /// ATTACK: a tip of zero, and a tip whose every share rounds down to zero (1 unit over margins
    /// of 10 % and 5 %), by an honest tipper and by the giver's own payee.
    /// VERDICT: HOLDS. Zero is refused with `NothingPaid`. One unit goes whole to the Give's payee
    /// and `Tipped` names one; tipped by that payee itself, nothing would reach anyone: NothingPaid.
    function test_holds_aTipOfZeroOrOfDustToOneselfIsRefused() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _carolsGive(id, shakes);

        vm.expectRevert(AHandTip.NothingPaid.selector);
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 0);

        uint256 before = usd.balanceOf(dave);
        vm.recordLogs();
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 1);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(before - usd.balanceOf(dave), 1);
        assertEq(usd.balanceOf(payee), 1);
        assertEq(_tippedAmount(logs), 1);

        usd.mint(payee, 10);
        vm.prank(payee);
        usd.approve(address(tip), type(uint256).max);
        vm.expectRevert(AHandTip.NothingPaid.selector);
        vm.prank(payee);
        tip.tip(id, shakes, signedGive, 6); // shares 0.6 and 0.3 round to 0, the rest is its own
    }

    /// ATTACK: a look-alike AHandTip deployed over a fake Core emits the same events for any
    /// Hand number and any real token, with nothing checked.
    /// VERDICT: ACCEPTED (records, informational): events are only Tip's if the emitter is the
    /// deployed Tip; indexers must pin the emitter address (and Tip's `core`).
    function test_accepted_lookAlikeTipOverAFakeCoreLogsTheSameEvents() public {
        uint256 id = _raise();
        AHandTip fake = new AHandTip(AHandCore(address(new FakeCore(address(usd)))));
        SignedShake[] memory none = new SignedShake[](0);
        SignedGive memory signedGive;
        signedGive.give.payee = makeAddr("mallory's other address");
        usd.mint(mallory, 1);
        vm.prank(mallory);
        usd.approve(address(fake), 1);

        vm.recordLogs();
        vm.prank(mallory);
        fake.tip(id, none, signedGive, 1);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(logs[0].topics[0], AHandTip.Tipped.selector);
        assertEq(logs[0].topics[1], bytes32(id)); // the honest Hand's number
        assertEq(logs[0].topics[3], bytes32(uint256(uint160(address(usd)))));
    }

    /// ATTACK: a holder of a key on the route (here the link's last key, which a giver receives)
    /// signs a branch naming a bystander as payee and a Give to herself at its end, then tips it
    /// 3 units herself: `ShakerTipped` names the bystander as a shaker of alice's Hand.
    /// VERDICT: ACCEPTED (records, said in the NatSpec): a ShakerTipped payee is whom a key on the
    /// route named, not someone who helped; one unit of her own money makes the record.
    function test_accepted_aKeyHolderMakesABystanderAShakerOfTheHand() public {
        uint256 id = _raise();
        address bystander = makeAddr("bystander");
        SignedShake[] memory shakes = new SignedShake[](3);
        SignedShake[] memory honest = _route(id);
        shakes[0] = honest[0];
        shakes[1] = honest[1];
        shakes[2].shake = Shake(mallory, bystander, 8_500, 5_000, bytes32(0));
        shakes[2].keySig = _signShake(LAST_PK, id, shakes[2].shake);
        SignedGive memory signedGive = _give(id, shakes, malloryKey, mallory, malloryKey, mallory);
        usd.mint(mallory, 3);
        vm.prank(mallory);
        usd.approve(address(tip), 3);

        vm.recordLogs();
        vm.prank(mallory);
        tip.tip(id, shakes, signedGive, 3);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(usd.balanceOf(bystander), 1); // of 3 units: 0.3, 0.15 and 1.05 round to 0, 0 and 1
        assertEq(usd.balanceOf(mallory), 2); // her rest as giver stays with her
        assertEq(_tippedAmount(logs), 1);
        assertEq(logs[1].topics[0], AHandTip.ShakerTipped.selector);
        assertEq(logs[1].topics[2], bytes32(uint256(uint160(bystander))));
    }

    /// ATTACK: wash tipping. Mallory tips a route of her own whose payee is her second address:
    /// `Tipped` names the whole amount as paid to others, at the cost of gas only, the money
    /// coming back to her.
    /// VERDICT: ACCEPTED (records, informational, not checkable on chain): `Tipped.amount` is
    /// what left the tipper's address, not money that left the tipper's hands; volume read from
    /// Tipped can be inflated by anyone with the money for one transaction (a flash loan).
    function test_accepted_aTipToOnesOwnSecondAddressIsRecordedAsPaid() public {
        uint256 id = _mallorysHand();
        address second = makeAddr("mallory's wallet");
        SignedShake[] memory none = new SignedShake[](0);
        SignedGive memory signedGive = _give(id, none, MALLORY_ROOT_PK, mallory, malloryKey, second);
        usd.mint(mallory, 1e30);
        vm.prank(mallory);
        usd.approve(address(tip), 1e30);

        vm.recordLogs();
        vm.prank(mallory);
        tip.tip(id, none, signedGive, 1e30);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(_tippedAmount(logs), 1e30);
        assertEq(usd.balanceOf(second), 1e30);
    }

    // ============================================================ shares to Tip or Core

    /// ATTACK: a Shake names Tip itself as its payee; a tipper of that route would pay the share
    /// into Tip, which has no way to move money out.
    /// VERDICT: HOLDS. That share is not moved and stays with the tipper; a tip where nothing else
    /// would move (the Give paid to Core) is refused with `NothingPaid`. Tip holds nothing.
    function test_holds_aShareToTipStaysWithTheTipper() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = new SignedShake[](2);
        shakes[0].shake = Shake(vm.addr(NEXT_PK), address(tip), 10_000, 9_000, bytes32(0));
        shakes[0].keySig = _signShake(ROOT_PK, id, shakes[0].shake);
        shakes[1].shake = Shake(vm.addr(LAST_PK), secondShaker, 9_000, 8_500, bytes32(0));
        shakes[1].keySig = _signShake(NEXT_PK, id, shakes[1].shake);
        SignedGive memory signedGive = _carolsGive(id, shakes);
        uint256 before = usd.balanceOf(dave);

        vm.recordLogs();
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 30e6);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(usd.balanceOf(address(tip)), 0);
        assertEq(usd.balanceOf(secondShaker), 1.5e6);
        assertEq(usd.balanceOf(payee), 25.5e6);
        assertEq(before - usd.balanceOf(dave), 27e6);
        assertEq(_tippedAmount(logs), 27e6);

        SignedShake[] memory first = new SignedShake[](1);
        first[0] = shakes[0];
        SignedGive memory toCore = _give(id, first, NEXT_PK, carol, carolKey, address(core));
        vm.expectRevert(AHandTip.NothingPaid.selector);
        vm.prank(dave);
        tip.tip(id, first, toCore, 30e6);
    }

    /// ATTACK: a Give names Core (or Tip) as its payee; a tip of that Give would pay the rest
    /// into Core, where no Hand and no `pending` entry accounts for it.
    /// VERDICT: HOLDS. The rest is not moved and stays with the tipper; the shakers are paid;
    /// Core's and Tip's balances do not change.
    function test_holds_aShareToCoreStaysWithTheTipper() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        address[2] memory sinks = [address(core), address(tip)];
        for (uint256 i; i < 2; ++i) {
            SignedGive memory signedGive = _give(id, shakes, LAST_PK, carol, carolKey, sinks[i]);
            uint256 coreBefore = usd.balanceOf(address(core));
            uint256 before = usd.balanceOf(dave);

            vm.recordLogs();
            vm.prank(dave);
            tip.tip(id, shakes, signedGive, 100e6);
            Vm.Log[] memory logs = vm.getRecordedLogs();

            assertEq(usd.balanceOf(address(core)), coreBefore);
            assertEq(usd.balanceOf(address(tip)), 0);
            assertEq(before - usd.balanceOf(dave), 15e6);
            assertEq(_countTipLogs(logs, address(tip)), 3); // Tipped and two ShakerTipped, no GiverTipped
            assertEq(_tippedAmount(logs), 15e6);
        }
    }

    // ============================================================ liveness (accepted)

    /// ATTACK: a shaker names a payee contract that refuses every receipt (or a blacklisted
    /// address). Every tip of a route through it, and so of every Give after it, is refused.
    /// VERDICT: ACCEPTED (liveness, by design, said in Tip's NatSpec): one shaker blocks tips for
    /// everyone after it; only a Give on the part of the route before it can be tipped. Core's
    /// thank still goes through (the share stays pending). No money moves.
    function test_accepted_oneRefusingPayeeBlocksEveryTipPastIt() public {
        HookToken token = new HookToken();
        _fund(token);
        HookPayee refuser = new HookPayee();
        refuser.set(address(0), "", true);
        token.setHooked(address(refuser), true);
        uint256 id = _raiseIn(address(token), REWARD);
        SignedShake[] memory shakes = new SignedShake[](2);
        shakes[0].shake = Shake(vm.addr(NEXT_PK), firstShaker, 10_000, 9_000, bytes32(0));
        shakes[0].keySig = _signShake(ROOT_PK, id, shakes[0].shake);
        shakes[1].shake = Shake(vm.addr(LAST_PK), address(refuser), 9_000, 8_500, bytes32(0));
        shakes[1].keySig = _signShake(NEXT_PK, id, shakes[1].shake);
        SignedGive memory signedGive = _carolsGive(id, shakes);
        SignedShake[] memory before = new SignedShake[](1);
        before[0] = shakes[0];
        SignedGive memory earlier = _carolsGiveAfterOne(id, before);

        vm.expectRevert(bytes("REFUSED"));
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 30e6);
        assertEq(token.balanceOf(payee), 0);

        vm.prank(dave);
        tip.tip(id, before, earlier, 30e6);
        assertEq(token.balanceOf(firstShaker), 3e6);
        assertEq(token.balanceOf(payee), 27e6);

        vm.prank(alice);
        core.thank(id, shakes, signedGive, bytes32(0));
        assertEq(token.balanceOf(payee), 27e6 + 85e6);
        assertEq(core.pending(address(token), address(refuser)), 5e6);
    }

    /// ATTACK: an ERC-1271 giver signs, is thanked, then switches its answer off.
    /// VERDICT: ACCEPTED (said in `tip`'s NatSpec, as Core's `checkGive` says it): the thanked
    /// Give can no longer be tipped.
    function test_accepted_aContractGiverCanMakeItsThankedGiveUntippable() public {
        uint256 id = _raise();
        SwitchGiver giver = new SwitchGiver(carol);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _give(id, shakes, LAST_PK, address(giver), carolKey, payee);
        vm.prank(alice);
        core.thank(id, shakes, signedGive, bytes32(0));

        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 10e6);

        giver.setOn(false);
        vm.expectRevert(AHandCore.InvalidGiverSig.selector);
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 10e6);
        assertTrue(thankOf(core, id).giveHash != bytes32(0));
    }

    // ============================================================ holds: whose money

    /// ATTACK: mallory spends dave's allowance to Tip by calling a tip herself, with and without
    /// an allowance of her own.
    /// VERDICT: HOLDS. Tip always moves from `msg.sender`; mallory, with no balance, is refused and
    /// dave's balance and allowance are untouched.
    function test_holds_cannotSpendAnotherAccountsAllowance() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _carolsGive(id, shakes);
        vm.expectRevert(); // mallory's own allowance and balance are zero
        vm.prank(mallory);
        tip.tip(id, shakes, signedGive, 300e6);
        vm.prank(mallory);
        usd.approve(address(tip), type(uint256).max);
        vm.expectRevert(); // her balance is still zero
        vm.prank(mallory);
        tip.tip(id, shakes, signedGive, 300e6);
        assertEq(usd.balanceOf(dave), 1_000_000e6);
        assertEq(usd.allowance(dave, address(tip)), type(uint256).max);
    }

    /// ATTACK: dave lets Tip move another token too; a Hand in usd is tipped.
    /// VERDICT: HOLDS. Only the Hand's token, read from Core, moves; exactly `amount` leaves dave.
    function test_holds_movesOnlyTheHandsTokenAndExactlyTheAmount() public {
        MockUSD other = new MockUSD();
        _fund(other);
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _carolsGive(id, shakes);
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 333_333_333);
        assertEq(usd.balanceOf(dave), 1_000_000e6 - 333_333_333);
        assertEq(other.balanceOf(dave), 1_000_000e6);
    }

    // ============================================================ holds: who is paid

    /// ATTACK: a route and Give signed for one Hand are replayed on another Hand with identical terms.
    /// VERDICT: HOLDS. The Hand number is in the signed Hand: InvalidKeySig(0).
    function test_holds_routeOfAnotherHandIsRefused() public {
        uint256 first = _raise();
        uint256 second = _raise();
        SignedShake[] memory shakes = _route(first);
        SignedGive memory signedGive = _carolsGive(first, shakes);
        vm.expectRevert(abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 0));
        vm.prank(dave);
        tip.tip(second, shakes, signedGive, 1e6);
    }

    /// ATTACK: a route and Give signed on one chain are replayed on another chain.
    /// VERDICT: HOLDS. Core's EIP-712 domain carries the chain id: InvalidKeySig(0).
    function test_holds_routeFromAnotherChainIsRefused() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _carolsGive(id, shakes);
        vm.chainId(8453);
        vm.expectRevert(abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 0));
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 1e6);
    }

    /// ATTACK: a route and Give signed for one Core are replayed through a second Core and Tip
    /// deployment, where the same raiser raised a Hand with the same number and terms.
    /// VERDICT: HOLDS. The domain names the verifying Core: InvalidKeySig(0).
    function test_holds_routeForAnotherCoreIsRefused() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _carolsGive(id, shakes);
        AHandCore core2 = new AHandCore();
        AHandTip tip2 = new AHandTip(core2);
        vm.startPrank(alice);
        usd.approve(address(core2), type(uint256).max);
        assertEq(core2.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, MIN_CLAIM, ASK), id);
        vm.stopPrank();
        vm.prank(dave);
        usd.approve(address(tip2), type(uint256).max);
        vm.expectRevert(abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 0));
        vm.prank(dave);
        tip2.tip(id, shakes, signedGive, 1e6);
    }

    /// ATTACK: after signing, the tipper swaps a shaker's payee in calldata.
    /// VERDICT: HOLDS. The Shake's hash changes, the key's signature no longer matches.
    function test_holds_aSwappedShakePayeeIsRefused() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _carolsGive(id, shakes);
        shakes[1].shake.payee = mallory;
        vm.expectRevert(abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 1));
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 1e6);
    }

    /// ATTACK: after signing, the tipper swaps the Give's payee, or names carol as signer of a
    /// Give she never signed.
    /// VERDICT: HOLDS. The last key's signature fails for the swapped payee; a forged signer fails
    /// the giver's signature.
    function test_holds_aSwappedOrForgedGiveIsRefused() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory swapped = _carolsGive(id, shakes);
        swapped.give.payee = mallory;
        vm.expectRevert(abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 2));
        vm.prank(dave);
        tip.tip(id, shakes, swapped, 1e6);

        // mallory holds the last key but not carol's
        SignedGive memory forged = _give(id, shakes, LAST_PK, carol, malloryKey, mallory);
        vm.expectRevert(AHandCore.InvalidGiverSig.selector);
        vm.prank(dave);
        tip.tip(id, shakes, forged, 1e6);
    }

    /// ATTACK: a Give whose signer is the zero address, Core, or Tip (no ERC-1271 there), or whose
    /// payee is the zero address.
    /// VERDICT: HOLDS. InvalidGiverSig for the signers, ZeroPayee for the payee.
    function test_holds_oddGiveSignersAndZeroPayeeAreRefused() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        address[3] memory signers = [address(0), address(core), address(tip)];
        for (uint256 i; i < 3; ++i) {
            SignedGive memory signedGive = _give(id, shakes, LAST_PK, signers[i], malloryKey, mallory);
            vm.expectRevert(AHandCore.InvalidGiverSig.selector);
            vm.prank(dave);
            tip.tip(id, shakes, signedGive, 1e6);
        }
        SignedGive memory noPayee = _give(id, shakes, LAST_PK, carol, carolKey, address(0));
        vm.expectRevert(AHandCore.ZeroPayee.selector);
        vm.prank(dave);
        tip.tip(id, shakes, noPayee, 1e6);
    }

    /// ATTACK: a malleated (high-s) signature and a 64-byte compact (EIP-2098) one on a Shake.
    /// VERDICT: HOLDS. Both are refused as InvalidKeySig; a route's hash never depends on its
    /// signatures, so a malleated copy could not make a second record anyway.
    function test_holds_malleableAndShortSignaturesAreRefused() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _carolsGive(id, shakes);
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(ROOT_PK, digestOf(address(core), shakeStructHash(core, id, shakes[0].shake)));

        shakes[0].keySig = abi.encodePacked(r, bytes32(SECP256K1_N - uint256(s)), v == 27 ? uint8(28) : uint8(27));
        vm.expectRevert(abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 0));
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 1e6);

        shakes[0].keySig = abi.encodePacked(r, bytes32(uint256(s) | (uint256(v - 27) << 255)));
        vm.expectRevert(abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, 0));
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 1e6);
    }

    /// ATTACK: dirty high bits in calldata: a claim word 0x1_2710 (reads as 10 000 if masked) and
    /// a payee word with a bit above 160 set, hoping Core checks one value and Tip pays another.
    /// VERDICT: HOLDS. The ABI decoder refuses both; nothing is paid.
    function test_holds_dirtyHighBitsInCalldataAreRefused() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _oneShake(id, firstShaker);
        SignedGive memory signedGive = _carolsGiveAfterOne(id, shakes);
        bytes memory clean = abi.encodeCall(tip.tip, (id, shakes, signedGive, 1e6));
        // selector | handId, offset of shakes, offset of the Give, amount | length, offset of [0] |
        // nextKey, payee, claimBps, ...
        uint256 payeeAt = 4 + 0xe0;
        uint256 claimAt = 4 + 0x100;
        assertEq(_wordAt(clean, payeeAt), uint256(uint160(firstShaker)));
        assertEq(_wordAt(clean, claimAt), 10_000);

        bytes memory dirtyClaim = _withWord(clean, claimAt, (1 << 16) | 10_000);
        vm.prank(dave);
        (bool ok,) = address(tip).call(dirtyClaim);
        assertFalse(ok);

        bytes memory dirtyPayee = _withWord(clean, payeeAt, _wordAt(clean, payeeAt) | (1 << 200));
        vm.prank(dave);
        (ok,) = address(tip).call(dirtyPayee);
        assertFalse(ok);

        assertEq(usd.balanceOf(firstShaker), 0);
        vm.prank(dave);
        (ok,) = address(tip).call(clean);
        assertTrue(ok);
        assertEq(usd.balanceOf(firstShaker), 0.1e6);
    }

    function _wordAt(bytes memory data, uint256 offset) internal pure returns (uint256 word) {
        assembly ("memory-safe") {
            word := mload(add(add(data, 0x20), offset))
        }
    }

    function _withWord(bytes memory data, uint256 offset, uint256 word) internal pure returns (bytes memory copy) {
        copy = bytes.concat(data);
        assembly ("memory-safe") {
            mstore(add(add(copy, 0x20), offset), word)
        }
    }

    /// ATTACK: the same signed Shake twice in a row, to be paid its margin twice.
    /// VERDICT: HOLDS. The second copy does not continue the claim: InvalidClaim(1). A key passing
    /// to itself keeping nothing may repeat, but pays nothing more.
    function test_holds_aRepeatedShakeIsRefusedOrPaysNothingMore() public {
        uint256 id = _raise();
        SignedShake[] memory honest = _route(id);
        SignedGive memory honestGive = _carolsGive(id, honest);
        SignedShake[] memory twice = new SignedShake[](3);
        twice[0] = honest[0];
        twice[1] = honest[0];
        twice[2] = honest[1];
        vm.expectRevert(abi.encodeWithSelector(AHandCore.InvalidClaim.selector, 1));
        vm.prank(dave);
        tip.tip(id, twice, honestGive, 1e6);

        SignedShake[] memory loop = new SignedShake[](4);
        loop[0] = honest[0];
        loop[1].shake = Shake(vm.addr(NEXT_PK), firstShaker, 9_000, 9_000, bytes32(0));
        loop[1].keySig = _signShake(NEXT_PK, id, loop[1].shake);
        loop[2] = loop[1];
        loop[3] = honest[1];
        SignedGive memory loopGive = _carolsGive(id, loop);
        vm.prank(dave);
        tip.tip(id, loop, loopGive, 300e6);
        assertEq(usd.balanceOf(firstShaker), 30e6);
        assertEq(usd.balanceOf(secondShaker), 15e6);
        assertEq(usd.balanceOf(payee), 255e6);
    }

    /// ATTACK: split one margin into many Shakes to win on rounding.
    /// VERDICT: HOLDS. Shares round down each, so k pieces get at most what one gets; what the
    /// pieces lose goes to the Give's payee, never to anyone else.
    function testFuzz_holds_splittingAMarginNeverGetsMore(uint256 amount, uint16 margin, uint8 pieces) public {
        amount = bound(amount, 1, 1e30);
        pieces = uint8(bound(pieces, 2, 6));
        margin = uint16(bound(margin, pieces, 5_000));
        uint256 id = _raise();
        usd.mint(dave, 2e30);

        SignedShake[] memory whole = new SignedShake[](2);
        whole[0].shake = Shake(vm.addr(0x2001), firstShaker, 10_000, 10_000 - margin, bytes32(0));
        whole[0].keySig = _signShake(ROOT_PK, id, whole[0].shake);
        whole[1].shake = Shake(vm.addr(0x2002), secondShaker, 10_000 - margin, 5_000, bytes32(0));
        whole[1].keySig = _signShake(0x2001, id, whole[1].shake);
        SignedGive memory wholeGive = _give(id, whole, 0x2002, carol, carolKey, payee);

        SignedShake[] memory split = _split(id, margin, pieces);
        SignedGive memory splitGive = _give(id, split, 0x4001, carol, carolKey, payee);

        vm.prank(dave);
        tip.tip(id, whole, wholeGive, amount);
        uint256 asOne = usd.balanceOf(firstShaker);
        uint256 giverAsOne = usd.balanceOf(payee);
        uint256 secondAsOne = usd.balanceOf(secondShaker);
        vm.prank(dave);
        tip.tip(id, split, splitGive, amount);
        uint256 asPieces = usd.balanceOf(firstShaker) - asOne;
        assertLe(asPieces, asOne);
        assertEq(usd.balanceOf(secondShaker) - secondAsOne, secondAsOne);
        assertEq(usd.balanceOf(payee) - giverAsOne, giverAsOne + (asOne - asPieces));
    }

    function _split(uint256 id, uint16 margin, uint8 pieces) internal view returns (SignedShake[] memory split) {
        split = new SignedShake[](uint256(pieces) + 1);
        uint16 claim = 10_000;
        for (uint256 i; i < pieces; ++i) {
            uint16 piece = i + 1 == pieces ? margin - (margin / pieces) * (pieces - 1) : margin / pieces;
            split[i].shake = Shake(vm.addr(0x3001 + i), firstShaker, claim, claim - piece, bytes32(0));
            split[i].keySig = _signShake(i == 0 ? ROOT_PK : 0x3000 + i, id, split[i].shake);
            claim -= piece;
        }
        split[pieces].shake = Shake(vm.addr(0x4001), secondShaker, claim, 5_000, bytes32(0));
        split[pieces].keySig = _signShake(0x3000 + uint256(pieces), id, split[pieces].shake);
    }

    // ============================================================ holds: amounts

    /// ATTACK: amounts near 2^256 against mulDiv and the sums.
    /// VERDICT: HOLDS. No overflow: a tip moves the whole of type(uint256).max, split 10/5/85.
    function test_holds_theLargestAmountNeitherOverflowsNorLosesAUnit() public {
        MockUSD big = new MockUSD();
        big.mint(dave, type(uint256).max);
        vm.prank(dave);
        big.approve(address(tip), type(uint256).max);
        uint256 id = _raiseIn(address(big), 0);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _carolsGive(id, shakes);

        vm.prank(dave);
        tip.tip(id, shakes, signedGive, type(uint256).max);

        assertEq(big.balanceOf(dave), 0);
        assertEq(big.balanceOf(firstShaker), type(uint256).max / 10);
        assertEq(big.balanceOf(secondShaker), type(uint256).max / 20);
        assertEq(big.balanceOf(payee), type(uint256).max - type(uint256).max / 10 - type(uint256).max / 20);
    }

    /// ATTACK: routes at the edges of the margins (the Hand's minimum for the giver is 0): a route
    /// that keeps nothing, a shaker keeping the whole claim down to a Give of claim 0, and a
    /// one-bps margin.
    /// VERDICT: HOLDS. Keeping nothing: the giver gets all, no ShakerTipped. Claim 0: the shaker
    /// gets all, no GiverTipped. One bps: the share rounds to 0 below 10 000 units, then is paid.
    function test_holds_marginEdges() public {
        vm.prank(alice);
        uint256 id = core.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), GAS_K, 0, ASK);
        SignedShake[] memory shakes = new SignedShake[](1);

        shakes[0].shake = Shake(vm.addr(NEXT_PK), address(0), 10_000, 10_000, bytes32(0));
        shakes[0].keySig = _signShake(ROOT_PK, id, shakes[0].shake);
        SignedGive memory signedGive = _carolsGiveAfterOne(id, shakes);
        vm.recordLogs();
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 7);
        assertEq(_countTipLogs(vm.getRecordedLogs(), address(tip)), 2); // Tipped, GiverTipped
        assertEq(usd.balanceOf(payee), 7);

        shakes[0].shake = Shake(vm.addr(NEXT_PK), firstShaker, 10_000, 0, bytes32(0));
        shakes[0].keySig = _signShake(ROOT_PK, id, shakes[0].shake);
        signedGive = _carolsGiveAfterOne(id, shakes);
        vm.recordLogs();
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 7);
        assertEq(_countTipLogs(vm.getRecordedLogs(), address(tip)), 2); // Tipped, ShakerTipped
        assertEq(usd.balanceOf(firstShaker), 7);
        assertEq(usd.balanceOf(payee), 7);

        shakes[0].shake = Shake(vm.addr(NEXT_PK), secondShaker, 10_000, 9_999, bytes32(0));
        shakes[0].keySig = _signShake(ROOT_PK, id, shakes[0].shake);
        signedGive = _carolsGiveAfterOne(id, shakes);
        vm.startPrank(dave);
        tip.tip(id, shakes, signedGive, 9_999);
        assertEq(usd.balanceOf(secondShaker), 0);
        tip.tip(id, shakes, signedGive, 10_000);
        vm.stopPrank();
        assertEq(usd.balanceOf(secondShaker), 1);
        assertEq(usd.balanceOf(payee), 7 + 9_999 + 9_999);
    }

    /// ATTACK: random routes of 0-4 Shakes, random margins, random payees among the tipper, Tip,
    /// Core and strangers, for the Shakes and for the Give, random amounts (zero included): look
    /// for any unit that goes astray.
    /// VERDICT: HOLDS. Each stranger gets exactly floor(amount * margin / 10 000), a stranger
    /// Give payee exactly the rest; the tipper loses exactly the amount minus the shares (and
    /// rest) for itself, Tip and Core, and `Tipped.amount` is that loss; a tip that would move
    /// nothing is refused with NothingPaid. Tip and Core hold nothing new.
    function testFuzz_holds_everyUnitIsAccountedFor(uint256 amount, uint256 seed, uint8 count, uint8 giveTo) public {
        amount = bound(amount, 0, 1e36);
        count = uint8(bound(count, 0, 4));
        uint256 id = _raise();
        usd.mint(dave, 1e37);
        (SignedShake[] memory shakes, address[] memory payees) = _randomRoute(id, seed, count);
        address givePayee = _pick(giveTo, makeAddr("a stranger giver's payee"));
        SignedGive memory signedGive =
            _give(id, shakes, count == 0 ? ROOT_PK : 0x5000 + uint256(count), carol, carolKey, givePayee);
        uint256 coreBefore = usd.balanceOf(address(core));

        _fuzzTip(id, shakes, payees, signedGive, amount);

        assertEq(usd.balanceOf(address(tip)), 0);
        assertEq(usd.balanceOf(address(core)), coreBefore);
        assertEq(core.pending(address(usd), dave), 0);
    }

    function _fuzzTip(
        uint256 id,
        SignedShake[] memory shakes,
        address[] memory payees,
        SignedGive memory signedGive,
        uint256 amount
    ) internal {
        (uint256 paid, uint256 rest) = _expected(shakes, payees, amount, signedGive.give.payee);
        if (paid == 0) {
            vm.expectRevert(AHandTip.NothingPaid.selector);
            vm.prank(dave);
            tip.tip(id, shakes, signedGive, amount);
            return;
        }
        uint256 before = usd.balanceOf(dave);
        vm.recordLogs();
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, amount);
        assertEq(before - usd.balanceOf(dave), paid);
        assertEq(_tippedAmount(vm.getRecordedLogs()), paid);
        for (uint256 i; i < shakes.length; ++i) {
            if (!_movesTo(payees[i])) continue;
            assertEq(
                usd.balanceOf(payees[i]), amount * (shakes[i].shake.claimBps - shakes[i].shake.nextClaimBps) / 10_000
            );
        }
        if (_movesTo(signedGive.give.payee)) assertEq(usd.balanceOf(signedGive.give.payee), rest);
    }

    /// What should leave the tipper, and the Give's rest, worked out apart from Tip.
    function _expected(
        SignedShake[] memory shakes,
        address[] memory payees,
        uint256 amount,
        address givePayee
    ) internal view returns (uint256 paid, uint256 rest) {
        rest = amount;
        for (uint256 i; i < shakes.length; ++i) {
            uint256 share = amount * (shakes[i].shake.claimBps - shakes[i].shake.nextClaimBps) / 10_000;
            rest -= share;
            if (_movesTo(payees[i])) paid += share;
        }
        if (_movesTo(givePayee)) paid += rest;
    }

    function _movesTo(address who) internal view returns (bool) {
        return who != dave && who != address(tip) && who != address(core);
    }

    function _pick(uint256 r, address stranger) internal view returns (address) {
        uint256 kind = r % 5;
        if (kind == 0) return dave;
        if (kind == 1) return address(tip);
        if (kind == 2) return address(core);
        return stranger;
    }

    function _randomRoute(
        uint256 id,
        uint256 seed,
        uint8 count
    ) internal returns (SignedShake[] memory shakes, address[] memory payees) {
        shakes = new SignedShake[](count);
        payees = new address[](count);
        uint16 claim = 10_000;
        for (uint256 i; i < count; ++i) {
            uint256 r = uint256(keccak256(abi.encode(seed, i)));
            uint16 margin = uint16(r % 1_250);
            payees[i] = _pick(r >> 32, makeAddr(string(abi.encode("payee", i))));
            shakes[i].shake = Shake(vm.addr(0x5001 + i), payees[i], claim, claim - margin, bytes32(0));
            shakes[i].keySig = _signShake(i == 0 ? ROOT_PK : 0x5000 + i, id, shakes[i].shake);
            claim -= margin;
        }
    }

    // ============================================================ holds: events

    /// ATTACK: look for an event that misstates a move: each ShakerTipped / GiverTipped must be
    /// followed by the token's Transfer from the tipper to the same payee for the same amount;
    /// the tipper's own share and zero shares log nothing; Tipped names the sum of the moves.
    /// VERDICT: HOLDS.
    function test_holds_everyEventMatchesATransfer() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = new SignedShake[](3);
        shakes[0].shake = Shake(vm.addr(NEXT_PK), firstShaker, 10_000, 9_000, bytes32(0));
        shakes[0].keySig = _signShake(ROOT_PK, id, shakes[0].shake);
        shakes[1].shake = Shake(vm.addr(LAST_PK), dave, 9_000, 8_000, bytes32(0)); // the tipper's own
        shakes[1].keySig = _signShake(NEXT_PK, id, shakes[1].shake);
        shakes[2].shake = Shake(vm.addr(0xD0D0), secondShaker, 8_000, 7_999, bytes32(0)); // rounds to 0
        shakes[2].keySig = _signShake(LAST_PK, id, shakes[2].shake);
        SignedGive memory signedGive = _give(id, shakes, 0xD0D0, carol, carolKey, payee);

        vm.recordLogs();
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 9_999);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        // Tipped, ShakerTipped(0)+Transfer, GiverTipped+Transfer
        assertEq(logs.length, 5);
        assertEq(logs[0].topics[0], AHandTip.Tipped.selector);
        assertEq(_tippedAmount(logs), 999 + 8_001);
        assertEq(logs[1].topics[0], AHandTip.ShakerTipped.selector);
        _assertTransfer(logs[2], dave, firstShaker, 999);
        assertEq(logs[1].data, abi.encode(uint256(0), uint256(999)));
        assertEq(logs[3].topics[0], AHandTip.GiverTipped.selector);
        (address named, uint256 amount,) = abi.decode(logs[3].data, (address, uint256, bytes32));
        assertEq(named, payee);
        _assertTransfer(logs[4], dave, payee, amount);
        assertEq(amount, 9_999 - 999 - 999 - 0);
    }

    function _assertTransfer(Vm.Log memory log, address from, address to, uint256 amount) internal view {
        assertEq(log.emitter, address(usd));
        assertEq(log.topics[0], keccak256("Transfer(address,address,uint256)"));
        assertEq(log.topics[1], bytes32(uint256(uint160(from))));
        assertEq(log.topics[2], bytes32(uint256(uint160(to))));
        assertEq(log.data, abi.encode(amount));
    }

    // ============================================================ holds: Core unaffected

    /// ATTACK: tip Hands around a thank and a refund, then check that nothing in Core moved and
    /// that thank and refund still work as before.
    /// VERDICT: HOLDS. Hands, thanks, counters and Core's balance are identical; the thank pays
    /// the same amounts; a refunded Hand is tipped and refund works.
    function test_holds_coreIsUntouchedAndThankRefundWork() public {
        uint256 id = _raise();
        uint256 other = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _carolsGive(id, shakes);
        SignedShake[] memory otherRoute = _route(other);
        SignedGive memory otherGive = _carolsGive(other, otherRoute);
        bytes memory before =
            abi.encode(handOf(core, id), handOf(core, other), thankOf(core, id), core.handsCount(), core.thanksCount());
        uint256 coreBefore = usd.balanceOf(address(core));

        vm.startPrank(dave);
        tip.tip(id, shakes, signedGive, 30e6);
        tip.tip(other, otherRoute, otherGive, 30e6);
        vm.stopPrank();

        assertEq(
            abi.encode(handOf(core, id), handOf(core, other), thankOf(core, id), core.handsCount(), core.thanksCount()),
            before
        );
        assertEq(usd.balanceOf(address(core)), coreBefore);
        uint256 payeeBefore = usd.balanceOf(payee);
        vm.prank(alice);
        core.thank(id, shakes, signedGive, bytes32(0));
        assertEq(usd.balanceOf(payee) - payeeBefore, 85e6);

        vm.warp(expiry);
        core.refund(other);
        vm.prank(dave);
        tip.tip(other, otherRoute, otherGive, 3e6);
        assertEq(usd.balanceOf(address(core)), 0);
    }

    // ============================================================ holds: re-entry

    /// ATTACK: a payee's receipt hook re-enters Tip with a tip of its own during the tip.
    /// VERDICT: HOLDS. The inner call is refused with Reentered; the outer tip completes.
    function test_holds_aPayeeHookCannotReenterTip() public {
        HookToken token = new HookToken();
        _fund(token);
        HookPayee hooker = new HookPayee();
        token.setHooked(address(hooker), true);
        uint256 id = _raiseIn(address(token), REWARD);
        SignedShake[] memory shakes = _oneShake(id, address(hooker));
        SignedGive memory signedGive = _carolsGiveAfterOne(id, shakes);
        hooker.set(address(tip), abi.encodeCall(tip.tip, (id, shakes, signedGive, 1)), false);

        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 10e6);

        assertTrue(hooker.fired());
        assertFalse(hooker.lastOk());
        assertEq(hooker.lastReturn(), abi.encodeWithSelector(AHandTip.Reentered.selector));
        assertEq(token.balanceOf(address(hooker)), 1e6);
        assertEq(token.balanceOf(payee), 9e6);
    }

    /// ATTACK: a payee's receipt hook pulls its Core pending in the same token during the tip,
    /// hoping the extra credit passes as the tip or confuses the measurement.
    /// VERDICT: HOLDS. The payee's balance rises by more than the share: InexactTransfer, the whole
    /// tip is refused and the pending stays in Core.
    function test_holds_aPayeeHookPullingFromCoreIsCaughtByTheMeasurement() public {
        HookToken token = new HookToken();
        _fund(token);
        HookPayee hooker = new HookPayee();
        token.setHooked(address(hooker), true);
        uint256 id = _raiseIn(address(token), REWARD);
        SignedShake[] memory shakes = _oneShake(id, address(hooker));
        SignedGive memory signedGive = _carolsGiveAfterOne(id, shakes);
        hooker.set(address(0), "", true); // refuses Core's payout: it stays pending
        vm.prank(alice);
        core.thank(id, shakes, signedGive, bytes32(0));
        assertEq(core.pending(address(token), address(hooker)), 10e6);

        hooker.set(
            address(core),
            abi.encodeCall(core.withdraw, (address(token), address(hooker), address(hooker), 10e6)),
            false
        );
        vm.expectRevert(AHandTip.InexactTransfer.selector);
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 10e6);
        assertEq(core.pending(address(token), address(hooker)), 10e6);
    }

    /// ATTACK: the token itself calls back into Tip from transferFrom (the probe), with
    /// `mustSucceed` so a refused re-entry bubbles.
    /// VERDICT: HOLDS. Reentered bubbles and refuses the whole tip; nothing moves.
    function test_holds_aTokenCallbackIntoTipRefusesTheTip() public {
        HookToken token = new HookToken();
        _fund(token);
        uint256 id = _raiseIn(address(token), REWARD);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _carolsGive(id, shakes);
        token.setReentry(address(tip), abi.encodeCall(tip.tip, (id, shakes, signedGive, 1e6)), true, false, true);
        vm.expectRevert(AHandTip.Reentered.selector);
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 30e6);
        assertEq(token.balanceOf(dave), 1_000_000e6);
    }

    /// ATTACK: a payee's receipt hook moves the tipper's balance while the tip runs, after its own
    /// share is measured and before the shares that follow: it pulls from the tipper by an
    /// allowance the tipper gave, or sends the tipper a unit, hoping the tipper's single
    /// measurement takes it for the tip.
    /// VERDICT: HOLDS. The tipper is measured once, before the first share and after the last, so
    /// a change between the shares is seen: InexactTransfer either way, and nobody is paid.
    function test_holds_aPayeeHookMovingTheTippersBalanceIsRefused() public {
        HookToken token = new HookToken();
        _fund(token);
        HookPayee hooker = new HookPayee();
        token.setHooked(address(hooker), true);
        uint256 id = _raiseIn(address(token), 0);
        SignedShake[] memory shakes = _routeTo(id, address(hooker), secondShaker);
        SignedGive memory signedGive = _carolsGive(id, shakes);
        address elsewhere = makeAddr("elsewhere");
        token.mint(elsewhere, 1);
        vm.prank(dave);
        token.approve(address(hooker), 1); // an allowance dave gave the payee for something else
        vm.prank(elsewhere);
        token.approve(address(hooker), 1);

        bytes[2] memory hooks = [
            abi.encodeCall(token.transferFrom, (dave, elsewhere, 1)),
            abi.encodeCall(token.transferFrom, (elsewhere, dave, 1))
        ];
        for (uint256 i; i < 2; ++i) {
            hooker.set(address(token), hooks[i], false);
            vm.expectRevert(AHandTip.InexactTransfer.selector);
            vm.prank(dave);
            tip.tip(id, shakes, signedGive, 30e6);
            assertEq(token.balanceOf(dave), 1_000_000e6);
            assertEq(token.balanceOf(address(hooker)), 0);
            assertEq(token.balanceOf(secondShaker), 0);
            assertEq(token.balanceOf(payee), 0);
        }
    }

    /// ATTACK: the tipper is a shaker on the route, and one payee is named for two shares: the
    /// first shaker's payee is also the Give's, hoping the one measurement of the tipper takes the
    /// tipper's own share for a share paid, or the second receipt of a payee for its first.
    /// VERDICT: HOLDS. The tipper's share is not moved and not counted as paid, each share is
    /// measured on its own receipt, and the tipper loses exactly the shares moved.
    function test_holds_theTipperOnTheRouteAndAPayeeNamedTwiceAreMeasuredShareByShare() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _routeTo(id, firstShaker, dave);
        SignedGive memory signedGive = _give(id, shakes, LAST_PK, carol, carolKey, firstShaker);

        vm.recordLogs();
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 100e6);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(usd.balanceOf(dave), 1_000_000e6 - 95e6);
        assertEq(usd.balanceOf(firstShaker), 10e6 + 85e6);
        assertEq(_tippedAmount(logs), 95e6);
        assertEq(_countTransfers(logs, address(usd)), 2);
    }

    /// ATTACK: a token that takes one unit more from the tipper than it moves, on one share of
    /// the route only, the first, a middle or the last.
    /// VERDICT: HOLDS. The tipper's one measurement is over every share: InexactTransfer wherever
    /// the unit is taken, and nobody is paid.
    function test_holds_aTokenTakingMoreOnAnyOneShareIsRefused() public {
        SkewToken token = new SkewToken();
        _fund(token);
        uint256 id = _raiseIn(address(token), 0);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _carolsGive(id, shakes);

        address[3] memory payees = [firstShaker, secondShaker, payee];
        for (uint256 i; i < 3; ++i) {
            token.setSkew(payees[i], address(0));
            vm.expectRevert(AHandTip.InexactTransfer.selector);
            vm.prank(dave);
            tip.tip(id, shakes, signedGive, 30e6);
            assertEq(token.balanceOf(dave), 1_000_000e6);
            assertEq(token.balanceOf(firstShaker), 0);
            assertEq(token.balanceOf(secondShaker), 0);
            assertEq(token.balanceOf(payee), 0);
        }
    }

    /// ATTACK: a token that takes one unit more from the tipper on one share and one unit less on
    /// another, so the tipper's debits are uneven share by share but add up to the tip.
    /// VERDICT: ACCEPTED. What is measured is what the tip ends with: the tipper loses exactly the
    /// shares moved, added up, and each payee gets exactly its share; how the token spread the
    /// debits among the shares is not looked at. Measuring the tipper on every share would refuse
    /// it, but costs about 1.9k gas a share and makes some routes a thank fits too heavy to tip.
    function test_accepted_aTokenTakingUnevenlyButExactlyInAllPasses() public {
        SkewToken token = new SkewToken();
        _fund(token);
        uint256 id = _raiseIn(address(token), 0);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _carolsGive(id, shakes);
        token.setSkew(firstShaker, payee);

        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 30e6);
        assertEq(token.balanceOf(dave), 1_000_000e6 - 30e6);
        assertEq(token.balanceOf(firstShaker), 3e6);
        assertEq(token.balanceOf(secondShaker), 1.5e6);
        assertEq(token.balanceOf(payee), 25.5e6);
    }

    // ============================================================ holds: odd tokens

    /// ATTACK: tokens that answer true and move nothing, credit one unit more, debit one unit
    /// less, or charge the sender a fee.
    /// VERDICT: HOLDS. Each is refused with InexactTransfer and nobody is paid.
    function test_holds_inexactTokensAreRefused() public {
        IdleToken idle = new IdleToken();
        GenerousToken generous = new GenerousToken();
        CheapToken cheap = new CheapToken();
        LateSenderFeeToken fee = new LateSenderFeeToken();
        MockUSD[4] memory tokens = [MockUSD(idle), MockUSD(generous), MockUSD(cheap), MockUSD(fee)];
        idle.setIdle(true);
        generous.setGenerous(true);
        cheap.setCheap(true);
        fee.setFeeOn(true);
        for (uint256 i; i < 4; ++i) {
            _fund(tokens[i]);
            uint256 id = _raiseIn(address(tokens[i]), 0);
            SignedShake[] memory shakes = _route(id);
            SignedGive memory signedGive = _carolsGive(id, shakes);
            vm.expectRevert(AHandTip.InexactTransfer.selector);
            vm.prank(dave);
            tip.tip(id, shakes, signedGive, 30e6);
            assertEq(tokens[i].balanceOf(firstShaker), 0);
            assertEq(tokens[i].balanceOf(payee), 0);
        }
    }

    /// ATTACK: a token whose transferFrom returns false, a token that returns nothing (USDT
    /// shape), a token with 1 MiB of returndata on transferFrom.
    /// VERDICT: HOLDS. False is refused (SafeERC20FailedOperation); no-return works; the bomb is
    /// not copied (SafeERC20 reads one word): the tipper pays only the token's own expansion.
    function test_holds_falseNoReturnAndBombTokens() public {
        FalseFromToken falseToken = new FalseFromToken();
        _fund(falseToken);
        uint256 id = _raiseIn(address(falseToken), 0);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _carolsGive(id, shakes);
        vm.expectRevert(abi.encodeWithSelector(SafeERC20.SafeERC20FailedOperation.selector, address(falseToken)));
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 30e6);

        NoReturnToken noReturn = new NoReturnToken();
        noReturn.mint(dave, 100e6);
        vm.prank(dave);
        noReturn.approve(address(tip), type(uint256).max);
        id = _raiseIn(address(noReturn), 0);
        shakes = _route(id);
        signedGive = _carolsGive(id, shakes);
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 30e6);
        assertEq(noReturn.balanceOf(firstShaker), 3e6);
        assertEq(noReturn.balanceOf(payee), 25.5e6);

        BombFromToken bomb = new BombFromToken();
        _fund(bomb);
        id = _raiseIn(address(bomb), 0);
        shakes = _route(id);
        signedGive = _carolsGive(id, shakes);
        uint256 gasBefore = gasleft();
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 30e6);
        // The token's own 1 MiB return costs it ~2.2M gas per transfer (three transfers here);
        // were Tip to copy the returndata, its own memory would cost as much again, ~13M in all.
        assertLt(gasBefore - gasleft(), 9_000_000);
        assertEq(bomb.balanceOf(secondShaker), 1.5e6);
    }

    /// ATTACK: Hands whose token has no code, is Core, or is Tip (raise takes any token when the
    /// reward is zero).
    /// VERDICT: HOLDS. Every tip reverts; nothing can be logged as paid.
    function test_holds_handsWithoutARealTokenCannotBeTipped() public {
        address[3] memory fakes = [address(0xdead), address(core), address(tip)];
        for (uint256 i; i < 3; ++i) {
            uint256 id = _raiseIn(fakes[i], 0);
            SignedShake[] memory shakes = _route(id);
            SignedGive memory signedGive = _carolsGive(id, shakes);
            vm.expectRevert();
            vm.prank(dave);
            tip.tip(id, shakes, signedGive, 30e6);
        }
    }

    /// ATTACK: a Hand with reward 0, a never-raised Hand, Hand 0.
    /// VERDICT: HOLDS. Reward 0 tips as any Hand (Core's reward is not read); never-raised and 0
    /// are refused with NotRaised.
    function test_holds_rewardZeroAndUnraisedHands() public {
        uint256 id = _raiseIn(address(usd), 0);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _carolsGive(id, shakes);
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 30e6);
        assertEq(usd.balanceOf(firstShaker), 3e6);

        vm.expectRevert(AHandCore.NotRaised.selector);
        tip.tip(0, shakes, signedGive, 1);
        vm.expectRevert(AHandCore.NotRaised.selector);
        tip.tip(id + 1, shakes, signedGive, 1);
    }
}
