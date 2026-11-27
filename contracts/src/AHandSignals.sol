// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {AHandCore, Give} from "./AHandCore.sol";

/// @title  AHandSignals
/// @notice An account holds Signals beside Core. `SIGNAL_THANK` and `SIGNAL_GIVE` say that it took
///         part in a thanked Hand: `SIGNAL_THANK` for the Hand's raiser, `SIGNAL_GIVE` for the
///         signer of the Give the raiser thanked. Both are facts read from Core: anyone may mint
///         them, for gas alone. A raiser can thank an address of its own, so either number
///         counts Hands, not people, money or merit.
/// @dev    Signals only reads Core; Core never calls Signals and does not know of it. For a
///         thanked Hand, Core keeps in `thanks` the hash of the Give the raiser thanked. A Give
///         names its Hand, its signer and its route, so the Give's five fields are enough to
///         show who gave: neither the route nor a signature is needed, Core checked them at
///         the thank. The Hand's raiser is read from `hands`.
contract AHandSignals {
    /// @dev Core's signed formats, written out again: Core keeps its own private, so every
    ///      reader of `thanks` must. They match Core's letter for letter; with any other letter
    ///      no Give would hash to what Core keeps, and `mintThank` would refuse them all.
    bytes32 private constant HAND_TYPEHASH = keccak256(
        "Hand(uint256 handId,address raiser,address token,address rootKey,uint16 payoutGasK,uint16 minClaimBps,bytes32 dataHash)"
    );
    bytes32 private constant GIVE_TYPEHASH = keccak256(
        "Give(Hand hand,address signer,address payee,uint16 claimBps,bytes32 routeHash,bytes32 dataHash)Hand(uint256 handId,address raiser,address token,address rootKey,uint16 payoutGasK,uint16 minClaimBps,bytes32 dataHash)"
    );

    /// @notice The id of 🙌: the account signed the Give the raiser thanked.
    uint256 public constant SIGNAL_GIVE = 3;
    /// @notice The id of 🙏: the account raised a Hand and thanked a Give.
    uint256 public constant SIGNAL_THANK = 4;

    /// @notice The Core this contract reads, set for good at deployment. Each chain has its own
    ///         Core and its own AHandSignals: the Hands of one, and the Signals minted for them,
    ///         say nothing in another.
    AHandCore public immutable core;

    /// @notice How many Signals of each id each account holds.
    mapping(address account => mapping(uint256 id => uint256)) public balanceOf;

    /// @notice Whether the `SIGNAL_THANK` and the `SIGNAL_GIVE` of each thanked Hand were minted.
    mapping(uint256 handId => bool) public thankMinted;

    // mintThank
    /// @notice This Hand's `SIGNAL_THANK` and `SIGNAL_GIVE` were minted already.
    error AlreadyMinted();
    /// @notice The Give is not the one the raiser thanked. A Hand that is open, was refunded or
    ///         was never raised has none.
    error InvalidGive();

    constructor(AHandCore core_) {
        core = core_;
    }

    /// @notice Mints the two Signals of a Hand's thank, once: one `SIGNAL_THANK` for the Hand's
    ///         raiser and one `SIGNAL_GIVE` for the signer of `give`, which must be the Give the
    ///         raiser thanked. Anyone may call, at any time after the thank. `give` comes alone,
    ///         without its signatures or its route: Core checked both at the thank and keeps the
    ///         Give's hash in `thanks`. Nothing is minted for the Give's payee, and no account is
    ///         called: neither the raiser nor the giver can stop the other's Signal.
    function mintThank(uint256 handId, Give calldata give) external {
        if (thankMinted[handId]) revert AlreadyMinted();

        (bytes32 handHash, address raiser) = _hashHand(handId);
        bytes32 giveHash = keccak256(
            abi.encode(GIVE_TYPEHASH, handHash, give.signer, give.payee, give.claimBps, give.routeHash, give.dataHash)
        );
        (bytes32 thankedGiveHash,) = core.thanks(handId);
        if (giveHash != thankedGiveHash) revert InvalidGive();

        thankMinted[handId] = true;
        ++balanceOf[raiser][SIGNAL_THANK];
        ++balanceOf[give.signer][SIGNAL_GIVE];
    }

    /// @dev What a Give names its Hand by, hashed as Core hashes it, and the Hand's raiser, both
    ///      read from `hands`. The getter gives the Hand's fields in storage order; its expiry,
    ///      its two times and its reward are left out: no signature names them.
    function _hashHand(uint256 handId) private view returns (bytes32 handHash, address raiser) {
        address token;
        uint16 payoutGasK;
        uint16 minClaimBps;
        address rootKey;
        bytes32 dataHash;

        (raiser,,,, token, payoutGasK, minClaimBps,, rootKey, dataHash) = core.hands(handId);

        handHash =
            keccak256(abi.encode(HAND_TYPEHASH, handId, raiser, token, rootKey, payoutGasK, minClaimBps, dataHash));
    }
}
