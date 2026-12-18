// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {AHandCore, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandTip} from "../src/AHandTip.sol";
import {giveStructHash, digestOf} from "./Helpers.sol";
import {RouteSigner} from "./RouteSigner.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {HookToken} from "./mocks/HookToken.sol";

/// Coinbase Smart Wallet v1's `isValidSignature`, owners that are addresses only: the hash is
/// wrapped with the wallet's own domain (chain, address) before an owner's signature is checked,
/// and the signature is `abi.encode(SignatureWrapper)`.
contract CoinbaseStyleWallet {
    struct SignatureWrapper {
        uint256 ownerIndex;
        bytes signatureData;
    }

    bytes32 constant MESSAGE_TYPEHASH = keccak256("CoinbaseSmartWalletMessage(bytes32 hash)");

    // In a delegated EOA this is the EOA's own storage, as with the real implementation.
    mapping(uint256 => address) public ownerAtIndex;

    function initialize(address owner) external {
        require(ownerAtIndex[0] == address(0), "initialized");
        ownerAtIndex[0] = owner;
    }

    function addOwner(uint256 index, address owner) external {
        require(msg.sender == address(this) || msg.sender == ownerAtIndex[0], "not owner");
        ownerAtIndex[index] = owner;
    }

    function domainSeparator() public view returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("Coinbase Smart Wallet"),
                keccak256("1"),
                block.chainid,
                address(this)
            )
        );
    }

    function replaySafeHash(bytes32 hash) public view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator(), keccak256(abi.encode(MESSAGE_TYPEHASH, hash))));
    }

    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        SignatureWrapper memory wrapper = abi.decode(signature, (SignatureWrapper));
        address owner = ownerAtIndex[wrapper.ownerIndex];
        require(owner != address(0), "no owner");
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecover(replaySafeHash(hash), wrapper.signatureData);
        if (err == ECDSA.RecoverError.NoError && recovered == owner) return 0x1626ba7e;
        return 0xffffffff;
    }
}

/// Safe's CompatibilityFallbackHandler in one piece: the hash is wrapped as a SafeMessage of the
/// Safe; an empty signature asks the stored `signedMessages`.
contract SafeStyleWallet {
    address public owner;
    mapping(bytes32 => uint256) public signedMessages;

    constructor(address owner_) {
        owner = owner_;
    }

    function messageHash(bytes32 dataHash) public view returns (bytes32) {
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(uint256 chainId,address verifyingContract)"), block.chainid, address(this)
            )
        );
        bytes32 safeMessage =
            keccak256(abi.encode(keccak256("SafeMessage(bytes message)"), keccak256(abi.encode(dataHash))));
        return keccak256(abi.encodePacked(bytes1(0x19), bytes1(0x01), domain, safeMessage));
    }

    function signMessage(bytes32 dataHash) external {
        require(msg.sender == owner, "not owner");
        signedMessages[messageHash(dataHash)] = 1;
    }

    function isValidSignature(bytes32 dataHash, bytes calldata signature) external view returns (bytes4) {
        bytes32 hash = messageHash(dataHash);
        if (signature.length == 0) {
            require(signedMessages[hash] != 0, "Hash not approved");
        } else {
            require(ECDSA.recover(hash, signature) == owner, "GS026");
        }
        return 0x1626ba7e;
    }
}

/// A wallet that confirms what its owner signed, and first burns gas until only `spare` is left
/// to its frame: the worst a giver's code can do to the gas of a thank.
contract GasBurningWallet {
    address immutable owner;
    uint256 public spare;

    constructor(address owner_) {
        owner = owner_;
    }

    function setSpare(uint256 spare_) external {
        spare = spare_;
    }

    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4) {
        (address recovered,,) = ECDSA.tryRecover(hash, signature);
        uint256 floor = spare;
        uint256 x;
        while (gasleft() > floor + 500) x += 1;
        return recovered == owner ? bytes4(0x1626ba7e) : bytes4(0xffffffff);
    }
}

/// A delegate with nothing but a refusal: any call into the delegated account reverts.
contract RevertingDelegate {
    fallback() external payable {
        revert("no");
    }

    function onTokenReceived(address, uint256) external pure {
        revert("no tokens");
    }
}

