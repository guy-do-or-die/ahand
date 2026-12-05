// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {EnsV2Sepolia} from "./RegisterAhandEth.s.sol";
import {AHandSpawner, IVerifiableFactory, IModRegistry, RoleGrant} from "../src/AHandSpawner.sol";

/// The mod's subtree under ahand.eth on Ethereum Sepolia. LABEL is the one place its name is set.
library ModEns {
    /// The mod's label under ahand.eth; every script and the spawner take the name from here. Keep it equal to
    /// MOD_NAME in packages/sdk/src/guard-names.ts.
    string constant LABEL = "mod";

    address constant AHAND_OWNER = 0x830bc5551e429DDbc4E9Ac78436f8Bf13Eca8434;
    address constant AHAND_REGISTRY = 0x16DA26A64fE6390CA47D0A3b12f75BE89487D297;
    address constant AHAND_RESOLVER = 0x7C588F5ed5cf3b340D38c2F64Ba5EaE19C1eA139;
    /// ENSv2 UniversalResolver on Sepolia.
    address constant UNIVERSAL_RESOLVER = 0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe;
    /// ERC-8004 IdentityRegistry on Sepolia (proxy, getVersion() "2.0.0").
    address constant IDENTITY_REGISTRY = 0x8004A818BFB912233c491871b3d84c89A494BD9e;

    /// The Hands' chain, its Core and its USDC: Ethereum Sepolia (Core at its CREATE2 address, the build after the audit
    /// fixes; Circle's USDC). Moving the Hands to Base again is these four lines (84532, its Core, its USDC,
    /// 0x80000000 | 84532 = 2147568180).
    uint256 constant HANDS_CHAIN_ID = 11155111;
    address constant CORE = 0xA04fBac5B6e3DB6f4a2e077A79452C8C460eb9A7;
    address constant HANDS_USDC = 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238;
    /// ENSIP-11 coin type of the Hands' chain: 0x80000000 | 11155111.
    uint256 constant HANDS_COIN_TYPE = 2158638759;

    /// 2027-11-30T00:00:00Z, before ahand.eth's own expiry on 2027-12-03.
    uint64 constant EXPIRY = 1827532800;

    uint256 constant ALL_ROLES = 0x1111111111111111111111111111111111111111111111111111111111111111;
    uint256 constant ROLE_REGISTRAR = 1;

    /// "ahand.eth" in DNS wire format.
    bytes constant AHAND_DNS = hex"056168616e640365746800";

    /// "<LABEL>.ahand.eth" in DNS wire format.
    function dns() internal pure returns (bytes memory) {
        return abi.encodePacked(uint8(bytes(LABEL).length), LABEL, AHAND_DNS);
    }

    /// namehash("<LABEL>.ahand.eth").
    function node() internal pure returns (bytes32) {
        bytes32 eth = keccak256(abi.encodePacked(bytes32(0), keccak256("eth")));
        bytes32 ahand = keccak256(abi.encodePacked(eth, keccak256("ahand")));
        return keccak256(abi.encodePacked(ahand, keccak256(bytes(LABEL))));
    }

    /// CAIP-10 account on the Hands' chain, lowercase.
    function onHandsChain(address a) internal pure returns (string memory) {
        return string.concat("eip155:", decimal(HANDS_CHAIN_ID), ":", lower(a));
    }

    /// A number in decimal (a library cannot reach forge-std's vm).
    function decimal(uint256 v) internal pure returns (string memory) {
        if (v == 0) return "0";
        uint256 digits;
        for (uint256 x = v; x != 0; x /= 10) digits++;
        bytes memory out = new bytes(digits);
        for (uint256 x = v; x != 0; x /= 10) out[--digits] = bytes1(uint8(48 + (x % 10)));
        return string(out);
    }

    /// ENSIP-25 key for agent `agentId` of the ERC-8004 registry, the registry as an ERC-7930 address:
    /// version 0001, chain type 0000 (eip155), chain ref length 03, aa36a7 (11155111), address length 14, the address.
    function agentRegistrationKey(uint256 agentId) internal pure returns (string memory) {
        bytes memory a = bytes(lower(IDENTITY_REGISTRY));
        bytes memory bare = new bytes(40);
        for (uint256 i; i < 40; i++) bare[i] = a[i + 2];
        return string.concat("agent-registration[0x0001000003aa36a714", string(bare), "][", dec(agentId), "]");
    }

    function dec(uint256 v) internal pure returns (string memory) {
        if (v == 0) return "0";
        uint256 len;
        for (uint256 t = v; t != 0; t /= 10) len++;
        bytes memory b = new bytes(len);
        for (; v != 0; v /= 10) b[--len] = bytes1(uint8(48 + v % 10));
        return string(b);
    }

    function lower(address a) internal pure returns (string memory) {
        bytes16 digits = "0123456789abcdef";
        bytes memory out = new bytes(42);
        out[0] = "0";
        out[1] = "x";
        for (uint256 i; i < 20; i++) {
            uint8 b = uint8(uint160(a) >> (8 * (19 - i)));
            out[2 + i * 2] = digits[b >> 4];
            out[3 + i * 2] = digits[b & 0x0f];
        }
        return string(out);
    }
}

