// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test, Vm} from "forge-std/Test.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {AHandSignals, IAHandSignalsMeta, IPoolManager, ISwapRouter02} from "../src/AHandSignals.sol";
import {MockUSD} from "./mocks/MockUSD.sol";
import {MockDollar18} from "./mocks/MockDollar18.sol";
import {shakeStructHash, giveStructHash, digestOf, handOf, thankOf} from "./Helpers.sol";

/// A helper that is a contract. It confirms (ERC-1271) a signature of its owner's key, or does
/// not, by a setting anyone can turn at any time: it confirms to whoever asks, to nobody, only
/// when Core asks, or only when another than Core asks. So it can have a Give Core accepts and no
/// word Signals takes, or the other way round, and it can stop confirming after it was thanked.
contract TurningAccount {
    address public immutable owner;
    address public immutable core;
    uint256 public mode; // 0 confirms to anyone, 1 to nobody, 2 only to Core, 3 to anyone but Core

    constructor(address owner_, address core_) {
        owner = owner_;
        core = core_;
    }

    function turn(uint256 mode_) external {
        mode = mode_ % 4;
    }

    function confirms(address asker) public view returns (bool) {
        return mode == 0 || (mode == 2 && asker == core) || (mode == 3 && asker != core);
    }

    function isValidSignature(bytes32 digest, bytes calldata signature) external view returns (bytes4) {
        if (!confirms(msg.sender)) return 0xffffffff;
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecoverCalldata(digest, signature);
        return err == ECDSA.RecoverError.NoError && recovered == owner ? bytes4(0x1626ba7e) : bytes4(0xffffffff);
    }
}

