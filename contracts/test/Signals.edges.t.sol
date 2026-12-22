// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AHandCore, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {BalanceDelta, toBalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {MockDollar18} from "./mocks/MockDollar18.sol";
import {giveStructHash, authorStructHash, digestOf} from "./Helpers.sol";

/// The one rule of Uniswap v4's PoolManager that `unlockCallback` leans on, with a swap of one for
/// one: an unlock calls back the one that opened it and nobody else.
contract OpenerManager {
    function unlock(bytes calldata data) external returns (bytes memory) {
        return IUnlockCallback(msg.sender).unlockCallback(data);
    }

    function swap(
        PoolKey calldata,
        IPoolManager.SwapParams calldata params,
        bytes calldata
    ) external pure returns (BalanceDelta) {
        int128 paid = int128(params.amountSpecified);
        return params.zeroForOne ? toBalanceDelta(paid, -paid) : toBalanceDelta(-paid, paid);
    }

    function sync(Currency) external {}

    function settle() external payable returns (uint256) {
        return 0;
    }

    function take(Currency currency, address to, uint256 amount) external {
        IERC20(Currency.unwrap(currency)).transfer(to, amount);
    }
}

/// Opens an unlock of its own and, called back, passes the call on to Signals.
contract OwnOpener is IUnlockCallback {
    bytes public refusal;

    function go(OpenerManager manager, AHandSignals signals, bytes calldata data) external {
        manager.unlock(abi.encode(signals, data));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (AHandSignals signals, bytes memory payload) = abi.decode(data, (AHandSignals, bytes));
        try signals.unlockCallback(payload) {}
        catch (bytes memory reason) {
            refusal = reason;
        }
        return "";
    }
}

