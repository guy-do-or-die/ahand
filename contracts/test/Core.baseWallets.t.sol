// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AHandCore, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {giveStructHash, digestOf} from "./Helpers.sol";
import {RouteSigner} from "./RouteSigner.sol";

interface ICoinbaseSmartWalletFactory {
    function createAccount(bytes[] calldata owners, uint256 nonce) external payable returns (address);
    function getAddress(bytes[] calldata owners, uint256 nonce) external view returns (address);
    function implementation() external view returns (address);
}

interface ICoinbaseSmartWallet {
    function replaySafeHash(bytes32 hash) external view returns (bytes32);
    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4);
    function initialize(bytes[] calldata owners) external payable;
}

interface ISafeProxyFactory {
    function createProxyWithNonce(
        address singleton,
        bytes memory initializer,
        uint256 saltNonce
    ) external returns (address);
}

interface ISafe {
    function setup(
        address[] calldata owners,
        uint256 threshold,
        address to,
        bytes calldata data,
        address fallbackHandler,
        address paymentToken,
        uint256 payment,
        address payable paymentReceiver
    ) external;
}

interface ISafeHandler {
    function getMessageHashForSafe(address safe, bytes memory message) external view returns (bytes32);
}

/// Core's giver check against the wallets people really hold on Base mainnet: a Coinbase Smart
/// Wallet from the real factory, a Safe v1.4.1 with its CompatibilityFallbackHandler, and an EOA
/// delegated (EIP-7702) to the real Coinbase Smart Wallet implementation, paid in real USDC.
/// On a copy of Base mainnet at a pinned block. They need a Base RPC in `BASE_RPC_URL`; without one
/// they are skipped.
contract CoreBaseWalletsTest is RouteSigner {
    uint256 constant BLOCK = 71_798_000; // Base mainnet, 17.12.2026
    IERC20 constant USDC = IERC20(0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913);
    ICoinbaseSmartWalletFactory constant CBSW_FACTORY =
        ICoinbaseSmartWalletFactory(0x0BA5ED0c6AA8c49038F819E587E2633c4A9F428a);
    ISafeProxyFactory constant SAFE_FACTORY = ISafeProxyFactory(0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67);
    address constant SAFE_L2 = 0x29fcB43b46531BcA003ddC8FCB67FFE91900C762;
    address constant SAFE_HANDLER = 0xfd0732Dc9E303f09fCEf3a7388Ad10A83459Ec99;

    struct SignatureWrapper {
        uint256 ownerIndex;
        bytes signatureData;
    }

    uint256 constant REWARD = 100e6;
    uint256 constant OWNER_PK = 0x0111E4;
    address alice = makeAddr("alice");
    address payee = makeAddr("payee");
    uint40 expiry;

    function setUp() public {
        string memory rpc = vm.envOr("BASE_RPC_URL", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc, BLOCK);
        core = new AHandCore();
        deal(address(USDC), alice, 10 * REWARD);
        vm.prank(alice);
        USDC.approve(address(core), type(uint256).max);
        expiry = uint40(block.timestamp + 30 days);
    }

    function _raise() internal returns (uint256 id) {
        vm.prank(alice);
        id = core.raise(address(USDC), REWARD, expiry, vm.addr(ROOT_PK), 100, 0, bytes32(0));
    }

    function _directGive(uint256 id, address signer) internal view returns (SignedGive memory sg, bytes32 digest) {
        Give memory g = Give(signer, payee, 10_000, bytes32(0), bytes32(0));
        digest = digestOf(address(core), giveStructHash(core, id, g));
        sg = SignedGive(g, _sig(ROOT_PK, digest), "");
    }

    function _refused(uint256 id, SignedGive memory sg) internal {
        SignedShake[] memory none;
        vm.expectRevert(AHandCore.InvalidGiverSig.selector);
        core.checkGive(id, none, sg);
    }

    function _thank(uint256 id, SignedGive memory sg) internal {
        SignedShake[] memory none;
        vm.prank(alice);
        core.thank(id, none, sg, bytes32(0));
        assertEq(core.pending(address(USDC), payee), 0);
    }

    function _owners() internal pure returns (bytes[] memory owners) {
        owners = new bytes[](1);
        owners[0] = abi.encode(vm.addr(OWNER_PK));
    }

    /// The real Coinbase Smart Wallet: refused while it is not deployed (an ERC-6492 wrapper and
    /// its inner signature alike), accepted with the inner signature once the factory has run,
    /// and the same signature is refused on a twin Hand.
    function test_coinbaseSmartWallet_counterfactualThenDeployed() public {
        bytes[] memory owners = _owners();
        address wallet = CBSW_FACTORY.getAddress(owners, 4242);
        assertEq(wallet.code.length, 0, "already deployed");

        uint256 id = _raise();
        uint256 twin = _raise();
        (SignedGive memory sg, bytes32 digest) = _directGive(id, wallet);

        // The wallet is not there to ask for its replay-safe hash: built by hand, compared below.
        bytes32 safeHash = keccak256(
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
        bytes memory inner = abi.encode(SignatureWrapper(0, _sig(OWNER_PK, safeHash)));
        bytes memory wrapped = abi.encodePacked(
            abi.encode(address(CBSW_FACTORY), abi.encodeCall(CBSW_FACTORY.createAccount, (owners, 4242)), inner),
            bytes32(0x6492649264926492649264926492649264926492649264926492649264926492)
        );

        sg.giverSig = wrapped;
        _refused(id, sg);
        sg.giverSig = inner;
        _refused(id, sg);

        // anyone runs the factory call the wrapper names
        vm.prank(makeAddr("anyone"));
        assertEq(CBSW_FACTORY.createAccount(owners, 4242), wallet);
        assertEq(ICoinbaseSmartWallet(wallet).replaySafeHash(digest), safeHash);

        sg.giverSig = wrapped;
        _refused(id, sg);
        sg.giverSig = _sig(OWNER_PK, digest); // the owner's plain signature of Core's digest
        _refused(id, sg);

        (SignedGive memory onTwin,) = _directGive(twin, wallet);
        onTwin.giverSig = inner;
        _refused(twin, onTwin);

        sg.giverSig = inner;
        _thank(id, sg);
        assertEq(USDC.balanceOf(payee), REWARD);
    }

    /// The real Safe v1.4.1 (L2 singleton, CompatibilityFallbackHandler): the owner's signature
    /// of the SafeMessage passes through Core's unpadded ERC-1271 call; a plain one is refused.
    function test_safe141_signsThroughItsFallbackHandler() public {
        address[] memory owners = new address[](1);
        owners[0] = vm.addr(OWNER_PK);
        bytes memory init =
            abi.encodeCall(ISafe.setup, (owners, 1, address(0), "", SAFE_HANDLER, address(0), 0, payable(address(0))));
        address safe = SAFE_FACTORY.createProxyWithNonce(SAFE_L2, init, 4242);

        uint256 id = _raise();
        (SignedGive memory sg, bytes32 digest) = _directGive(id, safe);

        sg.giverSig = _sig(OWNER_PK, digest);
        _refused(id, sg);
        sg.giverSig = "";
        _refused(id, sg);

        bytes32 messageHash = ISafeHandler(SAFE_HANDLER).getMessageHashForSafe(safe, abi.encode(digest));
        sg.giverSig = _sig(OWNER_PK, messageHash);
        _thank(id, sg);
        assertEq(USDC.balanceOf(payee), REWARD);
    }

    /// An EOA delegated to the real Coinbase Smart Wallet implementation. Its own key signs Core's
    /// digest directly and passes, initialised or not. Once the account has made itself an owner,
    /// the wallet's own wrapped form passes too, through the delegate. A stranger's signature
    /// passes in neither form.
    function test_eoaDelegatedToCoinbaseImplementation() public {
        address eoa = vm.addr(GIVER_PK);
        address impl = CBSW_FACTORY.implementation();
        vm.etch(eoa, abi.encodePacked(hex"ef0100", impl));

        uint256 id = _raise();
        uint256 second = _raise();
        (SignedGive memory sg, bytes32 digest) = _directGive(id, eoa);

        // not initialised: the delegate has no owner to ask, and the key still signs
        SignedGive memory stranger = sg;
        stranger.giverSig = _sig(OWNER_PK, digest);
        _refused(id, stranger);
        stranger.giverSig = abi.encode(SignatureWrapper(0, _sig(OWNER_PK, digest)));
        _refused(id, stranger);
        sg.giverSig = _sig(GIVER_PK, digest);
        _thank(id, sg);
        assertEq(USDC.balanceOf(payee), REWARD);

        // the account names itself as owner 0; a wrapped signature of its key now passes by its code
        bytes[] memory owners = new bytes[](1);
        owners[0] = abi.encode(eoa);
        vm.prank(eoa);
        ICoinbaseSmartWallet(eoa).initialize(owners);

        (sg, digest) = _directGive(second, eoa);
        bytes32 safeHash = ICoinbaseSmartWallet(eoa).replaySafeHash(digest);
        stranger = sg;
        stranger.giverSig = abi.encode(SignatureWrapper(0, _sig(OWNER_PK, safeHash)));
        _refused(second, stranger);
        sg.giverSig = abi.encode(SignatureWrapper(0, _sig(GIVER_PK, safeHash)));
        _thank(second, sg);
        assertEq(USDC.balanceOf(payee), 2 * REWARD);
    }
}
