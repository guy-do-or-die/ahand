// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {EnsV2Sepolia} from "./RegisterAhandEth.s.sol";
import {HandSpawner, IVerifiableFactory, IJudgeRegistry, RoleGrant} from "../src/HandSpawner.sol";

/// The verifier's subtree under ahand.eth on Ethereum Sepolia. LABEL is the one place its name is set.
library JudgeEns {
    /// The verifier's label under ahand.eth; every script and the spawner take the name from here. Keep it equal to
    /// JUDGE_NAME in packages/sdk/src/guard-names.ts.
    string constant LABEL = "judge";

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
    function text(bytes32 node, string calldata key) external view returns (string memory);
}

/// judge-admin's set-up of the verifier's subtree (spec §4.0 steps 1–4 and 7). Each function is one run:
///   forge script script/DeployJudgeEns.s.sol --sig "<fn>()" --rpc-url sepolia --private-key $JUDGE_ADMIN_KEY --broadcast --skip-simulation
/// run():      the registry and the resolver, both with {ahand.eth owner: ALL, judge-admin: ALL}; setParent(ahand registry, LABEL)
/// judgeKey(): addr(60) = JUDGE_ID; JUDGE_ID may write ahand.instance and ahand.demo on this resolver
/// spawner():  HandSpawner with JUDGE_ID as judge; REGISTRAR for it on the registry; text ahand.spawner
/// records():  whichever of JUDGE_ENDPOINT (base URL without a trailing slash: agent-endpoint[web] and, with
///             JUDGE_SPAWNER, the spawner's endpoint), JUDGE_GUARDS
///             (the guard factory on Base, ahand.guards) and agent-context are set
contract DeployJudgeEns is Script {
    string constant AGENT_CONTEXT =
        "aHand sealed reader: a verifier in a TDX enclave that reads answers sealed to it and pays the best one on Base. Check its quote at agent-endpoint[web]/v1/attest.";

    function run() external {
        address admin = msg.sender;
        RoleGrant[] memory grants = new RoleGrant[](2);
        grants[0] = RoleGrant(JudgeEns.AHAND_OWNER, JudgeEns.ALL_ROLES);
        grants[1] = RoleGrant(admin, JudgeEns.ALL_ROLES);
        uint256 registrySalt = uint256(keccak256(abi.encode(keccak256("UserRegistry"), JudgeEns.node(), uint256(0))));
        uint256 resolverSalt = uint256(keccak256(abi.encode(keccak256("JudgeResolver"), JudgeEns.node(), uint256(0))));
        bytes[] memory calls = new bytes[](1);
        calls[0] = abi.encodeCall(IJudgeResolver.setText, (JudgeEns.dns(), "agent-context", AGENT_CONTEXT));

        vm.startBroadcast(admin);
        IVerifiableFactory vf = IVerifiableFactory(EnsV2Sepolia.FACTORY);
        address registry = vf.deployProxy(EnsV2Sepolia.REGISTRY_IMPL, registrySalt, abi.encodeCall(IJudgeUserRegistry.initialize, (grants)));
        address resolver = vf.deployProxy(EnsV2Sepolia.RESOLVER_IMPL, resolverSalt, abi.encodeCall(IJudgeResolver.initialize, (grants, calls)));
        // the canonical name reads both ways once the owner registers LABEL in the ahand.eth registry
        IJudgeUserRegistry(registry).setParent(JudgeEns.AHAND_REGISTRY, JudgeEns.LABEL);
        vm.stopBroadcast();

        console.log("label", JudgeEns.LABEL);
        console.log("JUDGE_REGISTRY", registry);
        console.log("JUDGE_RESOLVER", resolver);
    }

    function judgeKey() external {
        IJudgeResolver resolver = IJudgeResolver(vm.envAddress("JUDGE_RESOLVER"));
        address judgeId = vm.envAddress("JUDGE_ID");
        vm.startBroadcast(msg.sender);
        resolver.setAddress(JudgeEns.dns(), 60, abi.encodePacked(judgeId));
        // a setter grant is per text key on every node of this resolver, and carries no admin bit
        resolver.grantSetterRoles(abi.encodeCall(IJudgeResolver.setText, (bytes(""), "ahand.instance", "")), judgeId);
        resolver.grantSetterRoles(abi.encodeCall(IJudgeResolver.setText, (bytes(""), "ahand.demo", "")), judgeId);
        vm.stopBroadcast();
        console.log("addr(60) and ahand.instance, ahand.demo writer", judgeId);
    }

    function spawner() external {
        address registry = vm.envAddress("JUDGE_REGISTRY");
        IJudgeResolver resolver = IJudgeResolver(vm.envAddress("JUDGE_RESOLVER"));
        address judgeId = vm.envAddress("JUDGE_ID");
        vm.startBroadcast(msg.sender);
        HandSpawner s = new HandSpawner(
            IVerifiableFactory(EnsV2Sepolia.FACTORY),
            EnsV2Sepolia.RESOLVER_IMPL,
            IJudgeRegistry(registry),
            judgeId,
            JudgeEns.BASE_CHAIN_ID,
            JudgeEns.CORE,
            msg.sender,
            JudgeEns.LABEL
        );
        IJudgeUserRegistry(registry).grantRootRoles(JudgeEns.ROLE_REGISTRAR, address(s));
        resolver.setText(JudgeEns.dns(), "ahand.spawner", vm.toString(address(s)));
        vm.stopBroadcast();
        console.log("HandSpawner", address(s));
    }

    function records() external {
        IJudgeResolver resolver = IJudgeResolver(vm.envAddress("JUDGE_RESOLVER"));
        string memory url = vm.envOr("JUDGE_ENDPOINT", string(""));
        address guards = vm.envOr("JUDGE_GUARDS", address(0));
        address spawnerAddr = vm.envOr("JUDGE_SPAWNER", address(0));
        bytes memory name = JudgeEns.dns();
        uint256 n = (bytes(url).length > 0 ? 1 : 0) + (guards != address(0) ? 1 : 0);
        bytes[] memory calls = new bytes[](n);
        uint256 i;
        if (bytes(url).length > 0) calls[i++] = abi.encodeCall(IJudgeResolver.setText, (name, "agent-endpoint[web]", url));
        if (guards != address(0)) calls[i++] = abi.encodeCall(IJudgeResolver.setText, (name, "ahand.guards", JudgeEns.onBase(guards)));
        vm.startBroadcast(msg.sender);
        if (n > 0) resolver.multicall(calls);
        if (bytes(url).length > 0 && spawnerAddr != address(0)) HandSpawner(spawnerAddr).setEndpoint(url);
        vm.stopBroadcast();
        console.log("records written", n);
    }
}