/// Random Hands and random words on them, by people who do not all play fair.
/// Nine people: eight keys and one contract. Any of the first six raises. The second is a raiser
/// who thanks only the third, a wallet of his own, sometimes with himself as the payee. The
/// seventh and the eighth hold only the link: nobody thanks them, they only say words. The ninth
/// is the contract whose ERC-1271 answer turns. Any of them signs a Give at the end of any route
/// from the link's root key, for any closed Hand, and says a word with it, or has another send
/// it. Hands are in a six-decimal token or an eighteen-decimal one; the owner of Signals names
/// either as the measure and changes the list of donees, which has two parties of Hands in it.
///
/// The handler keeps its own books of every Hand, from what it did and from what Core paid, never
/// from what Signals keeps. Before each call to Signals it says from those books whether the call
/// goes through and, if not, which refusal it gets; the call then has to agree. Around each word
/// it reads every watched account's Signals and count and what Core holds, and records every
/// storage slot of Core the call writes; around every other call it reads every SIGNAL_DOWN.
contract WordHandler is Test {
    uint256 constant ROOT_PK = 0xA0A0; // every Hand's link starts here
    uint256 constant NEXT_PK = 0xB0B0; // the key the first Shake passes the Hand to; the second's is one more
    uint256 constant WRONG_PK = 0xBAD;
    uint256 constant INBOX_SECRET = 0x1AB0C5; // of the one inbox key the Hands here name, before the sign of its point is settled
    uint256 constant P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2F; // secp256k1's field
    uint256 constant N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141; // and its order
    uint256 constant ACCOUNT_OWNER_PK = 0xACC0;
    uint256 constant ACCOUNT = 8; // the place of the contract among the people
    address constant SHAKER_A = address(0x5A01);
    address constant SHAKER_B = address(0x5A02);
    address constant DONEE_A = address(0xD0A);
    address constant DONEE_B = address(0xD0B);
    uint256 constant WORD_WINDOW = 30 days;

    /// What the handler knows of a Hand.
    struct Book {
        address raiser;
        address token;
        uint256 reward;
        uint256 closedAt;
        bool thanked;
        Give give; // the Give the raiser thanked
        uint256 shakes; // how many Shakes its route had
        uint256 credited; // what the thank left the Give's payee: paid, or pending in Core
        address author; // the author the Hand's data names, if any
        uint256 list; // 0 its list names the inbox key, and the author if any; 1 only a title; 2 it has no data
        address asker; // the account recorded as having asked, zero while none is
        bool giveMinted;
        bool askerDonated;
        bool giverDonated;
        uint256 wordsAgainstAsker; // how many words went through, each side
        uint256 wordsAgainstGiver;
        address askerWordFrom; // who said the word against the asking side, and against whom
        address askerWordTo;
        address giverWordFrom;
        address giverWordTo;
    }

    /// A word against an asking side, before it is sent.
    struct Draft {
        uint256 id;
        uint256 helper; // the place among the people of the Give's signer
        address sender;
        uint256 sigMode; // 0 no signature of the word, 1 the helper's, 2 another key's, 3 the helper's of another text
        uint256 routeSeed;
        uint256 doneeId;
        bytes32 text;
        uint256 twist; // 1 the Give's link signature is by another key, 2 the helper's signature of the Give is
        uint256 receipt; // 0 the inbox key's receipt, 1 none, 2 another key's signature of the reply, 3 the odd y
    }

    /// A word against a giver, before it is sent.
    struct GiverDraft {
        uint256 id;
        address sender;
        address signer; // of the Give the word comes with
        uint256 doneeId;
        bool atTheEdge;
        bool payeeIsAnother; // the Give names another payee than its signer
        bytes data;
        bytes refusal;
    }

    /// What three accounts hold of the measure before a word.
    struct Purses {
        address sender;
        address marked;
        address donee;
        bool listed;
        uint256 whole; // one whole token of the measure
        uint256 senderHeld;
        uint256 markedHeld;
        uint256 doneeHeld;
    }

    /// What is read before a call and compared after it.
    struct Seen {
        uint256[] downs; // every watched account's SIGNAL_DOWN
        bytes32 others; // every watched account's other Signals and its count
        uint256 coreUsd; // what Core holds of each token
        uint256 coreD18;
    }

    AHandCore public core;
    AHandSignals public signals;
    address public owner;
    MockUSD public usd;
    MockUSD public d18;
    MockUSD public measure; // the handler's own record of the measure
    TurningAccount public account;
    uint256 inboxX; // the inbox key as a list names it, the even y of its point, and the secret that signs for it
    uint256 inboxY;
    uint256 inboxKey;
    uint256[8] keys = [0xA11CE, 0xB0B, 0xB0B2, 0xCA401, 0xDA7E, 0xA07408, 0x5111, 0x5112];
    address[9] public people;
    address[] public watched;

    mapping(uint256 id => Book) internal books;
    uint256 public handsCount;
    uint256[] internal openIds;
    uint256[] internal closedIds;
    uint256[] internal thankedIds;
    uint256[] internal spokenIds;
    address[] internal doneeAccounts; // by number; place 0 is nobody
    bool[] internal doneeListed;
    uint256 internal listedCount;

    mapping(address => uint256) public againstAsAsker; // words against the account as the asking side
    mapping(address => uint256) public againstAsGiver; // words against the account as a giver
    mapping(address => uint256) public unitsAsMarked; // whole tokens of the measure a word against it paid it
    uint256 public unitsToDonees;
    uint256 public selfWords; // words that went through against their own speaker
    uint256 public wordsWithoutWeight; // words against an asking side that came with no receipt and went through
    uint256 public wordsAgainstUnpaidSigners; // words against a giver whose Give named another payee
    uint256 public edgeRefusals; // words against a giver refused though a long route left it just a whole token
    mapping(bytes4 => uint256) public refusedWith;

    mapping(uint256 statement => uint256) public broke;
    string public lastBreach;
    uint256 public surprises;
    string public lastSurprise;

    constructor() {
        core = new AHandCore();
        usd = new MockUSD();
        d18 = MockUSD(address(new MockDollar18()));
        measure = usd;
        owner = address(0x0A11);
        signals = new AHandSignals(
            core,
            owner,
            IERC20(address(usd)),
            ISwapRouter02(address(0)),
            IPoolManager(address(0)),
            IAHandSignalsMeta(address(0))
        );
        account = new TurningAccount(vm.addr(ACCOUNT_OWNER_PK), address(core));
        Vm.Wallet memory inbox = vm.createWallet(INBOX_SECRET);
        (inboxX, inboxY, inboxKey) = (inbox.publicKeyX, inbox.publicKeyY, INBOX_SECRET);
        if (inboxY % 2 == 1) (inboxY, inboxKey) = (P - inboxY, N - INBOX_SECRET);
        for (uint256 index; index < 8; ++index) {
            people[index] = vm.addr(keys[index]);
        }
        people[ACCOUNT] = address(account);

        for (uint256 index; index < 9; ++index) {
            watched.push(people[index]);
        }
        watched.push(SHAKER_A);
        watched.push(SHAKER_B);
        watched.push(DONEE_A);
        watched.push(DONEE_B);
        watched.push(owner);
        watched.push(address(core));
        watched.push(address(signals));
        watched.push(address(0));

        // Two donees that take no part in any Hand, then two that do: the raiser who thanks his
        // own wallet, and one of those who hold only the link.
        doneeAccounts.push(address(0));
        doneeListed.push(false);
        _list(DONEE_A);
        _list(DONEE_B);
        _list(people[1]);
        _list(people[6]);
    }

    /* ------------------------------------------------------------- Hands, in Core */

    function raise(uint256 who, uint256 which, uint256 rewardSeed, uint256 ahead, uint256 shape) external noWord {
        address raiser = people[who % 6];
        MockUSD token = which % 4 == 0 ? d18 : usd;
        uint256 reward = _rewardOf(rewardSeed, 10 ** token.decimals());
        address author = shape % 3 == 0 ? people[5] : shape % 3 == 1 ? address(0) : people[3];
        if (author == raiser) author = address(0);
        // one Hand in eight has only a title in its list and one has no data; neither names an author
        uint256 list = (shape / 15) % 8 < 6 ? 0 : (shape / 15) % 8 - 5;
        if (list != 0) author = address(0);

        token.mint(raiser, reward);
        vm.startPrank(raiser);
        token.approve(address(core), reward);
        uint256 id = core.raise(
            address(token),
            reward,
            uint40(block.timestamp + bound(ahead, 1 hours, 1 days)),
            vm.addr(ROOT_PK),
            shape % 5 == 0 ? 0 : 200, // with no payout gas every payout stays pending in Core
            0,
            _dataHash(list, author)
        );
        vm.stopPrank();

        handsCount = id;
        Book storage book = books[id];
        book.raiser = raiser;
        book.token = address(token);
        book.reward = reward;
        book.author = author;
        book.list = list;
        openIds.push(id);
    }

    /// A reward drawn from `seed`: none one time in eight, about one whole token or two three
    /// times, and anything up to a million of them otherwise.
    function _rewardOf(uint256 seed, uint256 whole) private pure returns (uint256) {
        uint256 class = seed % 8;
        if (class == 0) return 0;
        return class < 4 ? bound(seed >> 8, whole - 2, 2 * whole + 2) : bound(seed >> 8, 0, 1_000_000 * whole);
    }

    /// The raiser thanks a Give at the end of a route of none, one or two Shakes. The payee is the
    /// signer, the raiser itself, or a third. What the thank left the payee is measured here, from
    /// its balance and from what Core keeps pending for it.
    function thank(uint256 seed, uint256 to, uint256 via) external noWord {
        uint256 id = _pickLive(seed);
        if (id == 0) return;
        Book storage book = books[id];

        uint256 giver = to % 7 == 6 ? ACCOUNT : to % 7;
        if (people[giver] == book.raiser) giver = (giver + 1) % 6;
        if (book.raiser == people[1]) giver = 2; // his own second wallet
        if (giver == ACCOUNT && !account.confirms(address(core))) return;
        uint256 payeeMode = (to / 7) % 4;
        address payee = payeeMode < 2 ? people[giver] : payeeMode == 2 ? book.raiser : people[(giver + 1) % 6];

        (SignedShake[] memory shakes, SignedGive memory signedGive,) = _giveOf(id, giver, payee, via, bytes32(seed));
        uint256 before = MockUSD(book.token).balanceOf(payee) + core.pending(book.token, payee);
        vm.prank(book.raiser);
        core.thank(id, shakes, signedGive, bytes32(0));

        book.credited = MockUSD(book.token).balanceOf(payee) + core.pending(book.token, payee) - before;
        book.thanked = true;
        book.give = signedGive.give;
        book.shakes = shakes.length;
        thankedIds.push(id);
        _closed(id);
    }

    /// Any open Hand: time first moves to its expiry.
    function refund(uint256 seed) external noWord {
        if (openIds.length == 0) return;
        uint256 id = openIds[seed % openIds.length];
        uint256 expiry = handOf(core, id).expiry;
        if (block.timestamp < expiry) vm.warp(expiry);
        core.refund(id);
        _closed(id);
    }

    /// Hours, up to a day; one time in twenty from 29 days to 32, so that the time to say a word
    /// runs out on the Hands closed so far, or nearly does.
    function warp(uint256 by) external {
        vm.warp(block.timestamp + (by % 20 == 0 ? bound(by / 20, 29 days, 32 days) : bound(by / 20, 1 hours, 1 days)));
    }

    /* --------------------------------------------- what the people and the owner are */

    function turn(uint256 mode) external {
        account.turn(mode);
    }

    function ownerNamesTheMeasure(uint256 which) external noWord {
        measure = which % 4 == 0 ? d18 : usd;
        vm.prank(owner);
        signals.setMeasure(IERC20(address(measure)));
    }

    /// The owner takes a donee off the list while more than two are listed, or lists one more
    /// while fewer than six are: one that takes no part, a raiser, one who holds only the link,
    /// or a raiser's second wallet.
    function ownerChangesTheList(uint256 seed) external noWord {
        uint256 count = doneeAccounts.length - 1;
        if (seed % 3 == 0 && listedCount > 2) {
            uint256 id = _doneeId(seed | 1);
            doneeListed[id] = false;
            --listedCount;
            vm.prank(owner);
            signals.removeDonee(id);
        } else if (listedCount < 6 && count < 60) {
            address[5] memory candidates = [DONEE_A, DONEE_B, people[1], people[6], people[2]];
            _list(candidates[(seed / 3) % 5]);
        }
    }

    /* --------------------------------------------- the other Signals, and donations */

    /// A thanked Hand's thank is minted for its raiser, by the raiser or by someone else.
    function mintThank(uint256 seed, uint256 by) external noWord {
        uint256 id = _pickThanked(seed);
        if (id == 0) return;
        Book storage book = books[id];
        address sender = by % 3 == 0 ? people[(by / 3) % 9] : book.raiser;

        bytes memory refusal;
        if (book.asker != address(0)) refusal = _error(AHandSignals.AlreadyMinted.selector);
        else if (book.list != 2 && sender != book.raiser) refusal = _error(AHandSignals.NotRaiser.selector);

        (bool ok, bytes memory reason) = _send(sender, abi.encodeCall(signals.mintThank, (id, book.give)));
        if (!_agree(ok, reason, refusal, "a thank minted for the raiser")) return;
        book.asker = book.raiser;
        book.giveMinted = true;
    }

    /// A thanked Hand's thank is minted for the author its data names: the author calls, or
    /// another brings the author's consent, or brings none.
    function mintThankByAuthor(uint256 seed, uint256 by, uint256 consented) external noWord {
        uint256 id = _pickThanked(seed);
        if (id == 0) return;
        Book storage book = books[id];
        address author = book.author;
        address sender = by % 2 == 0 && author != address(0) ? author : people[(by / 2) % 9];

        (bytes32[] memory names, bytes32[] memory values) = _list(book.list, author);
        bytes memory consent;
        if (author != address(0) && consented % 2 == 0) {
            consent = _sign(_keyOfPerson(author), _consentDigest(id, _dataHash(0, author)));
        }

        bytes memory refusal;
        if (book.asker != address(0)) refusal = _error(AHandSignals.AlreadyMinted.selector);
        else if (book.list == 2) refusal = _error(AHandSignals.NotTheData.selector);
        else if (author == address(0)) refusal = _error(AHandSignals.NoAuthor.selector);
        else if (sender != author && consent.length == 0) refusal = _error(AHandSignals.NoConsent.selector);
        else if (author == book.give.signer) refusal = _error(AHandSignals.AuthorIsGiver.selector);

        (bool ok, bytes memory reason) =
            _send(sender, abi.encodeCall(signals.mintThankByAuthor, (id, book.give, names, values, consent)));
        if (!_agree(ok, reason, refusal, "a thank minted for the author")) return;
        book.asker = author;
        book.giveMinted = true;
    }

    function mintGive(uint256 seed, uint256 by) external noWord {
        uint256 id = _pickThanked(seed);
        if (id == 0) return;
        Book storage book = books[id];

        bytes memory refusal;
        if (book.giveMinted) refusal = _error(AHandSignals.AlreadyMinted.selector);

        (bool ok, bytes memory reason) = _send(people[by % 9], abi.encodeCall(signals.mintGive, (id, book.give)));
        if (!_agree(ok, reason, refusal, "a give minted")) return;
        book.giveMinted = true;
    }

    /// One side of a thanked Hand donates at least 1 % of its reward: the raiser, the one recorded
    /// as having asked, or the Give's signer for itself.
    function donate(uint256 seed, uint256 side, uint256 doneePick, uint256 more) external noWord {
        uint256 id = _pickThanked(seed);
        if (id == 0) return;
        Book storage book = books[id];
        address asker = book.asker == address(0) ? book.raiser : book.asker;
        address sender = side % 3 == 0 ? book.raiser : side % 3 == 1 ? asker : book.give.signer;
        bool byGiver = sender == book.give.signer;
        uint256 doneeId = _doneeId(doneePick);
        address doneeAccount = _doneeAccount(doneeId);
        uint256 amount = (book.reward + 99) / 100 + bound(more, 0, book.reward / 50);
        if (amount == 0) amount = 1 + more % 3;

        bytes memory refusal;
        if (byGiver ? book.giverDonated : book.askerDonated) refusal = _error(AHandSignals.AlreadyDonated.selector);
        else if (book.token != address(measure)) refusal = _error(AHandSignals.TokenNotMeasure.selector);
        else if (!_listed(doneeId)) refusal = _error(AHandSignals.UnlistedDonee.selector);
        else if (doneeAccount == book.raiser) refusal = _error(AHandSignals.DoneeIsRaiser.selector);
        else if (doneeAccount == asker) refusal = _error(AHandSignals.DoneeIsAsker.selector);
        else if (doneeAccount == book.give.signer) refusal = _error(AHandSignals.DoneeIsGiver.selector);

        _fund(MockUSD(book.token), sender, amount);
        (bool ok, bytes memory reason) = _send(sender, abi.encodeCall(signals.donate, (id, book.give, doneeId, amount)));
        if (!_agree(ok, reason, refusal, "a donation")) return;
        book.giveMinted = true;
        if (byGiver) {
            book.giverDonated = true;
        } else {
            book.askerDonated = true;
            book.asker = asker;
        }
    }

    /* ------------------------------------------------------------------ the words */

    /// Someone signs a Give for a Hand and says the word against its asking side itself: any of
    /// the nine, or, one time in four, the very signer the Hand's raiser thanked.
    function helperSaysTheWord(
        uint256 seed,
        uint256 who,
        uint256 routeSeed,
        uint256 doneePick,
        uint256 text,
        uint256 twist
    ) external {
        uint256 id = _pickForWord(seed);
        uint256 helper = who % 12 < 9 ? who % 12 : _placeOf(books[id].give.signer);
        _downAsker(
            Draft(
                id,
                helper,
                people[helper],
                0,
                routeSeed,
                _doneeId(doneePick),
                bytes32(text),
                twist % 8,
                _receiptMode(twist)
            )
        );
    }

    /// Someone signs a Give for a Hand, and another sends the word and pays: with the signer's
    /// signature of the word, with none, with another key's, or with the signer's of another text.
    /// One time in four the signer is the very account recorded as having asked through the Hand,
    /// on a Hand thanked lately whose author is recorded so, if there is one.
    function anotherSendsTheWord(
        uint256 seed,
        uint256 who,
        uint256 by,
        uint256 routeSeed,
        uint256 doneePick,
        uint256 text,
        uint256 twist
    ) external {
        uint256 id = _pickForWord(seed);
        uint256 helper = who % 12;
        if (helper > 8) {
            for (uint256 back = 1; back <= thankedIds.length && back <= 5; ++back) {
                uint256 thankedId = thankedIds[thankedIds.length - back];
                if (books[thankedId].asker != address(0) && books[thankedId].asker != books[thankedId].raiser) {
                    id = thankedId;
                }
            }
            helper = _placeOf(books[id].asker);
        }
        uint256 sigMode = (by / 9) % 8;
        _downAsker(
            Draft(
                id,
                helper,
                people[by % 9],
                sigMode < 5 ? 1 : sigMode - 5,
                routeSeed,
                _doneeId(doneePick),
                bytes32(text),
                twist % 8,
                _receiptMode(twist)
            )
        );
    }

    /// The word against a Hand's giver, mostly of a Hand thanked lately: by the one who asked
    /// through it, by its raiser, or by anyone; with the Give the raiser thanked, or, one time in
    /// eight, with another.
    function askerSaysTheWord(uint256 seed, uint256 by, uint256 doneePick, uint256 text, uint256 twist) external {
        uint256 id = seed % 4 == 0 ? _pickForWord(seed / 4) : _pickThanked(seed / 4);
        Book storage book = books[id];
        address asker = book.asker == address(0) ? book.raiser : book.asker;
        address sender = by % 4 < 2 ? asker : by % 4 == 2 ? book.raiser : people[(by / 4) % 9];
        _downGiver(id, sender, _doneeId(doneePick), bytes32(text), twist % 8 == 1);
    }

    /// A Hand that took a word is asked to take another against the same side, from one who
    /// would otherwise be heard: this must never go through.
    function sayAgain(uint256 seed, uint256 who, uint256 routeSeed, uint256 text) external {
        if (spokenIds.length == 0) return;
        uint256 id = _oneOfTheLast(spokenIds, seed);
        Book storage book = books[id];
        if (book.wordsAgainstGiver != 0 && (seed / 8) % 2 == 0) {
            address asker = book.asker == address(0) ? book.raiser : book.asker;
            _downGiver(id, asker, _doneeId(1), bytes32(text), false);
        }
        if (book.wordsAgainstAsker != 0) {
            uint256 helper = who % 2 == 0 ? 6 : 7;
            _downAsker(Draft(id, helper, people[helper], 0, routeSeed, _doneeId(1), bytes32(text), 0, 0));
        }
    }

    /// With which receipt a word comes: four times in eight the inbox key's, twice none, once
    /// another key's signature of the reply, once the inbox key's with the odd y of its point.
    function _receiptMode(uint256 seed) private pure returns (uint256) {
        uint256 pick = (seed / 8) % 8;
        return pick < 4 ? 0 : pick < 6 ? 1 : pick - 4;
    }

    function _downAsker(Draft memory draft) private {
        Book storage book = books[draft.id];
        address helper = people[draft.helper];
        address marked = book.asker != address(0) ? book.asker : book.raiser;
        (bytes memory data, uint256 routeLength) = _askerWordCall(draft);
        bytes memory refusal = _askerWordRefusal(draft, book, routeLength, marked, _doneeAccount(draft.doneeId));

        Purses memory purses = _purses(draft.sender, marked, draft.doneeId, 2);
        Seen memory seen = _see();
        (bool ok, bytes memory reason) = _send(draft.sender, data);
        if (!_agree(ok, reason, refusal, "a word against an asking side")) {
            if (!ok) _nothingChanged(seen);
            return;
        }
        // S1, S2, S6, S7: a word with no receipt has no weight: it goes through and changes nothing.
        if (draft.receipt == 1) {
            _nothingChanged(seen);
            if (
                measure.balanceOf(purses.sender) != purses.senderHeld
                    || measure.balanceOf(purses.marked) != purses.markedHeld
                    || measure.balanceOf(purses.donee) != purses.doneeHeld
            ) _breach(2, "a word with no receipt moved the measure");
            ++wordsWithoutWeight;
            return;
        }
        _onlyThisDown(seen, marked);

        // S2: the caller paid one whole token to the account the word is against and one to a listed donee.
        if (!_paid(purses, 1)) {
            _breach(2, "a word against an asking side did not pay one whole token to it and one to a listed donee");
        }
        // S5: the one who speaks is not the signer the raiser thanked.
        if (book.thanked && helper == book.give.signer) _breach(5, "the thanked signer spoke against the asking side");

        if (book.wordsAgainstAsker++ == 0 && book.wordsAgainstGiver == 0) spokenIds.push(draft.id);
        book.askerWordFrom = helper;
        book.askerWordTo = marked;
        ++againstAsAsker[marked];
        unitsAsMarked[marked] += (measure.balanceOf(marked) - purses.markedHeld) / purses.whole;
        ++unitsToDonees;
        if (helper == marked) ++selfWords;
    }

    /// The call a draft makes: the helper's Give at the end of a route, with the draft's twist in
    /// one of its signatures, and the word's signature. Returns the route's length too.
    function _askerWordCall(Draft memory draft) private view returns (bytes memory data, uint256 routeLength) {
        (SignedShake[] memory shakes, SignedGive memory signedGive, bytes32 digest) =
            _giveOf(draft.id, draft.helper, people[draft.helper], draft.routeSeed, draft.text);
        if (draft.twist == 1) signedGive.keySig = _sign(WRONG_PK, digest);
        if (draft.twist == 2) signedGive.giverSig = _sign(WRONG_PK, digest);
        bytes memory wordSig = _wordSig(draft, signedGive.give);
        routeLength = shakes.length;
        data = abi.encodeCall(
            signals.downAsker,
            (draft.id, shakes, signedGive, wordSig, draft.text, draft.doneeId, _receipt(draft, signedGive.give))
        );
    }

    /// The receipt a draft comes with, or an empty one: the Hand's list, or for a Hand with no
    /// data a list that names the inbox key; the even y of the inbox key's point, or the odd one;
    /// and the signature of `Reply(handId, giveHash)` under Signals' domain by the inbox key, or
    /// by another key.
    function _receipt(Draft memory draft, Give memory give) private view returns (AHandSignals.Receipt memory receipt) {
        if (draft.receipt == 1) return receipt;
        Book storage book = books[draft.id];
        (receipt.names, receipt.values) = _list(book.list == 2 ? 0 : book.list, book.author);
        receipt.y = draft.receipt == 3 ? P - inboxY : inboxY;
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256("Reply(uint256 handId,bytes32 giveHash)"), draft.id, giveStructHash(core, draft.id, give)
            )
        );
        receipt.sig = _sign(draft.receipt == 2 ? WRONG_PK : inboxKey, _underSignals(structHash));
    }

    /// What the handler's books say a word against an asking side gets, in the order Signals
    /// checks: nothing if it goes through.
    function _askerWordRefusal(
        Draft memory draft,
        Book storage book,
        uint256 routeLength,
        address marked,
        address doneeAccount
    ) private view returns (bytes memory) {
        address helper = people[draft.helper];
        bool confirmsToCore = draft.helper != ACCOUNT || account.confirms(address(core));
        bool confirmsToSignals = draft.helper != ACCOUNT || account.confirms(address(signals));

        if (book.closedAt == 0) return _error(AHandSignals.NotClosed.selector);
        if (block.timestamp > book.closedAt + WORD_WINDOW) return _error(AHandSignals.WordTooLate.selector);
        if (helper == book.raiser) return _error(AHandCore.GiverIsRaiser.selector);
        if (draft.twist == 1) return abi.encodeWithSelector(AHandCore.InvalidKeySig.selector, routeLength);
        if (draft.twist == 2 || !confirmsToCore) return _error(AHandCore.InvalidGiverSig.selector);
        if (book.thanked && helper == book.give.signer) return _error(AHandSignals.SignerThanked.selector);
        if (draft.sender != helper && !(draft.sigMode == 1 && confirmsToSignals)) {
            return _error(AHandSignals.NotOwnWord.selector);
        }
        if (draft.receipt == 1) return "";
        if (book.list == 2) return _error(AHandSignals.NotTheData.selector);
        if (book.list == 1) return _error(AHandSignals.NoInbox.selector);
        if (draft.receipt == 3) return _error(AHandSignals.NotAnInboxKey.selector);
        if (draft.receipt == 2) return _error(AHandSignals.NotReplied.selector);
        if (book.wordsAgainstAsker != 0) return _error(AHandSignals.AlreadySaid.selector);
        if (!_listed(draft.doneeId)) return _error(AHandSignals.UnlistedDonee.selector);
        if (doneeAccount == marked) return _error(AHandSignals.DoneeIsMarked.selector);
        // a payment from an account to itself is refused: the sender is neither of the two it pays
        if (draft.sender == marked || draft.sender == doneeAccount) {
            return _error(AHandSignals.InexactTransfer.selector);
        }
        return "";
    }

    function _downGiver(uint256 id, address sender, uint256 doneeId, bytes32 text, bool anotherGive) private {
        Book storage book = books[id];
        Give memory give = book.give;
        if (!book.thanked) give = Give(people[3], people[3], 10_000, bytes32(0), text);
        if (anotherGive) give.dataHash = keccak256(abi.encode(give.dataHash));
        uint256 whole = 10 ** measure.decimals();
        // Along two Shakes Signals may count the giver one unit under what Core left it: at that
        // edge the word may be refused though the books say a whole token was left.
        bool atTheEdge = book.thanked && !anotherGive && book.shakes > 1 && book.credited >= whole
            && book.credited < whole + book.shakes - 1 && sender == _askerOf(book) && book.token == address(measure);

        _sayToGiver(
            book,
            GiverDraft(
                id,
                sender,
                give.signer,
                doneeId,
                atTheEdge,
                give.payee != give.signer,
                abi.encodeCall(signals.downGiver, (id, give, text, doneeId)),
                _giverWordRefusal(book, sender, anotherGive, doneeId, whole)
            )
        );
    }

    function _sayToGiver(Book storage book, GiverDraft memory draft) private {
        Purses memory purses = _purses(draft.sender, draft.signer, draft.doneeId, 1);
        Seen memory seen = _see();
        (bool ok, bytes memory reason) = _send(draft.sender, draft.data);

        if (!ok && draft.atTheEdge && bytes4(reason) == AHandSignals.BelowWhole.selector) {
            ++edgeRefusals;
            _nothingChanged(seen);
            return;
        }
        if (!_agree(ok, reason, draft.refusal, "a word against a giver")) {
            if (!ok) _nothingChanged(seen);
            return;
        }
        _onlyThisDown(seen, draft.signer);

        // S3: the Hand is in the measure and its thank left the Give's payee one whole token.
        if (book.token != address(measure) || book.credited < purses.whole) {
            _breach(3, "a word against a giver whose thank left its payee under one whole token of the measure");
        }
        if (!_paid(purses, 0)) {
            _breach(2, "a word against a giver did not pay exactly one whole token to a listed donee");
        }
        // S5: the account it marks did not speak against the asking side of this Hand.
        if (book.wordsAgainstAsker != 0 && book.askerWordFrom == draft.signer) {
            _breach(5, "a pair spoke both ways on one Hand");
        }

        if (book.wordsAgainstGiver++ == 0 && book.wordsAgainstAsker == 0) spokenIds.push(draft.id);
        book.giverWordFrom = draft.sender;
        book.giverWordTo = draft.signer;
        ++againstAsGiver[draft.signer];
        ++unitsToDonees;
        if (draft.payeeIsAnother) ++wordsAgainstUnpaidSigners;
    }

    /// The sender is given `wholes` whole tokens of the measure to pay with; then what the
    /// sender, the account the word is against and the donee hold is read.
    function _purses(
        address sender,
        address marked,
        uint256 doneeId,
        uint256 wholes
    ) private returns (Purses memory purses) {
        purses.whole = 10 ** measure.decimals();
        _fund(measure, sender, wholes * purses.whole);
        purses.sender = sender;
        purses.marked = marked;
        purses.donee = _doneeAccount(doneeId);
        purses.listed = _listed(doneeId);
        purses.senderHeld = measure.balanceOf(sender);
        purses.markedHeld = measure.balanceOf(marked);
        purses.doneeHeld = measure.balanceOf(purses.donee);
    }

    /// Whether, since `purses` was read, the account the word is against got exactly `toMarked`
    /// whole tokens of the measure and a listed donee exactly one, all from the sender.
    function _paid(Purses memory purses, uint256 toMarked) private view returns (bool) {
        return purses.listed && measure.balanceOf(purses.marked) == purses.markedHeld + toMarked * purses.whole
            && measure.balanceOf(purses.donee) == purses.doneeHeld + purses.whole
            && measure.balanceOf(purses.sender) + (toMarked + 1) * purses.whole == purses.senderHeld;
    }

    /// What the handler's books say a word against a giver gets, in the order Signals checks.
    function _giverWordRefusal(
        Book storage book,
        address sender,
        bool anotherGive,
        uint256 doneeId,
        uint256 whole
    ) private view returns (bytes memory) {
        if (!book.thanked || anotherGive) return _error(AHandSignals.InvalidGive.selector);
        if (sender != _askerOf(book)) return _error(AHandSignals.NotAsker.selector);
        if (book.token != address(measure)) return _error(AHandSignals.TokenNotMeasure.selector);
        if (book.credited < whole) return _error(AHandSignals.BelowWhole.selector);
        if (block.timestamp > book.closedAt + WORD_WINDOW) return _error(AHandSignals.WordTooLate.selector);
        if (book.wordsAgainstGiver != 0) return _error(AHandSignals.AlreadySaid.selector);
        if (!_listed(doneeId)) return _error(AHandSignals.UnlistedDonee.selector);
        if (_doneeAccount(doneeId) == book.give.signer) return _error(AHandSignals.DoneeIsMarked.selector);
        if (sender == _doneeAccount(doneeId)) return _error(AHandSignals.InexactTransfer.selector);
        return "";
    }

    /* ------------------------------------------------------------- reads for the test */

    function bookOf(uint256 id) external view returns (Book memory) {
        return books[id];
    }

    function watchedCount() external view returns (uint256) {
        return watched.length;
    }

    /* -------------------------------------------------------------------- the rest */

    /// A call that is not a word moves nobody's SIGNAL_DOWN.
    modifier noWord() {
        uint256[] memory downs = _downs();
        _;
        if (keccak256(abi.encode(downs)) != keccak256(abi.encode(_downs()))) {
            _breach(1, "a SIGNAL_DOWN balance moved outside a word");
        }
    }

    /// Reads what is compared, and starts a record of every storage slot the next call writes.
    function _see() private returns (Seen memory seen) {
        seen.downs = _downs();
        seen.others = _others();
        seen.coreUsd = usd.balanceOf(address(core));
        seen.coreD18 = d18.balanceOf(address(core));
        vm.record();
    }

    function _downs() private view returns (uint256[] memory downs) {
        downs = new uint256[](watched.length);
        for (uint256 index; index < watched.length; ++index) {
            downs[index] = signals.balanceOf(watched[index], 6);
        }
    }

    /// Every watched account's count and its Signals of every id from 0 to 7 but SIGNAL_DOWN.
    function _others() private view returns (bytes32 all) {
        address[] memory accounts = new address[](watched.length * 7);
        uint256[] memory ids = new uint256[](accounts.length);
        for (uint256 index; index < watched.length; ++index) {
            all = keccak256(abi.encode(all, signals.counted(watched[index])));
            for (uint256 id; id < 7; ++id) {
                accounts[index * 7 + id] = watched[index];
                ids[index * 7 + id] = id == 6 ? 7 : id;
            }
        }
        all = keccak256(abi.encode(all, signals.balanceOfBatch(accounts, ids)));
    }

    /// S7: since `_see`, the call wrote no storage slot of Core, so every Hand, every thank and
    /// everything pending is as it was, and Core holds of each token what it held.
    function _coreIsAsItWas(Seen memory seen) private returns (bool) {
        (, bytes32[] memory written) = vm.accesses(address(core));
        vm.stopRecord();
        return written.length == 0 && usd.balanceOf(address(core)) == seen.coreUsd
            && d18.balanceOf(address(core)) == seen.coreD18;
    }

    /// S1, S6, S7 after a word that went through: `marked` holds one SIGNAL_DOWN more and nobody
    /// else's moved; no other Signal and no count moved; Core keeps what it kept.
    function _onlyThisDown(Seen memory seen, address marked) private {
        uint256[] memory downs = _downs();
        uint256 moved;
        for (uint256 index; index < watched.length; ++index) {
            if (downs[index] == seen.downs[index]) continue;
            ++moved;
            if (watched[index] != marked || downs[index] != seen.downs[index] + 1) {
                _breach(1, "a word moved another SIGNAL_DOWN balance than its own, or by more than one");
            }
        }
        if (moved != 1) _breach(1, "a word did not mint exactly one SIGNAL_DOWN");
        if (_others() != seen.others) _breach(6, "a word moved a count or another Signal");
        if (!_coreIsAsItWas(seen)) _breach(7, "a word changed what Core keeps");
    }

    /// A call that was refused left everything as it was.
    function _nothingChanged(Seen memory seen) private {
        if (keccak256(abi.encode(seen.downs)) != keccak256(abi.encode(_downs()))) {
            _breach(1, "a refused word moved a SIGNAL_DOWN balance");
        }
        if (_others() != seen.others) _breach(6, "a refused word moved a count or another Signal");
        if (!_coreIsAsItWas(seen)) _breach(7, "a refused word changed what Core keeps");
    }

    function _breach(uint256 statement, string memory what) private {
        ++broke[statement];
        lastBreach = what;
    }

    function _send(address sender, bytes memory data) private returns (bool ok, bytes memory reason) {
        vm.prank(sender);
        (ok, reason) = address(signals).call(data);
    }

    /// Compares what a call got with what the books said it gets, and returns whether it went
    /// through. A call that went through against the books breaks the rule its refusal stands
    /// for; one refused otherwise than the books said is a surprise.
    function _agree(bool ok, bytes memory reason, bytes memory refusal, string memory what) private returns (bool) {
        if (!ok && reason.length >= 4) ++refusedWith[bytes4(reason)];
        if (ok && refusal.length != 0) {
            _breach(0, string.concat(what, " went through though the books refuse it"));
        } else if (!ok && keccak256(reason) != keccak256(refusal)) {
            ++surprises;
            lastSurprise = string.concat(
                what, refusal.length == 0 ? " was refused though the books take it" : " was refused for another reason"
            );
        }
        return ok;
    }

    function _error(bytes4 selector) private pure returns (bytes memory) {
        return abi.encodeWithSelector(selector);
    }

    function _askerOf(Book storage book) private view returns (address) {
        return book.asker == address(0) ? book.raiser : book.asker;
    }

    /// `account_` holds `amount` more of `token` and lets Signals move it.
    function _fund(MockUSD token, address account_, uint256 amount) private {
        token.mint(account_, amount);
        vm.prank(account_);
        token.approve(address(signals), type(uint256).max);
    }

    function _list(address account_) private {
        vm.prank(owner);
        signals.addDonee(account_);
        doneeAccounts.push(account_);
        doneeListed.push(true);
        ++listedCount;
    }

    /// Three times in four a number that is listed, if any is; otherwise any number from 0 to
    /// one past the last given.
    function _doneeId(uint256 pick) private view returns (uint256) {
        uint256 count = doneeAccounts.length - 1;
        if (pick % 4 == 0) return (pick / 4) % (count + 2);
        for (uint256 step; step < count; ++step) {
            uint256 id = 1 + (pick / 4 + step) % count;
            if (doneeListed[id]) return id;
        }
        return 0;
    }

    function _doneeAccount(uint256 id) private view returns (address) {
        return id < doneeAccounts.length ? doneeAccounts[id] : address(0);
    }

    function _listed(uint256 id) private view returns (bool) {
        return id < doneeListed.length && doneeListed[id];
    }

    /// An open Hand that can still be thanked; 0 if there is none.
    function _pickLive(uint256 seed) private view returns (uint256) {
        for (uint256 step; step < openIds.length; ++step) {
            uint256 id = openIds[(seed % openIds.length + step) % openIds.length];
            if (block.timestamp < handOf(core, id).expiry) return id;
        }
        return 0;
    }

    /// One of the five Hands thanked last; 0 if none was.
    function _pickThanked(uint256 seed) private view returns (uint256) {
        return thankedIds.length == 0 ? 0 : _oneOfTheLast(thankedIds, seed);
    }

    /// Seven times in eight one of the five Hands closed last, if any is closed; otherwise any
    /// number from 1 to one past the last raised, so that open Hands, Hands closed long ago and a
    /// Hand never raised are asked too.
    function _pickForWord(uint256 seed) private view returns (uint256) {
        if (seed % 8 == 0 || closedIds.length == 0) return 1 + (seed / 8) % (handsCount + 1);
        return _oneOfTheLast(closedIds, seed / 8);
    }

    function _oneOfTheLast(uint256[] storage ids, uint256 seed) private view returns (uint256) {
        return ids[ids.length - 1 - seed % (ids.length < 5 ? ids.length : 5)];
    }

    function _closed(uint256 id) private {
        books[id].closedAt = block.timestamp;
        closedIds.push(id);
        for (uint256 index; index < openIds.length; ++index) {
            if (openIds[index] == id) {
                openIds[index] = openIds[openIds.length - 1];
                openIds.pop();
                return;
            }
        }
    }

    /// A route of none, one or two Shakes from the link's root key for Hand `id`, each Shake
    /// keeping up to half of what reached it, or, one time in sixteen, all of it.
    function _route(
        uint256 id,
        uint256 seed
    ) private view returns (SignedShake[] memory shakes, uint256 lastKey, uint16 claim, bytes32 routeHash) {
        shakes = new SignedShake[](seed % 3);
        claim = 10_000;
        lastKey = ROOT_PK;
        for (uint256 position; position < shakes.length; ++position) {
            uint256 random = uint256(keccak256(abi.encode(seed, position)));
            uint16 next = random % 16 == 0 ? 0 : uint16(claim - (random >> 8) % (claim / 2 + 1));
            shakes[position].shake =
                Shake(vm.addr(NEXT_PK + position), position == 0 ? SHAKER_A : SHAKER_B, claim, next, bytes32(seed));
            bytes32 shakeHash = shakeStructHash(core, id, shakes[position].shake);
            shakes[position].keySig = _sign(lastKey, digestOf(address(core), shakeHash));
            routeHash = keccak256(abi.encode(routeHash, shakeHash));
            lastKey = NEXT_PK + position;
            claim = next;
        }
    }

    /// The Give of the person at `signer` for Hand `id` at the end of a route, signed by the
    /// route's last key and by the person's own key, or, for the contract, by its owner's.
    function _giveOf(
        uint256 id,
        uint256 signer,
        address payee,
        uint256 routeSeed,
        bytes32 answer
    ) private view returns (SignedShake[] memory shakes, SignedGive memory signedGive, bytes32 digest) {
        uint256 lastKey;
        uint16 claim;
        bytes32 routeHash;
        (shakes, lastKey, claim, routeHash) = _route(id, routeSeed);
        signedGive.give = Give(people[signer], payee, claim, routeHash, answer);
        digest = digestOf(address(core), giveStructHash(core, id, signedGive.give));
        signedGive.keySig = _sign(lastKey, digest);
        signedGive.giverSig = _sign(_keyOf(signer), digest);
    }

    function _wordSig(Draft memory draft, Give memory give) private view returns (bytes memory) {
        if (draft.sigMode == 0) return "";
        bytes32 text = draft.sigMode == 3 ? keccak256(abi.encode(draft.text)) : draft.text;
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256("Down(uint256 handId,bytes32 giveHash,bytes32 textHash)"),
                draft.id,
                giveStructHash(core, draft.id, give),
                text
            )
        );
        return _sign(draft.sigMode == 2 ? WRONG_PK : _keyOf(draft.helper), _underSignals(structHash));
    }

    function _consentDigest(uint256 id, bytes32 dataHash) private view returns (bytes32) {
        return _underSignals(keccak256(abi.encode(keccak256("Author(uint256 handId,bytes32 dataHash)"), id, dataHash)));
    }

    /// The digest of `structHash` under Signals' own domain, written out by hand.
    function _underSignals(bytes32 structHash) private view returns (bytes32) {
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("aHand"),
                keccak256("signals"),
                block.chainid,
                address(signals)
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", domain, structHash));
    }

    /// A Hand's list of the kind `list`: 0 names the inbox key and, unless it is the zero address,
    /// `author`; 1 has only a title; 2 is what is shown for a Hand with no data, nothing.
    function _list(
        uint256 list,
        address author
    ) private view returns (bytes32[] memory names, bytes32[] memory values) {
        uint256 authored = list == 0 && author != address(0) ? 1 : 0;
        names = new bytes32[](list == 2 ? 0 : authored + 1);
        values = new bytes32[](names.length);
        if (list == 1) (names[0], values[0]) = ("title", keccak256("a title"));
        if (authored == 1) (names[0], values[0]) = ("author", bytes32(uint256(uint160(author))));
        if (list == 0) (names[authored], values[authored]) = ("inbox.n1", bytes32(inboxX));
    }

    /// The data hash a Hand of the kind `list` that names `author` is raised with: the hash of
    /// its list, or nothing for a Hand with no data.
    function _dataHash(uint256 list, address author) private view returns (bytes32) {
        if (list == 2) return bytes32(0);
        (bytes32[] memory names, bytes32[] memory values) = _list(list, author);
        return keccak256(abi.encode(keccak256("aHand.data/1"), names, values));
    }

    function _keyOf(uint256 person) private view returns (uint256) {
        return person == ACCOUNT ? ACCOUNT_OWNER_PK : keys[person];
    }

    function _keyOfPerson(address person) private view returns (uint256) {
        return _keyOf(_placeOf(person));
    }

    /// The place of `person` among the people; of the seventh, who holds only the link, if it is
    /// none of them.
    function _placeOf(address person) private view returns (uint256) {
        for (uint256 index; index < 9; ++index) {
            if (people[index] == person) return index;
        }
        return 6;
    }

    function _sign(uint256 key, bytes32 digest) private pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }
}

