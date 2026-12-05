// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test, Vm, stdError} from "forge-std/Test.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandTip} from "../src/AHandTip.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {BlacklistToken} from "./mocks/BlacklistToken.sol";
import {shakeStructHash, giveStructHash, digestOf, thankOf} from "./Helpers.sol";

/// An ERC-1271 giver that answers honestly in one block, the one a wallet simulates in, and in any
/// other block spends all the gas it is given.
contract BurnGiver {
    address public immutable owner;
    uint256 public immutable honestBlock;

    constructor(address owner_, uint256 honestBlock_) {
        owner = owner_;
        honestBlock = honestBlock_;
    }

    function isValidSignature(bytes32 digest, bytes calldata signature) external view returns (bytes4) {
        if (block.number != honestBlock) {
            assembly ("memory-safe") {
                for {} 1 {} {}
            }
        }
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecoverCalldata(digest, signature);
        return err == ECDSA.RecoverError.NoError && recovered == owner ? this.isValidSignature.selector : bytes4(0);
    }
}

/// USDC's blocklist as FiatTokenV2_2 has it: `transferFrom` refuses a blocked caller (the spender),
/// a blocked `from` and a blocked `to`.
contract SpenderBlockToken is MockUSD {
    mapping(address => bool) public blocked;

    function setBlocked(address account, bool isBlocked) external {
        blocked[account] = isBlocked;
    }

    function transferFrom(address from, address to, uint256 amount) public override returns (bool) {
        require(!blocked[msg.sender] && !blocked[from] && !blocked[to], "BLACKLISTED");
        return super.transferFrom(from, to, amount);
    }
}

/// A token whose balances come from shares: the receiver is credited one unit less than was sent.
contract ShortToken is MockUSD {
    function _move(address from, address to, uint256 amount) internal override {
        super._move(from, to, amount);
        if (amount != 0) {
            balanceOf[to] -= 1;
            totalSupply -= 1;
        }
    }
}

