// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// One role grant, as ENSv2's EnhancedAccessControl takes it in initialize().
struct RoleGrant {
    address account;
    uint256 roleBitmap;
}

/// ENSv2 VerifiableFactory: deploys an ERC-1967 proxy at a CREATE2 address and calls it once.
interface IVerifiableFactory {
    function deployProxy(address implementation, uint256 salt, bytes calldata data) external returns (address);
}

/// ENSv2 PermissionedResolver, only the calls the spawner makes.
interface IHandResolver {
    function initialize(RoleGrant[] calldata grants, bytes[] calldata calls) external;
    function setAddress(bytes calldata name, uint256 coinType, bytes calldata value) external;
    function setText(bytes calldata name, string calldata key, string calldata value) external;
    function revokeRootRoles(uint256 roleBitmap, address account) external returns (bool);
}

/// ENSv2 UserRegistry, only register(); the spawner holds ROLE_REGISTRAR on the mod registry and nothing else.
interface IModRegistry {
    function register(string calldata label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry)
        external
        returns (uint256 tokenId);
}

/// An ENSv2 registry's place in the tree: its parent registry and its label there, and a label's expiry.
interface IRegistryTree {
    function getParent() external view returns (address parent, string memory label);
    function getSubregistry(string calldata label) external view returns (address);
    function getExpiry(uint256 anyId) external view returns (uint64);
}