/// Rules of Signals that the other suites leave at one edge only: a spend out of counted that
/// leaves a part of a whole token, a Hand with a floor for the giver's claim, and the fields of a
/// Down's event in a measure of eighteen decimals. Last, who may call
/// `unlockCallback`. No fork here and no real swap; the swapped Down is in
/// `Signals.swap.count.t.sol`.
contract SignalsEdgesTest is Test {
    uint256 constant ROOT_PK = 0xA0A0;
    uint256 constant REPLY_PK = 0x1AB0C5;
    uint256 constant GIVER_PK = 0xCA401;
    bytes32 constant REPLY = keccak256("Reply(uint256 handId,address giver,uint256 reward,bytes32 dataHash)");

    event Down(
        uint256 indexed handId,
        address indexed from,
        address indexed to,
        AHandSignals.Role role,
        uint256 amount,
        uint256 weight,
        uint256 base,
        bool byCounted,
        uint256 doneeId,
        bytes32 textHash
    );

    AHandCore core;
    AHandSignals signals;
    MockUSD usd;
    address owner = makeAddr("owner");
    address donee = makeAddr("donee");
    address raiser = makeAddr("raiser");
    address giver;
    uint256 up;
    uint256 down;

    function setUp() public {
        core = new AHandCore();
        usd = new MockUSD();
        signals = new AHandSignals(
            core,
            owner,
            IERC20(address(usd)),
            ISwapRouter02(makeAddr("router")),
            IPoolManager(makeAddr("manager")),
            IAHandSignalsMeta(makeAddr("meta"))
        );
        vm.prank(owner);
        signals.addDonee(donee);
        up = signals.SIGNAL_UP();
        down = signals.SIGNAL_DOWN();
        giver = vm.addr(GIVER_PK);
        usd.mint(raiser, 1e24);
        vm.startPrank(raiser);
        usd.approve(address(core), type(uint256).max);
        usd.approve(address(signals), type(uint256).max);
        vm.stopPrank();
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _signalsDigest(bytes32 structHash) internal view returns (bytes32) {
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
        return keccak256(abi.encodePacked("\x19\x01", domain, structHash));
    }

    function _thankedHand(
        address token,
        uint256 reward,
        uint16 payoutGasK,
        uint16 minClaimBps,
        bytes32 dataHash,
        uint256 giverKey
    ) internal returns (uint256 id, Give memory give) {
        vm.prank(raiser);
        id = core.raise(
            token, reward, uint40(block.timestamp + 30 days), vm.addr(ROOT_PK), payoutGasK, minClaimBps, dataHash
        );
        address signer = vm.addr(giverKey);
        give = Give(signer, signer, 10_000, bytes32(0), "an answer");
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, give));
        vm.prank(raiser);
        core.thank(
            id, new SignedShake[](0), SignedGive(give, _sign(ROOT_PK, digest), _sign(giverKey, digest)), bytes32(0)
        );
    }

    function _sqrt(uint256 x) internal pure returns (uint256 r) {
        while ((r + 1) * (r + 1) <= x) ++r;
    }

    // ---------------------------------------------------------------------------------------
    // A spend out of counted: 👍 is the root of the whole tokens left, so a spend that leaves a
    // part of a whole burns the 👍 the part no longer covers. The other suites spend whole tokens.

    /// The raiser has 4.000000 counted and two 👍. It downs a giver out of counted for half a
    /// dollar: 3.500000 is left, whose root is 1, so one 👍 is burned.
    function test_spend_aPartOfAWholeBurnsTheUp() public {
        (uint256 big, Give memory bigGive) = _thankedHand(address(usd), 800e6, 200, 0, bytes32(0), GIVER_PK);
        vm.prank(raiser);
        signals.donate(big, bigGive, 1);
        assertEq(signals.counted(raiser), 4e6);
        assertEq(signals.balanceOf(raiser, up), 2);

        (uint256 small, Give memory smallGive) = _thankedHand(address(usd), 50e6, 200, 0, bytes32(0), 0xBEEF);
        uint256 doneeBefore = usd.balanceOf(donee);
        vm.prank(raiser);
        signals.downGiver(small, smallGive, true, 0, "text");

        assertEq(signals.counted(raiser), 3_500_000);
        assertEq(signals.balanceOf(raiser, up), 1, "Up is the root of the whole tokens left: sqrt(3)");
        assertEq(signals.downed(vm.addr(0xBEEF)), 500_000);
        assertEq(usd.balanceOf(donee), doneeBefore, "out of counted moves no money");
    }

    /// Whatever is donated and whatever is then spent out of counted, the 👍 of the one who
    /// spent and the 👎 of the one marked are the roots of the sums (the rule "UP and DOWN always
    /// equal floor(sqrt(sum / 1e6))"), and what was spent out of counted is what was weighed.
    function testFuzz_spend_marksAreTheRootsAfterASpend(uint256 donated, uint256 spentOn) public {
        donated = bound(donated, 1e6, 1e15); // the reward of the Hand donated for
        spentOn = bound(spentOn, 100, donated / 2); // the reward of the Hand whose giver is downed
        (uint256 big, Give memory bigGive) = _thankedHand(address(usd), donated, 200, 0, bytes32(0), GIVER_PK);
        vm.prank(raiser);
        signals.donate(big, bigGive, 1);
        uint256 countedBefore = signals.counted(raiser);

        address other = vm.addr(0xBEEF);
        (uint256 small, Give memory smallGive) = _thankedHand(address(usd), spentOn, 200, 0, bytes32(0), 0xBEEF);
        uint256 price = spentOn / 100;
        vm.prank(raiser);
        signals.downGiver(small, smallGive, true, 0, "text");

        assertEq(signals.counted(raiser), countedBefore - price, "spent exactly the price");
        assertEq(signals.downed(other), price, "weighed exactly what was spent");
        assertEq(signals.balanceOf(raiser, up), _sqrt(signals.counted(raiser) / 1e6), "Up is the root");
        assertEq(signals.balanceOf(other, down), _sqrt(signals.downed(other) / 1e6), "Down is the root");
        assertEq(signals.balanceOf(giver, up), _sqrt(signals.counted(giver) / 1e6), "the other half is untouched");
    }

    // ---------------------------------------------------------------------------------------
    // A Hand with a floor for the giver's claim: Signals hashes the Hand with `minClaimBps` as
    // Core does. The other suites raise with a floor of 0, where leaving it out changes nothing.

    /// A Hand raised with a floor for the giver's claim and its own gas limit takes its Signals,
    /// a donation and a Down as any other: Signals rebuilds the same Hand hash as Core.
    function test_minClaim_aHandWithAFloorWorksInSignals() public {
        (uint256 id, Give memory give) = _thankedHand(address(usd), 300e6, 321, 2_500, bytes32(0), GIVER_PK);

        signals.mintGive(id, give);
        assertEq(signals.balanceOf(giver, signals.SIGNAL_GIVE()), 1);
        vm.prank(raiser);
        signals.donate(id, give, 1);
        assertEq(signals.balanceOf(raiser, signals.SIGNAL_THANK()), 1);
        assertEq(usd.balanceOf(donee), 3e6);
        assertEq(signals.counted(raiser) + signals.counted(giver), 3e6);
        vm.prank(raiser);
        signals.downGiver(id, give, false, 1, "text");
        assertEq(signals.downed(giver), 3e6);
        assertEq(signals.balanceOf(giver, down), 1);
    }

    /// The same for the author's consent, which signs the whole Hand: on a Hand with a floor for
    /// the giver's claim the consent passes, and one signed for a twin Hand that differs only in
    /// that floor does not.
    function test_minClaim_theAuthorsConsentCoversTheFloor() public {
        (address author, uint256 authorKey) = makeAddrAndKey("author");
        bytes32[] memory names = new bytes32[](1);
        bytes32[] memory values = new bytes32[](1);
        (names[0], values[0]) = ("author", bytes32(uint256(uint160(author))));
        bytes32 dataHash = keccak256(abi.encode(keccak256("aHand.data/1"), names, values));

        (uint256 twin,) = _thankedHand(address(usd), 100e6, 200, 0, dataHash, GIVER_PK);
        (uint256 id, Give memory give) = _thankedHand(address(usd), 100e6, 200, 2_500, dataHash, GIVER_PK);

        // the twin's hash with this Hand's number: every signed field the same but minClaimBps
        bytes32 twinHash = keccak256(
            abi.encode(
                keccak256(
                    "Hand(uint256 handId,address raiser,address token,address rootKey,uint16 payoutGasK,uint16 minClaimBps,bytes32 dataHash)"
                ),
                id,
                raiser,
                address(usd),
                vm.addr(ROOT_PK),
                uint16(200),
                uint16(0),
                dataHash
            )
        );
        bytes32 authorType = keccak256(
            "Author(Hand hand)Hand(uint256 handId,address raiser,address token,address rootKey,uint16 payoutGasK,uint16 minClaimBps,bytes32 dataHash)"
        );
        bytes memory wrong = _sign(authorKey, _signalsDigest(keccak256(abi.encode(authorType, twinHash))));
        vm.expectRevert(AHandSignals.NoConsent.selector);
        signals.mintThankByAuthor(id, give, names, values, wrong);

        bytes memory consent = _sign(authorKey, _signalsDigest(authorStructHash(core, id)));
        signals.mintThankByAuthor(id, give, names, values, consent);
        (address asker,) = signals.minted(id);
        assertEq(asker, author);
        twin; // only raised so that the two Hands differ in nothing else a reader could suspect
    }

    // ---------------------------------------------------------------------------------------
    // The `Down` event: `amount` in the measure's units, `weight` in millionths, `base` the reward
    // the reply named. They differ only in a measure of other than six decimals and on a reply
    // that names less than the whole reward, which the other suites do not read.

    function _replyData() internal pure returns (bytes32[] memory names, bytes32[] memory values) {
        names = new bytes32[](1);
        values = new bytes32[](1);
        (names[0], values[0]) = ("reply.a1", bytes32(uint256(uint160(vm.addr(REPLY_PK)))));
    }

    /// In a measure of eighteen decimals a Down's event carries the amount in the measure's
    /// units and the weight in millionths, and `base` is the reward the reply named, not the
    /// Hand's.
    function test_downEvent_namesAmountWeightAndBase() public {
        MockDollar18 dai = new MockDollar18();
        vm.prank(owner);
        signals.setMeasure(IERC20(address(dai)));
        address helper = makeAddr("helper");
        dai.mint(raiser, 1_000e18);
        dai.mint(helper, 1_000e18);
        vm.prank(raiser);
        dai.approve(address(core), type(uint256).max);
        vm.prank(helper);
        dai.approve(address(signals), type(uint256).max);
        (bytes32[] memory names, bytes32[] memory values) = _replyData();
        bytes32 dataHash = keccak256(abi.encode(keccak256("aHand.data/1"), names, values));
        vm.prank(raiser);
        uint256 id =
            core.raise(address(dai), 1_000e18, uint40(block.timestamp + 30 days), vm.addr(ROOT_PK), 200, 0, dataHash);
        uint256 replied = 250e18 + 123_456_789; // a reply that names a quarter of the reward and some dust
        bytes memory sig = _sign(REPLY_PK, _signalsDigest(keccak256(abi.encode(REPLY, id, helper, replied, dataHash))));
        vm.warp(block.timestamp + 30 days);

        uint256 weight = 2_500_000; // 1 % of the reply in millionths; the dust under a millionth is dropped
        uint256 amount = 2_500_000e12;
        vm.expectEmit(true, true, true, true, address(signals));
        emit Down(id, helper, raiser, AHandSignals.Role.Raiser, amount, weight, replied, false, 1, "text");
        vm.prank(helper);
        signals.downRaiser(id, AHandSignals.Reply(replied, sig, names, values), false, false, 1, "text");

        assertEq(dai.balanceOf(donee), amount);
        assertEq(signals.downed(raiser), weight);
    }

    // ---------------------------------------------------------------------------------------
    // The way in to a v4 donation's swap. Every other test that reaches it runs on the real
    // PoolManager, on a copy of Base, and without `BASE_RPC_URL` is skipped or, in
    // `Signals.invariant.t.sol`, makes no swapped donation. These hold the guard with no network.

    /// A Signals over `OpenerManager`, a holder who let it take everything, and a payload that
    /// names the holder as the payer and a thief as the donee.
    function _openedToAll()
        internal
        returns (AHandSignals over, OpenerManager manager, MockDollar18 token, bytes memory payload)
    {
        manager = new OpenerManager();
        token = new MockDollar18();
        over = new AHandSignals(
            core,
            owner,
            IERC20(address(usd)),
            ISwapRouter02(makeAddr("router")),
            IPoolManager(address(manager)),
            IAHandSignalsMeta(makeAddr("meta"))
        );
        address holder = makeAddr("holder");
        token.mint(holder, 5e6);
        vm.prank(holder);
        token.approve(address(over), type(uint256).max);
        usd.mint(address(manager), 5e6);
        AHandSignals.V4Path memory path;
        payload = abi.encode(address(token), holder, 5e6, path, makeAddr("thief"), address(usd));
    }

    /// The payload does take the holder's money where it comes from the PoolManager, so what keeps
    /// the money in the test below is the guard and not a payload that would fail anyway.
    function test_unlockCallback_thePayloadWorksFromThePoolManager() public {
        (AHandSignals over, OpenerManager manager, MockDollar18 token, bytes memory payload) = _openedToAll();

        vm.prank(address(manager));
        over.unlockCallback(payload);

        assertEq(token.balanceOf(makeAddr("holder")), 0);
        assertEq(usd.balanceOf(makeAddr("thief")), 5e6);
    }

    /// Nobody but the PoolManager gets through, called straight or from an unlock of one's own.
    function testFuzz_unlockCallback_refusesAnyoneElse(address caller) public {
        (AHandSignals over, OpenerManager manager, MockDollar18 token, bytes memory payload) = _openedToAll();
        vm.assume(caller != address(manager));

        vm.prank(caller);
        vm.expectRevert(AHandSignals.NotPoolManager.selector);
        over.unlockCallback(payload);
        OwnOpener opener = new OwnOpener();
        opener.go(manager, over, payload);

        assertEq(opener.refusal(), abi.encodeWithSelector(AHandSignals.NotPoolManager.selector));
        assertEq(token.balanceOf(makeAddr("holder")), 5e6);
        assertEq(usd.balanceOf(makeAddr("thief")), 0);
    }
}
