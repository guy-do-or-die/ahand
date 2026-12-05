// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {HandSpawner, IVerifiableFactory, IJudgeRegistry, RoleGrant} from "../src/HandSpawner.sol";
import {EnsV2Sepolia} from "../script/RegisterAhandEth.s.sol";
import {JudgeEns, IJudgeUserRegistry, IJudgeResolver} from "../script/DeployJudgeEns.s.sol";

/// Access, bounds and names; no chain needed: every refusal here happens before the first external call.
contract HandSpawnerTest is Test {
    address constant JUDGE = address(0x1d);
    address constant ADMIN = address(0xad);
    address constant K = address(0x4b);
    HandSpawner s;

    function setUp() public {
        vm.warp(1_800_000_000);
        s = new HandSpawner(
            IVerifiableFactory(address(0xf1)), address(0xf2), IJudgeRegistry(address(0xf3)), JUDGE, 84532, JudgeEns.CORE, ADMIN, "judge"
        );
    }

    function _spawn(address from, uint256 id, uint64 expiry) internal {
        vm.prank(from);
        s.spawn(id, expiry, K, bytes32(uint256(1)), address(0x6), bytes32(uint256(2)), bytes32(uint256(3)));
    }

    function test_names() public view {
        assertEq(s.labelOf(0), "h84532-62b211df-0");
        assertEq(s.labelOf(1234567), "h84532-62b211df-1234567");
        assertEq(s.dnsNameOf(7), hex"116838343533322d36326232313164662d37" hex"056a75646765056168616e640365746800");
        assertEq(s.parentLabel(), "judge");
    }

    /// A Core redeployed on the same chain restarts its ids; its own spawner names them under other labels.
    function test_anotherCoreAnotherLabel() public {
        HandSpawner other = new HandSpawner(
            IVerifiableFactory(address(0xf1)), address(0xf2), IJudgeRegistry(address(0xf3)), JUDGE, 84532, address(0xabCDeF0123456789AbcdEf0123456789aBCDEF01), ADMIN, "mod"
        );
        assertEq(other.labelOf(7), "h84532-abcdef01-7");
        assertTrue(keccak256(bytes(other.labelOf(7))) != keccak256(bytes(s.labelOf(7))));
    }

    function test_parentLabelIsAParameter() public {
        HandSpawner r = new HandSpawner(
            IVerifiableFactory(address(0xf1)), address(0xf2), IJudgeRegistry(address(0xf3)), JUDGE, 84532, JudgeEns.CORE, ADMIN, "reader"
        );
        assertEq(r.dnsNameOf(7), hex"116838343533322d36326232313164662d37" hex"06726561646572056168616e640365746800");
    }

    function test_rejectsEmptyLabelAndZeroAddresses() public {
        vm.expectRevert(HandSpawner.BadLabel.selector);
        new HandSpawner(IVerifiableFactory(address(0xf1)), address(0xf2), IJudgeRegistry(address(0xf3)), JUDGE, 84532, JudgeEns.CORE, ADMIN, "");
        vm.expectRevert(HandSpawner.ZeroAddress.selector);
        new HandSpawner(IVerifiableFactory(address(0xf1)), address(0xf2), IJudgeRegistry(address(0xf3)), address(0), 84532, JudgeEns.CORE, ADMIN, "judge");
    }

    function test_onlyJudgeSpawns() public {
        vm.prank(ADMIN);
        s.setEndpoint("https://x.invalid");
        vm.expectRevert(HandSpawner.NotJudge.selector);
        _spawn(ADMIN, 1, uint64(block.timestamp + 1 days));
    }

    function test_expiryBounds() public {
        vm.prank(ADMIN);
        s.setEndpoint("https://x.invalid");
        uint64 tooLate = uint64(block.timestamp + 180 days + 1);
        vm.expectRevert(abi.encodeWithSelector(HandSpawner.BadExpiry.selector, tooLate));
        _spawn(JUDGE, 1, tooLate);
        uint64 now_ = uint64(block.timestamp);
        vm.expectRevert(abi.encodeWithSelector(HandSpawner.BadExpiry.selector, now_));
        _spawn(JUDGE, 1, now_);
    }

    function test_noEndpointNoSpawnNoFreeze() public {
        vm.expectRevert(HandSpawner.NoEndpoint.selector);
        _spawn(JUDGE, 1, uint64(block.timestamp + 1 days));
        vm.prank(ADMIN);
        vm.expectRevert(HandSpawner.NoEndpoint.selector);
        s.freeze();
    }

    function test_adminUntilFreeze() public {
        vm.expectRevert(HandSpawner.NotAdmin.selector);
        s.setJudge(address(0x2));
        vm.startPrank(ADMIN);
        s.setJudge(address(0x2));
        s.setEndpoint("https://x.invalid");
        s.freeze();
        vm.expectRevert(HandSpawner.IsFrozen.selector);
        s.setJudge(JUDGE);
        vm.expectRevert(HandSpawner.IsFrozen.selector);
        s.setEndpoint("https://y.invalid");
        vm.expectRevert(HandSpawner.IsFrozen.selector);
        s.freeze();
        vm.stopPrank();
        assertEq(s.judge(), address(0x2));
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
///   SEPOLIA_FORK_RPC=https://ethereum-sepolia-rpc.publicnode.com forge test --match-contract HandSpawnerForkTest
/// Fresh labels for makeAddr: a common one like "K" has code on Sepolia, and a name owner without an ERC-1155 receiver
/// makes register() revert. K is a new key in the enclave, never a contract.
contract HandSpawnerForkTest is Test {
    address admin = JudgeEns.AHAND_OWNER;
    address judgeId = makeAddr("handspawner fork J_id");
    address k = makeAddr("handspawner fork K");
    address asker = makeAddr("handspawner fork asker");
    address registry;
    address resolver;
    HandSpawner s;

    function setUp() public {
        string memory rpc = vm.envOr("SEPOLIA_FORK_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
        RoleGrant[] memory grants = new RoleGrant[](1);
        grants[0] = RoleGrant(admin, JudgeEns.ALL_ROLES);
        IVerifiableFactory vf = IVerifiableFactory(EnsV2Sepolia.FACTORY);
        vm.startPrank(admin);
        registry = vf.deployProxy(EnsV2Sepolia.REGISTRY_IMPL, 1, abi.encodeCall(IJudgeUserRegistry.initialize, (grants)));
        resolver = vf.deployProxy(EnsV2Sepolia.RESOLVER_IMPL, 2, abi.encodeCall(IJudgeResolver.initialize, (grants, new bytes[](0))));
        IJudgeUserRegistry(registry).setParent(JudgeEns.AHAND_REGISTRY, JudgeEns.LABEL);
        s = new HandSpawner(
            vf, EnsV2Sepolia.RESOLVER_IMPL, IJudgeRegistry(registry), judgeId, JudgeEns.BASE_CHAIN_ID, JudgeEns.CORE, admin, JudgeEns.LABEL
        );
        IJudgeUserRegistry(registry).grantRootRoles(JudgeEns.ROLE_REGISTRAR, address(s));
        s.setEndpoint("https://cvm.invalid");
        vm.stopPrank();
        vm.prank(JudgeEns.AHAND_OWNER);
        IJudgeRegistry(JudgeEns.AHAND_REGISTRY).register(JudgeEns.LABEL, JudgeEns.AHAND_OWNER, registry, resolver, 0, JudgeEns.EXPIRY);
    }

    function _text(bytes memory name, string memory key) internal view returns (string memory) {
        (bytes memory r,) = IUniversalResolver(JudgeEns.UNIVERSAL_RESOLVER)
            .resolve(name, abi.encodeWithSignature("text(bytes32,string)", bytes32(0), key));
        return abi.decode(r, (string));
    }

    function _addr(bytes memory name) internal view returns (address) {
        (bytes memory r,) = IUniversalResolver(JudgeEns.UNIVERSAL_RESOLVER).resolve(name, abi.encodeWithSignature("addr(bytes32)", bytes32(0)));
        return abi.decode(r, (address));
    }

    function test_spawnNamesTheHandForGood() public {
        uint64 expiry = uint64(block.timestamp + 30 days);
        vm.prank(judgeId);
        address res = s.spawn(7, expiry, k, bytes32(uint256(0xaa)), address(0xbb), bytes32(uint256(0xcc)), bytes32(uint256(0xdd)));
        bytes memory name = s.dnsNameOf(7);

        assertEq(s.resolverOf(7), res);
        assertEq(_addr(name), k);
        assertEq(_text(name, "ahand.hand"), "eip155:84532:0x62b211df8cee1b1b30e2bc0e265dd22238c78251/7");
        assertEq(_text(name, "ahand.guard"), "0x00000000000000000000000000000000000000bb");
        assertEq(_text(name, "ahand.inbox"), "0x00000000000000000000000000000000000000000000000000000000000000aa");
        assertEq(_text(name, "agent-endpoint[web]"), "https://cvm.invalid/v1/hands/84532/7");

        // nobody keeps a role on the Hand's resolver, K holds none on its name
        assertEq(IJudgeResolver(res).roles(0, address(s)), 0);
        assertEq(IJudgeResolver(res).roles(0, JudgeEns.AHAND_OWNER), 0);
        vm.prank(JudgeEns.AHAND_OWNER);
        vm.expectRevert();
        IJudgeResolver(res).setAddress(name, 60, abi.encodePacked(asker));

        // a live name cannot be spawned again
        vm.prank(judgeId);
        vm.expectRevert();
        s.spawn(7, expiry, k, bytes32(0), address(0xbb), bytes32(0), bytes32(0));

        // past its expiry the name is gone, and the spawner may name the Hand again
        vm.warp(expiry);
        assertEq(_addr(name), address(0));
        vm.prank(judgeId);
        address res2 = s.spawn(7, uint64(block.timestamp + 1 days), asker, bytes32(0), address(0xbb), bytes32(0), bytes32(0));
        assertTrue(res2 != res);
        assertEq(_addr(name), asker);
    }

    /// A name squatted by the judge key (wrong K, future id) is cleared by the registry's root, the ahand.eth owner, and
    /// the spawner names the Hand again.
    function test_ownerClearsASquattedName() public {
        uint64 expiry = uint64(block.timestamp + 180 days);
        vm.prank(judgeId);
        address squat = s.spawn(9, expiry, asker, bytes32(0), address(0xbb), bytes32(0), bytes32(0));
        bytes memory name = s.dnsNameOf(9);
        assertEq(_addr(name), asker);

        uint256 labelId = uint256(keccak256(bytes(s.labelOf(9))));
        vm.prank(JudgeEns.AHAND_OWNER);
        IUnregister(registry).unregister(labelId);
        assertEq(_addr(name), address(0));

        vm.prank(judgeId);
        address res = s.spawn(9, uint64(block.timestamp + 30 days), k, bytes32(0), address(0xbb), bytes32(0), bytes32(0));
        assertTrue(res != squat);
        assertEq(s.resolverOf(9), res);
        assertEq(_addr(name), k);
    }
}
