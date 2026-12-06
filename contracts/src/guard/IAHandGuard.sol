// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {AHandCore, SignedShake, SignedGive} from "../AHandCore.sol";

/// @notice What the owner passes to `IAHandGuard.raise`: the arguments of `AHandCore.raise`, in
///         its order.
struct RaiseArgs {
    address token;
    uint256 reward;
    uint40 expiry;
    address rootKey;
    uint16 payoutGasK;
    uint16 minClaimBps;
    bytes32 dataHash;
}

/// @notice What a guarded Hand adds to what Core keeps of it, set once by `raise`.
/// @dev    Field order is the storage packing: the first three share a slot.
struct Terms {
    // the mod's key for this Hand: the only key but the owner's whose signature thanks it. A plain
    // key: a contract's signature is never accepted for it. Nothing here keeps it apart from a key
    // the owner holds; the one who answers checks that off chain
    address modKey;
    // the end of answering: from it on the mod may thank, if `modThanks`
    uint40 deadline;
    // whether the mod may thank from the deadline on
    bool modThanks;
    // the hash of the rule the mod reads answers by; the guard keeps it and never reads it
    bytes32 ruleHash;
}

/// @dev What the owner or the mod signs to thank a Give of a guarded Hand, under the guard's
///      EIP-712 domain ("aHand", "guard", chainId, the guard's address). `giveHash` is Core's
///      struct hash of the Give, `cardsHash` what the signer saw of the answers.
bytes32 constant THANK_TYPEHASH = keccak256("Thank(uint256 handId,bytes32 giveHash,bytes32 cardsHash)");

/// @title  IAHandGuard
/// @notice One person's guard: an EIP-1167 clone that raises Hands in Core for its owner and is
///         their raiser there. A Hand it raised is thanked only on a signed `Thank` of one Give:
///         the owner's at any time before the Hand's expiry, or the mod's from the deadline on
///         if the owner allowed that at the raise. Anyone may submit either. Whatever Core sends
///         back to the guard goes on to the owner.
/// @dev    A signed `Thank` has no deadline of its own and cannot be withdrawn: whoever holds it
///         may submit it until the Hand is thanked, refunded or expired, as Core lets a Shake and
///         a Give live. The guard never extends a Hand or adds to its reward, so the deadline
///         stays `MIN_MOD_WINDOW` before the expiry for the Hand's whole life.
interface IAHandGuard {
    /// @notice The guard raised Hand `handId` in Core with these terms.
    event Guarded(uint256 indexed handId, Terms terms);
    /// @notice The guard thanked the Give `giveHash` of Hand `handId`: on the mod's signature if
    ///         `byMod`, else on the owner's. Core's `Thanked` and its payouts follow.
    event Thanked(uint256 indexed handId, bytes32 giveHash, bytes32 cardsHash, bool byMod);
    /// @notice `amount` of `token` that the guard held left for `to`. `token` is whatever address the
    ///         caller of `sweep` named and `amount` what it answered: only a token the reader
    ///         trusts makes this mean anything.
    event Swept(address indexed token, uint256 amount, address to);

    // initialize
    /// @notice Only the factory sets a guard's owner.
    error NotFactory();
    /// @notice The guard has its owner already.
    error OwnerAlreadySet();

    // raise, sweep and withdrawPending
    /// @notice Only the owner raises, and only the owner sends the guard's money to another address
    ///         than its own.
    error NotOwner();

    // raise
    /// @notice The Hand's token is not the measure.
    error TokenNotMeasure();
    /// @notice The reward is below `MIN_REWARD`.
    error RewardTooLow();
    /// @notice The gas each payout may use is below `MIN_PAYOUT_GAS_K` thousand.
    error PayoutGasTooLow();
    /// @notice The least claim the giver must get is below `MIN_CLAIM_FLOOR_BPS`.
    error MinClaimTooLow();
    /// @notice The mod's key is the zero address, which nobody can sign for.
    error ZeroModKey();
    /// @notice The deadline is not later than now.
    error DeadlineTooEarly();
    /// @notice The deadline is less than `MIN_MOD_WINDOW` before the Hand's expiry.
    error DeadlineTooLate();

    // thank
    /// @notice This guard did not raise the Hand.
    error NotGuarded();
    /// @notice The Give's signer is the owner.
    error GiverIsOwner();
    /// @notice The Give's signer is the mod's key.
    error GiverIsMod();
    /// @notice The Give pays the owner or the guard itself, whose money goes to the owner.
    error PayeeIsOwner();
    /// @notice The mod signed, and the Hand was raised without `modThanks`.
    error ModThanksOff();
    /// @notice The mod signed, and the deadline has not come.
    error BeforeDeadline();
    /// @notice The signature is neither the owner's nor the mod's key's `Thank` of this Give.
    error InvalidThankSig();

    // refund and sweep
    /// @notice The destination is the zero address.
    error ZeroDestination();

    /// @notice Sets the owner. Only the factory, once, right after it clones the guard.
    function initialize(address owner) external;

    /// @notice Takes `r.reward` of the measure from the owner (approve the guard first) and
    ///         raises a Hand in Core with the guard as its raiser and `t` as its terms. Only the
    ///         owner. Refused below the floors: the measure only, at least `MIN_REWARD`,
    ///         `payoutGasK` at least `MIN_PAYOUT_GAS_K`, `minClaimBps` at least
    ///         `MIN_CLAIM_FLOOR_BPS`, a mod key, and a deadline later than now and at least
    ///         `MIN_MOD_WINDOW` before the expiry. The deadline may be as close to now as the
    ///         owner likes.
    ///         An owner that can call but cannot sign, a contract without ERC-1271, raises a
    ///         Hand it can never thank itself. The Hand's data should name the owner as its
    ///         author: Core knows only the guard as the raiser, and so do its readers.
    function raise(RaiseArgs calldata r, Terms calldata t) external returns (uint256 handId);