/// The smallest counterfactual factory: CREATE2 of a CoinbaseStyleWallet for an owner. The salt
/// is the owner, as in Coinbase's factory, so the address says who owns the wallet there.
contract WalletFactory {
    function create(address owner) external returns (address wallet) {
        wallet = address(new CoinbaseStyleWallet{salt: keccak256(abi.encode(owner))}());
        CoinbaseStyleWallet(wallet).initialize(owner);
    }

    function predict(address owner) external view returns (address) {
        bytes32 salt = keccak256(abi.encode(owner));
        bytes32 codeHash = keccak256(type(CoinbaseStyleWallet).creationCode);
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), salt, codeHash)))));
    }
}

/// Smart wallets as givers and payees, with mocks that follow the real wallets' `isValidSignature`
/// rules. Each test pins that the attack it tries does not work.
contract CoreWalletsTest is RouteSigner {
    MockUSD usd;
    HookToken hook;
    AHandTip tipper;
    uint256 constant REWARD = 100e6;
    uint256 constant OWNER_PK = 0x0111E4;
    uint256 constant PASSKEY_PK = 0x9A55;
    uint256 constant STRANGER_PK = 0x57A6E4;
    address alice = makeAddr("alice");
    address payee = makeAddr("payee");
    uint40 expiry;

    function setUp() public {
        core = new AHandCore();
        tipper = new AHandTip(core);
        usd = new MockUSD();
        hook = new HookToken();
        usd.mint(alice, 100 * REWARD);
        hook.mint(alice, 100 * REWARD);
        vm.startPrank(alice);
        usd.approve(address(core), type(uint256).max);
        hook.approve(address(core), type(uint256).max);
        vm.stopPrank();
        expiry = uint40(block.timestamp + 30 days);
    }

    function _raise(address token, uint16 gasK) internal returns (uint256 id) {
        vm.prank(alice);
        id = core.raise(token, REWARD, expiry, vm.addr(ROOT_PK), gasK, 0, bytes32(0));
    }

    function _raiseOn(AHandCore c) internal returns (uint256 id) {
        vm.startPrank(alice);
        usd.approve(address(c), type(uint256).max);
        id = c.raise(address(usd), REWARD, expiry, vm.addr(ROOT_PK), 100, 0, bytes32(0));
        vm.stopPrank();
    }

    /// A direct Give (no Shakes) for `signer`, with the giver's signature left for the caller.
    function _directGive(
        AHandCore c,
        uint256 id,
        address signer,
        address to
    ) internal view returns (SignedGive memory sg, bytes32 digest) {
        Give memory g = Give(signer, to, 10_000, bytes32(0), bytes32(0));
        digest = digestOf(address(c), giveStructHash(c, id, g));
        sg = SignedGive(g, _sig(ROOT_PK, digest), "");
    }

    function _wrap(uint256 index, bytes memory inner) internal pure returns (bytes memory) {
        return abi.encode(CoinbaseStyleWallet.SignatureWrapper(index, inner));
    }

    function _thank(AHandCore c, uint256 id, SignedGive memory sg) internal {
        SignedShake[] memory none;
        vm.prank(alice);
        c.thank(id, none, sg, bytes32(0));
    }

    function _refused(AHandCore c, uint256 id, SignedGive memory sg) internal {
        SignedShake[] memory none;
        vm.expectRevert(AHandCore.InvalidGiverSig.selector);
        c.checkGive(id, none, sg);
    }

    function _refusedFor(AHandCore c, uint256 id, address signer, address to, bytes memory giverSig) internal {
        (SignedGive memory sg,) = _directGive(c, id, signer, to);
        sg.giverSig = giverSig;
        _refused(c, id, sg);
    }

    function _accepted(AHandCore c, uint256 id, SignedGive memory sg) internal view {
        SignedShake[] memory none;
        c.checkGive(id, none, sg);
    }

    function _delegate(address eoa, address to) internal {
        vm.etch(eoa, to == address(0) ? bytes("") : abi.encodePacked(hex"ef0100", to));
    }

    // ---------------------------------------------------------------- replay-safe-hash wallets

    /// A Coinbase-style wallet's Give passes when its owner signed the wallet's wrapped hash, and
    /// only then: the owner's plain signature of Core's digest (what an app would get from the
    /// owner key directly) is refused, cleanly, with Core's own error.
    function test_coinbaseStyle_wrappedPasses_plainOwnerSigIsRefusedCleanly() public {
        CoinbaseStyleWallet wallet = new CoinbaseStyleWallet();
        wallet.initialize(vm.addr(OWNER_PK));
        uint256 id = _raise(address(usd), 100);
        (SignedGive memory sg, bytes32 digest) = _directGive(core, id, address(wallet), payee);

        sg.giverSig = _sig(OWNER_PK, digest); // 65 bytes: not a SignatureWrapper, the wallet's decoder reverts
        _refused(core, id, sg);
        sg.giverSig = _wrap(0, _sig(OWNER_PK, digest)); // wrapped, but signed over the unwrapped digest
        _refused(core, id, sg);

        sg.giverSig = _wrap(0, _sig(OWNER_PK, wallet.replaySafeHash(digest)));
        _thank(core, id, sg);
        assertEq(usd.balanceOf(payee), REWARD);
    }

    /// The same owner's signature passes nowhere else: not on a twin Hand, not for a second wallet
    /// of the same owner, not on another Core, not on another chain, not as the owner's own Give.
    function test_coinbaseStyle_noReplayAcrossHandsWalletsCoresChains() public {
        CoinbaseStyleWallet wallet = new CoinbaseStyleWallet();
        wallet.initialize(vm.addr(OWNER_PK));
        CoinbaseStyleWallet second = new CoinbaseStyleWallet();
        second.initialize(vm.addr(OWNER_PK));

        uint256 id = _raise(address(usd), 100);
        uint256 twin = _raise(address(usd), 100); // same raiser, token, root key, terms: only the number differs
        (SignedGive memory sg, bytes32 digest) = _directGive(core, id, address(wallet), payee);
        bytes memory good = _wrap(0, _sig(OWNER_PK, wallet.replaySafeHash(digest)));
        sg.giverSig = good;
        _accepted(core, id, sg);

        // twin Hand
        _refusedFor(core, twin, address(wallet), payee, good);
        // the owner's second wallet, and the owner as a plain key
        _refusedFor(core, id, address(second), payee, good);
        _refusedFor(core, id, vm.addr(OWNER_PK), payee, _sig(OWNER_PK, wallet.replaySafeHash(digest)));
        // another payee under the same signature
        _refusedFor(core, id, address(wallet), makeAddr("thief"), good);
        // another Core with the same Hand number and terms
        AHandCore core2 = new AHandCore();
        assertEq(_raiseOn(core2), id);
        _refusedFor(core2, id, address(wallet), payee, good);

        // another chain: same Core address, same wallet address, same Hand
        vm.chainId(block.chainid + 1);
        SignedShake[] memory none;
        vm.expectRevert(); // the key signature fails first: Core's own domain changed
        core.checkGive(id, none, sg);
    }

    /// Safe-style: an owner's signature of the SafeMessage passes, a plain one does not, and an
    /// empty signature passes exactly while the Safe has the message stored.
    function test_safeStyle_wrappedAndStoredMessagesOnly() public {
        SafeStyleWallet safe = new SafeStyleWallet(vm.addr(OWNER_PK));
        uint256 id = _raise(address(usd), 100);
        uint256 twin = _raise(address(usd), 100);
        (SignedGive memory sg, bytes32 digest) = _directGive(core, id, address(safe), payee);

        sg.giverSig = _sig(OWNER_PK, digest);
        _refused(core, id, sg);
        sg.giverSig = "";
        _refused(core, id, sg);

        vm.prank(vm.addr(OWNER_PK));
        safe.signMessage(digest);
        _accepted(core, id, sg); // empty signature, stored message

        (SignedGive memory onTwin,) = _directGive(core, twin, address(safe), payee);
        _refused(core, twin, onTwin); // the stored message names one Hand only

        sg.giverSig = _sig(OWNER_PK, safe.messageHash(digest));
        _thank(core, id, sg);
        assertEq(usd.balanceOf(payee), REWARD);
    }

    // ---------------------------------------------------------------- EIP-7702 givers

    /// A Give signed by the EOA's own key stays valid whatever is done to the delegation between
    /// the signature and the thank: set, changed, pointed at a reverting delegate, at another
    /// delegated account (code that starts with 0xef), at an address without code, or cleared.
    /// Only the EOA's key can change the delegation, so nobody else has even that lever.
    function test_7702_keySignedGiveSurvivesEveryDelegation() public {
        address eoa = vm.addr(GIVER_PK);
        uint256 id = _raise(address(usd), 100);
        (SignedGive memory sg, bytes32 digest) = _directGive(core, id, eoa, payee);
        sg.giverSig = _sig(GIVER_PK, digest);

        _accepted(core, id, sg);
        _delegate(eoa, address(new CoinbaseStyleWallet()));
        _accepted(core, id, sg);
        _delegate(eoa, address(new RevertingDelegate()));
        _accepted(core, id, sg);
        address other = vm.addr(STRANGER_PK);
        _delegate(other, address(new RevertingDelegate()));
        _delegate(eoa, other); // a delegation to a delegated account
        _accepted(core, id, sg);
        _delegate(eoa, makeAddr("no code here"));
        _accepted(core, id, sg);
        _delegate(eoa, address(1)); // ecrecover
        _accepted(core, id, sg);
        _delegate(eoa, address(0));
        _accepted(core, id, sg);

        _delegate(eoa, address(new RevertingDelegate()));
        _thank(core, id, sg);
        assertEq(usd.balanceOf(payee), REWARD);
    }

    /// A Give signed by a second owner of the delegated account (a passkey in the real wallets)
    /// counts only while the EOA's code confirms it. It flips with the delegation, and only the
    /// EOA's own key moves the delegation: a flip is the giver's act, against the giver's own
    /// Give. A stranger's key signs nothing for the account at any point.
    function test_7702_coOwnerGiveFlipsOnlyWithTheGiversOwnDelegation() public {
        address eoa = vm.addr(GIVER_PK);
        CoinbaseStyleWallet impl = new CoinbaseStyleWallet();
        uint256 id = _raise(address(usd), 100);
        (SignedGive memory sg, bytes32 digest) = _directGive(core, id, eoa, payee);

        // before the delegation the address has no code: a co-owner means nothing
        bytes32 wrappedHash = keccak256(
            abi.encodePacked(
                "\x19\x01",
                keccak256(
                    abi.encode(
                        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                        keccak256("Coinbase Smart Wallet"),
                        keccak256("1"),
                        block.chainid,
                        eoa
                    )
                ),
                keccak256(abi.encode(keccak256("CoinbaseSmartWalletMessage(bytes32 hash)"), digest))
            )
        );
        sg.giverSig = _wrap(1, _sig(PASSKEY_PK, wrappedHash));
        _refused(core, id, sg);

        _delegate(eoa, address(impl));
        vm.prank(eoa);
        CoinbaseStyleWallet(eoa).initialize(eoa);
        vm.prank(eoa);
        CoinbaseStyleWallet(eoa).addOwner(1, vm.addr(PASSKEY_PK));
        assertEq(CoinbaseStyleWallet(eoa).replaySafeHash(digest), wrappedHash);
        _accepted(core, id, sg);

        // a stranger's wrapped signature, under any owner index
        SignedGive memory forged = sg;
        forged.giverSig = _wrap(1, _sig(STRANGER_PK, wrappedHash));
        _refused(core, id, forged);
        forged.giverSig = _wrap(7, _sig(STRANGER_PK, wrappedHash));
        _refused(core, id, forged);
        forged.giverSig = _sig(STRANGER_PK, digest);
        _refused(core, id, forged);

        // the giver moves the delegation away: the co-owner's Give stops counting, the key's still counts
        _delegate(eoa, address(new RevertingDelegate()));
        _refused(core, id, sg);
        SignedGive memory byKey = sg;
        byKey.giverSig = _sig(GIVER_PK, digest);
        _accepted(core, id, byKey);

        // and back: the account's storage kept its owners
        _delegate(eoa, address(impl));
        _thank(core, id, sg);
        assertEq(usd.balanceOf(payee), REWARD);
    }

    /// A delegated account whose key did not sign and whose delegate is itself a delegated
    /// account runs code that starts with 0xef: the call fails and takes all the gas it was given.
    /// Core still answers with its own error from the 1/64 it kept back.
    function test_7702_delegationToADelegatedAccountIsRefusedWithCoresError() public {
        address eoa = vm.addr(GIVER_PK);
        address other = vm.addr(STRANGER_PK);
        _delegate(other, address(new CoinbaseStyleWallet()));
        _delegate(eoa, other);
        uint256 id = _raise(address(usd), 100);
        (SignedGive memory sg, bytes32 digest) = _directGive(core, id, eoa, payee);
        sg.giverSig = _sig(STRANGER_PK, digest);

        SignedShake[] memory none;
        vm.prank(alice);
        vm.expectRevert(AHandCore.InvalidGiverSig.selector);
        core.thank{gas: 400_000}(id, none, sg, bytes32(0));
    }

    // ---------------------------------------------------------------- ERC-6492

    /// An ERC-6492 wrapper from an account that is not deployed is refused with InvalidGiverSig,
    /// and stays refused after the account exists; the inner signature then passes. A stranger who
    /// runs the factory first with another owner deploys elsewhere, as the salt is the owner, so
    /// the same Give is thankable as soon as anyone has run the giver's own factory call.
    function test_erc6492_wrapperRefusedCleanly_innerPassesOnceDeployed() public {
        WalletFactory factory = new WalletFactory();
        address wallet = factory.predict(vm.addr(OWNER_PK));
        assertEq(wallet.code.length, 0);

        uint256 id = _raise(address(usd), 100);
        (SignedGive memory sg, bytes32 digest) = _directGive(core, id, wallet, payee);

        // replaySafeHash of the wallet that is not there yet
        bytes32 wrappedHash = keccak256(
            abi.encodePacked(
                "\x19\x01",
                keccak256(
                    abi.encode(
                        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                        keccak256("Coinbase Smart Wallet"),
                        keccak256("1"),
                        block.chainid,
                        wallet
                    )
                ),
                keccak256(abi.encode(keccak256("CoinbaseSmartWalletMessage(bytes32 hash)"), digest))
            )
        );
        bytes memory inner = _wrap(0, _sig(OWNER_PK, wrappedHash));
        bytes memory erc6492 = abi.encodePacked(
            abi.encode(address(factory), abi.encodeCall(WalletFactory.create, (vm.addr(OWNER_PK))), inner),
            bytes32(0x6492649264926492649264926492649264926492649264926492649264926492)
        );

        sg.giverSig = erc6492;
        _refused(core, id, sg);
        sg.giverSig = inner;
        _refused(core, id, sg); // no code to ask

        // the raiser's thank fails the same way and changes nothing
        SignedShake[] memory none;
        vm.prank(alice);
        vm.expectRevert(AHandCore.InvalidGiverSig.selector);
        core.thank(id, none, sg, bytes32(0));

        // a stranger runs the factory first, with another owner: the salt is the owner, so that
        // wallet lands at another address and the giver's stays empty
        address strangers = factory.create(vm.addr(STRANGER_PK));
        assertTrue(strangers != wallet, "another owner, the same address");
        assertEq(wallet.code.length, 0);
        sg.giverSig = inner;
        _refused(core, id, sg);

        // anyone runs the giver's own factory call
        factory.create(vm.addr(OWNER_PK));
        assertGt(wallet.code.length, 0);

        sg.giverSig = erc6492;
        _refused(core, id, sg);
        sg.giverSig = inner;
        _thank(core, id, sg);
        assertEq(usd.balanceOf(payee), REWARD);
    }

    // ---------------------------------------------------------------- payees

    /// A payee that is a delegated EOA whose delegate refuses everything is paid at once in a
    /// token without a receive hook. With a token that calls its payees the payout waits, the
    /// Hand closes all the same, and the payee's own key sends it elsewhere.
    function test_7702_payeeWithARevertingDelegate() public {
        address eoa = vm.addr(GIVER_PK);
        _delegate(eoa, address(new RevertingDelegate()));

        uint256 id = _raise(address(usd), 100);
        (SignedGive memory sg, bytes32 digest) = _directGive(core, id, eoa, eoa);
        sg.giverSig = _sig(GIVER_PK, digest);
        _thank(core, id, sg);
        assertEq(usd.balanceOf(eoa), REWARD);

        hook.setHooked(eoa, true);
        uint256 hid = _raise(address(hook), 100);
        (sg, digest) = _directGive(core, hid, eoa, eoa);
        sg.giverSig = _sig(GIVER_PK, digest);
        _thank(core, hid, sg);
        assertEq(hook.balanceOf(eoa), 0);
        assertEq(core.pending(address(hook), eoa), REWARD);
        (,,, uint40 closedAt,,,,,,) = core.hands(hid);
        assertGt(closedAt, 0);

        // a stranger can only push it at the payee, which still refuses
        address safePlace = makeAddr("safe place");
        vm.expectRevert();
        core.withdraw(address(hook), eoa, eoa, REWARD);
        vm.expectRevert(AHandCore.NotPayee.selector);
        core.withdraw(address(hook), eoa, safePlace, REWARD);

        // the key behind the EOA still sends transactions, whatever its code says
        vm.prank(eoa);
        core.withdraw(address(hook), eoa, safePlace, REWARD);
        assertEq(hook.balanceOf(safePlace), REWARD);
        assertEq(hook.balanceOf(address(core)), 0);
    }

    // ---------------------------------------------------------------- the giver's code and the thank's gas

    /// The giver's code is asked with all the gas left and may burn it. Whatever it leaves and
    /// whatever gas the raiser sends, a thank in an ordinary token either reverts whole or pays
    /// every payee at once: a giver's wallet cannot push the shakers' payouts into `pending`.
    function test_gasBurningGiverWallet_thankPaysAllOrReverts() public {
        GasBurningWallet wallet = new GasBurningWallet(vm.addr(OWNER_PK));
        uint256 paidRuns;
        uint256 revertedRuns;

        // `spare` is what the wallet hands back to Core, so the first 300 steps walk the gas left
        // for the payouts in steps of 1 000 through the range where the three payouts fit or do
        // not; the last 120 do the same from the raiser's side, with a wallet that burns nothing.
        for (uint256 step = 0; step < 420; ++step) {
            uint256 snap = vm.snapshotState();
            bool ok = step < 300
                ? _burningThank(wallet, step * 1_000, 2_000_000)
                : _burningThank(wallet, 0, 120_000 + (step - 300) * 5_000);
            if (ok) ++paidRuns;
            else ++revertedRuns;
            vm.revertToState(snap);
        }
        assertGt(paidRuns, 20);
        assertGt(revertedRuns, 20);
    }

    function _burningThank(GasBurningWallet wallet, uint256 spare, uint256 gas) internal returns (bool ok) {
        address s1 = makeAddr("burn-s1");
        address s2 = makeAddr("burn-s2");
        wallet.setSpare(spare);
        uint256 id = _raise(address(usd), 100);
        (SignedShake[] memory shakes, SignedGive memory sg) = _route2(id, s1, s2, payee);
        sg.give.signer = address(wallet);
        bytes32 digest = digestOf(address(core), giveStructHash(core, id, sg.give));
        sg.keySig = _sig(K2_PK, digest);
        sg.giverSig = _sig(OWNER_PK, digest);

        vm.prank(alice);
        (ok,) = address(core).call{gas: gas}(abi.encodeCall(core.thank, (id, shakes, sg, bytes32(0))));
        if (!ok) return false;
        assertEq(core.pending(address(usd), s1), 0, "shaker 1 left pending");
        assertEq(core.pending(address(usd), s2), 0, "shaker 2 left pending");
        assertEq(core.pending(address(usd), payee), 0, "giver left pending");
        assertEq(usd.balanceOf(s1), REWARD / 10);
        assertEq(usd.balanceOf(s2), REWARD / 20);
        assertEq(usd.balanceOf(payee), REWARD * 85 / 100);
    }

    /// Tip asks Core, and Core asks the giver's code, inside a static call: a giver's wallet that
    /// tries to write (to re-enter, to move the tipper's allowance) while it is asked fails the tip.
    function test_tip_giverCodeIsAskedStatically() public {
        WritingWallet wallet = new WritingWallet(usd, address(tipper));
        uint256 id = _raise(address(usd), 100);
        (SignedGive memory sg,) = _directGive(core, id, address(wallet), payee);
        sg.giverSig = hex"01";

        address tipperAccount = makeAddr("tipper");
        usd.mint(tipperAccount, REWARD);
        vm.startPrank(tipperAccount);
        usd.approve(address(tipper), REWARD);
        SignedShake[] memory none;
        vm.expectRevert(AHandCore.InvalidGiverSig.selector);
        tipper.tip(id, none, sg, 1e6);
        vm.stopPrank();
        assertEq(usd.balanceOf(tipperAccount), REWARD);
    }
}

/// Confirms everything, after trying to write: under a static call the write fails the frame.
contract WritingWallet {
    MockUSD immutable usd;
    address immutable tip;
    uint256 public touched;

    constructor(MockUSD usd_, address tip_) {
        usd = usd_;
        tip = tip_;
    }

    function isValidSignature(bytes32, bytes calldata) external returns (bytes4) {
        touched += 1;
        usd.approve(tip, type(uint256).max);
        return 0x1626ba7e;
    }
}
