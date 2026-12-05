// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {AHandSpawner, IVerifiableFactory, IModRegistry, RoleGrant} from "../src/AHandSpawner.sol";
import {EnsV2Sepolia} from "../script/RegisterAhandEth.s.sol";
import {ModEns, IModUserRegistry, IModResolver} from "../script/DeployModEns.s.sol";

/// Access, bounds and names; no chain needed: every refusal here happens before the first external call.
contract AHandSpawnerTest is Test {
    address constant MOD = address(0x1d);
    address constant ADMIN = address(0xad);
    address constant K = address(0x4b);
    AHandSpawner s;

    function setUp() public {
        vm.warp(1_800_000_000);
        s = new AHandSpawner(
            IVerifiableFactory(address(0xf1)), address(0xf2), IModRegistry(address(0xf3)), MOD, ModEns.HANDS_CHAIN_ID, ModEns.CORE, ADMIN, "mod"
        );
    }

    function _spawn(address from, uint256 id, uint64 expiry) internal {
        vm.prank(from);
        s.spawn(id, expiry, K, bytes32(uint256(1)), address(0x6), bytes32(uint256(2)), bytes32(uint256(3)));
    }

    function test_names() public view {
        assertEq(s.labelOf(0), "h11155111-a04fbac5-0");
        assertEq(s.labelOf(1234567), "h11155111-a04fbac5-1234567");
        assertEq(s.dnsNameOf(7), hex"146831313135353131312d61303466626163352d37" hex"036d6f64056168616e640365746800");
        assertEq(s.parentLabel(), "mod");
    }

    /// A Core redeployed on the same chain restarts its ids; its own spawner names them under other labels.
    function test_anotherCoreAnotherLabel() public {
        AHandSpawner other = new AHandSpawner(
            IVerifiableFactory(address(0xf1)), address(0xf2), IModRegistry(address(0xf3)), MOD, 84532, address(0xabCDeF0123456789AbcdEf0123456789aBCDEF01), ADMIN, "mod"
        );
        assertEq(other.labelOf(7), "h84532-abcdef01-7");
        assertTrue(keccak256(bytes(other.labelOf(7))) != keccak256(bytes(s.labelOf(7))));
    }

    function test_parentLabelIsAParameter() public {
        AHandSpawner r = new AHandSpawner(
            IVerifiableFactory(address(0xf1)), address(0xf2), IModRegistry(address(0xf3)), MOD, ModEns.HANDS_CHAIN_ID, ModEns.CORE, ADMIN, "reader"
        );
        assertEq(r.dnsNameOf(7), hex"146831313135353131312d61303466626163352d37" hex"06726561646572056168616e640365746800");
    }

    function test_rejectsEmptyLabelAndZeroAddresses() public {
        vm.expectRevert(AHandSpawner.BadLabel.selector);
        new AHandSpawner(IVerifiableFactory(address(0xf1)), address(0xf2), IModRegistry(address(0xf3)), MOD, ModEns.HANDS_CHAIN_ID, ModEns.CORE, ADMIN, "");
        vm.expectRevert(AHandSpawner.ZeroAddress.selector);
        new AHandSpawner(IVerifiableFactory(address(0xf1)), address(0xf2), IModRegistry(address(0xf3)), address(0), ModEns.HANDS_CHAIN_ID, ModEns.CORE, ADMIN, "mod");
    }

    function test_onlyModSpawns() public {
        vm.prank(ADMIN);
        s.setEndpoint("https://x.invalid");
        vm.expectRevert(AHandSpawner.NotMod.selector);
        _spawn(ADMIN, 1, uint64(block.timestamp + 1 days));
    }

    function test_expiryBounds() public {
        vm.prank(ADMIN);
        s.setEndpoint("https://x.invalid");
        uint64 tooLate = uint64(block.timestamp + 180 days + 1);
        vm.expectRevert(abi.encodeWithSelector(AHandSpawner.BadExpiry.selector, tooLate));
        _spawn(MOD, 1, tooLate);
        uint64 now_ = uint64(block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(AHandSpawner.BadExpiry.selector, now_));
        _spawn(MOD, 1, now_);
    }

    function test_noEndpointNoSpawnNoFreeze() public {
        vm.expectRevert(AHandSpawner.NoEndpoint.selector);
        _spawn(MOD, 1, uint64(block.timestamp + 1 days));
        vm.prank(ADMIN);
        vm.expectRevert(AHandSpawner.NoEndpoint.selector);
        s.freeze();
    }

    function test_adminUntilFreeze() public {
        vm.expectRevert(AHandSpawner.NotAdmin.selector);
        s.setMod(address(0x2));
        vm.startPrank(ADMIN);
        s.setMod(address(0x2));
        s.setEndpoint("https://x.invalid");
        s.freeze();
        vm.expectRevert(AHandSpawner.IsFrozen.selector);
        s.setMod(MOD);
        vm.expectRevert(AHandSpawner.IsFrozen.selector);
        s.setEndpoint("https://y.invalid");
        vm.expectRevert(AHandSpawner.IsFrozen.selector);
        s.freeze();
        vm.stopPrank();
        assertEq(s.mod(), address(0x2));
        assertTrue(s.frozen());
    }
}

