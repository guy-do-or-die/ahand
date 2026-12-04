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

import {AHandCore, Give, HAND_TYPEHASH, GIVE_TYPEHASH} from "./AHandCore.sol";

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
/// @notice An account holds Signals beside Core. `SIGNAL_THANK` and `SIGNAL_GIVE` say that it took
///         part in a thanked Hand: `SIGNAL_THANK` for the one who asked through it, the author
///         the Hand's data names, with that author's consent, or else the raiser; `SIGNAL_GIVE`
///         for the signer of the Give the raiser thanked. They cost gas alone: the giver's is read
///         from Core and anyone may mint it; anyone may mint the raiser's thank of a Hand without
///         data, or of a Hand whose whole list shows that it names no author, and the thank of a
///         Hand whose data names an author goes to that author alone, never to the raiser, and
///         to nobody when that author is not an account or signed the Give the raiser thanked. A
///         raiser can thank an address of its own, so either number counts Hands, not people,
///         money or merit.
///         `SIGNAL_UP`, 👍, has a price: it comes only from donations, money that leaves for a
///         listed donee. An account's 👍 are the whole part of the square root of the whole
///         tokens of the measure it has counted, so each next 👍 costs more than the one before.
///         `SIGNAL_DOWN`, 👎, is an objection made against one side of a Hand that has ended,
///         paid by the one who makes it. A helper the raiser replied to and did not thank makes
///         it against the raiser, and only with a receipt: the signature, by the receipt key the
///         Hand's list names, that the raiser replied to that very helper while the Hand's reward
///         was a stated amount. It costs 1 % of that amount, and all such objections on a Hand
///         together take at most 1 % of the Hand's reward. The one who asked makes one against
///         the giver it thanked, at 1 % of the Hand's whole reward, whatever share of it the
///         route left the giver. Each is paid one unit for one, in fresh units of the measure to
///         a listed donee or out of the speaker's own counted sum. Nothing is paid to the account
///         an objection is against, and nothing is counted for anybody. What an objection takes
///         is its weight: an account's 👎 are the whole part of the square root of the whole
///         tokens objected against it, as its 👍 are of those it counted.
/// @dev    Signals only reads Core; Core never calls Signals and does not know of it. For a
///         thanked Hand, Core keeps in `thanks` the hash of the Give the raiser thanked. A Give
///         names its Hand, its signer and its route, so the Give's five fields are enough to
///         show who gave: neither the route nor a signature is needed, Core checked them at
///         the thank. The Hand's raiser is read from `hands`.
///         The two type hashes, of a Give and of what it names its Hand by, are Core's own,
///         imported from its file: their type strings are not written out here. The fields
///         hashed after each are still written out, in `_checkThankedGive` and in `_hashHand`,
///         in the order Core hashes them. Signals' own `Author` type names the Hand by the same
///         type, so its string carries Core's Hand type after its own, as EIP-712 asks, and
///         that part must hash to Core's `HAND_TYPEHASH`.
///         Signals has the ERC-1155 interface, so that wallets and explorers can read it. A
///         Signal cannot be moved: both transfers and the approval are always refused, and
///         Signals says so once, at its deployment, by `DefaultLocked`. A mint calls no
///         receiver hook, though ERC-1155 requires a mint to another contract to call that
///         contract's hook and to revert if the contract refuses: no account can refuse a
///         Signal that states a fact about it.
///         How the Signals look is not kept here: `uri` and `name` are answered by a metadata
///         contract, and the owner of Signals can name another. Nothing else asks the metadata
///         contract: no mint, no balance, and neither the transfers nor the approval.
///         The owner also keeps the list of donees, the addresses a donation can go to, and
///         names the measure, the token donations are measured in. It can do nothing more to
///         Signals than these three, hand it over in two steps, or give it up for good, as
///         OpenZeppelin's Ownable2Step has it. Once it is given up, nobody can name another
///         metadata contract or measure or change the list: Signals asks the last metadata
///         contract named, measures in the last measure named, and the list stays as it was
///         left, for good.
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

    /// @notice Which Signals of a thanked Hand were minted, in one slot.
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
        /// @notice What reached the donee, in millionths of one whole token of the measure: all
        ///         of it, though the giver's own donation counts only its half.
        uint128 counted;
    }

    /// @notice What shows that a Hand's raiser replied to a helper, and what the Hand's reward
    ///         was said to be then.
    struct Receipt {
        /// @notice The Hand's reward as the reply names it, in the smallest units of its token.
        uint256 reward;
        /// @notice The receipt key's signature of `Reply(handId, helper, reward, dataHash)` under
        ///         Signals' domain.
        bytes sig;
        /// @notice The names of the Hand's whole list, the one its data hash stands for, sorted.
        bytes32[] names;
        /// @notice The values, in the same order.
        bytes32[] values;
    }

    /// @dev What an objection reads of a Hand in Core, read once.
    struct Facts {
        address raiser;
        uint40 expiry;
        uint40 closedAt;
        address token;
        uint256 reward;
        bytes32 dataHash;
    }

    /// @notice The side of a Hand an objection is against: its raiser, or the signer of the Give
    ///         its raiser thanked.
    enum Side {
        Raiser,
        Giver
    }

    /// @notice What the objections on a Hand took, in one slot.
    struct Said {
        /// @notice What the objections against the Hand's raiser took together, in the smallest
        ///         units of the Hand's token: at most 1 % of its reward in Core. An objection that
        ///         would carry it past what 128 bits hold is refused.
        uint128 againstRaiser;
        /// @notice Whether the objection against the signer of its thanked Give was made.
        bool againstGiver;
    }

    /// @notice The id of 🙌: the account signed the Give the raiser thanked.
    uint256 public constant SIGNAL_GIVE = 3;
    /// @notice The id of 🙏: the account asked through a thanked Hand, as its raiser or as the
    ///         author its data names.
    uint256 public constant SIGNAL_THANK = 4;
    /// @notice The id of 👍: the account counted donations, and holds one for each whole step of
    ///         the square root of the whole tokens it counted, less what it paid out of them.
    uint256 public constant SIGNAL_UP = 5;
    /// @notice The id of 👎: objections were made against the account on Hands that ended, and
    ///         it holds one for each whole step of the square root of the whole tokens objected.
    uint256 public constant SIGNAL_DOWN = 6;

    /// @notice The least donation, in hundredths of a percent of the Hand's reward: 1 %.
    uint256 public constant MIN_DONATION_BPS = 100;

    /// @notice How long an objection can be made on a Hand: after its thank, or after the expiry
    ///         of a Hand that was refunded.
    uint256 public constant WORD_WINDOW = 30 days;

    /// @dev The whole reward, in hundredths of a percent.
    uint256 private constant BPS = 10_000;
    /// @dev The whole of what an objection is priced by, in percent: the price is one of them.
    uint256 private constant PERCENT = 100;
    /// @dev One whole token of the measure, as it is counted.
    uint256 private constant WHOLE = 1e6;
    /// @dev The tag a Hand's data is hashed under: `dataHash` is the hash of this tag, the names
    ///      and the values, each name 32 bytes of text and the names sorted.
    bytes32 private constant DATA_FORMAT = keccak256("aHand.data/1");
    /// @dev The name, in a Hand's data, of the account that asks through the Hand.
    bytes32 private constant AUTHOR = "author";
    /// @dev The name, in a Hand's data, of its receipt key: the address whose signature of a
    ///      `Reply` is a receipt, written in the value's lowest 20 bytes.
    bytes32 private constant RECEIPT_KEY = "reply.a1";
    /// @notice The EIP-712 type the author a Hand's data names signs to consent to get its thank,
    ///         under Signals' domain (`eip712Domain`): the Hand itself, by Core's own Hand type,
    ///         its number, raiser, token, root key, payout gas, least claim and data hash, as a
    ///         Shake or a Give names it. A consent made for one Hand does not pass on another Hand
    ///         raised under the same number with the same data by another raiser, as after a
    ///         reorganisation of the chain.
    bytes32 public constant AUTHOR_TYPEHASH = keccak256(
        "Author(Hand hand)Hand(uint256 handId,address raiser,address token,address rootKey,uint16 payoutGasK,uint16 minClaimBps,bytes32 dataHash)"
    );

    /// @notice The EIP-712 type a Hand's receipt key signs to say the raiser replied to a helper,
    ///         under Signals' domain (`eip712Domain`): the Hand's number, the helper's address,
    ///         the Hand's reward at the time of the reply and the Hand's data hash. A helper keeps
    ///         the signature as its receipt.
    bytes32 public constant REPLY_TYPEHASH =
        keccak256("Reply(uint256 handId,address helper,uint256 reward,bytes32 dataHash)");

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

    /// @notice Which Signals of each thanked Hand were minted: the account its `SIGNAL_THANK` went
    ///         to, zero until it is minted, and whether its `SIGNAL_GIVE` was.
    mapping(uint256 handId => Minted) public minted;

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
    ///         to nobody. An objection the account paid out of counted is taken from it.
    mapping(address account => uint256) public counted;

    /// @notice How much was objected against each account, in millionths of one whole token of
    ///         the measure each objection was priced in: the weights of all objections against
    ///         it, kept and read as `counted` is.
    mapping(address account => uint256) public objected;

    /// @notice What the objections on each Hand took, by the Hand's number.
    mapping(uint256 handId => Said) public said;

    /// @notice Whether a helper objected against the raiser of a Hand: each does so once.
    mapping(uint256 handId => mapping(address helper => bool)) public objectedBy;

    /// @dev Whether a donation, a mint or an objection is running; kept only for the transaction.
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
    ///         first, and `counted` reached it.
    event Donated(uint256 indexed handId, uint256 indexed doneeId, uint256 amount, uint256 counted, address payer);

    /// @notice `from` objected against `to` on Hand `handId`, against its `side`: its raiser or
    ///         the signer of its thanked Give. `amount` is what the objection took, in the
    ///         smallest units of the measure, and `weight` what it added to `objected` of `to`, in
    ///         millionths of one whole token. `base` is what the price is 1 % of: the reward the
    ///         receipt names against a raiser, or the Hand's whole reward against its giver.
    ///         `byCounted` says that `from` paid out of its counted sum; otherwise it paid `amount`
    ///         to the donee under `doneeId`, which is 0 when it paid out of counted. `textHash` is
    ///         what the objection commits to, and Signals never interprets it.
    event Down(
        uint256 indexed handId,
        address indexed from,
        address indexed to,
        Side side,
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
    ///         `mintGive`.
    error AlreadyMinted();
    /// @notice The Give is not the one the raiser thanked. A Hand that is open, was refunded or
    ///         was never raised has none.
    error InvalidGive();
    /// @notice The Hand's list names an author: its thank goes to that author alone, by
    ///         `mintThankByAuthor`, and the raiser is never recorded as the one who asked.
    error AuthorNamed();

    // mintThankByAuthor
    /// @notice The names and values are not the Hand's whole data, sorted by name. Also said by
    ///         `mintThank` of a Hand with data, and by `downAsker` of the list a receipt shows.
    error NotTheData();
    /// @notice The Hand's data names no author.
    error NoAuthor();
    /// @notice The author the Hand's data names is not an account.
    error NotAnAddress();
    /// @notice The author the Hand's data names neither called nor signed its consent for this
    ///         Hand.
    error NoConsent();
    /// @notice The author the Hand's data names signed the Give the raiser thanked. Nobody is
    ///         then ever recorded as having asked through the Hand.
    error AuthorIsGiver();

    // donate
    /// @notice This side of the Hand has its donation already.
    error AlreadyDonated();
    /// @notice The Hand's token is not the measure. Also said by `downAsker` and `downGiver`.
    error TokenNotMeasure();
    /// @notice Only the one recorded as having asked through the Hand, the raiser of a Hand without
    ///         data while nobody is recorded, or the signer of its thanked Give donates for it.
    error NotADonor();
    /// @notice The Hand has data and nobody is recorded as having asked through it yet: on its
    ///         asking side nobody donates, and nobody objects against its giver, until its
    ///         author is recorded by `mintThankByAuthor`, or its raiser by `mintThank` with the
    ///         Hand's list showing that it names no author. A Hand whose author is not an account
    ///         or is the signer of the Give the raiser thanked stays so for good, and so does a
    ///         Hand whose data is no list in the form `mintThank` reads, or whose list nobody can
    ///         show. Also said by `downGiver`.
    error AskerNotRecorded();
    /// @notice The donee is the Hand's raiser. A donation goes to none of the raiser, the one
    ///         recorded as having asked when it is made, and the Give's signer, whoever pays:
    ///         money that stays with them is no donation.
    error DoneeIsRaiser();
    /// @notice The donee is the one recorded as having asked through the Hand: one of its
    ///         parties.
    error DoneeIsAsker();
    /// @notice The donee signed the Give the raiser thanked: one of the Hand's parties.
    error DoneeIsGiver();
    /// @notice A donation is never zero.
    error ZeroDonation();
    /// @notice The donation is less than `MIN_DONATION_BPS` of the Hand's reward.
    error BelowMinDonation();
    /// @notice The token moved another amount than the one named, on one side or the other.
    error InexactTransfer();
    /// @notice A donation or an objection is running: code that a token or a pool's hook runs
    ///         while it is moved can neither donate, nor mint a thank's Signals, nor object.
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

    // downAsker and downGiver
    /// @notice More than `WORD_WINDOW` has passed since the Hand's end: its thank, or the expiry
    ///         of a Hand nobody thanked.
    error WordTooLate();
    /// @notice The objection was made already: the caller's against this Hand's raiser, or the
    ///         one against its giver.
    error AlreadySaid();
    /// @notice The donee is the account the objection is against, or the one who makes it.
    error DoneeIsParty();
    /// @notice The caller pays out of its counted sum, and counted less than the objection takes.
    error NotEnoughCounted();
    /// @notice An objection is never zero: 1 % of what it is priced by rounds down to nothing, or
    ///         to less than a millionth of one whole token of the measure.
    error ZeroObjection();

    // downAsker
    /// @notice The Hand has not ended: it is open before its expiry, or was never raised.
    error NotClosed();
    /// @notice The helper is the zero address, the Hand's raiser, or the signer of the Give the
    ///         raiser thanked.
    error NotAHelper();
    /// @notice The Hand's list names no receipt key under `reply.a1`, or names there a value that
    ///         is not an address.
    error NoReceiptKey();
    /// @notice The receipt's signature is not the Hand's receipt key's, of a reply to this helper
    ///         on this Hand that names the receipt's reward and the Hand's data hash.
    error NotReplied();
    /// @notice The receipt names a reward the Hand never held: zero, or more than its reward in
    ///         Core, which only grows.
    error ImpossibleReward();
    /// @notice The objections against the Hand's raiser took all its room already, 1 % of its
    ///         reward in Core, or that 1 % rounds down to nothing.
    error NoRoom();

    // downGiver
    /// @notice Only the one who asked through the Hand makes this objection: the account recorded as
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

    /// @dev Neither a donation, nor a mint, nor an objection can be entered while one runs: code that a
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
    ///         The address is not checked in any way. An objection is made only on a Hand in the
    ///         measure of the moment, so a Hand in the old measure whose objection window is still
    ///         open loses its objections, on both sides.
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
    ///         number. Addresses 0, 1 and 2 and Signals itself are refused: a payment cannot
    ///         reach them, or would stay in Signals.
    function addDonee(address account) external onlyOwner returns (uint256 doneeId) {
        if (account <= address(2) || account == address(this)) revert UnpayableDonee();

        doneeId = ++doneesCount;
        ++listedDonees;
        donees[doneeId] = Donee(account, true);

        emit DoneeAdded(doneeId, account);
    }

    /// @notice Takes the donee under `doneeId` off the list: no donation can go to it from now
    ///         on, and the number keeps its address. Only the owner may call. A donee taken off
    ///         is not listed again under its number: the owner can list its address anew. The
    ///         last listed donee is never taken off, so while there is an owner the list does not
    ///         empty and an objection in fresh units always has a donee to pay; the owner lists
    ///         another first.
    function removeDonee(uint256 doneeId) external onlyOwner {
        if (!donees[doneeId].listed) revert UnlistedDonee();
        if (listedDonees == 1) revert LastDonee();

        --listedDonees;
        donees[doneeId].listed = false;

        emit DoneeRemoved(doneeId);
    }

    /// @notice Mints the Signals of a Hand's thank, once: one `SIGNAL_THANK` for the Hand's raiser
    ///         and, unless `mintGive` minted it, one `SIGNAL_GIVE` for the signer of `give`, which
    ///         must be the Give the raiser thanked, and records the raiser as the one who asked.
    ///         Anyone may call, at any time after the thank. For a Hand raised with data, the
    ///         caller shows the Hand's whole list, `names` sorted and `values` in the same order,
    ///         as `mintThankByAuthor` is shown it, and the list must not hold the name `author`,
    ///         whatever its value: a Hand whose data names an author gives its thank to that
    ///         author alone, and nobody, the raiser included, records the raiser in its place. A
    ///         Hand whose list holds `author` with a value that is not an account, or with the
    ///         signer of the Give the raiser thanked (`mintThankByAuthor` refuses both), has no
    ///         one recorded as having asked, ever: on its asking side nobody donates and nobody
    ///         objects against its giver. So has a Hand whose `dataHash` is not the hash of such a
    ///         list, names sorted and hashed under `aHand.data/1`, or whose list nobody can show
    ///         any more: every list shown is refused `NotTheData`, though Core takes any
    ///         `dataHash` at the raise.
    ///         Once the list shows that no author is named, nobody else can ever be recorded, so
    ///         who calls changes nothing. For a Hand raised with no data, `names` and `values` are
    ///         not read. `give` comes alone, without its signatures or its route: Core checked
    ///         both at the thank and keeps the Give's hash in `thanks`. Nothing is minted for the
    ///         Give's payee, and no account is called: neither the raiser nor the giver can stop
    ///         the other's Signal. Each Signal is announced as ERC-1155 announces a mint:
    ///         `TransferSingle` from the zero address to its account, with the caller as the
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
            _checkList(dataHash, names, values);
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
    ///         names it, made with its key or confirmed by its account (ERC-1271). The author must not be the Give's signer. On a Hand
    ///         whose data names an author this is the only way anybody is recorded as having
    ///         asked: neither `mintThank` nor a donation records anybody there.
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
    ///         thank: the helper's Signal does not wait for the raiser's. Announced as
    ///         `mintThank` announces it.
    function mintGive(uint256 handId, Give calldata give) external nonReentrant {
        if (minted[handId].give) revert AlreadyMinted();

        _checkThankedGive(handId, give);

        _mintGive(handId, give.signer);
    }

    /// @notice The one recorded as having asked through a thanked Hand whose token is the measure,
    ///         or the raiser of a Hand without data while nobody is recorded, gives `amount` of
    ///         it to the donee under `doneeId`, once for the Hand: at least `MIN_DONATION_BPS` of
    ///         the Hand's reward and never zero, and a Hand with no reward can take any amount
    ///         above zero. The amount goes from the caller straight to the donee; Signals is only
    ///         let to move it, so the caller approves Signals first. `give` is the Give the raiser
    ///         thanked, as `mintThank` takes it: it names who signed it.
    ///         What is counted is the amount in millionths of one whole token of the measure.
    ///         It is shared out in `counted`: half to the one who asked, with the extra unit of an
    ///         odd count, and half to the Give's signer, and each of the two gets the 👍 its new
    ///         count gives. The Hand keeps its donee and what reached it in `donations`.
    ///         The donation also mints the Hand's `SIGNAL_THANK` and `SIGNAL_GIVE`, as `mintThank`
    ///         does, unless they were minted before: then it mints them no more and goes on, so
    ///         that nobody can stop a donation by minting first. While nobody is recorded as having
    ///         asked, only the raiser of a Hand without data donates on the asking side, and is
    ///         recorded so. A Hand with data takes no donation on its asking side until someone is
    ///         recorded, `AskerNotRecorded`: its author by `mintThankByAuthor`, or its raiser by
    ///         `mintThank` once the Hand's list shows that it names no author; a donation never
    ///         records the raiser in the place of an author, and a Hand whose author is not an
    ///         account or is the Give's signer, or whose list nobody can show as `mintThank` reads
    ///         it, takes none on its asking side, ever. Once someone is recorded, only that
    ///         account donates on the asking side, the raiser too being refused when another
    ///         asked: the side's one donation is made by the one it is counted to, and nobody
    ///         else can spend it on a swap that counts next to nothing.
    ///         The Give's signer may donate for itself too: it pays, its half is counted to it as
    ///         a donation by the asking side would count it, nothing is counted on the asking side,
    ///         only its `SIGNAL_GIVE` is minted, and nobody is recorded as having asked. Each side
    ///         donates once, and neither closes the other's: the giver's donation is kept in
    ///         `giverDonations`.
    function donate(uint256 handId, Give calldata give, uint256 doneeId, uint256 amount) external nonReentrant {
        (address asker, address token, address doneeAccount, bool byGiver) =
            _checkDonation(handId, give, doneeId, amount, false);

        _transferExact(IERC20(token), msg.sender, doneeAccount, amount);

        _record(handId, give, asker, byGiver, doneeId, amount, amount, IERC20(token));
    }

    /// @notice As `donate`, for a Hand in another token than the measure: the caller's `amount`
    ///         of the Hand's token is swapped to the measure on Uniswap v3, through the pool of
    ///         `path.fee` or, when `path.mid` is not the zero address, through `mid` by two pools,
    ///         and what comes out is paid to the donee and counted. Signals builds the path itself:
    ///         it begins with the Hand's token and ends with the measure. The caller names the
    ///         measure it expects, `measure_`, and the donation is refused if the owner named
    ///         another since. At least `minOut` of the measure must reach the donee, and the pools
    ///         must take the whole amount, the second pool all that the first paid, or nothing is
    ///         donated. A Hand in WETH, or a path whose middle token is WETH, is refused too while
    ///         the router holds ETH of its own: the router would pay a WETH pool with that ETH and
    ///         keep the WETH, with Signals or with itself; anyone can take that ETH out first with
    ///         the router's `refundETH`. What is
    ///         counted is the less of what the swap paid and what the donee's balance grew by. The
    ///         amount goes from the caller to Signals and on to the pools in the same call; Signals
    ///         keeps none of it and no allowance.
    function donateV3(
        uint256 handId,
        Give calldata give,
        uint256 doneeId,
        uint256 amount,
        V3Path calldata path,
        uint256 minOut,
        IERC20 measure_
    ) external nonReentrant {
        (address asker, address token, address doneeAccount, bool byGiver) =
            _checkDonation(handId, give, doneeId, amount, true);
        if (measure_ != measure) revert MeasureChanged();

        _transferExact(IERC20(token), msg.sender, address(this), amount);
        uint256 reached = _swapV3(IERC20(token), amount, path, measure_, doneeAccount, minOut);

        _record(handId, give, asker, byGiver, doneeId, amount, reached, measure_);
    }

    /// @notice As `donateV3`, through Uniswap v4's PoolManager: the caller's `amount` of the
    ///         Hand's token is swapped to the measure in `path.pool`, or, if `path.viaMid`, to
    ///         `path.mid` there and on to the measure in `path.midPool`; `mid` may be native ETH,
    ///         the zero address. Any hook a pool has is taken, with the bytes `path` gives it. The
    ///         pools must take exactly the whole amount, and the second pool exactly all that the
    ///         first paid, or nothing is donated. The amount goes from the caller straight to the
    ///         PoolManager, measured on both sides, and the PoolManager pays the measure straight
    ///         to the donee. What is counted is the less of what the PoolManager was told to pay
    ///         and what the donee's balance of the measure grew by, as in `donateV3`, at least
    ///         `minOut`, in the measure the caller names as `measure_`, as `donateV3` takes it.
    ///         Signals keeps nothing: the PoolManager closes no unlock with a debt open.
    function donateV4(
        uint256 handId,
        Give calldata give,
        uint256 doneeId,
        uint256 amount,
        V4Path calldata path,
        uint256 minOut,
        IERC20 measure_
    ) external nonReentrant {
        (address asker, address token, address doneeAccount, bool byGiver) =
            _checkDonation(handId, give, doneeId, amount, true);
        if (measure_ != measure) revert MeasureChanged();

        uint256 reached = _unlockV4(token, amount, path, measure_, doneeAccount, minOut);

        _record(handId, give, asker, byGiver, doneeId, amount, reached, measure_);
    }

    /// @notice The caller, a helper the Hand's raiser replied to, objects once against the raiser
    ///         of Hand `handId`, whoever is recorded as having asked through it. The Hand must have
    ///         ended, by its thank or by its expiry, refunded or not, and no more than
    ///         `WORD_WINDOW` may have passed since that end. Its token must be the measure now:
    ///         the price and the room are read in the units of the Hand's token and paid and
    ///         weighed in the measure's, and Signals reads no price that turns one into the
    ///         other, so a Hand in another token has no objection. The caller sends
    ///         the objection itself and pays; sending it for someone else is not supported.
    ///         The objection is made only with `receipt`, which shows that the raiser replied to
    ///         this very caller: the Hand's whole list, as `mintThankByAuthor` is shown it, which
    ///         names the Hand's receipt key under `reply.a1`; the Hand's reward as the reply names
    ///         it; and that key's signature of `Reply(handId, helper, reward, dataHash)` under
    ///         Signals' domain, `dataHash` being the Hand's in Core. The key is read from that
    ///         list only, never from a list it names, and checked by `ecrecover` alone: no
    ///         account's code is asked. The reward is not zero and not more than the Hand's reward
    ///         in Core: a reward only grows, so no reply named more than the Hand holds at its
    ///         end. The caller is not the raiser and did not sign the Give the raiser thanked.
    ///         A receipt that fails any of this is refused, an empty one too.
    ///         The price is 1 % of the reward the receipt names, in the measure's smallest units,
    ///         rounded down. Each helper objects once against a Hand's raiser, and all of them
    ///         together take at most 1 % of the Hand's reward in Core, rounded down: its room.
    ///         The objection takes its price, or what is left of the room when that is less, and
    ///         is refused when nothing is left. In a measure of more than six decimals, what it
    ///         takes is rounded down to whole millionths of a whole token (`_measured`).
    ///         The caller pays what it takes, one unit for one, in one of two ways. In fresh units,
    ///         `byCounted` false: to the donee under `doneeId`, listed and neither the raiser
    ///         nor the caller, straight from itself, so it approves Signals first. Out of counted,
    ///         `byCounted` true: what it takes, in millionths of a whole token, comes off its own
    ///         `counted`, which must hold that much, and it holds the `SIGNAL_UP` its smaller sum
    ///         gives, the ones its sum no longer gives burned as ERC-1155 announces a burn; no
    ///         token moves, and `doneeId` is not read. The counted sum is in millionths of a whole
    ///         token of whichever measure each donation was made in, and is taken from as one
    ///         sum. Nothing is counted for anyone.
    ///         What it takes is also the objection's weight: in millionths of one whole token of
    ///         the measure, never zero, it is added to `objected` of the raiser, who gets the
    ///         `SIGNAL_DOWN` its new sum gives, as `counted` gives `SIGNAL_UP`. `Down` says it.
    function downAsker(
        uint256 handId,
        Receipt calldata receipt,
        bool byCounted,
        uint256 doneeId,
        bytes32 textHash
    ) external nonReentrant {
        Facts memory hand = _facts(handId);
        _checkWindow(hand);
        if (hand.token != address(measure)) revert TokenNotMeasure();
        bytes4 refusal =
            _receiptRefusal(handId, msg.sender, hand, receipt.reward, receipt.sig, receipt.names, receipt.values);
        if (refusal != 0) _refuse(refusal);

        objectedBy[handId][msg.sender] = true;
        // A Hand's reward is fixed from its end on, so the room never falls below what was taken.
        Said storage saidOn = said[handId];
        uint256 room = hand.reward / PERCENT - saidOn.againstRaiser;
        if (room == 0) revert NoRoom();
        (uint256 amount, uint256 weight) = _measured(Math.min(receipt.reward / PERCENT, room));
        saidOn.againstRaiser = SafeCast.toUint128(saidOn.againstRaiser + amount);

        _object(handId, hand.raiser, Side.Raiser, amount, weight, receipt.reward, byCounted, doneeId, textHash);
    }

    /// @notice The one who asked through Hand `handId`, the account recorded so or the raiser of
    ///         a Hand without data while nobody is recorded, objects once against the signer of
    ///         `give`; `give` is the Give the raiser thanked, as `mintThank` takes it. On a Hand
    ///         with data nobody objects against its giver until someone is recorded as having
    ///         asked, `AskerNotRecorded`, as on its asking side nobody donates: never, on a Hand
    ///         whose author is not an account or is the Give's signer, or whose list nobody can
    ///         show as `mintThank` reads it. The caller sends
    ///         the objection itself and pays. The Hand's token must be the measure now, for the
    ///         reason `downAsker` gives. The objection is priced by the Hand's whole reward in
    ///         Core, as an objection against a raiser is: how the route shared the reward out does
    ///         not lower it. It is made from the thank, the Hand's end, to `WORD_WINDOW` after it,
    ///         and a Hand takes one objection against its giver.
    ///         The price is 1 % of the Hand's reward, in the measure's smallest units, rounded
    ///         down, and in a measure of more than six decimals to whole millionths of a whole
    ///         token; an objection whose price is zero is refused. The caller pays it as in
    ///         `downAsker`: in fresh units to the donee under `doneeId`, listed and neither the
    ///         signer nor the caller, or out of its counted sum, `byCounted`. Nothing reaches the
    ///         signer and nothing is counted for anyone. The price is the objection's weight, as
    ///         in `downAsker`: it is added to `objected` of the signer, who gets the
    ///         `SIGNAL_DOWN` its new sum gives, and `Down` says it.
    function downGiver(
        uint256 handId,
        Give calldata give,
        bool byCounted,
        uint256 doneeId,
        bytes32 textHash
    ) external nonReentrant {
        uint256 reward = _checkGiverObjection(handId, give);
        (uint256 amount, uint256 weight) = _measured(reward / PERCENT);

        _object(handId, give.signer, Side.Giver, amount, weight, reward, byCounted, doneeId, textHash);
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

    /// @notice Whether a receipt of a reply to `helper` on Hand `handId` would pass the checks
    ///         `downAsker` makes of the receipt and of the helper: `names` and `values` are the
    ///         Hand's whole list and name its receipt key under `reply.a1`; `sig` is that key's
    ///         signature of `Reply(handId, helper, reward, dataHash)` under Signals' domain;
    ///         `reward` is not zero and not above the Hand's reward in Core now; `helper` is not
    ///         the zero address, not the raiser and not the signer of the Give the raiser thanked,
    ///         and has not objected against this Hand's raiser yet. Returns zero if all of it holds,
    ///         else the selector of the error `downAsker` would give for the first that fails.
    ///         Whether the Hand has ended, its window, its token and what room is left against its
    ///         raiser are not looked at: a helper's application can ask while the Hand is open,
    ///         before it tells what it knows. Anyone may ask; nothing changes.
    function checkReceipt(
        uint256 handId,
        address helper,
        uint256 reward,
        bytes calldata sig,
        bytes32[] calldata names,
        bytes32[] calldata values
    ) external view returns (bytes4 refusal) {
        return _receiptRefusal(handId, helper, _facts(handId), reward, sig, names, values);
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

    /// @dev The author a Hand's data names: `names` and `values` must be the list `dataHash`
    ///      stands for, by `_checkList`, and the value under `AUTHOR` a nonzero account, written
    ///      in its lowest 20 bytes.
    function _authorOf(
        bytes32 dataHash,
        bytes32[] calldata names,
        bytes32[] calldata values
    ) private pure returns (address) {
        _checkList(dataHash, names, values);
        (bool found, uint256 value) = _find(names, values, AUTHOR);
        if (!found) revert NoAuthor();
        if (value == 0 || value >> 160 != 0) revert NotAnAddress();
        return address(uint160(value));
    }

    /// @dev Refuses with `NotTheData` the list `names` and `values` unless `_isList` takes it.
    function _checkList(bytes32 dataHash, bytes32[] calldata names, bytes32[] calldata values) private pure {
        if (!_isList(dataHash, names, values)) revert NotTheData();
    }

    /// @dev Whether `names` and `values` hash to `dataHash` as a Hand's data is hashed, as many
    ///      values as names and the names strictly in order, so that no name stands twice.
    function _isList(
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

    /// @dev Whether a list taken by `_isList` has a statement named `name`, and its value.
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

    /// @dev Mints Hand `handId`'s `SIGNAL_GIVE` alone, for good, for `signer`, announced as
    ///      ERC-1155 announces a mint, with the caller as the operator.
    function _mintGive(uint256 handId, address signer) private {
        minted[handId].give = true;
        ++balanceOf[signer][SIGNAL_GIVE];

        emit TransferSingle(msg.sender, address(0), signer, SIGNAL_GIVE, 1);
    }

    /// @dev Mints the Signals of Hand `handId`'s thank, for good: one `SIGNAL_THANK` for `asker`,
    ///      recorded as the one who asked, and, unless it was minted already, one `SIGNAL_GIVE`
    ///      for `signer`, each announced as ERC-1155 announces a mint, with the caller as the
    ///      operator.
    function _mintThank(uint256 handId, address asker, address signer) private {
        bool giveMinted = minted[handId].give;
        minted[handId] = Minted(asker, true);
        ++balanceOf[asker][SIGNAL_THANK];
        emit TransferSingle(msg.sender, address(0), asker, SIGNAL_THANK, 1);

        if (!giveMinted) {
            ++balanceOf[signer][SIGNAL_GIVE];
            emit TransferSingle(msg.sender, address(0), signer, SIGNAL_GIVE, 1);
        }
    }

    /// @dev The checks of the objection against the giver of Hand `handId`, in this order: `give`
    ///      is the Give the raiser thanked; somebody is recorded as having asked unless the Hand
    ///      has no data; the caller is the one who asked, the account recorded so or the raiser
    ///      of a Hand without data while nobody is recorded; the Hand's token is the measure; the
    ///      window is open; the Hand has taken no objection against its giver, and now it has.
    ///      Returns the Hand's whole reward in Core, which the objection is priced by, as an
    ///      objection against a raiser is: how the route shared it out, the Give's claim
    ///      included, does not lower it.
    function _checkGiverObjection(uint256 handId, Give calldata give) private returns (uint256 reward) {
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
        Said storage saidOn = said[handId];
        if (saidOn.againstGiver) revert AlreadySaid();
        saidOn.againstGiver = true;
    }

    /// @dev What an objection reads of Hand `handId` in Core: its raiser, expiry, close, token,
    ///      reward and data hash. A Hand never raised reads as all zeros.
    function _facts(uint256 handId) private view returns (Facts memory hand) {
        (hand.raiser, hand.expiry,, hand.closedAt, hand.token,,, hand.reward,, hand.dataHash) = core.hands(handId);
    }

    /// @dev Refuses an objection on `hand` outside its window. The Hand's end is its thank if it
    ///      was thanked, which Core allows only before the expiry, and its expiry otherwise,
    ///      refunded or not: from its expiry on, nobody can thank it. The window is from the end
    ///      to `WORD_WINDOW` after it, both seconds included. A Hand never raised has no end.
    function _checkWindow(Facts memory hand) private view {
        uint256 end = hand.closedAt != 0 && hand.closedAt < hand.expiry ? hand.closedAt : hand.expiry;
        if (hand.expiry == 0 || block.timestamp < end) revert NotClosed();
        if (block.timestamp > end + WORD_WINDOW) revert WordTooLate();
    }

    /// @dev Why the receipt of a reply to `helper` on Hand `handId`, `hand` as Core has it, is
    ///      refused, or zero when it passes, checked in this order: `names` and `values` are the
    ///      Hand's whole list by `_isList`; the list names a receipt key under `reply.a1`, an
    ///      address; `sig` is that key's signature of `Reply(handId, helper, reward, dataHash)`;
    ///      `reward` is not zero and not above the Hand's reward; `helper` is not the zero
    ///      address, not the raiser and not the signer of the Give the raiser thanked, and has not
    ///      objected against this Hand's raiser yet.
    function _receiptRefusal(
        uint256 handId,
        address helper,
        Facts memory hand,
        uint256 reward,
        bytes calldata sig,
        bytes32[] calldata names,
        bytes32[] calldata values
    ) private view returns (bytes4) {
        if (!_isList(hand.dataHash, names, values)) return NotTheData.selector;
        (bool found, uint256 key) = _find(names, values, RECEIPT_KEY);
        if (!found || key >> 160 != 0) return NoReceiptKey.selector;
        if (!_replied(handId, helper, reward, hand.dataHash, address(uint160(key)), sig)) return NotReplied.selector;
        if (reward == 0 || reward > hand.reward) return ImpossibleReward.selector;
        (,, address thanked,,) = core.thanks(handId);
        if (helper == address(0) || helper == hand.raiser || helper == thanked) return NotAHelper.selector;
        if (objectedBy[handId][helper]) return AlreadySaid.selector;
        return 0;
    }

    /// @dev Whether `sig` is `key`'s signature of `Reply(handId, helper, reward, dataHash)` under
    ///      Signals' domain. A signature that cannot be read never counts.
    function _replied(
        uint256 handId,
        address helper,
        uint256 reward,
        bytes32 dataHash,
        address key,
        bytes calldata sig
    ) private view returns (bool) {
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(REPLY_TYPEHASH, handId, helper, reward, dataHash)));
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecoverCalldata(digest, sig);
        return err == ECDSA.RecoverError.NoError && recovered == key;
    }

    /// @dev Reverts with the error whose selector is `refusal`, as if it were said here.
    function _refuse(bytes4 refusal) private pure {
        assembly ("memory-safe") {
            mstore(0, refusal)
            revert(0, 4)
        }
    }

    /// @dev What an objection priced at `price` units of the measure takes, and weighs: `price`
    ///      rounded down to whole millionths of one whole token of the measure, the unit of
    ///      `counted` and `objected`, and that many millionths. In a measure of six decimals or
    ///      fewer nothing is rounded off; in one of more, the part under a millionth is neither
    ///      paid nor weighed nor taken from the room. A weight of zero is refused.
    function _measured(uint256 price) private view returns (uint256 amount, uint256 weight) {
        uint256 whole = _wholeOf(measure);
        weight = price * WHOLE / whole;
        if (weight == 0) revert ZeroObjection();
        amount = weight * whole / WHOLE;
    }

    /// @dev The caller's objection against `marked`, the `side` of Hand `handId`, once the room
    ///      for it is taken: it takes `amount` of the measure, in its smallest units, which is
    ///      `weight` millionths of one whole token, priced as 1 % of `base`. Out of counted,
    ///      `byCounted`, the weight is taken from the caller's `counted`, which must hold it, and
    ///      no token moves. Otherwise the donee under `doneeId` must be listed and not `marked`,
    ///      and the caller pays it `amount`. Either way the weight is objected against `marked`
    ///      and `Down` is said.
    function _object(
        uint256 handId,
        address marked,
        Side side,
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
        _add(objected, SIGNAL_DOWN, marked, weight);
        if (!byCounted) _transferExact(measure, msg.sender, _checkDonee(doneeId, marked), amount);

        emit Down(handId, msg.sender, marked, side, amount, weight, base, byCounted, doneeId, textHash);
    }

    /// @dev The account of the donee under `doneeId`, which must be listed and be neither
    ///      `marked`, the account an objection is against, nor the caller, who makes it.
    function _checkDonee(uint256 doneeId, address marked) private view returns (address) {
        Donee memory donee = donees[doneeId];
        if (!donee.listed) revert UnlistedDonee();
        if (donee.account == marked || donee.account == msg.sender) revert DoneeIsParty();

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
    ///      `doneeId` is listed and is none of the raiser, the one who asked and the Give's
    ///      signer; `amount` is not zero and is at least `MIN_DONATION_BPS` of the reward.
    ///      Returns the one who asked, the raiser while nobody is recorded yet, the Hand's token,
    ///      the donee's account and whether the Give's signer donates.
    function _checkDonation(
        uint256 handId,
        Give calldata give,
        uint256 doneeId,
        uint256 amount,
        bool swapped
    ) private view returns (address asker, address token, address doneeAccount, bool byGiver) {
        byGiver = msg.sender == give.signer;
        if ((byGiver ? giverDonations : donations)[handId].doneeId != 0) revert AlreadyDonated();

        address raiser;
        uint256 reward;
        bytes32 dataHash;
        (raiser, token, reward, dataHash,) = _checkThankedGive(handId, give);

        bool inMeasure = token == address(measure);
        if (swapped && inMeasure) revert TokenIsMeasure();
        if (!swapped && !inMeasure) revert TokenNotMeasure();
        asker = minted[handId].asker;
        if (asker == address(0)) {
            if (dataHash != bytes32(0) && !byGiver) revert AskerNotRecorded();
            asker = raiser;
        }
        if (msg.sender != asker && !byGiver) revert NotADonor();

        Donee memory donee = donees[doneeId];
        if (!donee.listed) revert UnlistedDonee();
        if (donee.account == raiser) revert DoneeIsRaiser();
        if (donee.account == asker) revert DoneeIsAsker();
        if (donee.account == give.signer) revert DoneeIsGiver();
        if (amount == 0) revert ZeroDonation();
        if (amount * BPS < reward * MIN_DONATION_BPS) revert BelowMinDonation();

        doneeAccount = donee.account;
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

    /// @dev Adds `more` to what `sums` keeps for `account`, `counted` or `objected`, and mints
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