interface IAhandRegistry {
    function register(string calldata label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry)
        external
        returns (uint256 tokenId);
    function getSubregistry(string calldata label) external view returns (address);
    function getResolver(string calldata label) external view returns (address);
}

interface IModUserRegistry {
    function initialize(RoleGrant[] calldata grants) external;
    function setParent(address parent, string calldata label) external;
    function grantRootRoles(uint256 roleBitmap, address account) external returns (bool);
    function revokeRootRoles(uint256 roleBitmap, address account) external returns (bool);
    function roles(uint256 resource, address account) external view returns (uint256);
}

interface IModResolver {
    function initialize(RoleGrant[] calldata grants, bytes[] calldata calls) external;
    function setAddress(bytes calldata name, uint256 coinType, bytes calldata value) external;
    function setText(bytes calldata name, string calldata key, string calldata value) external;
    function grantSetterRoles(bytes calldata setter, address account) external returns (bool);
    function revokeRootRoles(uint256 roleBitmap, address account) external returns (bool);
    function multicall(bytes[] calldata calls) external returns (bytes[] memory);
    function roles(uint256 resource, address account) external view returns (uint256);
    /// ENSIP-10: the deployed PermissionedResolver answers reads only through resolve(), not text() itself.
    function resolve(bytes calldata name, bytes calldata data) external view returns (bytes memory);
}

/// Where the mod's subtree stands now, read from the chain: the registry and the resolver under ahand.eth, and the
/// spawner the resolver names. Runs B and C take every address from here.
abstract contract ModEnsLive is Script {
    function live() internal view returns (IModUserRegistry registry, IModResolver resolver, AHandSpawner spawner) {
        IAhandRegistry ahand = IAhandRegistry(ModEns.AHAND_REGISTRY);
        registry = IModUserRegistry(ahand.getSubregistry(ModEns.LABEL));
        resolver = IModResolver(ahand.getResolver(ModEns.LABEL));
        require(address(registry) != address(0) && address(resolver) != address(0), "the name is not registered under ahand.eth");
        spawner = AHandSpawner(vm.parseAddress(modText(resolver, "ahand.spawner")));
        require(address(spawner).code.length > 0, "ahand.spawner has no code");
    }

    /// A text record of <LABEL>.ahand.eth, read through resolve() as the deployed resolver requires.
    function modText(IModResolver resolver, string memory key) internal view returns (string memory) {
        bytes memory answer = resolver.resolve(ModEns.dns(), abi.encodeWithSignature("text(bytes32,string)", ModEns.node(), key));
        return abi.decode(answer, (string));
    }

    /// addr(60) of <LABEL>.ahand.eth, read through resolve().
    function modAddr(IModResolver resolver) internal view returns (address) {
        bytes memory answer = resolver.resolve(ModEns.dns(), abi.encodeWithSignature("addr(bytes32)", ModEns.node()));
        return abi.decode(answer, (address));
    }

    function onlyOwner() internal view {
        require(msg.sender == ModEns.AHAND_OWNER, "sign as the ahand.eth owner: --account default --sender 0x830b...8434");
    }
}