interface IUnregister {
    function unregister(uint256 anyId) external;
}

interface IUniversalResolver {
    function resolve(bytes calldata name, bytes calldata data) external view returns (bytes memory, address);
}

/// The whole subtree on a fork of Ethereum Sepolia's ENSv2. Runs when SEPOLIA_FORK_RPC is set, else skips:
///   SEPOLIA_FORK_RPC=https://ethereum-sepolia-rpc.publicnode.com forge test --match-contract AHandSpawnerForkTest
/// Fresh labels for makeAddr: a common one like "K" has code on Sepolia, and a name owner without an ERC-1155 receiver
/// makes register() revert. K is a new key in the enclave, never a contract.
contract AHandSpawnerForkTest is Test {
    address admin = ModEns.AHAND_OWNER;
    address modId = makeAddr("handspawner fork J_id");
    address k = makeAddr("handspawner fork K");
    address asker = makeAddr("handspawner fork asker");
    address registry;
    address resolver;
    AHandSpawner s;

    function setUp() public {
        string memory rpc = vm.envOr("SEPOLIA_FORK_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
        RoleGrant[] memory grants = new RoleGrant[](1);
        grants[0] = RoleGrant(admin, ModEns.ALL_ROLES);
        IVerifiableFactory vf = IVerifiableFactory(EnsV2Sepolia.FACTORY);
        vm.startPrank(admin);
        registry = vf.deployProxy(EnsV2Sepolia.REGISTRY_IMPL, 1, abi.encodeCall(IModUserRegistry.initialize, (grants)));
        resolver = vf.deployProxy(EnsV2Sepolia.RESOLVER_IMPL, 2, abi.encodeCall(IModResolver.initialize, (grants, new bytes[](0))));
        IModUserRegistry(registry).setParent(ModEns.AHAND_REGISTRY, ModEns.LABEL);
        s = new AHandSpawner(
            vf, EnsV2Sepolia.RESOLVER_IMPL, IModRegistry(registry), modId, ModEns.HANDS_CHAIN_ID, ModEns.CORE, admin, ModEns.LABEL
        );
        IModUserRegistry(registry).grantRootRoles(ModEns.ROLE_REGISTRAR, address(s));
        s.setEndpoint("https://cvm.invalid");
        vm.stopPrank();
        vm.prank(ModEns.AHAND_OWNER);
        IModRegistry(ModEns.AHAND_REGISTRY).register(ModEns.LABEL, ModEns.AHAND_OWNER, registry, resolver, 0, ModEns.EXPIRY);
    }

    function _text(bytes memory name, string memory key) internal view returns (string memory) {
        (bytes memory r,) = IUniversalResolver(ModEns.UNIVERSAL_RESOLVER)
            .resolve(name, abi.encodeWithSignature("text(bytes32,string)", bytes32(0), key));
        return abi.decode(r, (string));
    }

    function _addr(bytes memory name) internal view returns (address) {
        (bytes memory r,) = IUniversalResolver(ModEns.UNIVERSAL_RESOLVER).resolve(name, abi.encodeWithSignature("addr(bytes32)", bytes32(0)));
        return abi.decode(r, (address));
    }

    function test_spawnNamesTheHandForGood() public {
        uint64 expiry = uint64(block.timestamp + 30 days);
        vm.prank(modId);
        address res = s.spawn(7, expiry, k, bytes32(uint256(0xaa)), address(0xbb), bytes32(uint256(0xcc)), bytes32(uint256(0xdd)));
        bytes memory name = s.dnsNameOf(7);

        assertEq(s.resolverOf(7), res);
        assertEq(_addr(name), k);
        assertEq(_text(name, "ahand.hand"), "eip155:11155111:0xa04fbac5b6e3db6f4a2e077a79452c8c460eb9a7/7");
        assertEq(_text(name, "ahand.guard"), "0x00000000000000000000000000000000000000bb");
        assertEq(_text(name, "ahand.inbox"), "0x00000000000000000000000000000000000000000000000000000000000000aa");
        assertEq(_text(name, "agent-endpoint[web]"), "https://cvm.invalid/v1/hands/11155111/7");

        // nobody keeps a role on the Hand's resolver, K holds none on its name
        assertEq(IModResolver(res).roles(0, address(s)), 0);
        assertEq(IModResolver(res).roles(0, ModEns.AHAND_OWNER), 0);
        vm.prank(ModEns.AHAND_OWNER);
        vm.expectRevert();
        IModResolver(res).setAddress(name, 60, abi.encodePacked(asker));

        // a live name cannot be spawned again
        vm.prank(modId);
        vm.expectRevert();
        s.spawn(7, expiry, k, bytes32(0), address(0xbb), bytes32(0), bytes32(0));

        // past its expiry the name is gone, and the spawner may name the Hand again
        vm.warp(expiry);
        assertEq(_addr(name), address(0));
        vm.prank(modId);
        address res2 = s.spawn(7, uint64(block.timestamp + 1 days), asker, bytes32(0), address(0xbb), bytes32(0), bytes32(0));
        assertTrue(res2 != res);
        assertEq(_addr(name), asker);
    }

    /// A Hand's name never outlives the names above it: past mod.ahand.eth's expiry the UniversalResolver stops reaching it.
    function test_noNameOutlivesItsParent() public {
        assertEq(s.parentExpiry(), ModEns.EXPIRY);
        vm.warp(ModEns.EXPIRY - 30 days);
        uint64 late = ModEns.EXPIRY + 1;
        vm.prank(modId);
        vm.expectRevert(abi.encodeWithSelector(AHandSpawner.OutlivesParent.selector, late, ModEns.EXPIRY));
        s.spawn(7, late, k, bytes32(0), address(0xbb), bytes32(0), bytes32(0));
        vm.prank(modId);
        s.spawn(7, ModEns.EXPIRY, k, bytes32(0), address(0xbb), bytes32(0), bytes32(0));
        assertEq(_addr(s.dnsNameOf(7)), k);
    }

    /// A spawner over a registry that is not the one ahand.eth points down to names nothing.
    function test_aRegistryOutsideTheTreeSpawnsNothing() public {
        RoleGrant[] memory grants = new RoleGrant[](1);
        grants[0] = RoleGrant(admin, ModEns.ALL_ROLES);
        vm.startPrank(admin);
        address stray = IVerifiableFactory(EnsV2Sepolia.FACTORY)
            .deployProxy(EnsV2Sepolia.REGISTRY_IMPL, 3, abi.encodeCall(IModUserRegistry.initialize, (grants)));
        AHandSpawner other = new AHandSpawner(
            IVerifiableFactory(EnsV2Sepolia.FACTORY), EnsV2Sepolia.RESOLVER_IMPL, IModRegistry(stray), modId, ModEns.HANDS_CHAIN_ID, ModEns.CORE, admin, ModEns.LABEL
        );
        vm.expectRevert(abi.encodeWithSelector(AHandSpawner.NotInTree.selector, stray));
        other.parentExpiry();
        IModUserRegistry(stray).setParent(ModEns.AHAND_REGISTRY, ModEns.LABEL);
        vm.expectRevert(abi.encodeWithSelector(AHandSpawner.NotInTree.selector, stray));
        other.parentExpiry();
        vm.stopPrank();
    }

    /// A name squatted by the mod key (wrong K, future id) is cleared by the registry's root, the ahand.eth owner, and
    /// the spawner names the Hand again.
    function test_ownerClearsASquattedName() public {
        uint64 expiry = uint64(block.timestamp + 180 days);
        vm.prank(modId);
        address squat = s.spawn(9, expiry, asker, bytes32(0), address(0xbb), bytes32(0), bytes32(0));
        bytes memory name = s.dnsNameOf(9);
        assertEq(_addr(name), asker);

        uint256 labelId = uint256(keccak256(bytes(s.labelOf(9))));
        vm.prank(ModEns.AHAND_OWNER);
        IUnregister(registry).unregister(labelId);
        assertEq(_addr(name), address(0));

        vm.prank(modId);
        address res = s.spawn(9, uint64(block.timestamp + 30 days), k, bytes32(0), address(0xbb), bytes32(0), bytes32(0));
        assertTrue(res != squat);
        assertEq(s.resolverOf(9), res);
        assertEq(_addr(name), k);
    }
}
