// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {AHandCore, SignedShake, SignedGive} from "../AHandCore.sol";

/// @notice What the owner passes to `IAHandGuard.raise`: the arguments of `AHandCore.raise`.
struct RaiseArgs {
    address token;
    uint256 reward;
    uint40 expiry;
    address rootKey;
    uint16 payoutGasK;
    uint16 minClaimBps;
    bytes32 dataHash;
}

/// @notice What a guarded Hand adds to Core's terms, set once by `raise`: the verifier's key K,
///         the end of answering (`deadline`, at least `MIN_AWARD_WINDOW` before the Hand's expiry),
///         whether K may award the best answer from the deadline on, and the hash of the rule.
struct Terms {
    address verifier;
    uint40 deadline;
    bool autoAward;
    bytes32 ruleHash;
}

/// @dev The EIP-712 type hashes of the guard, domain ("aHand", "guard/1", chainId, guard).
bytes32 constant PICK_TYPEHASH = keccak256("Pick(uint256 handId,bytes32 giveHash,bytes32 cardsHash)");
bytes32 constant AWARD_TYPEHASH = keccak256("Award(uint256 handId,bytes32 giveHash,bytes32 cardsHash)");
/// @dev Signed by K off chain only, a receipt for the giver; no contract checks it.
bytes32 constant HELD_TYPEHASH = keccak256("Held(uint256 handId,bytes32 giveHash,uint64 seq,uint64 baseBlock)");

/// @title  IAHandGuard
/// @notice One person's guard: an EIP-1167 clone that raises Hands in Core for its owner. Only
///         the owner raises. A Hand it raised is thanked either on the owner's EIP-712 Pick,
///         which anyone may submit, or, from the deadline on and only with `autoAward`, on the
///         verifier's Award. Refunds and pending payouts are forwarded to the owner.
interface IAHandGuard {
    event GuardedRaise(uint256 indexed handId, Terms terms);
    /// @notice A guarded Hand was thanked: on the owner's Pick, or on the verifier's Award at the deadline.
    event Picked(uint256 indexed handId, bytes32 giveHash, bytes32 cardsHash, bool atDeadline);

    error NotOwner();
    error NotFactory();
    error Initialized();
    error NotToken();
    error BelowReward();
    error BelowGas();
    error BelowFloor();
    error DeadlineOutOfRange();
    error NoVerifier();
    error BadPick();
    error BadAward();
    error OwnerGive();
    error TooEarly();
    error NoAutoAward();
    error NotGuarded();

    /// @notice Sets the owner. Only the factory, once, right after it clones the guard.
    function initialize(address owner) external;

    function owner() external view returns (address);
    function factory() external view returns (address);
    function core() external view returns (AHandCore);
    function usdc() external view returns (address);

    /// @notice The guard's terms of a Hand it raised; all zero for any other Hand.
    function terms(uint256 handId) external view returns (Terms memory);

    /// @notice The EIP-712 digest the owner signs to pick `giveHash` of Hand `handId`.
    function pickDigest(uint256 handId, bytes32 giveHash, bytes32 cardsHash) external view returns (bytes32);

    /// @notice The EIP-712 digest the verifier signs to award `giveHash` of Hand `handId`.
    function awardDigest(uint256 handId, bytes32 giveHash, bytes32 cardsHash) external view returns (bytes32);

    /// @notice Takes `r.reward` USDC from the owner (approve the guard first) and raises a Hand in
    ///         Core with the guard as raiser. Only the owner. Refused below the floors: USDC only,
    ///         at least 1 USDC, `payoutGasK >= 250`, `minClaimBps >= 8000`, a verifier, and
    ///         `now < deadline`, `deadline + 6h <= expiry`.
    function raise(RaiseArgs calldata r, Terms calldata t) external returns (uint256 handId);

    /// @notice Thanks the Give the owner picked: `pickSig` is the owner's EIP-712 Pick of this
    ///         Hand, the Give's hash in Core and `cardsHash` (EOA, EIP-7702 or ERC-1271). Anyone
    ///         may submit. The thank's data hash is keccak256(abi.encode("ahand.guard/pick", cardsHash)).
    function thankPicked(
        uint256 handId,
        SignedShake[] calldata shakes,
        SignedGive calldata give,
        bytes32 cardsHash,
        bytes calldata pickSig
    ) external;

    /// @notice Thanks the Give the verifier awarded: `awardSig` is K's EIP-712 Award. Only with
    ///         `autoAward`, only from the deadline on (Core refuses from the expiry on). Anyone may
    ///         submit. The thank's data hash is keccak256(abi.encode("ahand.guard/award", cardsHash)).
    function award(
        uint256 handId,
        SignedShake[] calldata shakes,
        SignedGive calldata give,
        bytes32 cardsHash,
        bytes calldata awardSig
    ) external;

    /// @notice Refunds an expired Hand in Core and forwards the USDC to the owner. Anyone may call.
    function refund(uint256 handId) external;

    /// @notice Sends the guard's whole balance of `token` to the owner. Anyone may call.
    function sweep(address token) external;

    /// @notice Withdraws what waits in Core for the guard in `token` straight to the owner. Anyone may call.
    function withdrawPending(address token) external;
}

/// @title  IAHandGuardFactory
/// @notice Clones one guard per owner at a CREATE2 address that follows from the owner alone.
///         No owner, no admin: anyone may deploy it and anyone may create anyone's guard.
interface IAHandGuardFactory {
    event GuardCreated(address indexed owner, address guard);

    error ZeroOwner();

    function IMPL() external view returns (address);
    function CORE() external view returns (AHandCore);
    function USDC() external view returns (address);
    function FLOOR_BPS() external view returns (uint16);
    function MIN_GAS_K() external view returns (uint16);
    function MIN_REWARD() external view returns (uint256);
    function MIN_AWARD_WINDOW() external view returns (uint32);

    /// @notice The owner's guard address, whether it exists yet or not.
    function guardOf(address owner) external view returns (address);

    /// @notice Creates the owner's guard, or returns it if it exists. Anyone may call.
    function create(address owner) external returns (address guard);

    /// @notice Whether this factory created `guard`.
    function isGuard(address guard) external view returns (bool);
}