/// Run A: the mod's whole subtree in one run of the ahand.eth owner's keystore (one password, eight transactions).
///   MOD_ID=<J_id address> [MOD_GUARDS=<guard factory on the Hands' chain>]
///   forge script --root periphery periphery/script/DeployModEns.s.sol:DeployModEns --rpc-url <sepolia>
///     --account default --sender <owner> --broadcast --skip-simulation --slow --optimize --optimizer-runs 200
/// 1. the mod's UserRegistry, {owner: ALL}       2. its PermissionedResolver, {owner: ALL}, with agent-context
/// 3. setParent(ahand.eth registry, LABEL)            4. AHandSpawner: mod J_id, admin the owner, parent LABEL
/// 5. REGISTRAR for the spawner on the registry
/// 6. one resolver multicall: addr(60) = J_id; J_id may write ahand.instance and ahand.demo; ahand.spawner; ahand.guards if given
/// 7. LABEL registered in the ahand.eth registry to the owner, with that registry and resolver, until ModEns.EXPIRY
/// 8. one ahand.eth resolver multicall: addr(the Hands' chain) = Core, ahand.token = USDC on the Hands' chain
contract DeployModEns is ModEnsLive {
    string constant AGENT_CONTEXT =
        "aHand's mod: an agent in a TDX enclave that holds answers sealed to it, checks each against the asker's rule, and shows the asker only whether it passed. Check its quote at agent-endpoint[web]/v1/attest.";

    function run() external {
        onlyOwner();
        address owner = msg.sender;
        address modId = vm.envAddress("MOD_ID");
        address guards = vm.envOr("MOD_GUARDS", address(0));
        IAhandRegistry ahand = IAhandRegistry(ModEns.AHAND_REGISTRY);
        require(ahand.getSubregistry(ModEns.LABEL) == address(0), "the label is already registered under ahand.eth");

        vm.startBroadcast(owner);
        (address registry, address resolver) = deployNameContracts(owner);
        AHandSpawner spawner = new AHandSpawner(
            IVerifiableFactory(EnsV2Sepolia.FACTORY),
            EnsV2Sepolia.RESOLVER_IMPL,
            IModRegistry(registry),
            modId,
            ModEns.HANDS_CHAIN_ID,
            ModEns.CORE,
            owner,
            ModEns.LABEL
        );
        IModUserRegistry(registry).grantRootRoles(ModEns.ROLE_REGISTRAR, address(spawner));
        IModResolver(resolver).multicall(modRecords(ModEns.dns(), modId, address(spawner), guards));
        ahand.register(ModEns.LABEL, owner, registry, resolver, 0, ModEns.EXPIRY);
        IModResolver(ModEns.AHAND_RESOLVER).multicall(ahandRecords());
        vm.stopBroadcast();

        console.log(string.concat(ModEns.LABEL, ".ahand.eth"));
        console.log("registry", registry);
        console.log("resolver", resolver);
        console.log("AHandSpawner", address(spawner));
    }

    /// The registry and the resolver, each {owner: ALL} only, the resolver with agent-context; then setParent, so the
    /// canonical name reads both ways once LABEL is registered in the ahand.eth registry.
    function deployNameContracts(address owner) internal returns (address registry, address resolver) {
        RoleGrant[] memory grants = new RoleGrant[](1);
        grants[0] = RoleGrant(owner, ModEns.ALL_ROLES);
        bytes[] memory init = new bytes[](1);
        init[0] = abi.encodeCall(IModResolver.setText, (ModEns.dns(), "agent-context", AGENT_CONTEXT));
        IVerifiableFactory vf = IVerifiableFactory(EnsV2Sepolia.FACTORY);
        registry = vf.deployProxy(
            EnsV2Sepolia.REGISTRY_IMPL,
            uint256(keccak256(abi.encode(keccak256("UserRegistry"), ModEns.node(), uint256(0)))),
            abi.encodeCall(IModUserRegistry.initialize, (grants))
        );
        resolver = vf.deployProxy(
            EnsV2Sepolia.RESOLVER_IMPL,
            uint256(keccak256(abi.encode(keccak256("ModResolver"), ModEns.node(), uint256(0)))),
            abi.encodeCall(IModResolver.initialize, (grants, init))
        );
        IModUserRegistry(registry).setParent(ModEns.AHAND_REGISTRY, ModEns.LABEL);
    }

    /// addr(60) = J_id; J_id's two setter grants (per text key, on every node of this resolver, no admin bit);
    /// ahand.spawner; ahand.guards when known.
    function modRecords(bytes memory name, address modId, address spawner, address guards) internal pure returns (bytes[] memory calls) {
        calls = new bytes[](guards == address(0) ? 4 : 5);
        calls[0] = abi.encodeCall(IModResolver.setAddress, (name, 60, abi.encodePacked(modId)));
        calls[1] = abi.encodeCall(IModResolver.grantSetterRoles, (abi.encodeCall(IModResolver.setText, (bytes(""), "ahand.instance", "")), modId));
        calls[2] = abi.encodeCall(IModResolver.grantSetterRoles, (abi.encodeCall(IModResolver.setText, (bytes(""), "ahand.demo", "")), modId));
        calls[3] = abi.encodeCall(IModResolver.setText, (name, "ahand.spawner", ModEns.lower(spawner)));
        if (guards != address(0)) calls[4] = abi.encodeCall(IModResolver.setText, (name, "ahand.guards", ModEns.onHandsChain(guards)));
    }

    /// Core as ahand.eth's address for the Hands' chain, USDC as ahand.token.
    function ahandRecords() internal pure returns (bytes[] memory calls) {
        calls = new bytes[](2);
        calls[0] = abi.encodeCall(IModResolver.setAddress, (ModEns.AHAND_DNS, ModEns.HANDS_COIN_TYPE, abi.encodePacked(ModEns.CORE)));
        calls[1] = abi.encodeCall(IModResolver.setText, (ModEns.AHAND_DNS, "ahand.token", ModEns.onHandsChain(ModEns.HANDS_USDC)));
    }
}