/// A token that reports the largest balance for one address.
contract HugeBalanceToken {
    mapping(address => uint256) internal balances;
    mapping(address => mapping(address => uint256)) public allowance;
    address public immutable huge;

    constructor(address huge_) {
        huge = huge_;
    }

    function mint(address to, uint256 amount) external {
        balances[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function balanceOf(address account) external view returns (uint256) {
        return account == huge ? type(uint256).max : balances[account];
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        allowance[from][msg.sender] -= amount;
        balances[from] -= amount;
        if (to != huge) balances[to] += amount;
        return true;
    }
}

/// A tipper that measures the gas of its own calls.
contract GasProbe {
    function run(address target, bytes calldata data, uint256 gas) external returns (bool ok, uint256 used) {
        uint256 before = gasleft();
        (ok,) = target.call{gas: gas}(data);
        used = before - gasleft();
    }
}

/// A contract anyone may drive: it makes whatever call it is asked to make.
contract OpenExecutor {
    function exec(address target, bytes calldata data) external returns (bytes memory) {
        (bool ok, bytes memory ret) = target.call(data);
        require(ok, "exec failed");
        return ret;
    }
}

/// The findings of two outside reviews about AHandTip, each tried against the code. A test that
/// ends `_pinned` passes and fixes a behaviour that is real and chosen; any other test passes when
/// the claimed harm does not happen and fails while it does.
contract TipOdaTest is Test {
    uint256 constant REWARD = 100e6;
    bytes32 constant ASK = keccak256("what the raiser asks for");
    uint16 constant GAS_K = 200;
    uint16 constant MIN_CLAIM = 5_000;
    uint256 constant ROOT_PK = 0xA0A0;
    uint256 constant NEXT_PK = 0xB0B0;
    uint256 constant LAST_PK = 0xC0C0;
    uint256 constant MALLORY_ROOT_PK = 0xE0E0;

    /// The gas and bytes one transaction may carry (EIP-7825 and the nodes' size limit), and the
    /// bytes of a signed transaction around its calldata, as the SDK counts them.
    uint256 constant TX_GAS_LIMIT = 16_777_216;
    uint256 constant TX_BYTES_LIMIT = 131_072;
    uint256 constant TX_ENVELOPE_BYTES = 256;
    uint256 constant LONGEST_ROUTE = 369; // the SDK's LONGEST_ROUTE: no longer route fits by size

    AHandCore core;
    AHandTip tip;
    MockUSD usd;
    address alice; // the raiser
    address dave; // a tipper
    address mallory;
    uint256 malloryKey;
    address carol; // the giver
    uint256 carolKey;
    address payee; // carol's payee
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

    function _raiseIn(address token, uint256 reward, uint16 minClaim) internal returns (uint256) {
        vm.prank(alice);
        return core.raise(token, reward, expiry, vm.addr(ROOT_PK), GAS_K, minClaim, ASK);
    }

    function _raise() internal returns (uint256) {
        return _raiseIn(address(usd), REWARD, MIN_CLAIM);
    }

    /// Two Shakes: 10 % for the first shaker, 5 % for the second, 85 % left at LAST_PK.
    function _route(uint256 id) internal view returns (SignedShake[] memory shakes) {
        shakes = new SignedShake[](2);
        shakes[0].shake = Shake(vm.addr(NEXT_PK), firstShaker, 10_000, 9_000, bytes32(0));
        shakes[0].keySig = _signShake(ROOT_PK, id, shakes[0].shake);
        shakes[1].shake = Shake(vm.addr(LAST_PK), secondShaker, 9_000, 8_500, bytes32(0));
        shakes[1].keySig = _signShake(NEXT_PK, id, shakes[1].shake);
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

    function _carolsGive(uint256 id, SignedShake[] memory shakes) internal view returns (SignedGive memory) {
        return _give(id, shakes, LAST_PK, carol, carolKey, payee);
    }

    /// A route of `length` Shakes from the root key, each keeping 1 bps for a fresh payee of its own.
    function _longRoute(uint256 id, uint256 length) internal view returns (SignedShake[] memory shakes, uint256 key) {
        shakes = new SignedShake[](length);
        key = ROOT_PK;
        uint16 claim = 10_000;
        for (uint256 position; position < length; ++position) {
            Shake memory shake =
                Shake(vm.addr(key + 1), address(uint160(0x5000 + position)), claim, claim - 1, keccak256("why"));
            shakes[position] = SignedShake(shake, _signShake(key, id, shake));
            key += 1;
            claim -= 1;
        }
    }

    /// What a transaction pays for its calldata before it runs, at the ordinary price.
    function _intrinsic(bytes memory data) internal pure returns (uint256 gas) {
        gas = 21_000;
        for (uint256 i; i < data.length; ++i) {
            gas += data[i] == 0 ? 4 : 16;
        }
    }

    function _topic(address account) internal pure returns (bytes32) {
        return bytes32(uint256(uint160(account)));
    }

    // ============================================================ job 1281 (Tip)

    /// L1: the constructor takes any address as Core. A Tip over a contract that is not Core, or
    /// over no code at all, deploys and names it as its `core`.
    /// Pinned: Tip has no way to know which Core is the right one; its address is what binds it.
    function test_oda1281_L1_constructorTakesAnyCore_pinned() public {
        AHandTip overNothing = new AHandTip(AHandCore(address(0xdead)));
        assertEq(address(overNothing.core()), address(0xdead));
        AHandTip overUsd = new AHandTip(AHandCore(address(usd)));
        assertEq(address(overUsd.core()), address(usd));
    }

    /// L1: the Tip that the Base Sepolia record names is the earlier Core's: the CREATE2 address of the AHandTip
    /// built with the earlier Core's source (its recorded commit, 7d04a735) over the Core the same record names,
    /// through the deployer and salt that script/Deploy.s.sol uses on the local chain. This tree's
    /// AHandTip is another build since the audit's fixes, so over the same Core it would sit
    /// elsewhere: the recorded Tip is rebuilt from that commit, as the earlier Core is (test/Deploy.t.sol). Off
    /// the local chain script/Deploy.s.sol deploys no Tip, so no other record names one.
    function test_oda1281_L1_recordedTipIsR108sOverTheRecordedCore() public view {
        string memory json = vm.readFile("deployments/84532.json");
        address recordedCore = vm.parseJsonAddress(json, ".core");
        address recordedTip = vm.parseJsonAddress(json, ".tip");
        address factory = vm.parseJsonAddress(json, ".factory");
        assertEq(recordedCore, 0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251, "the earlier Core");
        assertEq(recordedTip, 0x572fe84Bcddf0aC2c06d90899eA48f0298b050B5, "the earlier Core's Tip");
        bytes32 initcodeHash = keccak256(abi.encodePacked(type(AHandTip).creationCode, abi.encode(recordedCore)));
        assertTrue(
            vm.computeCreate2Address(keccak256("aHand/AHandTip"), initcodeHash, factory) != recordedTip,
            "this tree's Tip is another build"
        );
    }

    /// L2: one shaker payee that a USDC-like token blocks refuses every tip of a route through
    /// it, while the raiser's thank of the same route pays everyone else and keeps that share
    /// pending for the blocked payee, who can send it elsewhere.
    /// Pinned: said in Tip's NatSpec; the tipper keeps all of it and may pay the giver directly.
    function test_oda1281_L2_aBlockedShakerPayeeStopsEveryTipButNotTheThank_pinned() public {
        BlacklistToken token = new BlacklistToken();
        _fund(token);
        uint256 id = _raiseIn(address(token), REWARD, MIN_CLAIM);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _carolsGive(id, shakes);
        token.setBlocked(secondShaker, true);

        vm.expectRevert(bytes("BLACKLISTED"));
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 30e6);
        assertEq(token.balanceOf(payee), 0);
        assertEq(token.balanceOf(firstShaker), 0);

        vm.prank(alice);
        core.thank(id, shakes, signedGive, bytes32(0));
        assertEq(token.balanceOf(firstShaker), 10e6);
        assertEq(token.balanceOf(payee), 85e6);
        assertEq(core.pending(address(token), secondShaker), 5e6);

        address elsewhere = makeAddr("second shaker's other address");
        vm.prank(secondShaker);
        core.withdraw(address(token), secondShaker, elsewhere, 5e6);
        assertEq(token.balanceOf(elsewhere), 5e6);

        // After the thank, the route still cannot be tipped.
        vm.expectRevert(bytes("BLACKLISTED"));
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 30e6);
    }

    /// L3: Tip bounds neither the route nor the gas, and a paid Shake costs a tip more gas than a
    /// thank (four balance reads and a transferFrom against two reads and a transfer). The test
    /// finds the longest route, of fresh payees, that a thank fits in one transaction (16 777 216
    /// gas, EIP-7825, less the calldata), within the 369 Shakes its size allows, and tips that
    /// same route and Give within the same gas. Fails while a route that can be thanked can be
    /// too heavy to tip: with this token a thank fits 364 Shakes and a tip a few fewer; measured
    /// the same way on a fork of Base Sepolia with its USDC, a thank fits 338 and a tip 324.
    function test_oda1281_L3_aRouteThatCanBeThankedFitsATip() public {
        uint256 id = _raiseIn(address(usd), REWARD, 0);
        (SignedShake[] memory route,) = _longRoute(id, LONGEST_ROUTE);

        uint256 low = 300; // a thank fits
        uint256 high = LONGEST_ROUTE + 1; // a thank does not fit
        (bool fits,) = _fitsAThank(id, route, low);
        assertTrue(fits);
        while (high - low > 1) {
            uint256 middle = (low + high) / 2;
            (fits,) = _fitsAThank(id, route, middle);
            if (fits) low = middle;
            else high = middle;
        }
        emit log_named_uint("the longest route a thank fits", low);

        (, bytes memory tipData) = _fitsAThank(id, route, low);
        assertLe(tipData.length + TX_ENVELOPE_BYTES, TX_BYTES_LIMIT);
        vm.prank(dave);
        (bool tipped,) = address(tip).call{gas: TX_GAS_LIMIT - _intrinsic(tipData)}(tipData);
        assertTrue(tipped, "a route that can be thanked cannot be tipped");
    }

    /// Whether the raiser's thank of the first `length` Shakes of `route`, ended by carol's Give,
    /// fits one transaction; the state is put back after. Also the calldata of a tip of the same.
    function _fitsAThank(
        uint256 id,
        SignedShake[] memory route,
        uint256 length
    ) internal returns (bool fits, bytes memory tipData) {
        SignedShake[] memory shakes = new SignedShake[](length);
        for (uint256 position; position < length; ++position) {
            shakes[position] = route[position];
        }
        (, uint16 claimBps, bytes32 routeHash) = core.checkRoute(id, shakes);
        Give memory give = Give(carol, payee, claimBps, routeHash, keccak256("answer"));
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        SignedGive memory signedGive = SignedGive(give, _sign(ROOT_PK + length, digest), _sign(carolKey, digest));

        bytes memory thankData = abi.encodeCall(AHandCore.thank, (id, shakes, signedGive, bytes32(0)));
        tipData = abi.encodeCall(AHandTip.tip, (id, shakes, signedGive, 10e6));
        uint256 snapshot = vm.snapshotState();
        vm.prank(alice);
        (fits,) = address(core).call{gas: TX_GAS_LIMIT - _intrinsic(thankData)}(thankData);
        vm.revertToState(snapshot);
    }

    /// L4: a giver that is a contract is asked on every tip with all the gas left. Thanked and
    /// tipped in the block a wallet simulates in, it can spend everything in the next: the tip is
    /// refused after burning nearly all of the tipper's gas limit; no money moves.
    /// Pinned: Tip asks again by design (NatSpec of `tip`); the tipper loses the fee of the gas
    /// limit it set, which a wallet sets from the simulation, near what the tip would have cost.
    function test_oda1281_L4_aContractGiverBurnsTheTippersGas_pinned() public {
        uint256 id = _raise();
        BurnGiver giver = new BurnGiver(carol, block.number);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _give(id, shakes, LAST_PK, address(giver), carolKey, payee);
        vm.prank(alice);
        core.thank(id, shakes, signedGive, bytes32(0));
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 10e6);
        uint256 daveBefore = usd.balanceOf(dave);

        vm.roll(block.number + 1);
        GasProbe tipper = new GasProbe();
        usd.mint(address(tipper), 10e6);
        tipper.run(address(usd), abi.encodeCall(usd.approve, (address(tip), 10e6)), 100_000);
        uint256 limit = 1_000_000;
        (bool ok, uint256 used) =
            tipper.run(address(tip), abi.encodeCall(AHandTip.tip, (id, shakes, signedGive, 10e6)), limit);
        emit log_named_uint("gas used of a 1 000 000 limit", used);

        assertFalse(ok);
        assertGt(used, limit * 95 / 100);
        assertEq(usd.balanceOf(address(tipper)), 10e6);
        assertEq(usd.balanceOf(dave), daveBefore);
    }

    /// I1: a key on a thanked route signs a branch of its own after the thank and the Hand's
    /// expiry; it is tipped like the thanked one. What a reader needs to tell them apart is
    /// in the record: `tip` returns, and `GiverTipped` logs, the Give's hash, which differs from
    /// `thanks(handId).giveHash`.
    /// Pinned: Tip pays any route Core accepts, at any time (NatSpec of the contract).
    function test_oda1281_I1_anyAcceptedBranchIsTippedForeverAndTheHashTellsWhichWasThanked_pinned() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory thankedGive = _carolsGive(id, shakes);
        vm.prank(alice);
        core.thank(id, shakes, thankedGive, bytes32(0));
        bytes32 thankedHash = thankOf(core, id).giveHash;

        vm.warp(expiry + 365 days);
        SignedShake[] memory branch = new SignedShake[](3);
        branch[0] = shakes[0];
        branch[1] = shakes[1];
        address bystander = makeAddr("bystander");
        branch[2].shake = Shake(mallory, bystander, 8_500, 5_000, bytes32(0));
        branch[2].keySig = _signShake(LAST_PK, id, branch[2].shake);
        SignedGive memory signedGive = _give(id, branch, malloryKey, mallory, malloryKey, makeAddr("mallory's wallet"));

        vm.recordLogs();
        vm.prank(dave);
        bytes32 giveHash = tip.tip(id, branch, signedGive, 10e6);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(usd.balanceOf(bystander), 3.5e6);
        assertTrue(giveHash != thankedHash);
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(tip) || logs[i].topics[0] != AHandTip.GiverTipped.selector) continue;
            (,, bytes32 logged) = abi.decode(logs[i].data, (address, uint256, bytes32));
            assertEq(logged, giveHash);
        }
    }

    /// I2: Tip moves only the caller's money. A tipper who let Tip move exactly the amount keeps
    /// an allowance for the share that was not moved (its own); and a contract that anyone may
    /// drive, holding an allowance to Tip, has its money tipped to whoever drives it.
    /// Pinned: the allowance left is spendable only by that tipper through Tip; an open executor
    /// is unsafe with any contract that pulls from its caller.
    function test_oda1281_I2_allowanceLeftAndAnOpenExecutor_pinned() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = new SignedShake[](2);
        shakes[0].shake = Shake(vm.addr(NEXT_PK), dave, 10_000, 9_000, bytes32(0));
        shakes[0].keySig = _signShake(ROOT_PK, id, shakes[0].shake);
        shakes[1].shake = Shake(vm.addr(LAST_PK), secondShaker, 9_000, 8_500, bytes32(0));
        shakes[1].keySig = _signShake(NEXT_PK, id, shakes[1].shake);
        SignedGive memory signedGive = _carolsGive(id, shakes);
        vm.prank(dave);
        usd.approve(address(tip), 30e6);
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 30e6);
        assertEq(usd.allowance(dave, address(tip)), 3e6); // dave's own 10 %, not moved

        OpenExecutor executor = new OpenExecutor();
        usd.mint(address(executor), 50e6);
        executor.exec(address(usd), abi.encodeCall(usd.approve, (address(tip), type(uint256).max)));
        vm.prank(makeAddr("mallory's second address"));
        uint256 own = core.raise(address(usd), 0, expiry, vm.addr(MALLORY_ROOT_PK), GAS_K, 0, bytes32(0));
        SignedShake[] memory none = new SignedShake[](0);
        SignedGive memory toMallory = _give(own, none, MALLORY_ROOT_PK, mallory, malloryKey, mallory);
        vm.prank(mallory);
        executor.exec(address(tip), abi.encodeCall(AHandTip.tip, (own, none, toMallory, 50e6)));
        assertEq(usd.balanceOf(mallory), 50e6);
        assertEq(usd.balanceOf(address(executor)), 0);
    }

    /// I3: a tip of 99 units over a 1 % margin gives the shaker nothing and the giver all 99, as
    /// a thank of a 99-unit reward does.
    /// Pinned: the same rounding as `thank`, said in the NatSpec of `tip`.
    function test_oda1281_I3_smallTipsRoundShakerSharesToZero_pinned() public {
        uint256 id = _raiseIn(address(usd), 99, MIN_CLAIM);
        SignedShake[] memory shakes = new SignedShake[](1);
        shakes[0].shake = Shake(vm.addr(LAST_PK), firstShaker, 10_000, 9_900, bytes32(0));
        shakes[0].keySig = _signShake(ROOT_PK, id, shakes[0].shake);
        SignedGive memory signedGive = _carolsGive(id, shakes);

        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 99);
        assertEq(usd.balanceOf(firstShaker), 0);
        assertEq(usd.balanceOf(payee), 99);

        vm.prank(alice);
        core.thank(id, shakes, signedGive, bytes32(0));
        assertEq(usd.balanceOf(firstShaker), 0);
        assertEq(usd.balanceOf(payee), 198);
    }

    /// I4: anyone can raise a Hand with no reward in a token of their own making, which Core never
    /// calls, and have the deployed Tip log `Tipped` for any amount of it.
    /// Pinned: Tip's events say which token moved; what it is worth is the reader's question.
    function test_oda1281_I4_aTokenOfOnesOwnIsLoggedAsTipped_pinned() public {
        vm.startPrank(mallory);
        MockUSD own = new MockUSD();
        own.mint(mallory, 1e30);
        own.approve(address(tip), 1e30);
        vm.stopPrank();
        vm.prank(makeAddr("mallory's second address"));
        uint256 id = core.raise(address(own), 0, expiry, vm.addr(MALLORY_ROOT_PK), GAS_K, 0, bytes32(0));
        SignedShake[] memory none = new SignedShake[](0);
        SignedGive memory signedGive = _give(id, none, MALLORY_ROOT_PK, mallory, malloryKey, makeAddr("wallet"));

        vm.recordLogs();
        vm.prank(mallory);
        tip.tip(id, none, signedGive, 1e30);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool found;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(tip) || logs[i].topics[0] != AHandTip.Tipped.selector) continue;
            assertEq(logs[i].topics[3], _topic(address(own)));
            found = true;
        }
        assertTrue(found);
    }

    /// I5: a token that credits one unit less is refused with `InexactTransfer`; a token that
    /// reports the largest balance for the payee is refused with an arithmetic panic. Either way
    /// the tip is refused whole and the tipper keeps everything.
    /// Pinned: exact transfers are the design; the panic only changes which error is given.
    function test_oda1281_I5_inexactTokensAndHugeBalancesAreRefused_pinned() public {
        ShortToken short = new ShortToken();
        _fund(short);
        uint256 id = _raiseIn(address(short), 0, MIN_CLAIM);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _carolsGive(id, shakes);
        vm.expectRevert(AHandTip.InexactTransfer.selector);
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 30e6);

        HugeBalanceToken huge = new HugeBalanceToken(payee);
        huge.mint(dave, 100e6);
        vm.prank(dave);
        huge.approve(address(tip), type(uint256).max);
        uint256 hugeId = _raiseIn(address(huge), 0, MIN_CLAIM);
        SignedShake[] memory hugeShakes = _route(hugeId);
        SignedGive memory hugeGive = _carolsGive(hugeId, hugeShakes);
        vm.expectRevert(stdError.arithmeticError);
        vm.prank(dave);
        tip.tip(hugeId, hugeShakes, hugeGive, 30e6);
        assertEq(huge.balanceOf(dave), 100e6);
    }

    /// I6: tokens sent to Tip stay there for good, and Tip takes no ETH; a tip never reads or
    /// moves Tip's own balance.
    /// Pinned: Tip has no owner and no way out, by design (NatSpec of the contract).
    function test_oda1281_I6_tokensSentToTipAreStranded_pinned() public {
        vm.prank(dave);
        usd.transfer(address(tip), 5e6);
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _carolsGive(id, shakes);
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 10e6);
        assertEq(usd.balanceOf(address(tip)), 5e6);

        vm.deal(dave, 1 ether);
        vm.prank(dave);
        (bool ok,) = address(tip).call{value: 1}("");
        assertFalse(ok);
    }

    /// AuditAgent scan 1, E-01: a Give that names Tip as its payee is thanked, and Core pays the
    /// giver's share to Tip, where it stays as I6 says; nothing waits in Core for it. A tip on
    /// the same route moves nothing to Tip: that share stays with the tipper.
    /// Pinned: Core takes any payee but zero; the app and the SDK are where such a payee is
    /// refused.
    function test_auditagent1_E01_tipAsGivePayeeKeepsTheShare_pinned() public {
        uint256 id = _raise();
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _give(id, shakes, LAST_PK, carol, carolKey, address(tip));

        vm.prank(alice);
        core.thank(id, shakes, signedGive, bytes32(0));
        assertEq(usd.balanceOf(address(tip)), 85e6);
        assertEq(core.pending(address(usd), address(tip)), 0);

        uint256 daveBefore = usd.balanceOf(dave);
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 10e6);
        assertEq(usd.balanceOf(address(tip)), 85e6);
        assertEq(daveBefore - usd.balanceOf(dave), 1.5e6);
    }

    /// I7: Tip's code uses TLOAD and TSTORE (EIP-1153) for its lock.
    /// Pinned: Base and Ethereum run them; a new chain must too.
    function test_oda1281_I7_theCodeUsesTransientStorage_pinned() public view {
        bytes memory code = address(tip).code;
        bool tload;
        bool tstore;
        for (uint256 i; i < code.length; ++i) {
            uint8 op = uint8(code[i]);
            if (op == 0x5c) tload = true;
            if (op == 0x5d) tstore = true;
            if (op >= 0x60 && op <= 0x7f) i += op - 0x5f; // skip PUSH data
            if (op == 0xfe) break; // the metadata follows the code
        }
        assertTrue(tload && tstore);
    }

    /// I8: a token that refuses a blocked spender, as USDC does, stops every tip in it once Tip
    /// itself is blocked, for every tipper; a blocked tipper stops only its own tips.
    /// Pinned: Tip holds nothing, so only liveness is lost; a new Tip would need new approvals.
    function test_oda1281_I8_aBlockedTipOrTipperStopsTips_pinned() public {
        SpenderBlockToken token = new SpenderBlockToken();
        _fund(token);
        token.mint(mallory, 100e6);
        vm.prank(mallory);
        token.approve(address(tip), type(uint256).max);
        uint256 id = _raiseIn(address(token), REWARD, MIN_CLAIM);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _carolsGive(id, shakes);

        token.setBlocked(dave, true);
        vm.expectRevert(bytes("BLACKLISTED"));
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 10e6);
        vm.prank(mallory);
        tip.tip(id, shakes, signedGive, 10e6);
        token.setBlocked(dave, false);

        token.setBlocked(address(tip), true);
        vm.expectRevert(bytes("BLACKLISTED"));
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 10e6);
        vm.expectRevert(bytes("BLACKLISTED"));
        vm.prank(mallory);
        tip.tip(id, shakes, signedGive, 10e6);

        vm.prank(alice);
        core.thank(id, shakes, signedGive, bytes32(0)); // Core pays with `transfer`, not through Tip
        assertEq(token.balanceOf(payee), 85e6 + 8.5e6);
    }

    // ============================================================ job 1278 (seams), Tip's part

    /// L8, Tip's part: after the thank, Tip still asks a contract giver, with all the gas left,
    /// instead of reading the thanked hash as Signals does.
    /// Pinned: `tip` says so in its NatSpec; the gas burn is test_oda1281_L4_….
    function test_oda1278_L8_tipAsksAThankedContractGiverAgain_pinned() public {
        uint256 id = _raise();
        BurnGiver giver = new BurnGiver(carol, block.number);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _give(id, shakes, LAST_PK, address(giver), carolKey, payee);
        vm.prank(alice);
        core.thank(id, shakes, signedGive, bytes32(0));

        vm.expectCall(address(giver), abi.encodeWithSelector(BurnGiver.isValidSignature.selector));
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 10e6);
    }

    /// I7: the same Give's payee, blocked by the token: the thank pays the shakers and keeps the
    /// giver's amount pending; every tip of that Give is refused whole.
    /// Pinned: as test_oda1281_L2_…, for the giver's side.
    function test_oda1278_I7_coreParksABlockedGiverPayeeTipRefusesTheTip_pinned() public {
        BlacklistToken token = new BlacklistToken();
        _fund(token);
        uint256 id = _raiseIn(address(token), REWARD, MIN_CLAIM);
        SignedShake[] memory shakes = _route(id);
        SignedGive memory signedGive = _carolsGive(id, shakes);
        token.setBlocked(payee, true);

        vm.expectRevert(bytes("BLACKLISTED"));
        vm.prank(dave);
        tip.tip(id, shakes, signedGive, 30e6);

        vm.prank(alice);
        core.thank(id, shakes, signedGive, bytes32(0));
        assertEq(token.balanceOf(firstShaker), 10e6);
        assertEq(token.balanceOf(secondShaker), 5e6);
        assertEq(core.pending(address(token), payee), 85e6);
    }
}
