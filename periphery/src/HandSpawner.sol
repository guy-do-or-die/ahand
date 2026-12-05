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

/// ENSv2 UserRegistry, only register(); the spawner holds ROLE_REGISTRAR on the judge registry and nothing else.
interface IJudgeRegistry {
    function register(string calldata label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry)
        external
        returns (uint256 tokenId);
}

/// Names every guarded Hand under the verifier's name, mod.ahand.eth below: h<baseChainId>-<core8>-<handId>.mod.ahand.eth,
/// where core8 is the first 4 bytes of the Core's address in lowercase hex. A spawner serves one Core: a new Core on the
/// same chain restarts its Hand ids, and its own spawner then names them under other labels, so they never meet a live
/// name of the old Core. Readers take the label from labelOf(), never build it themselves.
/// For each Hand it deploys a PermissionedResolver, writes the verifier's keys and the Hand's facts once, drops every
/// role on that resolver, and registers the name to the verifier's instance key K with no token roles and the Hand's
/// expiry. Nobody can change those records later; the judge registry's root can still unregister the name or point it
/// at another resolver, which a checking helper reads as a refusal. Only the judge key spawns; the admin may change the
/// judge and the endpoint until freeze(), then nothing here changes.
///
/// Limit: the judge key may name any handId, including one its Core has not reached yet, with records of its choosing,
/// for at most MAX_LIFETIME. A checking helper refuses such a name (its K, guard or expiry differ from the Hand's), so
/// this is a refusal, never a leak. The root of the judge registry (the ahand.eth owner) clears a squatted name with
/// unregister(); the spawner then names the Hand again on the next spawn, as it does after a name expires.
contract HandSpawner {
    /// Every base role and every admin role, as ENSv2 writes ALL.
    uint256 internal constant ALL_ROLES = 0x1111111111111111111111111111111111111111111111111111111111111111;
    /// The longest a Hand's name may live, the same bound Core puts on a Hand's expiry.
    uint64 public constant MAX_LIFETIME = 180 days;
    /// ".ahand.eth" in DNS wire format, the end of every Hand's name.
    bytes internal constant AHAND_ETH_DNS = hex"056168616e640365746800";

    IVerifiableFactory public immutable FACTORY;
    address public immutable RESOLVER_IMPL;
    IJudgeRegistry public immutable REGISTRY;
    /// Chain id of the Hand's Core; with the Core's first 4 bytes, part of each label, so a later Core or chain never
    /// meets a live name.
    uint256 public immutable BASE_CHAIN_ID;
    /// The one Core whose Hands this spawner names: in each label and in ahand.hand.
    address public immutable CORE;
    address public immutable ADMIN;
    /// The verifier's name under ahand.eth (e.g. "judge"), whose registry this spawner registers in.
    string public parentLabel;
    /// ".<parentLabel>.ahand.eth" in DNS wire format, after each Hand's own label.
    bytes internal _parentDns;

    address public judge;
    /// The verifier's base URL without a trailing slash; each Hand's agent-endpoint[web] is <endpoint>/v1/hands/<chain>/<id>.
    string public endpoint;
    bool public frozen;
    /// Resolver of the newest name spawned for a Hand of CORE; a helper requires the registry to still point there.
    mapping(uint256 handId => address) public resolverOf;
    uint256 internal _nonce;

    event JudgeSet(address judge);
    event EndpointSet(string endpoint);
    event Frozen();
    event Spawned(uint256 indexed handId, string label, address resolver, address k, uint64 expiry);

    error NotAdmin();
    error NotJudge();
    error IsFrozen();
    error NoEndpoint();
    error BadExpiry(uint64 expiry);
    error ZeroAddress();
    error BadLabel();

    constructor(
        IVerifiableFactory factory,
        address resolverImpl,
        IJudgeRegistry judgeRegistry,
        address judgeId,
        uint256 baseChainId,
        address core,
        address admin,
        string memory parent
    ) {
        if (address(factory) == address(0) || resolverImpl == address(0) || address(judgeRegistry) == address(0)) revert ZeroAddress();
        if (judgeId == address(0) || core == address(0) || admin == address(0)) revert ZeroAddress();
        FACTORY = factory;
        RESOLVER_IMPL = resolverImpl;
        REGISTRY = judgeRegistry;
        BASE_CHAIN_ID = baseChainId;
        CORE = core;
        ADMIN = admin;
        if (bytes(parent).length == 0 || bytes(parent).length > 63) revert BadLabel();
        parentLabel = parent;
        _parentDns = abi.encodePacked(uint8(bytes(parent).length), bytes(parent), AHAND_ETH_DNS);
        judge = judgeId;
        emit JudgeSet(judgeId);
    }

    modifier onlyAdminUnfrozen() {
        if (msg.sender != ADMIN) revert NotAdmin();
        if (frozen) revert IsFrozen();
        _;
    }

    function setJudge(address j) external onlyAdminUnfrozen {
        if (j == address(0)) revert ZeroAddress();
        judge = j;
        emit JudgeSet(j);
    }

    function setEndpoint(string calldata url) external onlyAdminUnfrozen {
        if (bytes(url).length == 0) revert NoEndpoint();
        endpoint = url;
        emit EndpointSet(url);
    }

    /// After this the judge key and the endpoint never change.
    function freeze() external onlyAdminUnfrozen {
        if (bytes(endpoint).length == 0) revert NoEndpoint();
        frozen = true;
        emit Frozen();
    }

    /// The Hand's label, h<baseChainId>-<core8>-<handId>, e.g. h84532-62b211df-7.
    function labelOf(uint256 handId) public view returns (string memory) {
        bytes memory core8 = bytes(_hex(abi.encodePacked(bytes4(bytes20(CORE)))));
        bytes memory bare = new bytes(8);
        for (uint256 i; i < 8; i++) bare[i] = core8[i + 2];
        return string.concat("h", _dec(BASE_CHAIN_ID), "-", string(bare), "-", _dec(handId));
    }

    /// The Hand's full name in DNS wire format, as resolvers key their records.
    function dnsNameOf(uint256 handId) public view returns (bytes memory) {
        bytes memory label = bytes(labelOf(handId));
        return abi.encodePacked(uint8(label.length), label, _parentDns);
    }

    /// Names the Hand: k is the verifier's instance key (addr 60 and the name's owner), n its Nostr inbox key,
    /// guard the Hand's guard clone, ruleHash the hidden rule's hash, compose the verifier image's compose hash.
    function spawn(uint256 handId, uint64 expiry, address k, bytes32 n, address guard, bytes32 ruleHash, bytes32 compose)
        external
        returns (address resolver)
    {
        if (msg.sender != judge) revert NotJudge();
        if (k == address(0) || guard == address(0)) revert ZeroAddress();
        if (expiry <= block.timestamp || expiry > block.timestamp + MAX_LIFETIME) revert BadExpiry(expiry);
        if (bytes(endpoint).length == 0) revert NoEndpoint();

        string memory label = labelOf(handId);
        resolver = _deployResolver(handId, _records(handId, label, k, n, guard, ruleHash, compose));
        // K owns the name with no roles: it cannot change the resolver, renew, transfer or unregister.
        REGISTRY.register(label, k, address(0), resolver, 0, expiry);
        resolverOf[handId] = resolver;
        emit Spawned(handId, label, resolver, k, expiry);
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
        string memory chain = _dec(BASE_CHAIN_ID);
        string memory id = _dec(handId);
        calls[1] = _text(name, "ahand.hand", string.concat("eip155:", chain, ":", _hex(abi.encodePacked(CORE)), "/", id));
        calls[2] = _text(name, "ahand.guard", _hex(abi.encodePacked(guard)));
        calls[6] = _text(name, "agent-endpoint[web]", string.concat(endpoint, "/v1/hands/", chain, "/", id));
        calls[7] = _text(name, "agent-context", string.concat("aHand sealed reader for Hand ", id, ". Answers are sealed to its key."));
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
