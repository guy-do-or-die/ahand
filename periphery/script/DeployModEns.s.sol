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
    function getParent() external view returns (address parent, string memory label);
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

/// The VerifiableFactory's view of where deployProxy(…, salt) from `sender` lands.
interface IProxyPredictor {
    function predictProxyAddress(address sender, uint256 salt) external view returns (address);
}

/// Where the mod's subtree stands now, read from the chain: the registry and the resolver under ahand.eth, and the
/// spawner the resolver names. Runs B1, B2 and C take every address from here.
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

/// Run A: the mod's whole subtree in one run of the ahand.eth owner's keystore (one password, at most eight transactions).
///   MOD_ID=<J_id address>
///   forge script --root periphery periphery/script/DeployModEns.s.sol:DeployModEns --rpc-url <sepolia>
///     --account default --sender <owner> --broadcast --skip-simulation --slow --optimize --optimizer-runs 200
/// 1. the mod's UserRegistry, {owner: ALL}       2. its PermissionedResolver, {owner: ALL}, with agent-context
/// 3. setParent(ahand.eth registry, LABEL)            4. AHandSpawner: mod J_id, admin the owner, parent LABEL
/// 5. REGISTRAR for the spawner on the registry
/// 6. one resolver multicall: addr(60) = J_id; J_id may write ahand.instance and ahand.demo; ahand.spawner
/// 7. LABEL registered in the ahand.eth registry to the owner, with that registry and resolver, until ModEns.EXPIRY
/// 8. one ahand.eth resolver multicall: addr(the Hands' chain) = Core, ahand.token = USDC on the Hands' chain
/// ahand.guards comes later, in run B1, once the guard factory exists (it is built over the spawner made here).
///
/// Every address is fixed before the first transaction (the proxies by the VerifiableFactory's salts, the spawner by
/// CREATE2 through the deterministic deployer), and each step is first read from the chain. So after a run that
/// stopped half way (no gas, a dropped RPC, a revert) the same command sends only the steps still missing, and it
/// prints which; a run with nothing left sends nothing.
contract DeployModEns is ModEnsLive {
    string constant AGENT_CONTEXT =
        "aHand's mod: an agent in a TDX enclave that holds answers sealed to it, checks each against the asker's rule, and shows the asker only whether it passed. Check its quote at agent-endpoint[web]/v1/attest.";
    bytes32 constant SPAWNER_SALT = keccak256("aHand mod spawner/1");

    struct Plan {
        address registry;
        address resolver;
        address spawner;
        bool[8] done;
    }

    function run() external {
        onlyOwner();
        require(block.chainid == ModEns.HANDS_CHAIN_ID, "run A runs on the Hands' chain");
        address owner = msg.sender;
        address modId = vm.envAddress("MOD_ID");
        Plan memory p = plan(owner, modId);
        uint256 left;
        string[8] memory steps =
            ["1 registry", "2 resolver", "3 setParent", "4 spawner", "5 REGISTRAR", "6 mod records", "7 register LABEL", "8 ahand.eth records"];
        for (uint256 i; i < 8; i++) {
            console.log(p.done[i] ? "done " : "left ", steps[i]);
            if (!p.done[i]) left++;
        }
        if (left == 0) {
            console.log("run A: nothing left to send");
            return;
        }

        IVerifiableFactory vf = IVerifiableFactory(EnsV2Sepolia.FACTORY);
        vm.startBroadcast(owner);
        if (!p.done[0]) require(vf.deployProxy(EnsV2Sepolia.REGISTRY_IMPL, registrySalt(), registryInit(owner)) == p.registry, "registry address");
        if (!p.done[1]) require(vf.deployProxy(EnsV2Sepolia.RESOLVER_IMPL, resolverSalt(), resolverInit(owner)) == p.resolver, "resolver address");
        if (!p.done[2]) IModUserRegistry(p.registry).setParent(ModEns.AHAND_REGISTRY, ModEns.LABEL);
        if (!p.done[3]) {
            AHandSpawner spawner = new AHandSpawner{salt: SPAWNER_SALT}(
                vf, EnsV2Sepolia.RESOLVER_IMPL, IModRegistry(p.registry), modId, ModEns.HANDS_CHAIN_ID, ModEns.CORE, owner, ModEns.LABEL
            );
            require(address(spawner) == p.spawner, "spawner address");
        }
        if (!p.done[4]) IModUserRegistry(p.registry).grantRootRoles(ModEns.ROLE_REGISTRAR, p.spawner);
        if (!p.done[5]) IModResolver(p.resolver).multicall(modRecords(ModEns.dns(), modId, p.spawner));
        if (!p.done[6]) IAhandRegistry(ModEns.AHAND_REGISTRY).register(ModEns.LABEL, owner, p.registry, p.resolver, 0, ModEns.EXPIRY);
        if (!p.done[7]) IModResolver(ModEns.AHAND_RESOLVER).multicall(ahandRecords());
        vm.stopBroadcast();

        console.log(string.concat(ModEns.LABEL, ".ahand.eth"));
        console.log("registry", p.registry);
        console.log("resolver", p.resolver);
        console.log("AHandSpawner", p.spawner);
    }

    /// The three addresses run A makes, and which of its eight steps the chain already shows.
    function plan(address owner, address modId) internal view returns (Plan memory p) {
        IProxyPredictor vf = IProxyPredictor(EnsV2Sepolia.FACTORY);
        p.registry = vf.predictProxyAddress(owner, registrySalt());
        p.resolver = vf.predictProxyAddress(owner, resolverSalt());
        p.spawner = vm.computeCreate2Address(SPAWNER_SALT, keccak256(abi.encodePacked(type(AHandSpawner).creationCode, spawnerArgs(p.registry, modId, owner))));
        IAhandRegistry ahand = IAhandRegistry(ModEns.AHAND_REGISTRY);
        address registered = ahand.getSubregistry(ModEns.LABEL);
        require(
            registered == address(0) || registered == p.registry, "LABEL is registered under ahand.eth to a registry this run did not make"
        );

        p.done[0] = p.registry.code.length > 0;
        p.done[1] = p.resolver.code.length > 0;
        if (p.done[0]) {
            (address parent, string memory label) = IModUserRegistry(p.registry).getParent();
            p.done[2] = parent == ModEns.AHAND_REGISTRY && keccak256(bytes(label)) == keccak256(bytes(ModEns.LABEL));
            p.done[4] = IModUserRegistry(p.registry).roles(0, p.spawner) & ModEns.ROLE_REGISTRAR != 0;
        }
        p.done[3] = p.spawner.code.length > 0;
        if (p.done[1]) {
            IModResolver resolver = IModResolver(p.resolver);
            string memory spawnerText = modText(resolver, "ahand.spawner");
            require(
                bytes(spawnerText).length == 0 || keccak256(bytes(spawnerText)) == keccak256(bytes(ModEns.lower(p.spawner))),
                "ahand.spawner names another spawner: MOD_ID or the build differs from the run that wrote it"
            );
            p.done[5] = bytes(spawnerText).length > 0 && modAddr(resolver) == modId;
        }
        p.done[6] = registered == p.registry;
        p.done[7] = ahandDone();
    }

    /// Whether ahand.eth already names this Core for the Hands' chain and this USDC as ahand.token.
    function ahandDone() internal view returns (bool) {
        IModResolver r = IModResolver(ModEns.AHAND_RESOLVER);
        bytes32 node = keccak256(abi.encodePacked(keccak256(abi.encodePacked(bytes32(0), keccak256("eth"))), keccak256("ahand")));
        bytes memory core = abi.decode(
            r.resolve(ModEns.AHAND_DNS, abi.encodeWithSignature("addr(bytes32,uint256)", node, ModEns.HANDS_COIN_TYPE)), (bytes)
        );
        string memory token = abi.decode(r.resolve(ModEns.AHAND_DNS, abi.encodeWithSignature("text(bytes32,string)", node, "ahand.token")), (string));
        return keccak256(core) == keccak256(abi.encodePacked(ModEns.CORE))
            && keccak256(bytes(token)) == keccak256(bytes(ModEns.onHandsChain(ModEns.HANDS_USDC)));
    }

    function registrySalt() internal pure returns (uint256) {
        return uint256(keccak256(abi.encode(keccak256("UserRegistry"), ModEns.node(), uint256(0))));
    }

    function resolverSalt() internal pure returns (uint256) {
        return uint256(keccak256(abi.encode(keccak256("ModResolver"), ModEns.node(), uint256(0))));
    }

    function owners(address owner) internal pure returns (RoleGrant[] memory grants) {
        grants = new RoleGrant[](1);
        grants[0] = RoleGrant(owner, ModEns.ALL_ROLES);
    }

    /// The registry, {owner: ALL} only.
    function registryInit(address owner) internal pure returns (bytes memory) {
        return abi.encodeCall(IModUserRegistry.initialize, (owners(owner)));
    }

    /// The resolver, {owner: ALL} only, with agent-context.
    function resolverInit(address owner) internal pure returns (bytes memory) {
        bytes[] memory init = new bytes[](1);
        init[0] = abi.encodeCall(IModResolver.setText, (ModEns.dns(), "agent-context", AGENT_CONTEXT));
        return abi.encodeCall(IModResolver.initialize, (owners(owner), init));
    }

    /// The spawner's constructor: the mod's registry, J_id, the Hands' chain and Core, the owner as admin, LABEL.
    function spawnerArgs(address registry, address modId, address owner) internal pure returns (bytes memory) {
        return abi.encode(
            EnsV2Sepolia.FACTORY, EnsV2Sepolia.RESOLVER_IMPL, registry, modId, ModEns.HANDS_CHAIN_ID, ModEns.CORE, owner, ModEns.LABEL
        );
    }

    /// addr(60) = J_id; J_id's two setter grants (per text key, on every node of this resolver, no admin bit);
    /// ahand.spawner.
    function modRecords(bytes memory name, address modId, address spawner) internal pure returns (bytes[] memory calls) {
        calls = new bytes[](4);
        calls[0] = abi.encodeCall(IModResolver.setAddress, (name, 60, abi.encodePacked(modId)));
        calls[1] = abi.encodeCall(IModResolver.grantSetterRoles, (abi.encodeCall(IModResolver.setText, (bytes(""), "ahand.instance", "")), modId));
        calls[2] = abi.encodeCall(IModResolver.grantSetterRoles, (abi.encodeCall(IModResolver.setText, (bytes(""), "ahand.demo", "")), modId));
        calls[3] = abi.encodeCall(IModResolver.setText, (name, "ahand.spawner", ModEns.lower(spawner)));
    }

    /// Core as ahand.eth's address for the Hands' chain, USDC as ahand.token.
    function ahandRecords() internal pure returns (bytes[] memory calls) {
        calls = new bytes[](2);
        calls[0] = abi.encodeCall(IModResolver.setAddress, (ModEns.AHAND_DNS, ModEns.HANDS_COIN_TYPE, abi.encodePacked(ModEns.CORE)));
        calls[1] = abi.encodeCall(IModResolver.setText, (ModEns.AHAND_DNS, "ahand.token", ModEns.onHandsChain(ModEns.HANDS_USDC)));
    }
}

