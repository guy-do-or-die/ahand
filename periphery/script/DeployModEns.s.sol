// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {EnsV2Sepolia} from "./RegisterAhandEth.s.sol";
import {HandSpawner, IVerifiableFactory, IJudgeRegistry, RoleGrant} from "../src/HandSpawner.sol";

/// The verifier's subtree under ahand.eth on Ethereum Sepolia. LABEL is the one place its name is set.
library JudgeEns {
    /// The verifier's label under ahand.eth; every script and the spawner take the name from here. Keep it equal to
    /// JUDGE_NAME in packages/sdk/src/guard-names.ts.
    string constant LABEL = "mod";

    address constant AHAND_OWNER = 0x830bc5551e429DDbc4E9Ac78436f8Bf13Eca8434;
    address constant AHAND_REGISTRY = 0x16DA26A64fE6390CA47D0A3b12f75BE89487D297;
    address constant AHAND_RESOLVER = 0x7C588F5ed5cf3b340D38c2F64Ba5EaE19C1eA139;
    /// ENSv2 UniversalResolver on Sepolia.
    address constant UNIVERSAL_RESOLVER = 0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe;
    /// ERC-8004 IdentityRegistry on Sepolia (proxy, getVersion() "2.0.0").
    address constant IDENTITY_REGISTRY = 0x8004A818BFB912233c491871b3d84c89A494BD9e;

    /// Base Sepolia: the Hands' chain, its Core and its USDC.
    uint256 constant BASE_CHAIN_ID = 84532;
    address constant CORE = 0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251;
    address constant BASE_USDC = 0x036CbD53842c5426634e7929541eC2318f3dCF7e;
    /// ENSIP-11 coin type of Base Sepolia: 0x80000000 | 84532.
    uint256 constant BASE_COIN_TYPE = 2147568180;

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

    /// CAIP-10 account on Base Sepolia, lowercase.
    function onBase(address a) internal pure returns (string memory) {
        return string.concat("eip155:84532:", lower(a));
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

interface IJudgeUserRegistry {
    function initialize(RoleGrant[] calldata grants) external;
    function setParent(address parent, string calldata label) external;
    function grantRootRoles(uint256 roleBitmap, address account) external returns (bool);
    function revokeRootRoles(uint256 roleBitmap, address account) external returns (bool);
    function roles(uint256 resource, address account) external view returns (uint256);
}

interface IJudgeResolver {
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

/// Where the verifier's subtree stands now, read from the chain: the registry and the resolver under ahand.eth, and the
/// spawner the resolver names. Runs B and C take every address from here.
abstract contract JudgeEnsLive is Script {
    function live() internal view returns (IJudgeUserRegistry registry, IJudgeResolver resolver, HandSpawner spawner) {
        IAhandRegistry ahand = IAhandRegistry(JudgeEns.AHAND_REGISTRY);
        registry = IJudgeUserRegistry(ahand.getSubregistry(JudgeEns.LABEL));
        resolver = IJudgeResolver(ahand.getResolver(JudgeEns.LABEL));
        require(address(registry) != address(0) && address(resolver) != address(0), "the name is not registered under ahand.eth");
        spawner = HandSpawner(vm.parseAddress(judgeText(resolver, "ahand.spawner")));
        require(address(spawner).code.length > 0, "ahand.spawner has no code");
    }

    /// A text record of <LABEL>.ahand.eth, read through resolve() as the deployed resolver requires.
    function judgeText(IJudgeResolver resolver, string memory key) internal view returns (string memory) {
        bytes memory answer = resolver.resolve(JudgeEns.dns(), abi.encodeWithSignature("text(bytes32,string)", JudgeEns.node(), key));
        return abi.decode(answer, (string));
    }

    /// addr(60) of <LABEL>.ahand.eth, read through resolve().
    function judgeAddr(IJudgeResolver resolver) internal view returns (address) {
        bytes memory answer = resolver.resolve(JudgeEns.dns(), abi.encodeWithSignature("addr(bytes32)", JudgeEns.node()));
        return abi.decode(answer, (address));
    }

    function onlyOwner() internal view {
        require(msg.sender == JudgeEns.AHAND_OWNER, "sign as the ahand.eth owner: --account default --sender 0x830b...8434");
    }
}

/// Run A: the verifier's whole subtree in one run of the ahand.eth owner's keystore (one password, eight transactions).
///   JUDGE_ID=<J_id address> [JUDGE_GUARDS=<guard factory on Base Sepolia>]
///   forge script --root periphery periphery/script/DeployJudgeEns.s.sol:DeployJudgeEns --rpc-url <sepolia>
///     --account default --sender <owner> --broadcast --skip-simulation --slow --optimize --optimizer-runs 200
/// 1. the verifier's UserRegistry, {owner: ALL}       2. its PermissionedResolver, {owner: ALL}, with agent-context
/// 3. setParent(ahand.eth registry, LABEL)            4. HandSpawner: judge J_id, admin the owner, parent LABEL
/// 5. REGISTRAR for the spawner on the registry
/// 6. one resolver multicall: addr(60) = J_id; J_id may write ahand.instance and ahand.demo; ahand.spawner; ahand.guards if given
/// 7. LABEL registered in the ahand.eth registry to the owner, with that registry and resolver, until JudgeEns.EXPIRY
/// 8. one ahand.eth resolver multicall: addr(Base Sepolia) = Core, ahand.token = USDC on Base Sepolia
contract DeployJudgeEns is JudgeEnsLive {
    string constant AGENT_CONTEXT =
        "aHand sealed reader: a verifier in a TDX enclave that reads answers sealed to it and pays the best one on Base. Check its quote at agent-endpoint[web]/v1/attest.";

    function run() external {
        onlyOwner();
        address owner = msg.sender;
        address judgeId = vm.envAddress("JUDGE_ID");
        address guards = vm.envOr("JUDGE_GUARDS", address(0));
        IAhandRegistry ahand = IAhandRegistry(JudgeEns.AHAND_REGISTRY);
        require(ahand.getSubregistry(JudgeEns.LABEL) == address(0), "the label is already registered under ahand.eth");

        vm.startBroadcast(owner);
        (address registry, address resolver) = deployNameContracts(owner);
        HandSpawner spawner = new HandSpawner(
            IVerifiableFactory(EnsV2Sepolia.FACTORY),
            EnsV2Sepolia.RESOLVER_IMPL,
            IJudgeRegistry(registry),
            judgeId,
            JudgeEns.BASE_CHAIN_ID,
            JudgeEns.CORE,
            owner,
            JudgeEns.LABEL
        );
        IJudgeUserRegistry(registry).grantRootRoles(JudgeEns.ROLE_REGISTRAR, address(spawner));
        IJudgeResolver(resolver).multicall(judgeRecords(JudgeEns.dns(), judgeId, address(spawner), guards));
        ahand.register(JudgeEns.LABEL, owner, registry, resolver, 0, JudgeEns.EXPIRY);
        IJudgeResolver(JudgeEns.AHAND_RESOLVER).multicall(ahandRecords());
        vm.stopBroadcast();

        console.log(string.concat(JudgeEns.LABEL, ".ahand.eth"));
        console.log("registry", registry);
        console.log("resolver", resolver);
        console.log("HandSpawner", address(spawner));
    }

    /// The registry and the resolver, each {owner: ALL} only, the resolver with agent-context; then setParent, so the
    /// canonical name reads both ways once LABEL is registered in the ahand.eth registry.
    function deployNameContracts(address owner) internal returns (address registry, address resolver) {
        RoleGrant[] memory grants = new RoleGrant[](1);
        grants[0] = RoleGrant(owner, JudgeEns.ALL_ROLES);
        bytes[] memory init = new bytes[](1);
        init[0] = abi.encodeCall(IJudgeResolver.setText, (JudgeEns.dns(), "agent-context", AGENT_CONTEXT));
        IVerifiableFactory vf = IVerifiableFactory(EnsV2Sepolia.FACTORY);
        registry = vf.deployProxy(
            EnsV2Sepolia.REGISTRY_IMPL,
            uint256(keccak256(abi.encode(keccak256("UserRegistry"), JudgeEns.node(), uint256(0)))),
            abi.encodeCall(IJudgeUserRegistry.initialize, (grants))
        );
        resolver = vf.deployProxy(
            EnsV2Sepolia.RESOLVER_IMPL,
            uint256(keccak256(abi.encode(keccak256("JudgeResolver"), JudgeEns.node(), uint256(0)))),
            abi.encodeCall(IJudgeResolver.initialize, (grants, init))
        );
        IJudgeUserRegistry(registry).setParent(JudgeEns.AHAND_REGISTRY, JudgeEns.LABEL);
    }

    /// addr(60) = J_id; J_id's two setter grants (per text key, on every node of this resolver, no admin bit);
    /// ahand.spawner; ahand.guards when known.
    function judgeRecords(bytes memory name, address judgeId, address spawner, address guards) internal pure returns (bytes[] memory calls) {
        calls = new bytes[](guards == address(0) ? 4 : 5);
        calls[0] = abi.encodeCall(IJudgeResolver.setAddress, (name, 60, abi.encodePacked(judgeId)));
        calls[1] = abi.encodeCall(IJudgeResolver.grantSetterRoles, (abi.encodeCall(IJudgeResolver.setText, (bytes(""), "ahand.instance", "")), judgeId));
        calls[2] = abi.encodeCall(IJudgeResolver.grantSetterRoles, (abi.encodeCall(IJudgeResolver.setText, (bytes(""), "ahand.demo", "")), judgeId));
        calls[3] = abi.encodeCall(IJudgeResolver.setText, (name, "ahand.spawner", JudgeEns.lower(spawner)));
        if (guards != address(0)) calls[4] = abi.encodeCall(IJudgeResolver.setText, (name, "ahand.guards", JudgeEns.onBase(guards)));
    }

    /// Core as ahand.eth's Base Sepolia address, USDC as ahand.token.
    function ahandRecords() internal pure returns (bytes[] memory calls) {
        calls = new bytes[](2);
        calls[0] = abi.encodeCall(IJudgeResolver.setAddress, (JudgeEns.AHAND_DNS, JudgeEns.BASE_COIN_TYPE, abi.encodePacked(JudgeEns.CORE)));
        calls[1] = abi.encodeCall(IJudgeResolver.setText, (JudgeEns.AHAND_DNS, "ahand.token", JudgeEns.onBase(JudgeEns.BASE_USDC)));
    }
}

/// Run B, once the CVM exists: the verifier's URL in the spawner and in agent-endpoint[web], and when given the ENSIP-25
/// link to the agent J_id registered (RegisterJudgeAgent) and ahand.guards. One password, two transactions.
///   JUDGE_ENDPOINT=<https://… without a trailing slash> [AGENT_ID=<id>] [JUDGE_GUARDS=<factory>]
///   forge script --root periphery periphery/script/DeployJudgeEns.s.sol:ConnectJudgeEns --rpc-url <sepolia>
///     --account default --sender <owner> --broadcast --skip-simulation --slow --optimize --optimizer-runs 200
/// Run it again with a new JUDGE_ENDPOINT after a new CVM, until the freeze.
contract ConnectJudgeEns is JudgeEnsLive {
    function run() external {
        onlyOwner();
        (, IJudgeResolver resolver, HandSpawner spawner) = live();
        string memory url = vm.envString("JUDGE_ENDPOINT");
        require(bytes(url).length > 8 && bytes(url)[bytes(url).length - 1] != "/", "JUDGE_ENDPOINT: a base URL without a trailing slash");
        uint256 agentId = vm.envOr("AGENT_ID", type(uint256).max);
        address guards = vm.envOr("JUDGE_GUARDS", address(0));
        bytes memory name = JudgeEns.dns();
        bytes[] memory calls = new bytes[](1 + (agentId != type(uint256).max ? 1 : 0) + (guards != address(0) ? 1 : 0));
        uint256 i;
        calls[i++] = abi.encodeCall(IJudgeResolver.setText, (name, "agent-endpoint[web]", url));
        if (agentId != type(uint256).max) calls[i++] = abi.encodeCall(IJudgeResolver.setText, (name, JudgeEns.agentRegistrationKey(agentId), "1"));
        if (guards != address(0)) calls[i++] = abi.encodeCall(IJudgeResolver.setText, (name, "ahand.guards", JudgeEns.onBase(guards)));

        vm.startBroadcast(msg.sender);
        spawner.setEndpoint(url);
        resolver.multicall(calls);
        vm.stopBroadcast();
        console.log("endpoint", url);
        if (agentId != type(uint256).max) console.log("ENSIP-25", JudgeEns.agentRegistrationKey(agentId));
    }
}
