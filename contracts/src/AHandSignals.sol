// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";

import {IERC1155} from "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";
import {IERC1155MetadataURI} from "@openzeppelin/contracts/token/ERC1155/extensions/IERC1155MetadataURI.sol";
import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {EIP7702Utils} from "@openzeppelin/contracts/account/utils/EIP7702Utils.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {SafeCast} from "@uniswap/v4-core/src/libraries/SafeCast.sol";

import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";

import {AHandCore, Give, Shake, HAND_TYPEHASH, GIVE_TYPEHASH, SHAKE_TYPEHASH} from "./AHandCore.sol";

/// @notice What a metadata contract answers: how the Signals look to a wallet or a marketplace.
///         Signals asks the one its owner names and passes the answers on.
interface IAHandSignalsMeta {
    /// @notice What ERC-1155 has for `uri`: the name, the description and the picture of the
    ///         Signals of `id`.
    function uri(uint256 id) external view returns (string memory);

    /// @notice The name of all the Signals together, as a collection.
    function name() external view returns (string memory);
}

/// @notice What Signals asks of Uniswap v3's SwapRouter02: a swap of an amount along a path,
///         paid to a recipient, with a least amount out. The router may use less than the whole
///         amount, when a pool runs out of what it can give at its prices.
interface ISwapRouter02 {
    /// @notice The path is the token in, then each pool's fee and the next token, packed.
    struct ExactInputParams {
        bytes path;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
    }

    /// @notice Swaps up to `amountIn` along `path` and pays what comes out to `recipient`.
    function exactInput(ExactInputParams calldata params) external payable returns (uint256 amountOut);
}

