// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

import {AHandCore, Shake, Give, SignedShake, SignedGive} from "./AHandCore.sol";

/// @title  AHandTip
/// @notice Anyone may tip a Hand's route with money of its own, in the Hand's token: the shakers
///         who passed the Hand on, whether or not the route ended in the thank, and, if the
///         route ends in a Give, its giver. `tipRoute` pays a route without a Give: the shakers
///         share the whole tip in proportion to the margins their Shakes signed, so a shaker who
///         kept nothing gets nothing, and splitting one's margin over several Shakes gets no
///         more. `tipGive` pays a route and the Give that ends it as a thank pays the reward:
///         each shaker its margin of the tip, the Give's payee the rest. Nothing of the Hand
///         changes, and it may be open, thanked, expired or refunded.
/// @dev    Tip only reads Core; Core never calls Tip and does not know of it. Who is on a route
///         is never the tipper's word: the tipper brings the signed Shakes, and the Give, and
///         Core checks them by `checkRoute` and `checkGive`, as `thank` checks them, under
///         Core's own domain. The payees are the ones those signatures name. A key on a route,
///         the root key included, can sign a branch of its own after it, as it can for a thank:
///         a tip says that the tipper paid the payees Core accepts on that branch, not that they
///         were people who helped.
///         Each share goes straight from the tipper to its payee, measured on both sides: Tip
///         holds no money, keeps no state and has nothing pending. A share the token refuses, or
///         moves another amount of, refuses the whole tip, and the tipper keeps all of it: one
///         payee the token will not pay, a blocked address for example, stops every tip of a route
///         through it, and only the part of the route before it can be tipped. A share for the
///         tipper itself, for Tip or for Core is not moved: it stays with the tipper. Paid to Tip
///         it could never leave, and paid to Core no Hand and nothing pending would account for it.
///         Only the Hand's token is paid: every Shake and Give signs the Hand's terms, its token
///         among them, so that is the token their payees agreed to be paid in.
contract AHandTip {
    using SafeERC20 for IERC20;

    uint16 private constant BPS = 10_000; // the whole reward

    /// @notice The Core this contract reads, set for good at deployment. Each chain has its own
    ///         Core and its own AHandTip.
    AHandCore public immutable core;

    /// @dev Set while a tip runs; see `nonReentrant`. Transient storage: it lasts only until the
    ///      transaction ends and is never saved in state.
    bool private transient locked;

    /// @notice `tipper` tips the route `routeHash` of Hand `handId`, and `amount` in `token`, the
    ///         Hand's token, leaves it for others: the shares that follow, added up. In the same
    ///         transaction there follow, in this order: `ShakerTipped` for each shaker paid, then,
    ///         for `tipGive`, `GiverTipped` if the giver is paid.
    event Tipped(
        uint256 indexed handId, address indexed tipper, address indexed token, uint256 amount, bytes32 routeHash
    );
    /// @notice `amount` left `tipper` for `payee`, the payee of the Shake at `position` of the route,
    ///         counted from the root key. Never logged for a share that is not moved: one of zero,
    ///         or one for the tipper, Tip or Core.
    event ShakerTipped(
        uint256 indexed handId, address indexed payee, address indexed tipper, uint256 position, uint256 amount
    );
    /// @notice `amount` left `tipper` for `payee`, the payee of the Give `giveHash` that `signer`
    ///         signed. `giveHash` is the `giveHash` in Core's `thanks` if the raiser thanked this
    ///         Give. Not logged when the amount is zero or the payee is the tipper, Tip or Core.
    event GiverTipped(
        uint256 indexed handId,
        address indexed signer,
        address indexed tipper,
        address payee,
        uint256 amount,
        bytes32 giveHash
    );

    // tipRoute and tipGive
    /// @notice Nothing of the tip would reach anyone but the tipper: the amount is zero, every
    ///         share rounds down to zero, or each payee is the tipper, Tip or Core.
    error NothingPaid();
    /// @notice The route keeps no margin: none of its shakers can be paid. An empty route keeps none.
    error NoMargin();
    /// @notice The token moved another amount than asked, on one side or the other.
    error InexactTransfer();
    /// @notice Called again while a tip runs.
    error Reentered();

    /// @dev A tip cannot be entered while one runs: code that a token or a payee runs during a
    ///      transfer cannot start another tip in the middle of the measured one. Calls one after
    ///      another are not affected.
    modifier nonReentrant() {
        if (locked) revert Reentered();
        locked = true;
        _;
        locked = false;
    }

    constructor(AHandCore core_) {
        core = core_;
    }

    /// @notice Pays `amount` of the Hand's token from the caller to the shakers of a route, in
    ///         proportion to the margins their Shakes signed: a shaker that kept `margin` out of
    ///         the claims all the route's shakers kept gets that part of `amount`. The claim left
    ///         at the route's end is nobody's here: no Give names a payee for it. A share rounds
    ///         down, and what rounding leaves stays with the caller.
    ///         Core checks the route as `checkRoute` does: each Shake signed by the key before
    ///         it, from the Hand's root key; any part of a route from its root is a route. Anyone
    ///         may call, at any time after the Hand is raised. The caller first lets Tip move the
    ///         amount. Returns the route's hash, which a Give at its end would name.
    function tipRoute(
        uint256 handId,
        SignedShake[] calldata signedShakes,
        uint256 amount
    ) external nonReentrant returns (bytes32 routeHash) {
        uint16 claimBps;
        (, claimBps, routeHash) = core.checkRoute(handId, signedShakes);

        // The margins add up to what the route did not pass on.
        uint256 margins = BPS - claimBps;
        if (margins == 0) revert NoMargin();

        (, uint256 paid) = _shares(signedShakes, amount, margins);
        if (paid == 0) revert NothingPaid();

        IERC20 token = _tokenOf(handId);

        emit Tipped(handId, msg.sender, address(token), paid, routeHash);

        _payShakers(handId, token, signedShakes, amount, margins);
    }

    /// @notice Pays `amount` of the Hand's token from the caller along a route and the Give that
    ///         ends it, as `thank` pays the reward: each shaker its margin of `amount`, the
    ///         Give's payee the rest, the dust of rounding included.
    ///         Core checks both as `checkGive` does, and so as `thank` checks them: the Give
    ///         names this route and the claim left at its end, is signed by the route's last key
    ///         and by its signer, who is not the raiser, names a payee and leaves the giver no
    ///         less than the raiser's minimum. Anyone may call, at any time after the Hand is
    ///         raised: also for a Give the raiser did not thank. A giver that is a contract is
    ///         asked again on every tip, so a Give it no longer confirms cannot be tipped, also
    ///         after the thank. The caller first lets Tip move the amount. Returns the Give's
    ///         hash, which is the `giveHash` in Core's `thanks` if the raiser thanked this Give.
    function tipGive(
        uint256 handId,
        SignedShake[] calldata signedShakes,
        SignedGive calldata signedGive,
        uint256 amount
    ) external nonReentrant returns (bytes32 giveHash) {
        giveHash = core.checkGive(handId, signedShakes, signedGive);

        Give calldata give = signedGive.give;

        (uint256 shares, uint256 paid) = _shares(signedShakes, amount, BPS);
        uint256 rest = amount - shares;
        bool payGiver = rest != 0 && _moves(give.payee);
        if (payGiver) paid += rest;
        if (paid == 0) revert NothingPaid();

        IERC20 token = _tokenOf(handId);

        emit Tipped(handId, msg.sender, address(token), paid, give.routeHash);

        _payShakers(handId, token, signedShakes, amount, BPS);

        if (!payGiver) return giveHash;

        emit GiverTipped(handId, give.signer, msg.sender, give.payee, rest, giveHash);

        _transferExact(token, give.payee, rest);
    }

    /// @dev The Hand's token, read from Core's `hands`, in storage order.
    function _tokenOf(uint256 handId) private view returns (IERC20) {
        (,,,, address token,,,,,) = core.hands(handId);
        return IERC20(token);
    }

    /// @dev Whether a share for `payee` is moved: not for the caller, whose share stays where it
    ///      is, and not for Tip or Core, where it would stay for good.
    function _moves(address payee) private view returns (bool) {
        return payee != msg.sender && payee != address(this) && payee != address(core);
    }

    /// @dev The shakers' shares of `amount`, each its margin out of `margins` rounded down: all of
    ///      them added up, and those that are moved added up. A share that is not moved is counted
    ///      in the first all the same, so that it stays with the caller and never passes to the giver.
    function _shares(
        SignedShake[] calldata signedShakes,
        uint256 amount,
        uint256 margins
    ) private view returns (uint256 shares, uint256 paid) {
        for (uint256 position; position < signedShakes.length; ++position) {
            Shake calldata shake = signedShakes[position].shake;

            uint256 share = Math.mulDiv(amount, shake.claimBps - shake.nextClaimBps, margins);
            shares += share;

            if (_moves(shake.payee)) paid += share;
        }
    }

    /// @dev Pays each shaker its share of `amount`, as `_shares` works it out. A share of zero,
    ///      or one that is not moved, is not logged.
    function _payShakers(
        uint256 handId,
        IERC20 token,
        SignedShake[] calldata signedShakes,
        uint256 amount,
        uint256 margins
    ) private {
        for (uint256 position; position < signedShakes.length; ++position) {
            Shake calldata shake = signedShakes[position].shake;

            uint256 share = Math.mulDiv(amount, shake.claimBps - shake.nextClaimBps, margins);

            if (share == 0 || !_moves(shake.payee)) continue;

            emit ShakerTipped(handId, shake.payee, msg.sender, position, share);

            _transferExact(token, shake.payee, share);
        }
    }

    /// @dev Moves exactly `amount` of `token` from the caller to `to`, Tip being the one let to
    ///      move it. Both sides are measured, as Core measures its own: a token that moves any
    ///      other amount is refused.
    function _transferExact(IERC20 token, address to, uint256 amount) private {
        uint256 fromBefore = token.balanceOf(msg.sender);
        uint256 toBefore = token.balanceOf(to);

        token.safeTransferFrom(msg.sender, to, amount);

        if (token.balanceOf(msg.sender) + amount != fromBefore) revert InexactTransfer();
        if (token.balanceOf(to) != toBefore + amount) revert InexactTransfer();
    }
}