/// What must hold of the two words, `downAsker` and `downGiver`, whatever the people of
/// `WordHandler` do and in whatever order. Seven statements:
///   S1. An account's SIGNAL_DOWN changes only inside one of the two words, by one, for one
///       account a call, and in a `downAsker` only when it comes with the receipt of the inbox
///       key the Hand's list names.
///   S2. A `downAsker` that goes through with that receipt pays the account it marks
///       exactly one whole token of the measure from the caller, and a listed donee exactly one;
///       one that goes through with no receipt moves nothing. So an account has as many words
///       against it as an asking side as whole tokens such words paid it.
///   S3. A `downGiver` that goes through follows a thank, on a Hand in the measure, that left
///       the payee of the marked signer's Give at least one whole token, paid or pending in Core.
///   S4. A Hand takes at most one word against its asking side and one against its giver, for
///       good.
///   S5. The account a `downGiver` marks on a Hand is never the one who says a `downAsker` on it.
///   S6. A word moves no count and no Signal of another id.
///   S7. A word changes nothing Core keeps and nothing Core holds. No donee here is Core itself.
/// Each run starts from three Hands: one thanked, one refunded, one open.
/// forge-config: default.invariant.runs = 256
/// forge-config: default.invariant.depth = 64
contract WordInvariantTest is Test {
    WordHandler handler;
    AHandSignals signals;

    function setUp() public {
        handler = new WordHandler();
        signals = handler.signals();

        handler.raise(0, 1, 100e6 << 8 | 4, 1 hours, 1); // refunded below
        handler.raise(0, 1, 100e6 << 8 | 4, 5 days, 1);
        handler.raise(3, 1, 100e6 << 8 | 4, 5 days, 1);
        handler.thank(1, 4, 0); // the second Hand: its raiser thanks the fifth person along no Shake
        handler.refund(0);

        targetContract(address(handler));
    }

    /// S1. An account's SIGNAL_DOWN are exactly the words that went through against it, and no
    /// call but a word moved any: each word minted one, to one account.
    function invariant_everyDownIsOneWord() public view {
        assertEq(handler.broke(1), 0, handler.lastBreach());
        for (uint256 index; index < handler.watchedCount(); ++index) {
            address one = handler.watched(index);
            assertEq(signals.balanceOf(one, 6), handler.againstAsAsker(one) + handler.againstAsGiver(one));
        }
    }

    /// S2. Each word against an asking side paid that account exactly one whole token of the
    /// measure from the caller, and a listed donee exactly one: an account has as many words
    /// against it as an asking side as whole tokens such words paid it. Signals kept none.
    function invariant_eachWordAgainstAnAskingSidePaidItOneWholeToken() public view {
        assertEq(handler.broke(2), 0, handler.lastBreach());
        for (uint256 index; index < handler.watchedCount(); ++index) {
            address one = handler.watched(index);
            assertEq(handler.againstAsAsker(one), handler.unitsAsMarked(one));
        }
        assertEq(handler.usd().balanceOf(address(signals)), 0);
        assertEq(handler.d18().balanceOf(address(signals)), 0);
    }

    /// S3. Each word against a giver was said on a Hand in the measure whose thank left the
    /// payee of the Give at least one whole token, paid or pending in Core: measured by the
    /// handler at the thank, from the payee's balance and from what Core kept pending for it.
    function invariant_eachWordAgainstAGiverFollowsAWholeTokenLeftByTheThank() public view {
        assertEq(handler.broke(3), 0, handler.lastBreach());
    }

    /// S4. A Hand took at most one word against each side, and Signals keeps both for good:
    /// what it says was said is what went through, on every Hand, at every moment.
    function invariant_atMostOneWordAgainstEachSideOfAHand() public view {
        for (uint256 id = 1; id <= handler.handsCount() + 1; ++id) {
            WordHandler.Book memory book = handler.bookOf(id);
            (bool againstAsker, bool againstGiver) = signals.said(id);
            assertLe(book.wordsAgainstAsker, 1);
            assertLe(book.wordsAgainstGiver, 1);
            assertEq(againstAsker, book.wordsAgainstAsker == 1);
            assertEq(againstGiver, book.wordsAgainstGiver == 1);
        }
    }

    /// S5. On no Hand is the account marked by the word against the giver the one who said the
    /// word against the asking side.
    function invariant_noPairSpeaksBothWaysOnOneHand() public view {
        assertEq(handler.broke(5), 0, handler.lastBreach());
        for (uint256 id = 1; id <= handler.handsCount(); ++id) {
            WordHandler.Book memory book = handler.bookOf(id);
            if (book.wordsAgainstAsker == 0 || book.wordsAgainstGiver == 0) continue;
            assertTrue(book.askerWordFrom != book.giverWordTo);
        }
    }

    /// S6 and S7. No word moved a count or a Signal of another id, none wrote a storage slot of
    /// Core, so every Hand, every thank and everything pending stayed, and none changed what Core
    /// holds of either token.
    function invariant_aWordTouchesNoCountNoOtherSignalAndNothingOfCore() public view {
        assertEq(handler.broke(6), 0, handler.lastBreach());
        assertEq(handler.broke(7), 0, handler.lastBreach());
    }

    /// Every call to Signals got what the handler's books said it gets: no call the rules refuse
    /// went through, none they take was refused, and each refusal was the one Signals' order of
    /// checks gives. The books' record of who asked is the one Signals keeps.
    function invariant_theBooksAgreeWithSignals() public view {
        assertEq(handler.broke(0), 0, handler.lastBreach());
        assertEq(handler.surprises(), 0, handler.lastSurprise());
        for (uint256 id = 1; id <= handler.handsCount(); ++id) {
            (address asker, bool give) = signals.minted(id);
            assertEq(asker, handler.bookOf(id).asker);
            assertEq(give, handler.bookOf(id).giveMinted);
        }
    }

    function _allHold() internal view {
        invariant_everyDownIsOneWord();
        invariant_eachWordAgainstAnAskingSidePaidItOneWholeToken();
        invariant_eachWordAgainstAGiverFollowsAWholeTokenLeftByTheThank();
        invariant_atMostOneWordAgainstEachSideOfAHand();
        invariant_noPairSpeaksBothWaysOnOneHand();
        invariant_aWordTouchesNoCountNoOtherSignalAndNothingOfCore();
        invariant_theBooksAgreeWithSignals();
    }

    /// One long fixed walk through the handler's actions, 1 500 of them drawn from one seed: words
    /// of both kinds go through, every refusal a word has is met, and everything above holds at
    /// the end. It shows that the random runs can reach what they are meant to reach.
    function test_walk_everyKindOfWordAndEveryRefusalIsMet() public {
        bytes4[15] memory actions = [
            WordHandler.raise.selector,
            WordHandler.thank.selector,
            WordHandler.refund.selector,
            WordHandler.warp.selector,
            WordHandler.turn.selector,
            WordHandler.ownerNamesTheMeasure.selector,
            WordHandler.ownerChangesTheList.selector,
            WordHandler.mintThank.selector,
            WordHandler.mintThankByAuthor.selector,
            WordHandler.mintGive.selector,
            WordHandler.donate.selector,
            WordHandler.helperSaysTheWord.selector,
            WordHandler.anotherSendsTheWord.selector,
            WordHandler.askerSaysTheWord.selector,
            WordHandler.sayAgain.selector
        ];
        uint256 random = uint256(keccak256("a fixed walk"));
        for (uint256 step; step < 1_500; ++step) {
            random = uint256(keccak256(abi.encode(random)));
            uint256[7] memory arguments;
            for (uint256 index; index < 7; ++index) {
                arguments[index] = uint256(keccak256(abi.encode(random, index)));
            }
            (bool ok,) = address(handler).call(abi.encodePacked(actions[random % 15], abi.encode(arguments)));
            assertTrue(ok, "an action of the handler failed");
        }
        _allHold();

        uint256 askerWords;
        uint256 giverWords;
        for (uint256 index; index < handler.watchedCount(); ++index) {
            askerWords += handler.againstAsAsker(handler.watched(index));
            giverWords += handler.againstAsGiver(handler.watched(index));
        }
        assertGt(askerWords, 0);
        assertGt(giverWords, 0);
        assertEq(handler.unitsToDonees(), askerWords + giverWords);
        emit log_named_uint("Hands raised", handler.handsCount());
        emit log_named_uint("words against an asking side", askerWords);
        emit log_named_uint("words against a giver", giverWords);
        assertGt(handler.selfWords(), 0);
        emit log_named_uint("words against the speaker itself", handler.selfWords());
        assertGt(handler.wordsWithoutWeight(), 0);
        emit log_named_uint("words with no receipt, without weight", handler.wordsWithoutWeight());
        emit log_named_uint(
            "words against a signer whose Give named another payee", handler.wordsAgainstUnpaidSigners()
        );
        emit log_named_uint("refused at the edge of a long route", handler.edgeRefusals());

        bytes4[18] memory refusals = [
            AHandSignals.NotClosed.selector,
            AHandSignals.WordTooLate.selector,
            AHandCore.GiverIsRaiser.selector,
            AHandCore.InvalidKeySig.selector,
            AHandCore.InvalidGiverSig.selector,
            AHandSignals.SignerThanked.selector,
            AHandSignals.NotOwnWord.selector,
            AHandSignals.NotTheData.selector,
            AHandSignals.NoInbox.selector,
            AHandSignals.NotAnInboxKey.selector,
            AHandSignals.NotReplied.selector,
            AHandSignals.AlreadySaid.selector,
            AHandSignals.UnlistedDonee.selector,
            AHandSignals.DoneeIsMarked.selector,
            AHandSignals.InexactTransfer.selector,
            AHandSignals.InvalidGive.selector,
            AHandSignals.NotAsker.selector,
            AHandSignals.TokenNotMeasure.selector
        ];
        for (uint256 index; index < refusals.length; ++index) {
            assertGt(handler.refusedWith(refusals[index]), 0, vm.toString(index));
            emit log_named_uint(vm.toString(refusals[index]), handler.refusedWith(refusals[index]));
        }
        assertGt(handler.refusedWith(AHandSignals.BelowWhole.selector), 0);
    }
}
