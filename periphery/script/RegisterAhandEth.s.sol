// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";

/// ENSv2 on Ethereum Sepolia, addresses from docs.ens.domains (ENSv2 deployments) checked with cast code on 2026-12-04.
library EnsV2Sepolia {
    address constant REGISTRAR = 0xf633e7FC17e2bbE0D0965D18ec1821dcB754a3d3;
    address constant ETH_REGISTRY = 0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4;
    address constant MOCK_USDC = 0x240b0316Df57887DBBE58b586508b19e633a14aa;
    address constant FACTORY = 0xDa70306C98E97eCe36F997a21368e53298572991;
    address constant RESOLVER_IMPL = 0x115eb53F0c60696633855F90b138178Fb40b2b2C;
    address constant REGISTRY_IMPL = 0x9BD8a88719068D09ecee662f36C0E3856708366a;
}

interface IMintableToken {
    function mint(address to, uint256 amount) external;
    function approve(address spender, uint256 amount) external returns (bool);
    function balanceOf(address who) external view returns (uint256);
}

interface IETHRegistrar {
    function isAvailable(string calldata label) external view returns (bool);
    function getRegisterPrice(string calldata label, uint64 duration, address token) external view returns (uint256 base, uint256 premium);
    function makeCommitment(string calldata label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer)
        external pure returns (bytes32);
    function commit(bytes32 commitment) external;
    function register(string calldata label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address token, bytes32 referrer)
        external returns (uint256);
}

interface IVerifiableFactory {
    function deployProxy(address implementation, uint256 salt, bytes calldata data) external returns (address);
}

struct RoleGrant {
    address account;
    uint256 roleBitmap;
}

interface IUserRegistryInit {
    function initialize(RoleGrant[] calldata grants) external;
}

interface IPermissionedResolverInit {
    function initialize(RoleGrant[] calldata grants, bytes[] calldata calls) external;
}

interface IUserRegistry {
    function setParent(address parent, string calldata label) external;
}

interface IPermissionedResolver {
    function setAddress(bytes calldata dnsName, uint256 coinType, bytes calldata value) external;
}

/// Shared settings: the owner signs both steps with the same keystore account.
abstract contract AhandEthBase is Script {
    string constant LABEL = "ahand";
    uint64 constant DURATION = 365 days;
    bytes32 constant NO_REFERRER = bytes32(0);
    /// Every base role, as the ENS app grants a name owner on their own registry and resolver.
    uint256 constant ALL_ROLES = 0x1111111111111111111111111111111111111111111111111111111111111111;
    /// namehash("ahand.eth"), the same salt the ENS app uses for a name's UserRegistry
    bytes32 constant NODE = keccak256(abi.encodePacked(keccak256(abi.encodePacked(bytes32(0), keccak256("eth"))), keccak256("ahand")));

    function secret() internal view returns (bytes32) {
        return vm.envBytes32("AHAND_SECRET");
    }
}

/// Step 1: mint MockUSDC, approve the registrar, deploy the owner's PermissionedResolver and the UserRegistry of
/// ahand.eth through the VerifiableFactory, then commit. Step 2 may run 60 s to 24 h later.
contract CommitAhandEth is AhandEthBase {
    function run() external {
        address owner = msg.sender;
        IETHRegistrar registrar = IETHRegistrar(EnsV2Sepolia.REGISTRAR);
        require(registrar.isAvailable(LABEL), "ahand.eth is taken");
        (uint256 base, uint256 premium) = registrar.getRegisterPrice(LABEL, DURATION, EnsV2Sepolia.MOCK_USDC);

        RoleGrant[] memory grants = new RoleGrant[](1);
        grants[0] = RoleGrant(owner, ALL_ROLES);
        uint256 resolverSalt = uint256(keccak256(abi.encode(keccak256("OwnedResolver"), owner, uint256(0))));
        uint256 registrySalt = uint256(keccak256(abi.encode(keccak256("UserRegistry"), NODE, uint256(0))));

        vm.startBroadcast(owner);
        IMintableToken usdc = IMintableToken(EnsV2Sepolia.MOCK_USDC);
        if (usdc.balanceOf(owner) < base + premium) usdc.mint(owner, 100e6);
        usdc.approve(EnsV2Sepolia.REGISTRAR, base + premium);
        address resolver = IVerifiableFactory(EnsV2Sepolia.FACTORY)
            .deployProxy(EnsV2Sepolia.RESOLVER_IMPL, resolverSalt, abi.encodeCall(IPermissionedResolverInit.initialize, (grants, new bytes[](0))));
        address registry = IVerifiableFactory(EnsV2Sepolia.FACTORY)
            .deployProxy(EnsV2Sepolia.REGISTRY_IMPL, registrySalt, abi.encodeCall(IUserRegistryInit.initialize, (grants)));
        registrar.commit(registrar.makeCommitment(LABEL, owner, secret(), registry, resolver, DURATION, NO_REFERRER));
        vm.stopBroadcast();

        console.log("price (MockUSDC, 6 decimals)", base + premium);
        console.log("AHAND_RESOLVER", resolver);
        console.log("AHAND_REGISTRY", registry);
        console.log("Wait at least 60 s, then run RegisterAhandEth with these two values set.");
    }
}

/// Step 2: register ahand.eth with its own subregistry and resolver, point the subregistry at its parent so the
/// canonical name reads both ways, and make ahand.eth resolve to the owner.
contract RegisterAhandEth is AhandEthBase {
    function run() external {
        address owner = msg.sender;
        address resolver = vm.envAddress("AHAND_RESOLVER");
        address registry = vm.envAddress("AHAND_REGISTRY");
        IETHRegistrar registrar = IETHRegistrar(EnsV2Sepolia.REGISTRAR);

        vm.startBroadcast(owner);
        registrar.register(LABEL, owner, secret(), registry, resolver, DURATION, EnsV2Sepolia.MOCK_USDC, NO_REFERRER);
        IUserRegistry(registry).setParent(EnsV2Sepolia.ETH_REGISTRY, LABEL);
        IPermissionedResolver(resolver).setAddress(hex"056168616e640365746800", 60, abi.encodePacked(owner));
        vm.stopBroadcast();

        console.log("ahand.eth registered to", owner);
    }
}