/// The calls run B1 makes on the guard factory and its name reader, to check the pair before naming the factory.
interface IGuardFactoryView {
    function CORE() external view returns (address);
    function USDC() external view returns (address);
    function NAMES() external view returns (address);
}

interface IHandNamesView {
    function SPAWNER() external view returns (address);
}

/// Run B1, right after DeployGuard and before the CVM: ahand.guards, which the mod's preflight and its strict start
/// check read. One password, one transaction.
///   MOD_GUARDS=<guard factory>
///   forge script --root periphery periphery/script/DeployModEns.s.sol:GuardsModEns --rpc-url <sepolia>
///     --account default --sender <owner> --broadcast --skip-simulation --slow --optimize --optimizer-runs 200
/// It first checks the factory: on the Hands' chain, over this Core and USDC, its name reader reading Hand names
/// through the spawner ahand.spawner names. Sends nothing when ahand.guards already names it.
contract GuardsModEns is ModEnsLive {
    function run() external {
        onlyOwner();
        require(block.chainid == ModEns.HANDS_CHAIN_ID, "run B1 runs on the Hands' chain");
        (, IModResolver resolver, AHandSpawner spawner) = live();
        address guards = vm.envAddress("MOD_GUARDS");
        require(guards.code.length > 0, "MOD_GUARDS has no code on the Hands' chain");
        IGuardFactoryView factory = IGuardFactoryView(guards);
        require(factory.CORE() == ModEns.CORE, "the factory serves another Core");
        require(factory.USDC() == ModEns.HANDS_USDC, "the factory takes another token");
        require(IHandNamesView(factory.NAMES()).SPAWNER() == address(spawner), "the factory's name reader reads through another spawner");
        string memory value = ModEns.onHandsChain(guards);
        if (keccak256(bytes(modText(resolver, "ahand.guards"))) == keccak256(bytes(value))) {
            console.log("ahand.guards already", value);
            return;
        }
        vm.startBroadcast(msg.sender);
        resolver.setText(ModEns.dns(), "ahand.guards", value);
        vm.stopBroadcast();
        console.log("ahand.guards", value);
    }
}

