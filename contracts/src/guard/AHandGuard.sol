// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {EIP7702Utils} from "@openzeppelin/contracts/account/utils/EIP7702Utils.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

import {AHandCore, SignedShake, SignedGive, Give} from "../AHandCore.sol";
import {IAHandGuard, IHandNameReader, RaiseArgs, Terms, PICK_TYPEHASH, AWARD_TYPEHASH} from "./IAHandGuard.sol";

/// @dev The floors a guarded Hand must clear; the factory shows them too.
uint16 constant FLOOR_BPS = 8000; // the giver keeps at least 80%: a route can take at most 20%
uint16 constant MIN_GAS_K = 250; // each payout may use at least 250k gas
uint256 constant MIN_REWARD = 1e6; // 1 USDC
uint32 constant MIN_AWARD_WINDOW = 6 hours; // between the deadline and the Hand's expiry

/// @title  AHandGuard
/// @notice One person's guard over Core: see `IAHandGuard`. The factory deploys this contract once
///         as the implementation and clones it per owner (EIP-1167). No admin, no upgrade, no
///         extend or fund: a guarded Hand's money leaves only through Core's thank (on a Pick or
///         an Award) or its refund, which this guard forwards to the owner.
/// @dev    The implementation itself has no owner and is never initialised: only the factory may
///         initialise, and it only initialises clones.
contract AHandGuard is IAHandGuard, EIP712 {
    using SafeERC20 for IERC20;

    AHandCore public immutable core;
    address public immutable usdc;
    address public immutable factory;
    /// @notice Asked only by `award`: the key the Hand's name points at must still be the mod's.
    ///         The zero address on a chain with no Hand names: `award` then checks no name.
    IHandNameReader public immutable names;

    address public owner;

    mapping(uint256 handId => Terms) private _terms;

    constructor(AHandCore core_, address usdc_, IHandNameReader names_) EIP712("aHand", "guard/1") {
        core = core_;
        usdc = usdc_;
        names = names_;
        factory = msg.sender;
    }

    function initialize(address owner_) external {
        if (msg.sender != factory) revert NotFactory();
        if (owner != address(0)) revert Initialized();
        owner = owner_;
    }

    function terms(uint256 handId) external view returns (Terms memory) {
        return _terms[handId];
    }

    function pickDigest(uint256 handId, bytes32 giveHash, bytes32 cardsHash) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(PICK_TYPEHASH, handId, giveHash, cardsHash)));
    }

    function awardDigest(uint256 handId, bytes32 giveHash, bytes32 cardsHash) public view returns (bytes32) {
        return _hashTypedDataV4(keccak256(abi.encode(AWARD_TYPEHASH, handId, giveHash, cardsHash)));
    }

    function raise(RaiseArgs calldata r, Terms calldata t) external returns (uint256 handId) {
        if (msg.sender != owner) revert NotOwner();
        if (r.token != usdc) revert NotToken();
        if (r.reward < MIN_REWARD) revert BelowReward();
        if (r.payoutGasK < MIN_GAS_K) revert BelowGas();
        if (r.minClaimBps < FLOOR_BPS) revert BelowFloor();
        if (block.timestamp >= t.deadline || uint256(t.deadline) + MIN_AWARD_WINDOW > r.expiry) {
            revert DeadlineOutOfRange();
        }
        if (t.mod == address(0)) revert NoMod();

        IERC20(usdc).safeTransferFrom(msg.sender, address(this), r.reward);
        IERC20(usdc).forceApprove(address(core), r.reward);
        handId = core.raise(usdc, r.reward, r.expiry, r.rootKey, r.payoutGasK, r.minClaimBps, r.dataHash);

        _terms[handId] = t;
        emit GuardedRaise(handId, t);
    }

    function thankPicked(
        uint256 handId,
        SignedShake[] calldata shakes,
        SignedGive calldata give,
        bytes32 cardsHash,
        bytes calldata pickSig
    ) external {
        Terms storage t = _terms[handId];
        if (t.mod == address(0)) revert NotGuarded();

        bytes32 giveHash = _checkGive(handId, shakes, give, t.mod);
        if (!_signedByOwner(pickDigest(handId, giveHash, cardsHash), pickSig)) revert BadPick();

        emit Picked(handId, giveHash, cardsHash, false);
        core.thank(handId, shakes, give, keccak256(abi.encode("ahand.guard/pick", cardsHash)));
    }

    function award(
        uint256 handId,
        SignedShake[] calldata shakes,
        SignedGive calldata give,
        bytes32 cardsHash,
        bytes calldata awardSig
    ) external {
        Terms storage t = _terms[handId];
        if (!t.autoAward) revert NoAutoAward();
        if (block.timestamp < t.deadline) revert TooEarly();

        address mod = t.mod;
        bytes32 giveHash = _checkGive(handId, shakes, give, mod);
        (address signer, ECDSA.RecoverError err,) =
            ECDSA.tryRecoverCalldata(awardDigest(handId, giveHash, cardsHash), awardSig);
        if (err != ECDSA.RecoverError.NoError || signer != mod) revert BadAward();
        // With a reader the award fails closed: a name that is gone, points elsewhere or cannot be
        // read stops it. With none (the zero address) this chain has no Hand names to check.
        IHandNameReader reader = names;
        if (address(reader) != address(0)) {
            try reader.keyOf(handId) returns (address key) {
                if (key != mod) revert NameGone();
            } catch {
                revert NameGone();
            }
        }

        emit Picked(handId, giveHash, cardsHash, true);
        core.thank(handId, shakes, give, keccak256(abi.encode("ahand.guard/award", cardsHash)));
    }

    function refund(uint256 handId) external {
        core.refund(handId);
        _sweep(usdc);
    }

    function sweep(address token) external {
        _sweep(token);
    }

    /// @dev All that waits, by the sum read: Core's way to ask for all of it.
    function withdrawPending(address token) external {
        core.withdraw(token, address(this), owner, core.pending(token, address(this)));
    }

    /// @dev Core's hash of the Give, after the hygiene checks: neither the owner nor the
    ///      mod signs the Give, and the owner is not its payee.
    function _checkGive(
        uint256 handId,
        SignedShake[] calldata shakes,
        SignedGive calldata give,
        address mod
    ) private view returns (bytes32) {
        Give calldata g = give.give;
        address o = owner;
        if (g.signer == o || g.signer == mod || g.payee == o) revert OwnerGive();
        return core.checkGive(handId, shakes, give);
    }

    /// @dev As Core checks a giver: the owner's own key counts while it can act for the address
    ///      (no code, or an EIP-7702 delegation); otherwise, or if that key did not sign, the
    ///      address's code decides (ERC-1271).
    function _signedByOwner(bytes32 digest, bytes calldata sig) private view returns (bool) {
        address o = owner;
        uint256 codeSize = o.code.length;
        if (codeSize == 0 || (codeSize == 23 && EIP7702Utils.fetchDelegate(o) != address(0))) {
            (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecoverCalldata(digest, sig);
            if (err == ECDSA.RecoverError.NoError && signer == o) return true;
        }
        return SignatureChecker.isValidERC1271SignatureNowCalldata(o, digest, sig);
    }

    function _sweep(address token) private {
        uint256 balance = IERC20(token).balanceOf(address(this));
        if (balance != 0) IERC20(token).safeTransfer(owner, balance);
    }
}