/// Run B, once the CVM exists: the mod's URL in the spawner and in agent-endpoint[web], and when given the ENSIP-25
/// link to the agent J_id registered (RegisterModAgent) and ahand.guards. One password, two transactions.
///   MOD_ENDPOINT=<https://… without a trailing slash> [AGENT_ID=<id>] [MOD_GUARDS=<factory>]
///   forge script --root periphery periphery/script/DeployModEns.s.sol:ConnectModEns --rpc-url <sepolia>
///     --account default --sender <owner> --broadcast --skip-simulation --slow --optimize --optimizer-runs 200
/// Run it again with a new MOD_ENDPOINT after a new CVM, until the freeze.
contract ConnectModEns is ModEnsLive {
    function run() external {
        onlyOwner();
        (, IModResolver resolver, AHandSpawner spawner) = live();
        string memory url = vm.envString("MOD_ENDPOINT");
        require(bytes(url).length > 8 && bytes(url)[bytes(url).length - 1] != "/", "MOD_ENDPOINT: a base URL without a trailing slash");
        uint256 agentId = vm.envOr("AGENT_ID", type(uint256).max);
        address guards = vm.envOr("MOD_GUARDS", address(0));
        bytes memory name = ModEns.dns();
        bytes[] memory calls = new bytes[](1 + (agentId != type(uint256).max ? 1 : 0) + (guards != address(0) ? 1 : 0));
        uint256 i;
        calls[i++] = abi.encodeCall(IModResolver.setText, (name, "agent-endpoint[web]", url));
        if (agentId != type(uint256).max) calls[i++] = abi.encodeCall(IModResolver.setText, (name, ModEns.agentRegistrationKey(agentId), "1"));
        if (guards != address(0)) calls[i++] = abi.encodeCall(IModResolver.setText, (name, "ahand.guards", ModEns.onHandsChain(guards)));

        vm.startBroadcast(msg.sender);
        spawner.setEndpoint(url);
        resolver.multicall(calls);
        vm.stopBroadcast();
        console.log("endpoint", url);
        if (agentId != type(uint256).max) console.log("ENSIP-25", ModEns.agentRegistrationKey(agentId));
    }
}
