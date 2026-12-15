// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test} from "forge-std/Test.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {BlacklistToken} from "./mocks/BlacklistToken.sol";
import {shakeStructHash, giveStructHash, digestOf, ThankView, thankOf} from "./Helpers.sol";

/// What a thank keeps in `thanks` besides the Give's hash and the raiser's statement: the Give's
/// signer, its claim and the number of Shakes on the route; where each lies in storage; that
/// Signals reads them as Core lays them out; and that keeping them moves no money otherwise.
contract CoreThanksTest is Test {
    uint16 constant BPS = 10_000;
    uint256 constant ROOT_PK = 0xA0A0;
    uint256 constant ROUTE_KEY = 0xC0DE00; // the key Shake `i` passes the Hand to is ROUTE_KEY + i + 1
    uint256 constant REPLY_PK = 0x1AB0C5;
    uint256 constant THANKS_SLOT = 6; // `forge inspect AHandCore storageLayout`: the slot of the mapping `thanks`
    bytes32 constant REPLY = keccak256("Reply(uint256 handId,address giver,uint256 reward,bytes32 dataHash)");
    uint256 constant REWARD = 1_000_003;

    AHandCore core;
    AHandSignals signals;
    BlacklistToken usd;
    address alice; // the raiser
    address carol; // the giver
    uint256 carolKey;
    address payee; // the payee carol's Give names
    address bob; // a shaker's payee alice replied to
    uint40 expiry;
    bytes32[] names;
    bytes32[] values;

    function setUp() public {
        alice = makeAddr("alice");
        (carol, carolKey) = makeAddrAndKey("carol");
        payee = makeAddr("carol's payee");
        bob = makeAddr("bob");
        core = new AHandCore();
        usd = new BlacklistToken();
        signals = new AHandSignals(
            core,
            makeAddr("owner"),
            IERC20(address(usd)),
            ISwapRouter02(makeAddr("swap router")),
            IPoolManager(makeAddr("pool manager")),
            IAHandSignalsMeta(makeAddr("metadata contract"))
        );
        expiry = uint40(block.timestamp + 30 days);
        usd.mint(alice, type(uint128).max);
        vm.prank(alice);
        usd.approve(address(core), type(uint256).max);
        // every Hand here has one list, which names the reply key
        names = [bytes32("content"), bytes32("reply.a1"), bytes32("title")];
        values = [keccak256("the details"), bytes32(uint256(uint160(vm.addr(REPLY_PK)))), keccak256("a title")];
    }

    /* ------------------------------------------------------------------ helpers */

    function _raise(uint256 reward) internal returns (uint256) {
        vm.prank(alice);
        return core.raise(
            address(usd),
            reward,
            expiry,
            vm.addr(ROOT_PK),
            200,
            0,
            keccak256(abi.encode(keccak256("aHand.data/1"), names, values))
        );
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _keyAt(uint256 position) internal pure returns (uint256) {
        return position == 0 ? ROOT_PK : ROUTE_KEY + position;
    }

    /// The route through `claims` (each the claim a Shake passes on) with `shakePayees`, and carol's
    /// Give at its end naming `givePayee`, all signed.
    function _route(
        uint256 id,
        uint16[] memory claims,
        address[] memory shakePayees,
        address givePayee
    ) internal view returns (SignedShake[] memory shakes, SignedGive memory signedGive) {
        shakes = new SignedShake[](claims.length);
        uint16 claim = BPS;
        bytes32 routeHash;
        for (uint256 position; position < claims.length; ++position) {
            shakes[position].shake = Shake(
                vm.addr(ROUTE_KEY + position + 1), shakePayees[position], claim, claims[position], bytes32(position)
            );
            bytes32 shakeHash = shakeStructHash(core, id, shakes[position].shake);
            shakes[position].keySig = _sign(_keyAt(position), digestOf(address(core), shakeHash));
            routeHash = keccak256(abi.encode(routeHash, shakeHash));
            claim = claims[position];
        }
        Give memory give = Give(carol, givePayee, claim, routeHash, keccak256("carol's answer"));
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        signedGive = SignedGive(give, _sign(_keyAt(claims.length), digest), _sign(carolKey, digest));
    }

    function _assertNoThank(uint256 id) internal view {
        ThankView memory kept = thankOf(core, id);
        assertEq(kept.giveHash, bytes32(0));
        assertEq(kept.dataHash, bytes32(0));
        assertEq(kept.giver, address(0));
        assertEq(kept.claimBps, 0);
        assertEq(kept.shakesCount, 0);
    }

    function _slot(uint256 id, uint256 field) internal pure returns (bytes32) {
        return bytes32(uint256(keccak256(abi.encode(id, THANKS_SLOT))) + field);
    }

    /* ------------------------------------------------------------------ C1: what a thank keeps */

    /// Along three Shakes to a Give that pays another than its signer, with a statement: `thanks`
    /// keeps the Give's hash, the statement, the signer (not the payee), the claim the Give signed
    /// and three. Hands that were not thanked (open, refunded, never raised) keep zeros.
    function test_thanks_keepTheAcceptedGive() public {
        uint256 refunded = _raise(REWARD);
        uint256 id = _raise(REWARD);
        uint256 open = _raise(REWARD);
        uint16[] memory claims = new uint16[](3);
        (claims[0], claims[1], claims[2]) = (9_000, 8_999, 5_000);
        address[] memory shakePayees = new address[](3);
        (shakePayees[0], shakePayees[1], shakePayees[2]) = (bob, alice, bob);
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _route(id, claims, shakePayees, payee);

        vm.prank(alice);
        core.thank(id, shakes, signedGive, "what alice says");

        ThankView memory kept = thankOf(core, id);
        assertEq(kept.giveHash, giveStructHash(core, id, signedGive.give));
        assertEq(kept.giveHash, core.checkGive(id, shakes, signedGive));
        assertEq(kept.dataHash, "what alice says");
        assertEq(kept.giver, carol);
        assertEq(kept.claimBps, 5_000);
        assertEq(kept.shakesCount, 3);

        vm.warp(expiry);
        core.refund(refunded);
        _assertNoThank(refunded);
        _assertNoThank(open);
        _assertNoThank(id + 2);
    }

    /// `shakesCount` counts the Shake entries of the route: Shakes that keep nothing and name nobody
    /// count, and so does each Shake of a payee that stands on the route more than once.
    function test_thanks_shakesCountCountsEntriesNotPeople() public {
        uint256 id = _raise(REWARD);
        uint16[] memory claims = new uint16[](5);
        (claims[0], claims[1], claims[2], claims[3], claims[4]) = (10_000, 9_000, 9_000, 8_000, 8_000);
        address[] memory shakePayees = new address[](5);
        (shakePayees[0], shakePayees[1], shakePayees[2], shakePayees[3], shakePayees[4]) =
        (address(0), bob, address(0), bob, bob);
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _route(id, claims, shakePayees, carol);

        vm.prank(alice);
        core.thank(id, shakes, signedGive, bytes32(0));

        assertEq(thankOf(core, id).shakesCount, 5);
        assertEq(thankOf(core, id).claimBps, 8_000);
        assertEq(thankOf(core, id).dataHash, bytes32(0));
    }

    /* ------------------------------------------------------------------ C1 and C2 for any route */

    /// Any route of up to eight Shakes with random falls of the claim, any reward, any statement, the
    /// Give's payee blocked or not: `thanks` keeps the Give exactly, and every payee gets, paid and
    /// pending together, what the formula of the reward split gives it, which no new field enters.
    function testFuzz_thanks_keepTheGiveAndPayTheFormula(
        uint8 length,
        uint256 claimSeed,
        uint128 reward,
        bytes32 stated,
        bool blocked
    ) public {
        length = uint8(bound(length, 0, 8));
        uint256 id = _raise(reward);
        uint16[] memory claims = new uint16[](length);
        address[] memory shakePayees = new address[](length);
        uint16 claim = BPS;
        for (uint256 position; position < length; ++position) {
            uint256 roll = uint256(keccak256(abi.encode(claimSeed, position)));
            claims[position] = uint16(claim - roll % (uint256(claim) / 3 + 1));
            shakePayees[position] = roll >> 128 & 1 == 0 ? address(uint160(0x5A0 + position)) : bob;
            claim = claims[position];
        }
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _route(id, claims, shakePayees, payee);
        usd.setBlocked(payee, blocked);

        vm.prank(alice);
        core.thank(id, shakes, signedGive, stated);

        ThankView memory kept = thankOf(core, id);
        assertEq(kept.giveHash, giveStructHash(core, id, signedGive.give));
        assertEq(kept.dataHash, stated);
        assertEq(kept.giver, carol);
        assertEq(kept.claimBps, claim);
        assertEq(kept.shakesCount, length);

        // the formula, as it was before the thank kept anything but the Give's hash
        uint256 rest = reward;
        uint256 toBob;
        claim = BPS;
        for (uint256 position; position < length; ++position) {
            uint256 margin = Math.mulDiv(reward, claim - claims[position], BPS);
            rest -= margin;
            if (shakePayees[position] == bob) toBob += margin;
            else assertEq(usd.balanceOf(shakePayees[position]), margin);
            claim = claims[position];
        }
        assertEq(usd.balanceOf(bob), toBob);
        assertEq(usd.balanceOf(payee) + core.pending(address(usd), payee), rest);
        assertEq(core.pending(address(usd), payee), blocked ? rest : 0);
        assertEq(usd.balanceOf(address(core)), core.pending(address(usd), payee));
    }

    /// The amounts of one route worked out by hand: 1 000 003 along claims 9 000, 8 999 and 5 000
    /// gives margins of 100 000, 100 and 399 901, and the giver's payee 500 002, as before the change.
    function test_thank_paysWhatItPaidBeforeTheChange() public {
        uint256 id = _raise(REWARD);
        uint16[] memory claims = new uint16[](3);
        (claims[0], claims[1], claims[2]) = (9_000, 8_999, 5_000);
        address[] memory shakePayees = new address[](3);
        (shakePayees[0], shakePayees[1], shakePayees[2]) = (address(0x5A0), address(0x5A1), address(0x5A2));
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _route(id, claims, shakePayees, payee);

        vm.prank(alice);
        core.thank(id, shakes, signedGive, bytes32(0));

        assertEq(usd.balanceOf(address(0x5A0)), 100_000);
        assertEq(usd.balanceOf(address(0x5A1)), 100);
        assertEq(usd.balanceOf(address(0x5A2)), 399_901);
        assertEq(usd.balanceOf(payee), 500_002);
        assertEq(usd.balanceOf(address(core)), 0);
    }

    /* ------------------------------------------------------------------ C4: the layout */

    /// A Thank takes three slots from keccak256(handId, 6): the Give's hash, the statement, and the
    /// giver in the low 20 bytes with the claim in the next 2 and the Shake count in the next 4,
    /// nothing above. The slot after it stays empty.
    function test_thanks_layOutInThreeSlots() public {
        uint256 id = _raise(REWARD);
        uint16[] memory claims = new uint16[](2);
        (claims[0], claims[1]) = (9_000, 0x1234);
        address[] memory shakePayees = new address[](2);
        (shakePayees[0], shakePayees[1]) = (bob, bob);
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _route(id, claims, shakePayees, payee);
        vm.prank(alice);
        core.thank(id, shakes, signedGive, "said");

        assertEq(vm.load(address(core), _slot(id, 0)), giveStructHash(core, id, signedGive.give));
        assertEq(vm.load(address(core), _slot(id, 1)), bytes32("said"));
        uint256 packed = uint256(vm.load(address(core), _slot(id, 2)));
        assertEq(address(uint160(packed)), carol);
        assertEq(uint16(packed >> 160), 0x1234);
        assertEq(uint32(packed >> 176), 2);
        assertEq(packed >> 208, 0);
        assertEq(vm.load(address(core), _slot(id, 3)), bytes32(0));
    }

    /// Whatever the three slots hold, the getter returns them field by field, and bits above the
    /// Shake count, which Core never writes, do not leak into any field.
    function testFuzz_thanks_getterDecodesTheSlots(
        bytes32 giveHash,
        bytes32 dataHash,
        address giver,
        uint16 claimBps,
        uint32 shakesCount,
        uint48 above
    ) public {
        uint256 id = 7;
        vm.store(address(core), _slot(id, 0), giveHash);
        vm.store(address(core), _slot(id, 1), dataHash);
        vm.store(
            address(core),
            _slot(id, 2),
            bytes32(
                uint256(uint160(giver)) | uint256(claimBps) << 160 | uint256(shakesCount) << 176 | uint256(above) << 208
            )
        );
        ThankView memory read = thankOf(core, id);
        assertEq(read.giveHash, giveHash);
        assertEq(read.dataHash, dataHash);
        assertEq(read.giver, giver);
        assertEq(read.claimBps, claimBps);
        assertEq(read.shakesCount, shakesCount);
    }

    /* ------------------------------------------------------------------ C4: as Signals reads it */

    function _replyFor(uint256 id, address giver) internal view returns (bytes memory sig) {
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
        bytes32 dataHash = keccak256(abi.encode(keccak256("aHand.data/1"), names, values));
        bytes32 structHash = keccak256(abi.encode(REPLY, id, giver, REWARD, dataHash));
        sig = _sign(REPLY_PK, keccak256(abi.encodePacked("\x19\x01", domain, structHash)));
    }

    /// What `checkReply` says of a Reply to `giver` on Hand `id`: zero if it would pass, else the
    /// refusal. `CannotDownRaiser` is said to the signer of the thanked Give.
    function _refusal(uint256 id, address giver) internal view returns (bytes4) {
        return signals.checkReply(id, giver, REWARD, _replyFor(id, giver), names, values);
    }

    /// After a real thank along a route, Signals reads the giver Core kept: carol, the Give's
    /// signer, cannot down the raiser with a Reply; the payee her Give named and a shaker can.
    function test_signals_readsTheGiverAThankKept() public {
        uint256 id = _raise(REWARD);
        uint16[] memory claims = new uint16[](2);
        (claims[0], claims[1]) = (9_000, 7_000);
        address[] memory shakePayees = new address[](2);
        (shakePayees[0], shakePayees[1]) = (bob, bob);
        (SignedShake[] memory shakes, SignedGive memory signedGive) = _route(id, claims, shakePayees, payee);

        assertEq(_refusal(id, carol), bytes4(0)); // before the thank carol's Reply passes like any
        vm.prank(alice);
        core.thank(id, shakes, signedGive, bytes32(0));

        assertEq(_refusal(id, carol), AHandSignals.CannotDownRaiser.selector);
        assertEq(_refusal(id, payee), bytes4(0));
        assertEq(_refusal(id, bob), bytes4(0));
    }

    /// Whatever giver, claim and count the packed slot holds, Signals takes the giver from its low
    /// 20 bytes and nothing else: that address's Reply is refused, and another's passes.
    function testFuzz_signals_takesTheGiverFromTheLowTwentyBytes(
        address giver,
        uint16 claimBps,
        uint32 shakesCount,
        address other
    ) public {
        vm.assume(giver != alice && other != alice && other != giver && other != address(0));
        uint256 id = _raise(REWARD);
        vm.store(
            address(core),
            _slot(id, 2),
            bytes32(uint256(uint160(giver)) | uint256(claimBps) << 160 | uint256(shakesCount) << 176)
        );
        assertEq(_refusal(id, giver), AHandSignals.CannotDownRaiser.selector);
        assertEq(_refusal(id, other), bytes4(0));
    }
}

/// The Core on Base Sepolia runs this tree's code: deployed here as it was there, on chain 84532
/// through the deterministic deployer with the recorded salt, it lands at the recorded address and
/// its runtime, immutables and all, hashes to the recorded `runtimeHash`, which is what
/// `cast code` of that address on Base Sepolia hashes to.
contract CoreDeployedRuntimeTest is Test {
    function test_deployment_baseSepoliaRuntimeIsThisTreesRuntime() public {
        string memory record = vm.readFile("deployments/84532.json");
        bytes32 salt = vm.parseJsonBytes32(record, ".salt");
        address factory = vm.parseJsonAddress(record, ".factory");
        address recorded = vm.parseJsonAddress(record, ".core");
        vm.chainId(84532);
        assertGt(factory.code.length, 0, "the deterministic deployer is there");

        (bool ok, bytes memory ret) = factory.call(abi.encodePacked(salt, type(AHandCore).creationCode));
        assertTrue(ok);
        assertEq(address(bytes20(ret)), recorded);
        assertEq(keccak256(recorded.code), vm.parseJsonBytes32(record, ".runtimeHash"));
    }
}