    /// @notice Thanks a Give of a Hand this guard raised: Core pays the reward along its route.
    ///         `sig` is a signed `Thank` of the Hand, the Give's hash in Core and `cardsHash`:
    ///         the owner's (its own key while its address has no code or is an EIP-7702
    ///         delegation, else ERC-1271, read when this is called), at any time before the
    ///         Hand's expiry; or the mod's key's, from the deadline on and only with
    ///         `modThanks`. Anyone may submit it. A key that is both the mod's and one the owner
    ///         accepts thanks as the owner until the mod may thank, and as the mod from then on.
    ///         Refused if the Give is the owner's or the mod's own, or pays the owner or the
    ///         guard. A Shake on its route may pay anyone, the owner included, as in Core.
    ///         The thank's data hash in Core says who signed:
    ///         keccak256(abi.encode("aHand.guard/owner", cardsHash)) or, for the mod,
    ///         keccak256(abi.encode("aHand.guard/mod", cardsHash)).
    function thank(
        uint256 handId,
        SignedShake[] calldata signedShakes,
        SignedGive calldata signedGive,
        bytes32 cardsHash,
        bytes calldata sig
    ) external;

    /// @notice Refunds an expired Hand in Core and sends the measure the guard then holds to the
    ///         owner. Anyone may call. If the Hand was refunded in Core directly, this reverts as
    ///         Core does and the reward waits at the guard for `sweep`. If Core could not pay the
    ///         guard, the reward waits in Core as pending, for `withdrawPending`, and this call
    ///         sends nothing: Core's `Pending` says so.
    function refund(uint256 handId) external;

    /// @notice Sends the guard's whole balance of `token` to `to`. Anyone may send it to the
    ///         owner; only the owner may send it elsewhere.
    function sweep(address token, address to) external;

    /// @notice Withdraws all that waits in Core for the guard in `token` straight to `to`. Anyone
    ///         may send it to the owner; only the owner may send it elsewhere. Reverts as Core
    ///         does if nothing waits: what was delivered to the guard itself leaves by `sweep`.
    function withdrawPending(address token, address to) external;

    /// @notice The guard's terms of a Hand it raised; all zero for any other Hand.
    function terms(uint256 handId) external view returns (Terms memory);

    /// @notice The EIP-712 digest the owner or the mod signs to thank the Give `giveHash` of Hand
    ///         `handId`.
    function thankDigest(uint256 handId, bytes32 giveHash, bytes32 cardsHash) external view returns (bytes32);

    /// @notice The person the guard raises for, and where its money goes. Set once.
    function owner() external view returns (address);

    /// @notice The factory that made the guard.
    function factory() external view returns (address);

    /// @notice The Core the guard raises in, set for good at deployment.
    function core() external view returns (AHandCore);

    /// @notice The only token the guard raises a Hand in, set for good at deployment: a token of
    ///         six decimals, so `MIN_REWARD` is one whole token of it.
    function measure() external view returns (IERC20);

    /// @notice The least `minClaimBps` of a guarded Hand: its giver keeps at least 80% of the
    ///         reward, whatever the route.
    function MIN_CLAIM_FLOOR_BPS() external view returns (uint16);

    /// @notice The least `payoutGasK` of a guarded Hand: each payout may use at least 250 thousand gas.
    function MIN_PAYOUT_GAS_K() external view returns (uint16);

    /// @notice The least reward of a guarded Hand: one whole token of the measure.
    function MIN_REWARD() external view returns (uint256);

    /// @notice The least time between a guarded Hand's deadline and its expiry: what the mod has to
    ///         thank in. One day, counted in the chain's own time: above the twelve hours that an
    ///         OP Stack chain's sequencing window is by default, the longest its sequencer can
    ///         keep a transaction out.
    function MIN_MOD_WINDOW() external view returns (uint32);
}

/// @title  IAHandGuardFactory
/// @notice Clones one guard per owner at a CREATE2 address that follows from the owner alone.
///         No owner, no admin: anyone may deploy it and anyone may create anyone's guard.
interface IAHandGuardFactory {
    /// @notice The factory made `owner`'s guard at `guard`.
    event GuardCreated(address indexed owner, address guard);

    // the constructor
    /// @notice The measure is not a token of six decimals.
    error MeasureNotSixDecimals();

    // create
    /// @notice The owner is the zero address.
    error ZeroOwner();

    /// @notice Creates the owner's guard, or returns it if it exists. Anyone may call.
    function create(address owner) external returns (address guard);

    /// @notice The owner's guard address, whether it exists yet or not.
    function guardOf(address owner) external view returns (address);

    /// @notice Whether this factory created `guard`.
    function isGuard(address guard) external view returns (bool);

    /// @notice The guard every clone of this factory runs. It has no owner and raises nothing:
    ///         never pay it or name it a payee.
    function implementation() external view returns (address);

    /// @notice The Core every guard of this factory raises in.
    function core() external view returns (AHandCore);

    /// @notice The measure of every guard of this factory.
    function measure() external view returns (IERC20);
}