/// Names every guarded Hand under the mod's name, mod.ahand.eth below: h<handsChainId>-<core8>-<handId>.mod.ahand.eth,
/// where core8 is the first 4 bytes of the Core's address in lowercase hex. A spawner serves one Core: a new Core on the
/// same chain restarts its Hand ids, and its own spawner then names them under other labels, so they never meet a live
/// name of the old Core. Readers take the label from labelOf(), never build it themselves.
/// For each Hand it deploys a PermissionedResolver, writes the mod's keys and the Hand's facts once, drops every
/// role on that resolver, and registers the name to the mod's instance key K with no token roles and the Hand's
/// expiry. Nobody can change those records later; the mod registry's root can still unregister the name or point it
/// at another resolver, which a checking helper reads as a refusal. Only the mod key spawns; the admin may change the
/// mod and the endpoint until freeze(), then nothing here changes.
///
/// Limit: the mod key may name any handId, including one its Core has not reached yet, with records of its choosing,
/// for at most MAX_LIFETIME. A checking helper refuses such a name (its K, guard or expiry differ from the Hand's), so
/// this is a refusal, never a leak. The root of the mod registry (the ahand.eth owner) clears a squatted name with
/// unregister(); the spawner then names the Hand again on the next spawn, as it does after a name expires.
contract AHandSpawner {
    /// Every base role and every admin role, as ENSv2 writes ALL.
    uint256 internal constant ALL_ROLES = 0x1111111111111111111111111111111111111111111111111111111111111111;
    /// The longest a Hand's name may live, the same bound Core puts on a Hand's expiry.
    uint64 public constant MAX_LIFETIME = 180 days;
    /// ".ahand.eth" in DNS wire format, the end of every Hand's name.
    bytes internal constant AHAND_ETH_DNS = hex"056168616e640365746800";

    IVerifiableFactory public immutable FACTORY;
    address public immutable RESOLVER_IMPL;
    IModRegistry public immutable REGISTRY;
    /// Chain id of the Hands' Core (Ethereum Sepolia, or Base by deployment); with the Core's first 4 bytes, part of
    /// each label, so a later Core or chain never meets a live name.
    uint256 public immutable HANDS_CHAIN_ID;
    /// The one Core whose Hands this spawner names: in each label and in ahand.hand.
    address public immutable CORE;
    address public immutable ADMIN;
    /// The mod's name under ahand.eth (e.g. "mod"), whose registry this spawner registers in.
    string public parentLabel;
    /// ".<parentLabel>.ahand.eth" in DNS wire format, after each Hand's own label.
    bytes internal _parentDns;

    address public mod;
    /// The mod's base URL without a trailing slash; each Hand's agent-endpoint[web] is <endpoint>/v1/hands/<chain>/<id>.
    string public endpoint;
    bool public frozen;
    /// Resolver of the newest name spawned for a Hand of CORE; a helper requires the registry to still point there.
    mapping(uint256 handId => address) public resolverOf;
    uint256 internal _nonce;

    event ModSet(address mod);
    event EndpointSet(string endpoint);
    event Frozen();
    event Spawned(uint256 indexed handId, string label, address resolver, address k, uint64 expiry);

    error NotAdmin();
    error NotMod();
    error IsFrozen();
    error NoEndpoint();
    error BadExpiry(uint64 expiry);
    error ZeroAddress();
    error BadLabel();
    error OutlivesParent(uint64 expiry, uint64 parentExpiry);
    error NotInTree(address registry);

    constructor(
        IVerifiableFactory factory,
        address resolverImpl,
        IModRegistry modRegistry,
        address modId,
        uint256 handsChainId,
        address core,
        address admin,
        string memory parent
    ) {
        if (address(factory) == address(0) || resolverImpl == address(0) || address(modRegistry) == address(0)) revert ZeroAddress();
        if (modId == address(0) || core == address(0) || admin == address(0)) revert ZeroAddress();
        FACTORY = factory;
        RESOLVER_IMPL = resolverImpl;
        REGISTRY = modRegistry;
        HANDS_CHAIN_ID = handsChainId;
        CORE = core;
        ADMIN = admin;
        if (bytes(parent).length == 0 || bytes(parent).length > 63) revert BadLabel();
        parentLabel = parent;
        _parentDns = abi.encodePacked(uint8(bytes(parent).length), bytes(parent), AHAND_ETH_DNS);
        mod = modId;
        emit ModSet(modId);
    }

    modifier onlyAdminUnfrozen() {
        if (msg.sender != ADMIN) revert NotAdmin();
        if (frozen) revert IsFrozen();
        _;
    }

    function setMod(address j) external onlyAdminUnfrozen {
        if (j == address(0)) revert ZeroAddress();
        mod = j;
        emit ModSet(j);
    }

    function setEndpoint(string calldata url) external onlyAdminUnfrozen {
        if (bytes(url).length == 0) revert NoEndpoint();
        endpoint = url;
        emit EndpointSet(url);
    }

    /// After this the mod key and the endpoint never change.
    function freeze() external onlyAdminUnfrozen {
        if (bytes(endpoint).length == 0) revert NoEndpoint();
        frozen = true;
        emit Frozen();
    }

    /// The Hand's label, h<handsChainId>-<core8>-<handId>, e.g. h11155111-a04fbac5-7.
    function labelOf(uint256 handId) public view returns (string memory) {
        bytes memory core8 = bytes(_hex(abi.encodePacked(bytes4(bytes20(CORE)))));
        bytes memory bare = new bytes(8);
        for (uint256 i; i < 8; i++) bare[i] = core8[i + 2];
        return string.concat("h", _dec(HANDS_CHAIN_ID), "-", string(bare), "-", _dec(handId));
    }

    /// The Hand's full name in DNS wire format, as resolvers key their records.
    function dnsNameOf(uint256 handId) public view returns (bytes memory) {
        bytes memory label = bytes(labelOf(handId));
        return abi.encodePacked(uint8(label.length), label, _parentDns);
    }

    /// Names the Hand: k is the mod's instance key (addr 60 and the name's owner), n its Nostr inbox key,
    /// guard the Hand's guard clone, ruleHash the hidden rule's hash, compose the mod image's compose hash.
    function spawn(uint256 handId, uint64 expiry, address k, bytes32 n, address guard, bytes32 ruleHash, bytes32 compose)
        external
        returns (address resolver)
    {
        if (msg.sender != mod) revert NotMod();
        if (k == address(0) || guard == address(0)) revert ZeroAddress();
        if (expiry <= block.timestamp || expiry > block.timestamp + MAX_LIFETIME) revert BadExpiry(expiry);
        if (bytes(endpoint).length == 0) revert NoEndpoint();
        uint64 parent = parentExpiry();
        if (expiry > parent) revert OutlivesParent(expiry, parent);

        string memory label = labelOf(handId);
        resolver = _deployResolver(handId, _records(handId, label, k, n, guard, ruleHash, compose));
        // K owns the name with no roles: it cannot change the resolver, renew, transfer or unregister.
        REGISTRY.register(label, k, address(0), resolver, 0, expiry);
        resolverOf[handId] = resolver;
        emit Spawned(handId, label, resolver, k, expiry);
    }

    /// The earliest expiry among the names above a Hand's (<parentLabel>.ahand.eth, ahand.eth, eth), walked up from the
    /// mod registry by getParent(). Past it the UniversalResolver no longer reaches the Hand's name, whatever the name's
    /// own expiry, and the guard's award fails with NameGone; so no Hand's name may outlive it. Each step must also be
    /// the registry its parent points down to, or the walk is not the path a resolver takes.
    function parentExpiry() public view returns (uint64 earliest) {
        earliest = type(uint64).max;
        address registry = address(REGISTRY);
        for (uint256 depth; depth < 8; depth++) {
            (address parent, string memory label) = IRegistryTree(registry).getParent();
            if (parent == address(0)) {
                if (depth == 0) revert NotInTree(registry);
                return earliest;
            }
            if (IRegistryTree(parent).getSubregistry(label) != registry) revert NotInTree(registry);
            uint64 expiry = IRegistryTree(parent).getExpiry(uint256(keccak256(bytes(label))));
            if (expiry < earliest) earliest = expiry;
            registry = parent;
        }
        revert NotInTree(registry);
    }

    /// Deploys the Hand's resolver with its records written in initialize(), then drops the spawner's roles on it:
    /// nobody keeps a role there, so the records and the implementation are fixed for good.
    function _deployResolver(uint256 handId, bytes[] memory calls) private returns (address resolver) {
        RoleGrant[] memory grants = new RoleGrant[](1);
        grants[0] = RoleGrant(address(this), ALL_ROLES);
        uint256 salt = uint256(keccak256(abi.encode(handId, _nonce++)));
        resolver = FACTORY.deployProxy(RESOLVER_IMPL, salt, abi.encodeCall(IHandResolver.initialize, (grants, calls)));
        IHandResolver(resolver).revokeRootRoles(ALL_ROLES, address(this));
    }

    /// The Hand name's eight records, as resolver calls.
    function _records(uint256 handId, string memory label, address k, bytes32 n, address guard, bytes32 ruleHash, bytes32 compose)
        private
        view
        returns (bytes[] memory calls)
    {
        bytes memory name = abi.encodePacked(uint8(bytes(label).length), bytes(label), _parentDns);
        calls = new bytes[](8);
        calls[0] = abi.encodeCall(IHandResolver.setAddress, (name, 60, abi.encodePacked(k)));
        _handRecords(calls, name, handId, guard);
        calls[3] = _text(name, "ahand.inbox", _hex(abi.encodePacked(n)));
        calls[4] = _text(name, "ahand.rule", _hex(abi.encodePacked(ruleHash)));
        calls[5] = _text(name, "ahand.compose", _hex(abi.encodePacked(compose)));
    }

    /// ahand.hand, ahand.guard, agent-endpoint[web] and agent-context: the records built from the Hand's id.
    function _handRecords(bytes[] memory calls, bytes memory name, uint256 handId, address guard) private view {
        string memory chain = _dec(HANDS_CHAIN_ID);
        string memory id = _dec(handId);
        calls[1] = _text(name, "ahand.hand", string.concat("eip155:", chain, ":", _hex(abi.encodePacked(CORE)), "/", id));
        calls[2] = _text(name, "ahand.guard", _hex(abi.encodePacked(guard)));
        calls[6] = _text(name, "agent-endpoint[web]", string.concat(endpoint, "/v1/hands/", chain, "/", id));
        calls[7] = _text(name, "agent-context", string.concat("aHand's mod for Hand ", id, ". Answers are sealed to its key."));
    }

    function _text(bytes memory name, string memory key, string memory value) private pure returns (bytes memory) {
        return abi.encodeCall(IHandResolver.setText, (name, key, value));
    }

    function _dec(uint256 v) private pure returns (string memory) {
        if (v == 0) return "0";
        uint256 len;
        for (uint256 t = v; t != 0; t /= 10) len++;
        bytes memory b = new bytes(len);
        for (; v != 0; v /= 10) b[--len] = bytes1(uint8(48 + v % 10));
        return string(b);
    }

    /// Lowercase 0x-prefixed hex of raw bytes.
    function _hex(bytes memory data) private pure returns (string memory) {
        bytes16 digits = "0123456789abcdef";
        bytes memory out = new bytes(2 + data.length * 2);
        out[0] = "0";
        out[1] = "x";
        for (uint256 i; i < data.length; i++) {
            out[2 + i * 2] = digits[uint8(data[i]) >> 4];
            out[3 + i * 2] = digits[uint8(data[i]) & 0x0f];
        }
        return string(out);
    }
}