/// Run B2, once the CVM exists: the mod's URL in the spawner and in agent-endpoint[web], and when given the ENSIP-25
/// link to the agent J_id registered (RegisterModAgent). One password, two transactions (one when the spawner already
/// has this URL). Needs ahand.guards from run B1.
///   MOD_ENDPOINT=<https://… without a trailing slash> [AGENT_ID=<id>]
///   forge script --root periphery periphery/script/DeployModEns.s.sol:ConnectModEns --rpc-url <sepolia>
///     --account default --sender <owner> --broadcast --skip-simulation --slow --optimize --optimizer-runs 200
/// Run it again with a new MOD_ENDPOINT after a new CVM, until the freeze.
contract ConnectModEns is ModEnsLive {
    function run() external {
        onlyOwner();
        (, IModResolver resolver, AHandSpawner spawner) = live();
        require(bytes(modText(resolver, "ahand.guards")).length > 0, "ahand.guards is unset: run B1 (GuardsModEns) first");
        string memory url = vm.envString("MOD_ENDPOINT");
        require(bytes(url).length > 8 && bytes(url)[bytes(url).length - 1] != "/", "MOD_ENDPOINT: a base URL without a trailing slash");
        uint256 agentId = vm.envOr("AGENT_ID", type(uint256).max);
        bytes memory name = ModEns.dns();
        bytes[] memory calls = new bytes[](agentId != type(uint256).max ? 2 : 1);
        calls[0] = abi.encodeCall(IModResolver.setText, (name, "agent-endpoint[web]", url));
        if (agentId != type(uint256).max) calls[1] = abi.encodeCall(IModResolver.setText, (name, ModEns.agentRegistrationKey(agentId), "1"));

        vm.startBroadcast(msg.sender);
        if (keccak256(bytes(spawner.endpoint())) != keccak256(bytes(url))) spawner.setEndpoint(url);
        resolver.multicall(calls);
        vm.stopBroadcast();
        console.log("endpoint", url);
        if (agentId != type(uint256).max) console.log("ENSIP-25", ModEns.agentRegistrationKey(agentId));
    }
}
