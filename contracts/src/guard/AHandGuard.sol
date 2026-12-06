// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {EIP7702Utils} from "@openzeppelin/contracts/account/utils/EIP7702Utils.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

import {AHandCore, SignedShake, SignedGive, Give} from "../AHandCore.sol";
import {IAHandGuard, RaiseArgs, Terms, THANK_TYPEHASH} from "./IAHandGuard.sol";

/// @title  AHandGuard
/// @notice One person's guard over Core: see `IAHandGuard`. The factory deploys this contract once
///         as the implementation and clones it per owner (EIP-1167). No admin, no upgrade, no
///         extend or fund: a guarded Hand's money leaves Core only through its thank, on the
///         owner's or the mod's signature, or through its refund, which goes on to the owner.
/// @dev    The implementation itself has no owner and is never initialised: only the factory may
///         initialise, and it only initialises clones.
///         The guard has no lock of its own. It keeps two things, both written once, and holds no
///         money between calls: what it takes goes to Core, which locks itself, and what Core
///         sends back goes to the owner.
contract AHandGuard is IAHandGuard, EIP712 {
    using SafeERC20 for IERC20;

    /// @inheritdoc IAHandGuard
    uint16 public constant MIN_CLAIM_FLOOR_BPS = 8000;
    /// @inheritdoc IAHandGuard
    uint16 public constant MIN_PAYOUT_GAS_K = 250;
    /// @inheritdoc IAHandGuard
    uint256 public constant MIN_REWARD = 1e6;
    /// @inheritdoc IAHandGuard
    uint32 public constant MIN_MOD_WINDOW = 6 hours;

    /// @inheritdoc IAHandGuard
    AHandCore public immutable core;
    /// @inheritdoc IAHandGuard
    IERC20 public immutable measure;
    /// @inheritdoc IAHandGuard
    address public immutable factory;

    /// @inheritdoc IAHandGuard
    address public owner;

    /// @dev The terms of each Hand this guard raised, written once by `raise`.
    mapping(uint256 handId => Terms) private _terms;

    constructor(AHandCore core_, IERC20 measure_) EIP712("aHand", "guard") {
        core = core_;
        measure = measure_;
        factory = msg.sender;
    }

    /// @inheritdoc IAHandGuard
    function initialize(address owner_) external {
        if (msg.sender != factory) revert NotFactory();
        if (owner != address(0)) revert OwnerAlreadySet();
        owner = owner_;
    }

    /// @inheritdoc IAHandGuard
    function raise(RaiseArgs calldata r, Terms calldata t) external returns (uint256 handId) {
        if (msg.sender != owner) revert NotOwner();
        if (r.token != address(measure)) revert TokenNotMeasure();
        if (r.reward < MIN_REWARD) revert RewardTooLow();
        if (r.payoutGasK < MIN_PAYOUT_GAS_K) revert PayoutGasTooLow();
        if (r.minClaimBps < MIN_CLAIM_FLOOR_BPS) revert MinClaimTooLow();
        if (t.modKey == address(0)) revert ZeroModKey();
        if (t.deadline <= block.timestamp) revert DeadlineTooEarly();
        if (uint256(t.deadline) + MIN_MOD_WINDOW > r.expiry) revert DeadlineTooLate();

        measure.safeTransferFrom(msg.sender, address(this), r.reward);
        measure.forceApprove(address(core), r.reward);
        handId = core.raise(r.token, r.reward, r.expiry, r.rootKey, r.payoutGasK, r.minClaimBps, r.dataHash);

        _terms[handId] = t;
        emit Guarded(handId, t);
    }

    /// @inheritdoc IAHandGuard
    function thank(
        uint256 handId,
        SignedShake[] calldata signedShakes,
        SignedGive calldata signedGive,
        bytes32 cardsHash,
        bytes calldata sig
    ) external {
        Terms storage t = _terms[handId];
        if (t.modKey == address(0)) revert NotGuarded();

        bytes32 giveHash = _checkGive(handId, signedShakes, signedGive, t.modKey);
        bool byMod = _signedByMod(t, thankDigest(handId, giveHash, cardsHash), sig);

        emit Thanked(handId, giveHash, cardsHash, byMod);
        core.thank(
            handId,
            signedShakes,
            signedGive,
            keccak256(abi.encode(byMod ? "aHand.guard/mod" : "aHand.guard/owner", cardsHash))
        );
    }

    /// @inheritdoc IAHandGuard
    function refund(uint256 handId) external {
        core.refund(handId);
        _sweep(measure, owner);
    }

    /// @inheritdoc IAHandGuard
    function sweep(address token, address to) external {
        if (to != owner && msg.sender != owner) revert NotOwner();
        _sweep(IERC20(token), to);
    }

    /// @inheritdoc IAHandGuard
    /// @dev All that waits, by the sum read: Core's way to ask for all of it. Core refuses the zero
    ///      address as the destination.
    function withdrawPending(address token, address to) external {
        if (to != owner && msg.sender != owner) revert NotOwner();
        core.withdraw(token, address(this), to, core.pending(token, address(this)));
    }

    /// @inheritdoc IAHandGuard
    function terms(uint256 handId) external view returns (Terms memory) {
        return _terms[handId];
    }

    /// @inheritdoc IAHandGuard
    function thankDigest(uint256 handId, bytes32 giveHash, bytes32 cardsHash) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(THANK_TYPEHASH, handId, giveHash, cardsHash)));
    }

    /// @dev Core's hash of the Give, after what the guard adds to Core's own checks: neither the
    ///      owner nor the mod signed the Give, and neither the Give nor a Shake on its route pays
    ///      the owner or this guard, whose money anyone may sweep to the owner.
    function _checkGive(
        uint256 handId,
        SignedShake[] calldata signedShakes,
        SignedGive calldata signedGive,
        address modKey
    ) private view returns (bytes32) {
        Give calldata give = signedGive.give;
        address owner_ = owner;
        if (give.signer == owner_) revert GiverIsOwner();
        if (give.signer == modKey) revert GiverIsMod();
        if (give.payee == owner_ || give.payee == address(this)) revert PayeeIsOwner();
        for (uint256 i; i < signedShakes.length; ++i) {
            address payee = signedShakes[i].shake.payee;
            if (payee == owner_ || payee == address(this)) revert PayeeIsOwner();
        }
        return core.checkGive(handId, signedShakes, signedGive);
    }

    /// @dev Whose `Thank` `sig` is: true for the mod's key's, false for the owner's. Reverts if it
    ///      is neither's, and if it is the mod's key's alone where the mod may not thank or not yet.
    ///      One recovery tells whose key signed. Where the mod may thank now, its key's signature
    ///      is the mod's, and the owner's code is never asked: a contract owner cannot stand in
    ///      the way of the mod's thank. Otherwise the owner is asked first, so an owner that named
    ///      a key of its own as the mod's still thanks as the owner, whether it is that key's
    ///      address or a contract that accepts that key. From the deadline on, with `modThanks`,
    ///      such a shared key's thank is recorded as the mod's.
    function _signedByMod(Terms storage t, bytes32 digest, bytes calldata sig) private view returns (bool) {
        address owner_ = owner;
        address modKey = t.modKey;
        (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecoverCalldata(digest, sig);
        bool byKey = err == ECDSA.RecoverError.NoError;

        bool byModKey = byKey && signer == modKey && modKey != owner_;
        if (byModKey && t.modThanks && block.timestamp >= t.deadline) return true;
        if (_signedByOwner(owner_, byKey && signer == owner_, digest, sig)) return false;
        if (!byModKey) revert InvalidThankSig();
        if (!t.modThanks) revert ModThanksOff();
        revert BeforeDeadline();
    }

    /// @dev As Core checks a giver: the owner's own key counts while it can act for the address
    ///      (no code, or an EIP-7702 delegation); otherwise, or if that key did not sign, the
    ///      address's code decides (ERC-1271). `byOwnKey` says the owner's key signed.
    function _signedByOwner(
        address owner_,
        bool byOwnKey,
        bytes32 digest,
        bytes calldata sig
    ) private view returns (bool) {
        uint256 codeSize = owner_.code.length;
        if (byOwnKey && (codeSize == 0 || (codeSize == 23 && EIP7702Utils.fetchDelegate(owner_) != address(0)))) {
            return true;
        }
        return SignatureChecker.isValidERC1271SignatureNowCalldata(owner_, digest, sig);
    }

    /// @dev Sends the guard's whole balance of `token` to `to`, if it has any; never to the zero
    ///      address, which is the owner of the implementation.
    function _sweep(IERC20 token, address to) private {
        if (to == address(0)) revert ZeroDestination();
        uint256 balance = token.balanceOf(address(this));
        if (balance == 0) return;
        token.safeTransfer(to, balance);
        emit Swept(address(token), balance, to);
    }
}