/// @title  AHandSignals
/// @notice Non-transferable Signals an account holds beside Core.
///         `SIGNAL_THANK`: the one who asked through a thanked Hand, the author its data names
///         (with that author's consent) or else the raiser. `SIGNAL_GIVE`: the signer of the Give
///         the raiser thanked. Both cost gas alone, and count Hands, not people, money or merit:
///         a raiser can thank an address of its own. Who may mint them: `mintThank`,
///         `mintThankByAuthor`, `mintGive`.
///         `SIGNAL_RAISE`: the raiser of a Hand, thanked, refunded or open (`mintRaise`).
///         `SIGNAL_SHAKE`: an account the Shakes of a thanked route name as payee, a margin kept or
///         none, one for a Hand and only with that account's consent, since anybody can name any
///         address in a Shake; the raiser gets none on its own Hand (`mintShake`). These two cost
///         gas alone as well, and are no merit either: raising a Hand with no reward costs little
///         more, and a route can pass through addresses of one person.
///         `SIGNAL_UP`, 👍, comes only from donations, money that leaves for a listed donee: an
///         account's 👍 are the whole part of the square root of the whole tokens of the measure
///         it has counted, so each next 👍 costs more.
///         `SIGNAL_DOWN`, 👎, is a Down put on the raiser or the thanked giver of an ended Hand,
///         paid by the one who puts it, one unit for one, in fresh units of the measure to a
///         listed donee or out of its own counted sum. Nothing is paid to the downed account, and
///         nothing is counted for anybody. A giver the raiser replied to and did not thank downs
///         the raiser, only with a reply signed by the Hand's reply key, at 1 % of the reward the
///         reply names or, as the giver chooses, of the Hand's whole reward; all such Downs on a
///         Hand take at most 1 % of its reward. The one who asked downs the thanked giver at
///         1 % of the Hand's whole reward, whatever claim the route left the giver. An account's
///         👎 are the whole part of the square root of the whole tokens downed on it.
/// @dev    Signals only reads Core; Core never calls Signals and does not know of it. Core keeps
///         the thanked Give's hash in `thanks`; the Give's five fields show who gave (Core checked
///         its route and signatures at the thank). The raiser is read from `hands`. The Give and
///         Hand type hashes are Core's, imported; `_checkThankedGive` and `_hashHand` hash the
///         fields in Core's order. `Author` names the Hand by Core's Hand type, so its type
///         string carries Core's after its own, as EIP-712 asks, and that part must hash to
///         `HAND_TYPEHASH`.
///         The ERC-1155 interface is for wallets and explorers; a Signal never moves: transfers
///         and the approval always revert (`DefaultLocked` at deployment). A mint calls no
///         receiver hook, though ERC-1155 asks it of a mint to a contract: no account can refuse a
///         Signal that Core's record alone shows; a `SIGNAL_SHAKE` waits for its account's consent.
///         `uri` and `name` come from a metadata contract the owner names; nothing else reads it.
///         The owner can only name the metadata contract, keep the list of donees, name the
///         measure (the token donations are measured in), hand Signals over in two steps or give
///         it up for good (Ownable2Step). Once given up, all three stay as last left, for good.
contract AHandSignals is IERC1155MetadataURI, Ownable2Step, IUnlockCallback, EIP712 {
    using SafeERC20 for IERC20;

    /// @notice An address a donation can go to, under its number in `donees`.
    struct Donee {
        /// @notice Where the donation is paid. A number means the same address for good.
        address account;
        /// @notice Whether a donation can go to it now: the owner takes a donee off the list
        ///         by setting this to false, and the number keeps its address.
        bool listed;
    }

    /// @notice The Uniswap v3 pools a Hand's token is swapped through to the measure: the pool of
    ///         fee `fee` from the Hand's token, and, unless `mid` is the zero address, that pool
    ///         to `mid` and the pool of fee `midFee` from `mid` to the measure.
    struct V3Path {
        uint24 fee;
        address mid;
        uint24 midFee;
    }

    /// @notice A Uniswap v4 pool, named by the caller: its fee, its tick spacing, its hook, any
    ///         at all, and the bytes the hook is given with the swap.
    struct V4Pool {
        uint24 fee;
        int24 tickSpacing;
        address hooks;
        bytes hookData;
    }

    /// @notice The Uniswap v4 pools a Hand's token is swapped through to the measure: `pool` from
    ///         the Hand's token, and, if `viaMid`, that pool to `mid`, the zero address being
    ///         native ETH, and `midPool` from `mid` to the measure.
    struct V4Path {
        V4Pool pool;
        bool viaMid;
        address mid;
        V4Pool midPool;
    }

    /// @notice Whether the `SIGNAL_THANK` and the `SIGNAL_GIVE` of a thanked Hand were minted, in
    ///         one slot.
    struct Minted {
        /// @notice The account its `SIGNAL_THANK` went to; zero until it is minted.
        address asker;
        /// @notice Whether its `SIGNAL_GIVE` was minted.
        bool give;
    }

    /// @notice What a donation for a Hand left: one per side of the Hand, the asking side's in
    ///         `donations` and the giver's own in `giverDonations`.
    struct Donation {
        /// @notice The number of the donee it went to; 0 while that side has none.
        uint64 doneeId;
        /// @notice What reached the donee as Signals measured it, after a swap the less of what
        ///         the swap paid and what the donee's balance grew by, in millionths of one whole
        ///         token of the measure then, rounded down: all of it, though the giver's own
        ///         donation counts only its half.
        uint128 reached;
    }

    /// @notice What shows that a Hand's raiser replied to a giver, and what the Hand's reward
    ///         was said to be then.
    struct Reply {
        /// @notice The Hand's reward as the reply names it, in the smallest units of its token.
        uint256 reward;
        /// @notice The reply key's signature of `Reply(handId, giver, reward, dataHash)` under
        ///         Signals' domain.
        bytes sig;
        /// @notice The names of the Hand's whole data, the one its data hash stands for, sorted.
        bytes32[] names;
        /// @notice The values, in the same order.
        bytes32[] values;
    }

    /// @dev What a Down reads of a Hand in Core, read once.
    struct Facts {
        address raiser;
        uint40 expiry;
        uint40 closedAt;
        address token;
        uint256 reward;
        bytes32 dataHash;
    }

    /// @notice Whom a Down is put on: the Hand's raiser, or the signer of the Give its raiser
    ///         thanked.
    enum Role {
        Raiser,
        Giver
    }

    /// @notice What the Downs on a Hand took, in one slot.
    struct Downs {
        /// @notice What the Downs on the Hand's raiser took together, in the smallest units of
        ///         the Hand's token: at most 1 % of its reward in Core. A Down that would carry it
        ///         past what 128 bits hold is refused.
        uint128 againstRaiser;
        /// @notice Whether the Down on the signer of its thanked Give was put.
        bool againstGiver;
    }

    /// @notice The id of ✋: the account raised a Hand.
    uint256 public constant SIGNAL_RAISE = 1;
    /// @notice The id of 🤝: a Shake of a thanked route names the account as its payee, and the
    ///         account consented to the Signal.
    uint256 public constant SIGNAL_SHAKE = 2;
    /// @notice The id of 🙌: the account signed the Give the raiser thanked.
    uint256 public constant SIGNAL_GIVE = 3;
    /// @notice The id of 🙏: the account asked through a thanked Hand, as its raiser or as the
    ///         author its data names.
    uint256 public constant SIGNAL_THANK = 4;
    /// @notice The id of 👍: the account counted donations, and holds one for each whole step of
    ///         the square root of the whole tokens it counted, less what it paid out of them.
    uint256 public constant SIGNAL_UP = 5;
    /// @notice The id of 👎: Downs were put on the account on Hands that ended, and it holds one
    ///         for each whole step of the square root of the whole tokens downed.
    uint256 public constant SIGNAL_DOWN = 6;

    /// @notice How long a Down can be put on a Hand from its end: its thank, or its expiry if
    ///         nobody thanked it, refunded or not.
    uint256 public constant DOWN_WINDOW = 30 days;

    /// @dev The whole of what a donation or a Down is priced by, in percent: it takes one of them.
    uint256 private constant PERCENT = 100;
    /// @dev One whole token of the measure, as it is counted.
    uint256 private constant WHOLE = 1e6;
    /// @dev The tag a Hand's data is hashed under: `dataHash` is the hash of this tag, the names
    ///      and the values, each name 32 bytes of text and the names sorted.
    bytes32 private constant DATA_FORMAT = keccak256("aHand.data/1");
    /// @dev The name, in a Hand's data, of the account that asks through the Hand.
    bytes32 private constant AUTHOR = "author";
    /// @dev The name, in a Hand's data, of its reply key: the address whose signature of a
    ///      `Reply` shows the reply, written in the value's lowest 20 bytes.
    bytes32 private constant REPLY_KEY = "reply.a1";
    /// @notice The EIP-712 type the author a Hand's data names signs to consent to get its thank,
    ///         under Signals' domain (`eip712Domain`): the Hand itself, by Core's own Hand type,
    ///         its number, raiser, token, root key, payout gas, least claim and data hash, as a
    ///         Shake or a Give names it. A consent made for one Hand does not pass on another Hand
    ///         raised under the same number with the same data by another raiser, as after a
    ///         reorganisation of the chain.
    bytes32 public constant AUTHOR_TYPEHASH = keccak256(
        "Author(Hand hand)Hand(uint256 handId,address raiser,address token,address rootKey,uint16 payoutGasK,uint16 minClaimBps,bytes32 dataHash)"
    );

    /// @notice The EIP-712 type the payee a Shake names signs to consent to get its
    ///         `SIGNAL_SHAKE`, under Signals' domain (`eip712Domain`): the Hand, as in `Author`,
    ///         the account itself, the Shake's place on the route, counted from the root key, and
    ///         the key it passes the Hand on to. It serves any route of the Hand that names the
    ///         account at that place with that next key, whatever margin it keeps there and
    ///         whatever Shakes stand before it.
    bytes32 public constant SHAKER_TYPEHASH = keccak256(
        "Shaker(Hand hand,address account,uint256 position,address nextKey)Hand(uint256 handId,address raiser,address token,address rootKey,uint16 payoutGasK,uint16 minClaimBps,bytes32 dataHash)"
    );

    /// @notice The EIP-712 type a Hand's reply key signs to say the raiser replied to a giver,
    ///         under Signals' domain (`eip712Domain`): the Hand's number, the giver's address,
    ///         the Hand's reward at the time of the reply and the Hand's data hash. The giver keeps
    ///         the signature. Unlike an author's consent it does not name the raiser: it passes
    ///         too on another Hand raised under the same number with the same data, the same reply
    ///         key in it, and a reward not below the one it names, as after a reorganisation of
    ///         the chain, and a Down there marks that Hand's raiser.
    bytes32 public constant REPLY_TYPEHASH =
        keccak256("Reply(uint256 handId,address giver,uint256 reward,bytes32 dataHash)");

    /// @notice The Core this contract reads, set for good at deployment. Each chain has its own
    ///         Core and its own AHandSignals: the Hands of one, and the Signals minted for them,
    ///         say nothing in another.
    AHandCore public immutable core;

    /// @notice The token that donations are measured in: at deployment, Circle's USDC of the
    ///         chain this Signals is on. The owner can name another. Any address can stand here:
    ///         with no token at it, or one that refuses, only donations are refused.
    IERC20 public measure;

    /// @notice Uniswap v3's SwapRouter02 on this chain, set for good at deployment: a Hand in
    ///         another token than the measure is swapped through it by `donateV3`.
    ISwapRouter02 public immutable swapRouter;

    /// @notice Uniswap v4's PoolManager on this chain, set for good at deployment: a Hand in
    ///         another token than the measure is swapped through it by `donateV4`.
    IPoolManager public immutable poolManager;

    /// @notice The metadata contract Signals asks. Any address can stand here: with no contract
    ///         at it, or one that refuses, `uri` and `name` are refused and nothing else is.
    IAHandSignalsMeta public meta;

    /// @notice How many Signals of each id each account holds.
    mapping(address account => mapping(uint256 id => uint256)) public balanceOf;

    /// @notice Whether the two Signals of each Hand's thank were minted: the account its `SIGNAL_THANK` went
    ///         to, zero until it is minted, and whether its `SIGNAL_GIVE` was.
    mapping(uint256 handId => Minted) public minted;

    /// @notice Whether the `SIGNAL_RAISE` of a Hand was minted.
    mapping(uint256 handId => bool) public raiseMinted;

    /// @notice Whether an account got its `SIGNAL_SHAKE` of a thanked Hand.
    mapping(uint256 handId => mapping(address shaker => bool)) public shakeMinted;

    /// @notice The donees, by number. Numbers start at 1; a number nobody was listed under reads
    ///         as the zero address, not listed.
    mapping(uint256 doneeId => Donee) public donees;

    /// @notice How many numbers were given to donees: the last one given, 0 before the first.
    ///         One more is given at each listing, so a number fits a Hand's `Donation`.
    uint64 public doneesCount;

    /// @notice How many donees are listed now: one more at each listing, one less at each
    ///         removal, and never less than one once the first is listed.
    uint64 public listedDonees;

    /// @notice Each Hand's donation by its asking side, made by the one who asked through it, by
    ///         the Hand's number.
    mapping(uint256 handId => Donation) public donations;

    /// @notice Each Hand's donation by the signer of its thanked Give, for itself, by the Hand's
    ///         number.
    mapping(uint256 handId => Donation) public giverDonations;

    /// @notice How much each account has counted, in millionths of one whole token of the measure
    ///         each donation was measured in: half of every donation the asking side made for a
    ///         Hand it asked through, the extra unit of an odd count included, and half of every
    ///         donation of a Hand whose thanked Give it signed, its own donations too. Of a
    ///         donation the giver made for itself, the other half, with its extra unit, is counted
    ///         to nobody. A Down the account paid out of counted is taken from it.
    mapping(address account => uint256) public counted;

    /// @notice How much was downed on each account, in millionths of one whole token of
    ///         the measure each Down was priced in: the weights of all Downs on it, kept and read
    ///         as `counted` is.
    mapping(address account => uint256) public downed;

    /// @notice What the Downs on each Hand took, by the Hand's number.
    mapping(uint256 handId => Downs) public downs;

    /// @notice Whether a giver downed the raiser of a Hand: each does so once.
    mapping(uint256 handId => mapping(address giver => bool)) public raiserDownedBy;

    /// @dev Whether a donation, a mint or a Down is running; kept only for the transaction.
    bool private transient locked;

    /// @notice Said once, at deployment: no Signal can be moved. The event and `defaultLocked`
    ///         are the ones ERC-6982, written for ERC-721, has for a whole collection: a
    ///         marketplace that reads them knows that nothing in the collection is for trading.
    ///         Signals has no more of ERC-6982: neither the function `locked` nor the event
    ///         `Locked`, which are for a single id, and not its interface number.
    event DefaultLocked(bool locked);

    /// @notice The token donations are measured in from now on: said at deployment and each time
    ///         the owner names one.
    event MeasureSet(IERC20 indexed measure);

    /// @notice The metadata contract Signals asks from now on: said at deployment and each time
    ///         the owner names one. No ERC-1155 `URI` event follows: Signals does not ask the
    ///         named contract what it answers.
    event MetaSet(IAHandSignalsMeta indexed meta);

    /// @notice The owner listed `account` as a donee under `doneeId`.
    event DoneeAdded(uint256 indexed doneeId, address indexed account);

    /// @notice The owner took the donee under `doneeId` off the list.
    event DoneeRemoved(uint256 indexed doneeId);

    /// @notice `payer` gave `amount` of Hand `handId`'s token for the donee under `doneeId`,
    ///         paid to it as it was when the token is the measure or swapped to the measure
    ///         first. `reached` is what reached it as `Donation` keeps it, in millionths of one
    ///         whole token of the measure, rounded down: all of it, though the giver's own
    ///         donation counts only its half.
    event Donated(uint256 indexed handId, uint256 indexed doneeId, uint256 amount, uint256 reached, address payer);

    /// @notice `from` downed `to` on Hand `handId`, `to` being its `role` there: its raiser or the
    ///         signer of its thanked Give. `amount` is what the Down took, in the smallest units of
    ///         the measure, and `weight` what it added to `downed` of `to`, in millionths of one
    ///         whole token. `base` is what the price is 1 % of: on a raiser the reward the reply
    ///         names or, as the one who downs chose, the Hand's whole reward; on its giver the
    ///         Hand's whole reward. `byCounted` says that `from` paid
    ///         out of its counted sum; otherwise it paid `amount` to the donee under `doneeId`,
    ///         which is 0 when it paid out of counted. `textHash` is what the Down commits to, and
    ///         Signals never interprets it; it is not called `dataHash`, the name Signals keeps for
    ///         the Hand's own data, as in `Reply`.
    event Down(
        uint256 indexed handId,
        address indexed from,
        address indexed to,
        Role role,
        uint256 amount,
        uint256 weight,
        uint256 base,
        bool byCounted,
        uint256 doneeId,
        bytes32 textHash
    );

    // addDonee
    /// @notice A payment cannot reach this address: nothing can be paid to the zero address, and
    ///         Uniswap's SwapRouter02 reads address 1 as its caller, Signals, and address 2 as
    ///         itself, so what a swap paid there would stay with Signals or with the router.
    ///         Signals itself cannot pay anything on either: what reached it would stay there.
    error UnpayableDonee();

    // removeDonee
    /// @notice No donee is listed under this number: it was taken off already, or nobody was
    ///         listed under it.
    error UnlistedDonee();
    /// @notice The donee is the last one listed: the owner lists another before taking it off.
    error LastDonee();

    // mintThank
    /// @notice The Signal this call would mint for the Hand was minted already: its
    ///         `SIGNAL_THANK` for `mintThank` and `mintThankByAuthor`, its `SIGNAL_GIVE` for
    ///         `mintGive`, its `SIGNAL_RAISE` for `mintRaise`, the account's `SIGNAL_SHAKE` for
    ///         `mintShake`.
    error AlreadyMinted();
    /// @notice The Give is not the one the raiser thanked. A Hand that is open, was refunded or
    ///         was never raised has none.
    error InvalidGive();
    /// @notice The Hand's data names an author: its thank goes to that author alone, by
    ///         `mintThankByAuthor`, and the raiser is never recorded as the one who asked.
    error AuthorNamed();

    // mintThankByAuthor
    /// @notice The names and values are not the Hand's whole data, sorted by name. Also said by
    ///         `mintThank` of a Hand with data, and by `downRaiser` of the data a reply shows.
    error NotTheData();
    /// @notice The Hand's data names no author.
    error NoAuthor();
    /// @notice The author the Hand's data names is not an account.
    error NotAnAddress();
    /// @notice The author the Hand's data names, or the payee the Shake names, neither called nor
    ///         signed its consent.
    error NoConsent();
    /// @notice The author the Hand's data names signed the Give the raiser thanked. Nobody is
    ///         then ever recorded as having asked through the Hand.
    error AuthorIsGiver();

    // mintRaise
    /// @notice No Hand was raised under this number.
    error NotRaised();

    // mintShake
    /// @notice The Shakes are not the route of the Give the raiser thanked, whole and in order, or
    ///         none of them stands at the position.
    error InvalidRoute();
    /// @notice The Shake names nobody, or the Hand's own raiser.
    error NoShaker();

    // donate
    /// @notice This side of the Hand has its donation already.
    error AlreadyDonated();
    /// @notice The Hand's token is not the measure. Also said by `downRaiser` and `downGiver`.
    error TokenNotMeasure();
    /// @notice Only the one recorded as having asked through the Hand, the raiser of a Hand without
    ///         data while nobody is recorded, or the signer of its thanked Give donates for it.
    error NotADonor();
    /// @notice The Hand has data and nobody is recorded as having asked through it yet: on its
    ///         asking side nobody donates, and nobody downs its giver, until its author is recorded
    ///         by `mintThankByAuthor`, or its raiser by `mintThank` with the Hand's data showing
    ///         that it names no author. A Hand whose author is not an account or is the signer of
    ///         the Give the raiser thanked stays so for good, and so does a Hand whose data is not
    ///         in the form `mintThank` reads, or that nobody can show. Also said by `downGiver`.
    error AskerNotRecorded();
    /// @notice The donee is the Hand's raiser. A donation goes neither to the raiser, who paid the
    ///         reward, nor to an account it is counted to: money that stays with them is no
    ///         donation. So the Give's signer is refused on both sides and the one recorded as
    ///         having asked on the asking side; a giver's donation is counted to nobody else, so it
    ///         may reach the one who asked, recorded before it or after.
    error DoneeIsRaiser();
    /// @notice The donee is the one recorded as having asked through the Hand, and the donation is
    ///         the asking side's, whose half is counted to it.
    error DoneeIsAsker();
    /// @notice The donee signed the Give the raiser thanked.
    error DoneeIsGiver();
    /// @notice The Hand has no reward: there is nothing to take 1 % of.
    error NoReward();
    /// @notice The token moved another amount than asked, on one side or the other.
    error InexactTransfer();
    /// @notice A donation or a Down is running: code that a token or a pool's hook runs while
    ///         it is moved can neither donate, nor mint, nor put a Down.
    error Reentered();

    // donateV3
    /// @notice The Hand's token is the measure already: it needs no swap; `donate` takes it.
    error TokenIsMeasure();
    /// @notice The pools took less than the whole amount, or the second pool less than all that the
    ///         first paid; or, in v3, the router paid a WETH pool with ETH of its own and kept the
    ///         WETH.
    error InexactSwap();
    /// @notice Less than `minOut` of the measure reached the donee.
    error BelowMinOut();
    /// @notice The measure is not the one the donation named: the owner named another since it
    ///         was sent, and its `minOut` would be read in a measure the caller did not mean.
    error MeasureChanged();

    // downRaiser and downGiver
    /// @notice More than `DOWN_WINDOW` has passed since the Hand's end: its thank, or the expiry
    ///         of a Hand nobody thanked.
    error DownTooLate();
    /// @notice The Down was put already: the caller's on this Hand's raiser, or the one on its
    ///         giver.
    error AlreadyDowned();
    /// @notice The donee is the downed account, or the one who puts the Down.
    error DoneeInvolved();
    /// @notice The caller pays out of its counted sum, and counted less than the Down takes.
    error NotEnoughCounted();
    /// @notice A Down is never zero: 1 % of what it is priced by, or what is left of the room on
    ///         a raiser, rounds down to nothing or to less than a millionth of one whole token of
    ///         the measure.
    error ZeroDown();

    // downRaiser
    /// @notice The Hand has not ended: it is open before its expiry, or was never raised.
    error NotEnded();
    /// @notice The giver is the zero address, the Hand's raiser, or the signer of the Give the
    ///         raiser thanked.
    error CannotDownRaiser();
    /// @notice The Hand's data names no reply key under `reply.a1`, or names there a value that
    ///         is not an address.
    error NoReplyKey();
    /// @notice The signature is not the Hand's reply key's, of a reply to this giver on this
    ///         Hand that names the reply's reward and the Hand's data hash.
    error NotReplied();
    /// @notice The reply names a reward the Hand never held: more than its reward in Core,
    ///         which only grows.
    error ImpossibleReward();
    /// @notice The Downs on the Hand's raiser took all its room already, 1 % of its
    ///         reward in Core, or that 1 % rounds down to nothing.
    error NoRoom();

    // downGiver
    /// @notice Only the one who asked through the Hand puts this Down: the account recorded as
    ///         having asked, or the raiser of a Hand without data while nobody is recorded.
    error NotAsker();

    // unlockCallback
    /// @notice Only the PoolManager calls Signals back.
    error NotPoolManager();

    // balanceOfBatch
    /// @notice The two lists are of different lengths.
    error LengthMismatch();

    // setApprovalForAll, safeTransferFrom and safeBatchTransferFrom
    /// @notice A Signal stays with its account: it cannot be moved, and nobody can be let to
    ///         move it.
    error Soulbound();

    /// @dev Neither a donation, nor a mint, nor a Down can be entered while one runs: code that a
    ///      token or a swap runs on the way cannot call back into any of them. Calls one after
    ///      another are not affected.
    modifier nonReentrant() {
        if (locked) revert Reentered();
        locked = true;
        _;
        locked = false;
    }

    constructor(
        AHandCore core_,
        address owner_,
        IERC20 measure_,
        ISwapRouter02 swapRouter_,
        IPoolManager poolManager_,
        IAHandSignalsMeta meta_
    ) Ownable(owner_) EIP712("aHand", "signals") {
        core = core_;
        measure = measure_;
        swapRouter = swapRouter_;
        poolManager = poolManager_;
        meta = meta_;

        emit DefaultLocked(true);
        emit MeasureSet(measure_);
        emit MetaSet(meta_);
    }

    /// @notice Names the token donations are measured in from now on. Only the owner may call.
    ///         The address is not checked in any way. A Down is put only on a Hand in the measure
    ///         of the moment, so a Hand in the old measure whose Down window is still open loses
    ///         its Downs on the raiser and on the giver.
    function setMeasure(IERC20 measure_) external onlyOwner {
        measure = measure_;

        emit MeasureSet(measure_);
    }

    /// @notice Names the metadata contract Signals asks. Only the owner may call. The address is
    ///         not checked in any way.
    function setMeta(IAHandSignalsMeta meta_) external onlyOwner {
        meta = meta_;

        emit MetaSet(meta_);
    }

    /// @notice Lists `account` as a donee under the next number, from 1, and returns the number.
    ///         Only the owner may call. The same address can be listed again: it gets a new
    ///         number. Addresses 0, 1 and 2, Signals itself and Core are refused: a payment
    ///         cannot reach them, or would stay in Signals or in Core for good.
    function addDonee(address account) external onlyOwner returns (uint256 doneeId) {
        if (account <= address(2) || account == address(this) || account == address(core)) {
            revert UnpayableDonee();
        }

        doneeId = ++doneesCount;
        ++listedDonees;
        donees[doneeId] = Donee(account, true);

        emit DoneeAdded(doneeId, account);
    }

    /// @notice Takes the donee under `doneeId` off the list: no donation can go to it from now
    ///         on, and the number keeps its address. Only the owner may call. A donee taken off
    ///         is not listed again under its number: the owner can list its address anew. The
    ///         last listed donee is never taken off, so while there is an owner the list does not
    ///         empty and a Down in fresh units always has a donee to pay; the owner lists
    ///         another first.
    function removeDonee(uint256 doneeId) external onlyOwner {
        if (!donees[doneeId].listed) revert UnlistedDonee();
        if (listedDonees == 1) revert LastDonee();

        --listedDonees;
        donees[doneeId].listed = false;

        emit DoneeRemoved(doneeId);
    }

    /// @notice Mints a thanked Hand's Signals, once: `SIGNAL_THANK` for the raiser, recorded as
    ///         the one who asked, and, unless `mintGive` minted it, `SIGNAL_GIVE` for the signer of
    ///         `give`, which must be the Give the raiser thanked. `give` comes without its
    ///         signatures or route: Core checked both at the thank and keeps the Give's hash in
    ///         `thanks`. Anyone may call, at any time after the thank.
    ///         On a Hand with data the caller shows all of it, `names` sorted and `values` in the
    ///         same order, and it must not hold the name `author`, whatever its value: such a Hand
    ///         records its author alone (`mintThankByAuthor`), never the raiser.
    ///         A Hand whose author is not an account, signed the thanked Give or never consents,
    ///         whose `dataHash` is not data so hashed under `aHand.data/1` (Core takes any
    ///         `dataHash`), or whose data nobody can show any more (`NotTheData`), never has anyone
    ///         recorded as having asked: nobody donates on its asking side or downs its giver.
    ///         Once the data shows no author, nobody else can ever be recorded, so who calls
    ///         changes nothing. On a Hand without data `names` and `values` are not read.
    ///         Nothing is minted for the payee and no account is called: neither side can stop the
    ///         other's Signal. Each mint is `TransferSingle` from the zero address, the caller as
    ///         operator.
    function mintThank(
        uint256 handId,
        Give calldata give,
        bytes32[] calldata names,
        bytes32[] calldata values
    ) external nonReentrant {
        if (minted[handId].asker != address(0)) revert AlreadyMinted();

        (address raiser,,, bytes32 dataHash,) = _checkThankedGive(handId, give);
        if (dataHash != bytes32(0)) {
            _checkData(dataHash, names, values);
            (bool named,) = _find(names, values, AUTHOR);
            if (named) revert AuthorNamed();
        }

        _mintThank(handId, raiser, give.signer);
    }

    /// @notice Mints the Signals of a Hand's thank as `mintThank` does, but its `SIGNAL_THANK` for
    ///         the author the Hand's data names, who is recorded as the one who asked. The caller
    ///         shows the Hand's whole data, `names` sorted and `values` in the same order. The
    ///         author consents: it calls itself, or anyone brings its `consent`, its signature of
    ///         `Author(hand)` under Signals' domain, `hand` being the Hand as Core's Hand type
    ///         names it, made with its key or confirmed by its account (ERC-1271). The author must
    ///         not be the Give's signer. On a Hand whose data names an author this is the only way
    ///         anybody is recorded as having asked: neither `mintThank` nor a donation records
    ///         anybody there.
    function mintThankByAuthor(
        uint256 handId,
        Give calldata give,
        bytes32[] calldata names,
        bytes32[] calldata values,
        bytes calldata consent
    ) external nonReentrant {
        if (minted[handId].asker != address(0)) revert AlreadyMinted();

        (,,, bytes32 dataHash, bytes32 handHash) = _checkThankedGive(handId, give);
        address author = _authorOf(dataHash, names, values);
        if (msg.sender != author && !_consented(author, handHash, consent)) revert NoConsent();
        if (author == give.signer) revert AuthorIsGiver();

        _mintThank(handId, author, give.signer);
    }

    /// @notice Mints the `SIGNAL_GIVE` of a Hand's thank alone, once, for the signer of `give`,
    ///         which must be the Give the raiser thanked. Anyone may call, at any time after the
    ///         thank: the giver's Signal does not wait for the asker's. Announced as
    ///         `mintThank` announces it.
    function mintGive(uint256 handId, Give calldata give) external nonReentrant {
        if (minted[handId].give) revert AlreadyMinted();

        _checkThankedGive(handId, give);

        _mintGive(handId, give.signer);
    }

    /// @notice Mints Hand `handId`'s `SIGNAL_RAISE`, once, for its raiser in Core, whatever becomes
    ///         of the Hand. Anyone may call. Where the Hand's data names an author the Signal is
    ///         still the raiser's: the author's is the thank.
    function mintRaise(uint256 handId) external nonReentrant {
        if (raiseMinted[handId]) revert AlreadyMinted();

        (address raiser,,,,,,,,,) = core.hands(handId);
        if (raiser == address(0)) revert NotRaised();

        raiseMinted[handId] = true;
        _mintOne(raiser, SIGNAL_RAISE);
    }

    /// @notice Mints a `SIGNAL_SHAKE` of a thanked Hand for the payee of the Shake at `position`,
    ///         counted from 0 at the root key: one for each account on a Hand, however many of its
    ///         Shakes name it. `give` must be the Give the raiser thanked and `shakes` its whole
    ///         route, as Core's `Shaken` events show it. The payee consents: it calls itself, or
    ///         anyone brings its `consent`, its signature of `Shaker(hand, account, position,
    ///         nextKey)` under Signals' domain. At any time after the thank; a Shake that kept no
    ///         margin counts as one that did. The giver, or an author the Hand's data names, may be
    ///         such a payee too; the raiser may not.
    function mintShake(
        uint256 handId,
        Give calldata give,
        Shake[] calldata shakes,
        uint256 position,
        bytes calldata consent
    ) external nonReentrant {
        (address raiser,,,, bytes32 handHash) = _checkThankedGive(handId, give);
        if (position >= shakes.length || _hashRoute(handHash, shakes) != give.routeHash) revert InvalidRoute();

        address shaker = shakes[position].payee;
        if (shaker == address(0) || shaker == raiser) revert NoShaker();
        if (shakeMinted[handId][shaker]) revert AlreadyMinted();
        if (msg.sender != shaker) {
            bytes32 consentHash =
                keccak256(abi.encode(SHAKER_TYPEHASH, handHash, shaker, position, shakes[position].nextKey));
            if (!_signed(shaker, _hashTypedDataV4(consentHash), consent)) revert NoConsent();
        }

        shakeMinted[handId][shaker] = true;
        _mintOne(shaker, SIGNAL_SHAKE);
    }

    /// @notice Donates 1 % of a thanked Hand's reward, rounded up to the smallest unit of
    ///         the Hand's token, which must be the measure, to the donee under `doneeId`, once per
    ///         side of the Hand. A Hand with no reward takes no donation (`NoReward`). It goes
    ///         from the caller straight to the donee, so the caller approves Signals first, for
    ///         exactly the 1 %: the call names no sum, and the allowance is the caller's only
    ///         bound on it. `give` is the Give the raiser thanked, as `mintThank` takes it.
    ///         Counted in millionths of one whole token of the measure, in `counted`: half to the
    ///         one who asked, with the odd unit, and half to the Give's signer, each getting the 👍
    ///         its new sum gives. `donations` keeps the donee and what reached it. The Hand's
    ///         thank Signals not minted yet are minted too, so minting first cannot stop a
    ///         donation.
    ///         Asking side: only the account recorded as having asked donates, the raiser too
    ///         being refused when another asked; while nobody is recorded, only the raiser of a
    ///         Hand without data, and the donation records it as the one who asked. A Hand with
    ///         data refuses (`AskerNotRecorded`) until `mintThankByAuthor` or `mintThank` records
    ///         someone; a donation never records the raiser in an author's place. So nobody else
    ///         can spend the side's one donation on a swap that counts next to nothing.
    ///         Giver side: the Give's signer pays, its half is counted to it as above and the other
    ///         half to nobody, only its `SIGNAL_GIVE` is minted and nobody is recorded; kept in
    ///         `giverDonations`. Neither side's donation closes the other's.
    function donate(uint256 handId, Give calldata give, uint256 doneeId) external nonReentrant {
        (address asker, address token, address doneeAccount, bool byGiver, uint256 amount) =
            _checkDonation(handId, give, doneeId, false);

        _transferExact(IERC20(token), msg.sender, doneeAccount, amount);

        _record(handId, give, asker, byGiver, doneeId, amount, amount, IERC20(token));
    }

    /// @notice As `donate`, for a Hand in another token than the measure: the 1 % is swapped to
    ///         the measure on Uniswap v3 through the pool of `path.fee`, or through `path.mid` by
    ///         two pools when `mid` is not zero; Signals builds the path from the Hand's token to
    ///         the measure. `measure_` is the measure the caller expects (`MeasureChanged` if the
    ///         owner named another since). At least `minOut` must reach the donee and the pools
    ///         must take the whole amount, or nothing is donated. A Hand in WETH, or a WETH `mid`,
    ///         is refused while the router holds ETH of its own, which it would pay a WETH pool
    ///         with; anyone can take it out first with the router's `refundETH`. Counted: the less
    ///         of what the swap paid and what the donee's balance grew by. The amount passes
    ///         through Signals to the pools in the same call; Signals keeps none of it and no
    ///         allowance.
    function donateV3(
        uint256 handId,
        Give calldata give,
        uint256 doneeId,
        V3Path calldata path,
        uint256 minOut,
        IERC20 measure_
    ) external nonReentrant {
        (address asker, address token, address doneeAccount, bool byGiver, uint256 amount) =
            _checkDonation(handId, give, doneeId, true);
        if (measure_ != measure) revert MeasureChanged();

        _transferExact(IERC20(token), msg.sender, address(this), amount);
        uint256 reached = _swapV3(IERC20(token), amount, path, measure_, doneeAccount, minOut);

        _record(handId, give, asker, byGiver, doneeId, amount, reached, measure_);
    }

    /// @notice As `donateV3`, through Uniswap v4's PoolManager: swapped in `path.pool`, or, if
    ///         `path.viaMid`, to `path.mid` (native ETH as the zero address) and on in
    ///         `path.midPool`. Any pool hook runs, with the bytes `path` gives it. The pools must
    ///         take exactly the whole amount, or nothing is donated. The token goes from the
    ///         caller straight to the PoolManager, measured on both sides, and the measure
    ///         straight to the donee. Counted: the less of what the PoolManager was told to pay
    ///         and what the donee's balance grew by, at least `minOut`. Signals keeps nothing: no
    ///         unlock closes with a debt open.
    function donateV4(
        uint256 handId,
        Give calldata give,
        uint256 doneeId,
        V4Path calldata path,
        uint256 minOut,
        IERC20 measure_
    ) external nonReentrant {
        (address asker, address token, address doneeAccount, bool byGiver, uint256 amount) =
            _checkDonation(handId, give, doneeId, true);
        if (measure_ != measure) revert MeasureChanged();

        uint256 reached = _unlockV4(token, amount, path, measure_, doneeAccount, minOut);

        _record(handId, give, asker, byGiver, doneeId, amount, reached, measure_);
    }

    /// @notice A giver the raiser replied to downs the raiser of Hand `handId` once, whoever is
    ///         recorded as having asked. The Hand has ended, by its thank or its expiry, refunded
    ///         or not, no more than `DOWN_WINDOW` ago, and its token is the measure now: Signals
    ///         reads no price between tokens, so a Hand in another token takes no Down. The caller
    ///         sends the Down itself and pays.
    ///         `reply` shows that the raiser replied to this very caller: the Hand's whole data,
    ///         as `mintThankByAuthor` takes it, naming the reply key under `reply.a1` (read from
    ///         that data only, never from data it names); the Hand's reward as the reply names
    ///         it; and that key's signature of `Reply(handId, giver, reward, dataHash)` under
    ///         Signals' domain, `dataHash` being Core's; the signature is checked by `ecrecover`
    ///         alone, no account's code is asked. The reward is not above the Hand's reward in
    ///         Core, which only grows; it may be zero, as a Hand's reward may. The caller is not
    ///         the raiser and did not sign the thanked Give. A reply that fails any of this, an
    ///         empty one too, is refused.
    ///         Price: 1 % of one of the two rewards the Hand held, as the caller chooses, rounded
    ///         down: the reply's reward, or with `byWhole` the Hand's whole reward in Core, which
    ///         is the reply's or more, so a reward funded after the reply takes no weight from
    ///         the giver it was signed for, and one funded to raise the price raises it for
    ///         nobody who does not choose it. A reply that names a reward whose 1 % is nothing,
    ///         zero too, takes no Down by its own reward (`ZeroDown`) and one by the whole reward
    ///         when that leaves one. Each giver downs once; all of
    ///         them together take at most 1 % of the Hand's reward in Core, rounded down: its
    ///         room. The Down takes its price or what is left of the room, whichever is less,
    ///         and is refused when nothing is left; in a measure of more than six decimals it is
    ///         rounded down to whole millionths of a whole token (`_measured`).
    ///         Paid one unit for one. Fresh units, `byCounted` false: from the caller to the donee
    ///         under `doneeId`, listed and neither the raiser nor the caller (approve Signals
    ///         first). Out of counted, `byCounted` true: its weight, in millionths of a whole
    ///         token, comes off the caller's `counted`, which must hold that much, burning the
    ///         `SIGNAL_UP` its smaller sum no longer gives; no token moves and `doneeId` is not
    ///         read. `counted` is one sum across every measure donations were made in. Nothing is
    ///         counted for anyone.
    ///         What it takes, never zero, is its weight in millionths of a whole token, added to
    ///         the raiser's `downed`, who gets the `SIGNAL_DOWN` its new sum gives. `Down` says
    ///         it.
    function downRaiser(
        uint256 handId,
        Reply calldata reply,
        bool byWhole,
        bool byCounted,
        uint256 doneeId,
        bytes32 textHash
    ) external nonReentrant {
        Facts memory hand = _facts(handId);
        _checkWindow(hand);
        if (hand.token != address(measure)) revert TokenNotMeasure();
        bytes4 refusal = _replyRefusal(handId, msg.sender, hand, reply.reward, reply.sig, reply.names, reply.values);
        if (refusal != 0) _refuse(refusal);

        raiserDownedBy[handId][msg.sender] = true;
        uint256 base = byWhole ? hand.reward : reply.reward;
        (uint256 amount, uint256 weight) = _takeRoom(handId, hand.reward, base);

        _down(handId, hand.raiser, Role.Raiser, amount, weight, base, byCounted, doneeId, textHash);
    }

    /// @notice The one who asked through Hand `handId`, the account recorded so or, while nobody
    ///         is, the raiser of a Hand without data, downs the signer of `give` once, the Give
    ///         the raiser thanked. On a Hand with data it waits for someone to be recorded
    ///         (`AskerNotRecorded`), so never where nobody can be (`mintThank`). From the thank to
    ///         `DOWN_WINDOW` after it; the token must be the measure now, as in `downRaiser`. The
    ///         caller sends the Down itself and pays.
    ///         Price: 1 % of the Hand's whole reward in Core, whatever claim the route left the
    ///         giver: how the route split the reward does not lower it. Rounded down, in a
    ///         measure of more than six decimals to whole millionths of a whole token; a zero
    ///         price is refused. Paid as in `downRaiser`, to a donee neither the signer nor the
    ///         caller; nothing reaches the signer and nothing is counted. What it takes is its
    ///         weight in millionths of a whole token, added to the signer's `downed`, with the
    ///         `SIGNAL_DOWN` its new sum gives. `Down` says it.
    function downGiver(
        uint256 handId,
        Give calldata give,
        bool byCounted,
        uint256 doneeId,
        bytes32 textHash
    ) external nonReentrant {
        uint256 reward = _checkGiverDown(handId, give);
        (uint256 amount, uint256 weight) = _measured(reward / PERCENT);

        _down(handId, give.signer, Role.Giver, amount, weight, reward, byCounted, doneeId, textHash);
    }

    /// @notice Called by the PoolManager inside `donateV4`'s unlock, and by nothing else: swaps,
    ///         pays the PoolManager the Hand's token from the one who donates, and has the measure
    ///         paid to the donee. Returns what the PoolManager was told to pay the donee.
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        (address token, address payer, uint256 amount, V4Path memory path, address doneeAccount, address measure_) =
            abi.decode(data, (address, address, uint256, V4Path, address, address));

        uint256 reached = _swapV4(token, path.viaMid ? path.mid : measure_, path.pool, amount);
        if (path.viaMid) reached = _swapV4(path.mid, measure_, path.midPool, reached);

        poolManager.sync(Currency.wrap(token));
        _transferExact(IERC20(token), payer, address(poolManager), amount);
        poolManager.settle();
        poolManager.take(Currency.wrap(measure_), doneeAccount, reached);

        return abi.encode(reached);
    }

    /// @notice Whether a reply to `giver` on Hand `handId` would pass the checks `downRaiser`
    ///         makes of the reply and of the giver: `names` and `values` are the Hand's whole data
    ///         and name its reply key under `reply.a1`; `sig` is that key's
    ///         signature of `Reply(handId, giver, reward, dataHash)` under Signals' domain;
    ///         `reward` is not above the Hand's reward in Core now; `giver` is not
    ///         the zero address, not the raiser and not the signer of the Give the raiser thanked,
    ///         and has not downed this Hand's raiser yet. Returns zero if all of it
    ///         holds, else the selector of the error `downRaiser` would give for the first that
    ///         fails. Whether the Hand has ended, its window, its token, what room is left
    ///         against its raiser and what the Down would take by either reward are not looked
    ///         at: a giver's application can ask while the Hand is open, before it tells what it
    ///         knows. Anyone may ask; nothing changes.
    function checkReply(
        uint256 handId,
        address giver,
        uint256 reward,
        bytes calldata sig,
        bytes32[] calldata names,
        bytes32[] calldata values
    ) external view returns (bytes4 refusal) {
        return _replyRefusal(handId, giver, _facts(handId), reward, sig, names, values);
    }

    /// @notice How many Signals each of `accounts` holds of the id at the same place in `ids`, in
    ///         the order asked: many balances in one call, as ERC-1155 names it.
    function balanceOfBatch(
        address[] calldata accounts,
        uint256[] calldata ids
    ) external view returns (uint256[] memory balances) {
        if (accounts.length != ids.length) revert LengthMismatch();

        balances = new uint256[](accounts.length);
        for (uint256 position; position < accounts.length; ++position) {
            balances[position] = balanceOf[accounts[position]][ids[position]];
        }
    }

    /// @notice Always refused: nobody can be let to move another's Signals.
    function setApprovalForAll(address, bool) external pure {
        revert Soulbound();
    }

    /// @notice Always false: nobody is let to move another's Signals.
    function isApprovedForAll(address, address) external pure returns (bool) {
        return false;
    }

    /// @notice Always refused: a Signal cannot be moved.
    function safeTransferFrom(address, address, uint256, uint256, bytes calldata) external pure {
        revert Soulbound();
    }

    /// @notice Always refused: Signals cannot be moved.
    function safeBatchTransferFrom(
        address,
        address,
        uint256[] calldata,
        uint256[] calldata,
        bytes calldata
    ) external pure {
        revert Soulbound();
    }

    /// @notice Always true: no Signal can be moved; see `DefaultLocked`.
    function defaultLocked() external pure returns (bool) {
        return true;
    }

    /// @notice The name, the description and the picture of the Signals of `id`, as ERC-1155
    ///         has it: the answer of the metadata contract, passed on.
    function uri(uint256 id) external view returns (string memory) {
        return meta.uri(id);
    }

    /// @notice The name of all the Signals together, as a collection: the answer of the
    ///         metadata contract, passed on.
    function name() external view returns (string memory) {
        return meta.name();
    }

    /// @notice Whether Signals has the interface with this number, as ERC-165 asks: it has
    ///         ERC-165's own, ERC-1155's and the one of ERC-1155's metadata, and no other.
    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return interfaceId == type(IERC165).interfaceId || interfaceId == type(IERC1155).interfaceId
            || interfaceId == type(IERC1155MetadataURI).interfaceId;
    }

    /// @dev Checks that `give` is the Give the raiser of Hand `handId` thanked, by hashing it as
    ///      Core hashes it and comparing with what Core keeps in `thanks`, and returns the Hand's
    ///      raiser, token, reward and data hash, and what the Give names the Hand by. A Hand that
    ///      is open, was refunded or was never raised has no thanked Give.
    function _checkThankedGive(
        uint256 handId,
        Give calldata give
    ) private view returns (address raiser, address token, uint256 reward, bytes32 dataHash, bytes32 handHash) {
        (handHash, raiser, token, reward, dataHash) = _hashHand(handId);

        bytes32 giveHash = keccak256(
            abi.encode(GIVE_TYPEHASH, handHash, give.signer, give.payee, give.claimBps, give.routeHash, give.dataHash)
        );

        (bytes32 thankedGiveHash,,,,) = core.thanks(handId);
        if (giveHash != thankedGiveHash) revert InvalidGive();
    }

    /// @dev What a Give names its Hand by, hashed as Core hashes it, and the Hand's raiser, token,
    ///      reward and data hash, all read from `hands`. The getter gives the Hand's fields in
    ///      storage order; its expiry, its two times and its reward are not hashed: no signature
    ///      names them.
    function _hashHand(uint256 handId)
        private
        view
        returns (bytes32 handHash, address raiser, address token, uint256 reward, bytes32 dataHash)
    {
        uint16 payoutGasK;
        uint16 minClaimBps;
        address rootKey;

        (raiser,,,, token, payoutGasK, minClaimBps, reward, rootKey, dataHash) = core.hands(handId);

        handHash =
            keccak256(abi.encode(HAND_TYPEHASH, handId, raiser, token, rootKey, payoutGasK, minClaimBps, dataHash));
    }

    /// @dev The author a Hand's data names: `names` and `values` must be the data `dataHash`
    ///      stands for, by `_checkData`, and the value under `AUTHOR` a nonzero account, written
    ///      in its lowest 20 bytes.
    function _authorOf(
        bytes32 dataHash,
        bytes32[] calldata names,
        bytes32[] calldata values
    ) private pure returns (address) {
        _checkData(dataHash, names, values);
        (bool found, uint256 value) = _find(names, values, AUTHOR);
        if (!found) revert NoAuthor();
        if (value == 0 || value >> 160 != 0) revert NotAnAddress();
        return address(uint160(value));
    }

    /// @dev Refuses with `NotTheData` the data `names` and `values` unless `_isData` takes it.
    function _checkData(bytes32 dataHash, bytes32[] calldata names, bytes32[] calldata values) private pure {
        if (!_isData(dataHash, names, values)) revert NotTheData();
    }

    /// @dev Whether `names` and `values` hash to `dataHash` as a Hand's data is hashed, as many
    ///      values as names and the names strictly in order, so that no name stands twice.
    function _isData(
        bytes32 dataHash,
        bytes32[] calldata names,
        bytes32[] calldata values
    ) private pure returns (bool) {
        if (names.length != values.length || keccak256(abi.encode(DATA_FORMAT, names, values)) != dataHash) {
            return false;
        }
        for (uint256 index = 1; index < names.length; ++index) {
            if (names[index] <= names[index - 1]) return false;
        }
        return true;
    }

    /// @dev Whether data taken by `_isData` has a statement named `name`, and its value.
    function _find(
        bytes32[] calldata names,
        bytes32[] calldata values,
        bytes32 name
    ) private pure returns (bool, uint256) {
        for (uint256 index; index < names.length; ++index) {
            if (names[index] == name) return (true, uint256(values[index]));
        }
        return (false, 0);
    }

    /// @dev The hash of a route as Core makes it (`_checkRoute`): zero without Shakes, then each
    ///      Shake's struct hash after the hash of those before it. Core checked the Shakes'
    ///      signatures and claims at the thank; the hash alone shows they are the same ones.
    function _hashRoute(bytes32 handHash, Shake[] calldata shakes) private pure returns (bytes32 routeHash) {
        for (uint256 position; position < shakes.length; ++position) {
            Shake calldata shake = shakes[position];
            bytes32 shakeHash = keccak256(
                abi.encode(
                    SHAKE_TYPEHASH,
                    handHash,
                    shake.nextKey,
                    shake.payee,
                    shake.claimBps,
                    shake.nextClaimBps,
                    shake.dataHash
                )
            );
            routeHash = keccak256(abi.encode(routeHash, shakeHash));
        }
    }

    /// @dev Whether `consent` is `author`'s signature of `Author(hand)` under Signals' domain, by
    ///      the rule of `_signed`, `handHash` being what a Give names the Hand by (`_hashHand`).
    function _consented(address author, bytes32 handHash, bytes calldata consent) private view returns (bool) {
        return _signed(author, _hashTypedDataV4(keccak256(abi.encode(AUTHOR_TYPEHASH, handHash))), consent);
    }

    /// @dev Whether `sig` is `account`'s signature of `digest`, by the rule Core keeps for a giver:
    ///      the account's own key counts while the protocol still lets it act for the address,
    ///      with no code there or with an EIP-7702 delegation (0xef0100 and an address, 23 bytes);
    ///      otherwise, or if that key did not sign, the address's code decides (ERC-1271).
    function _signed(address account, bytes32 digest, bytes calldata sig) private view returns (bool) {
        uint256 codeSize = account.code.length;
        if (codeSize == 0 || (codeSize == 23 && EIP7702Utils.fetchDelegate(account) != address(0))) {
            (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecoverCalldata(digest, sig);
            if (err == ECDSA.RecoverError.NoError && recovered == account) return true;
        }
        return SignatureChecker.isValidERC1271SignatureNowCalldata(account, digest, sig);
    }

    /// @dev Mints Hand `handId`'s `SIGNAL_GIVE` alone, for good, for `signer`.
    function _mintGive(uint256 handId, address signer) private {
        minted[handId].give = true;
        _mintOne(signer, SIGNAL_GIVE);
    }

    /// @dev Mints one Signal of `id` for `account`, announced as ERC-1155 announces a mint, with
    ///      the caller as the operator.
    function _mintOne(address account, uint256 id) private {
        ++balanceOf[account][id];

        emit TransferSingle(msg.sender, address(0), account, id, 1);
    }

    /// @dev Mints the Signals of Hand `handId`'s thank, for good: one `SIGNAL_THANK` for `asker`,
    ///      recorded as the one who asked, and, unless it was minted already, one `SIGNAL_GIVE`
    ///      for `signer`, each announced as ERC-1155 announces a mint, with the caller as the
    ///      operator.
    function _mintThank(uint256 handId, address asker, address signer) private {
        bool giveMinted = minted[handId].give;
        minted[handId] = Minted(asker, true);
        _mintOne(asker, SIGNAL_THANK);

        if (!giveMinted) _mintOne(signer, SIGNAL_GIVE);
    }

    /// @dev The checks of the Down on the giver of Hand `handId`, in this order: `give`
    ///      is the Give the raiser thanked; somebody is recorded as having asked unless the Hand
    ///      has no data; the caller is the one who asked, the account recorded so or the raiser
    ///      of a Hand without data while nobody is recorded; the Hand's token is the measure; the
    ///      window is open; the Hand has taken no Down on its giver, and now it has.
    ///      Returns the Hand's whole reward in Core, which the Down is priced by: how the
    ///      route split it, the Give's claim included, does not lower it.
    function _checkGiverDown(uint256 handId, Give calldata give) private returns (uint256 reward) {
        address raiser;
        address token;
        bytes32 dataHash;
        (raiser, token, reward, dataHash,) = _checkThankedGive(handId, give);
        address asker = minted[handId].asker;
        if (asker == address(0)) {
            if (dataHash != bytes32(0)) revert AskerNotRecorded();
            asker = raiser;
        }
        if (msg.sender != asker) revert NotAsker();

        if (token != address(measure)) revert TokenNotMeasure();
        _checkWindow(_facts(handId));
        Downs storage taken = downs[handId];
        if (taken.againstGiver) revert AlreadyDowned();
        taken.againstGiver = true;
    }

    /// @dev What a Down reads of Hand `handId` in Core: its raiser, expiry, close, token,
    ///      reward and data hash. A Hand never raised reads as all zeros.
    function _facts(uint256 handId) private view returns (Facts memory hand) {
        (hand.raiser, hand.expiry,, hand.closedAt, hand.token,,, hand.reward,, hand.dataHash) = core.hands(handId);
    }

    /// @dev Refuses a Down on `hand` outside its window. The Hand's end is its thank if it
    ///      was thanked, which Core allows only before the expiry, and its expiry otherwise,
    ///      refunded or not: from its expiry on, nobody can thank it. The window is from the end
    ///      to `DOWN_WINDOW` after it, both seconds included. A Hand never raised has no end.
    function _checkWindow(Facts memory hand) private view {
        uint256 end = hand.closedAt != 0 && hand.closedAt < hand.expiry ? hand.closedAt : hand.expiry;
        if (hand.expiry == 0 || block.timestamp < end) revert NotEnded();
        if (block.timestamp > end + DOWN_WINDOW) revert DownTooLate();
    }

    /// @dev Why a reply to `giver` on Hand `handId`, `hand` as Core has it, is refused, or zero
    ///      when it passes, checked in this order: `names` and `values` are the Hand's whole data
    ///      by `_isData`; the data names a reply key under `reply.a1`, an
    ///      address; `sig` is that key's signature of `Reply(handId, giver, reward, dataHash)`;
    ///      `reward` is not above the Hand's reward; `giver` is not the zero
    ///      address, not the raiser and not the signer of the Give the raiser thanked, and has not
    ///      downed this Hand's raiser yet.
    function _replyRefusal(
        uint256 handId,
        address giver,
        Facts memory hand,
        uint256 reward,
        bytes calldata sig,
        bytes32[] calldata names,
        bytes32[] calldata values
    ) private view returns (bytes4) {
        if (!_isData(hand.dataHash, names, values)) return NotTheData.selector;
        (bool found, uint256 key) = _find(names, values, REPLY_KEY);
        if (!found || key >> 160 != 0) return NoReplyKey.selector;
        if (!_replied(handId, giver, reward, hand.dataHash, address(uint160(key)), sig)) return NotReplied.selector;
        if (reward > hand.reward) return ImpossibleReward.selector;
        (,, address thanked,,) = core.thanks(handId);
        if (giver == address(0) || giver == hand.raiser || giver == thanked) return CannotDownRaiser.selector;
        if (raiserDownedBy[handId][giver]) return AlreadyDowned.selector;
        return 0;
    }

    /// @dev Whether `sig` is `key`'s signature of `Reply(handId, giver, reward, dataHash)` under
    ///      Signals' domain. A signature that cannot be read never counts.
    function _replied(
        uint256 handId,
        address giver,
        uint256 reward,
        bytes32 dataHash,
        address key,
        bytes calldata sig
    ) private view returns (bool) {
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(REPLY_TYPEHASH, handId, giver, reward, dataHash)));
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecoverCalldata(digest, sig);
        return err == ECDSA.RecoverError.NoError && recovered == key;
    }

    /// @dev What a Down on the raiser of Hand `handId` priced at 1 % of `base` takes of the
    ///      Hand's room, 1 % of `reward`, its reward in Core, less what such Downs took already,
    ///      and what it weighs: its price or what is left of the room, whichever is less, by
    ///      `_measured`. It is added to what was taken. No room left is refused.
    function _takeRoom(uint256 handId, uint256 reward, uint256 base) private returns (uint256 amount, uint256 weight) {
        // A Hand's reward is fixed from its end on, so the room never falls below what was taken.
        Downs storage taken = downs[handId];
        uint256 room = reward / PERCENT - taken.againstRaiser;
        if (room == 0) revert NoRoom();
        (amount, weight) = _measured(Math.min(base / PERCENT, room));
        taken.againstRaiser = SafeCast.toUint128(taken.againstRaiser + amount);
    }

    /// @dev Reverts with the error whose selector is `refusal`, as if it were said here.
    function _refuse(bytes4 refusal) private pure {
        assembly ("memory-safe") {
            mstore(0, refusal)
            revert(0, 4)
        }
    }

    /// @dev What a Down priced at `price` units of the measure takes, and weighs: `price`
    ///      rounded down to whole millionths of one whole token of the measure, the unit of
    ///      `counted` and `downed`, and that many millionths. In a measure of six decimals or
    ///      fewer nothing is rounded off; in one of more, the part under a millionth is neither
    ///      paid nor weighed nor taken from the room. A weight of zero is refused.
    function _measured(uint256 price) private view returns (uint256 amount, uint256 weight) {
        uint256 whole = _wholeOf(measure);
        weight = price * WHOLE / whole;
        if (weight == 0) revert ZeroDown();
        amount = weight * whole / WHOLE;
    }

    /// @dev The caller's Down on `marked`, the `role` of Hand `handId`, once the room
    ///      for it is taken: it takes `amount` of the measure, in its smallest units, which is
    ///      `weight` millionths of one whole token, priced as 1 % of `base`. Out of counted,
    ///      `byCounted`, the weight is taken from the caller's `counted`, which must hold it, and
    ///      no token moves. Otherwise the donee under `doneeId` must be listed and not `marked`,
    ///      and the caller pays it `amount`. Either way the weight is added to `downed` of `marked`
    ///      and `Down` is said.
    function _down(
        uint256 handId,
        address marked,
        Role role,
        uint256 amount,
        uint256 weight,
        uint256 base,
        bool byCounted,
        uint256 doneeId,
        bytes32 textHash
    ) private {
        if (byCounted) {
            _spend(msg.sender, weight);
            doneeId = 0;
        }
        _add(downed, SIGNAL_DOWN, marked, weight);
        if (!byCounted) _transferExact(measure, msg.sender, _checkDonee(doneeId, marked), amount);

        emit Down(handId, msg.sender, marked, role, amount, weight, base, byCounted, doneeId, textHash);
    }

    /// @dev The account of the donee under `doneeId`, which must be listed and be neither
    ///      `marked`, the downed account, nor the caller, who puts the Down.
    function _checkDonee(uint256 doneeId, address marked) private view returns (address) {
        Donee memory donee = donees[doneeId];
        if (!donee.listed) revert UnlistedDonee();
        if (donee.account == marked || donee.account == msg.sender) revert DoneeInvolved();

        return donee.account;
    }

    /// @dev One whole token of `token`, in its own units, by the decimals it names.
    function _wholeOf(IERC20 token) private view returns (uint256) {
        return 10 ** IERC20Metadata(address(token)).decimals();
    }

    /// @dev The checks of a donation, in this order: the caller's side of the Hand, the giver's or
    ///      the asking side, has none yet; `give` is the Give its raiser thanked; its token is the
    ///      measure, or, when the donation is `swapped`, is not; on the asking side, somebody is
    ///      recorded as having asked unless the Hand has no data; the caller is the one recorded
    ///      as having asked, the raiser while nobody is recorded, or the Give's signer;
    ///      `doneeId` is listed and is not the raiser, nor, on the asking side, the one who
    ///      asked, nor the Give's signer (`DoneeIsRaiser` says why); the Hand has a reward.
    ///      Returns the one who asked, the raiser while nobody is recorded yet, or zero when the
    ///      Give's signer donates; the Hand's token, the donee's account, whether the Give's
    ///      signer donates, and the donation: 1 % of the reward, rounded up.
    function _checkDonation(
        uint256 handId,
        Give calldata give,
        uint256 doneeId,
        bool swapped
    ) private view returns (address asker, address token, address doneeAccount, bool byGiver, uint256 amount) {
        byGiver = msg.sender == give.signer;
        if ((byGiver ? giverDonations : donations)[handId].doneeId != 0) revert AlreadyDonated();

        address raiser;
        uint256 reward;
        bytes32 dataHash;
        (raiser, token, reward, dataHash,) = _checkThankedGive(handId, give);

        bool inMeasure = token == address(measure);
        if (swapped && inMeasure) revert TokenIsMeasure();
        if (!swapped && !inMeasure) revert TokenNotMeasure();
        if (!byGiver) {
            asker = minted[handId].asker;
            if (asker == address(0)) {
                if (dataHash != bytes32(0)) revert AskerNotRecorded();
                asker = raiser;
            }
            if (msg.sender != asker) revert NotADonor();
        }

        Donee memory donee = donees[doneeId];
        if (!donee.listed) revert UnlistedDonee();
        if (donee.account == raiser) revert DoneeIsRaiser();
        if (!byGiver && donee.account == asker) revert DoneeIsAsker();
        if (donee.account == give.signer) revert DoneeIsGiver();
        if (reward == 0) revert NoReward();

        doneeAccount = donee.account;
        amount = Math.ceilDiv(reward, PERCENT);
    }

    /// @dev Moves exactly `amount` of `token` from `from` to `to`, Signals being the one let to
    ///      move it. Both sides are checked, as Core checks its own: a token that moves any
    ///      other amount is refused, and so is a transfer from an account to itself.
    function _transferExact(IERC20 token, address from, address to, uint256 amount) private {
        uint256 fromBefore = token.balanceOf(from);
        uint256 toBefore = token.balanceOf(to);

        token.safeTransferFrom(from, to, amount);

        if (token.balanceOf(from) + amount != fromBefore) revert InexactTransfer();
        if (token.balanceOf(to) != toBefore + amount) revert InexactTransfer();
    }

    /// @dev Swaps `amount` of `token`, held by Signals, to `measure_` on Uniswap v3 along `path`,
    ///      paid to `doneeAccount`, and returns what is counted: the less of what the router paid
    ///      and what the donee's balance grew by, at least `minOut`. Refused when the pools leave
    ///      any of the amount, with Signals or as the middle token with the router.
    function _swapV3(
        IERC20 token,
        uint256 amount,
        V3Path calldata path,
        IERC20 measure_,
        address doneeAccount,
        uint256 minOut
    ) private returns (uint256 reached) {
        token.forceApprove(address(swapRouter), amount);

        bytes memory pools = path.mid == address(0)
            ? abi.encodePacked(token, path.fee, measure_)
            : abi.encodePacked(token, path.fee, path.mid, path.midFee, measure_);

        uint256 before = measure_.balanceOf(doneeAccount);
        uint256 midBefore = path.mid == address(0) ? 0 : IERC20(path.mid).balanceOf(address(swapRouter));

        uint256 paid = swapRouter.exactInput(ISwapRouter02.ExactInputParams(pools, doneeAccount, amount, minOut));

        if (token.allowance(address(this), address(swapRouter)) != 0) revert InexactSwap();
        if (path.mid != address(0) && IERC20(path.mid).balanceOf(address(swapRouter)) != midBefore) {
            revert InexactSwap();
        }

        reached = measure_.balanceOf(doneeAccount) - before;

        if (paid < reached) reached = paid;
        if (reached < minOut) revert BelowMinOut();
    }

    /// @dev Opens the PoolManager's unlock for a `donateV4` of `amount` of `token` from the caller
    ///      along `path`, paid to `doneeAccount` in `measure_` (`unlockCallback`), and returns what
    ///      is counted: the less of what the PoolManager was told to pay and what the donee's
    ///      balance grew by, at least `minOut`.
    function _unlockV4(
        address token,
        uint256 amount,
        V4Path calldata path,
        IERC20 measure_,
        address doneeAccount,
        uint256 minOut
    ) private returns (uint256 reached) {
        uint256 before = measure_.balanceOf(doneeAccount);
        bytes memory returned = poolManager.unlock(abi.encode(token, msg.sender, amount, path, doneeAccount, measure_));

        reached = Math.min(abi.decode(returned, (uint256)), measure_.balanceOf(doneeAccount) - before);
        if (reached < minOut) revert BelowMinOut();
    }

    /// @dev Swaps exactly `amountIn` of `tokenIn` to `tokenOut` in the v4 `pool` and returns what
    ///      came out, the hook's part taken. The pool must take exactly `amountIn`: less is a pool
    ///      that ran out. In an exact-in swap the PoolManager never has the caller pay more than
    ///      it named, whatever the hook does; the check says so for any other amount too.
    function _swapV4(
        address tokenIn,
        address tokenOut,
        V4Pool memory pool,
        uint256 amountIn
    ) private returns (uint256 amountOut) {
        bool zeroForOne = tokenIn < tokenOut;
        (address currency0, address currency1) = zeroForOne ? (tokenIn, tokenOut) : (tokenOut, tokenIn);

        PoolKey memory key = PoolKey({
            currency0: Currency.wrap(currency0),
            currency1: Currency.wrap(currency1),
            fee: pool.fee,
            tickSpacing: pool.tickSpacing,
            hooks: IHooks(pool.hooks)
        });
        // An exact amount in is negative; the swap may run to one step inside Uniswap's own bounds
        // of price, so that it stops early only when a pool runs out.
        IPoolManager.SwapParams memory params = IPoolManager.SwapParams({
            zeroForOne: zeroForOne,
            amountSpecified: -SafeCast.toInt256(amountIn),
            sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
        });
        BalanceDelta delta = poolManager.swap(key, params, pool.hookData);

        (int128 paidIn, int128 cameOut) =
            zeroForOne ? (delta.amount0(), delta.amount1()) : (delta.amount1(), delta.amount0());

        if (-int256(paidIn) != SafeCast.toInt256(amountIn)) revert InexactSwap();

        amountOut = SafeCast.toUint128(cameOut);
    }

    /// @dev What a donation leaves once `reached` of `measure_` has reached the donee: the Hand's
    ///      donation, the count of each side and its 👍, the asking side's half to `asker`, the
    ///      thank's two Signals if they are not minted yet, and `Donated`. When the Give's signer
    ///      donates for itself, `byGiver`, only its half is counted and only its `SIGNAL_GIVE`
    ///      minted: nothing goes to the asking side, and nobody is recorded as having asked.
    function _record(
        uint256 handId,
        Give calldata give,
        address asker,
        bool byGiver,
        uint256 doneeId,
        uint256 amount,
        uint256 reached,
        IERC20 measure_
    ) private {
        uint256 countedNow = reached * WHOLE / 10 ** IERC20Metadata(address(measure_)).decimals();
        // a listed number is at most `doneesCount`, which is a uint64
        (byGiver ? giverDonations : donations)[handId] = Donation(uint64(doneeId), SafeCast.toUint128(countedNow));

        _add(counted, SIGNAL_UP, give.signer, countedNow / 2);
        if (byGiver) {
            if (!minted[handId].give) _mintGive(handId, give.signer);
        } else {
            _add(counted, SIGNAL_UP, asker, countedNow - countedNow / 2);
            if (minted[handId].asker == address(0)) _mintThank(handId, asker, give.signer);
        }

        emit Donated(handId, doneeId, amount, countedNow, msg.sender);
    }

    /// @dev Adds `more` to what `sums` keeps for `account`, `counted` or `downed`, and mints
    ///      the Signals of `id` that this gives, 👍 or 👎: the square root of the whole tokens of
    ///      the sum now, less the one of the sum before. The mint is announced as ERC-1155
    ///      announces it, with the caller as the operator; nothing is announced when no Signal
    ///      is added.
    function _add(mapping(address account => uint256) storage sums, uint256 id, address account, uint256 more) private {
        uint256 before = sums[account];
        uint256 total = before + more;
        sums[account] = total;

        uint256 grown = Math.sqrt(total / WHOLE) - Math.sqrt(before / WHOLE);
        if (grown == 0) return;

        balanceOf[account][id] += grown;
        emit TransferSingle(msg.sender, address(0), account, id, grown);
    }

    /// @dev Takes `less` from what `account` counted, which must be at least that, and burns the
    ///      `SIGNAL_UP` its sum no longer gives, as `_add` mints them: the square root of the
    ///      whole tokens of the sum before, less the one of the sum now. The burn is announced
    ///      as ERC-1155 announces it, with the caller as the operator; nothing is announced when
    ///      no Signal is taken.
    function _spend(address account, uint256 less) private {
        uint256 before = counted[account];
        if (before < less) revert NotEnoughCounted();
        uint256 total = before - less;
        counted[account] = total;

        uint256 dropped = Math.sqrt(before / WHOLE) - Math.sqrt(total / WHOLE);
        if (dropped == 0) return;

        balanceOf[account][SIGNAL_UP] -= dropped;
        emit TransferSingle(msg.sender, account, address(0), SIGNAL_UP, dropped);
    }
}
