// Words every screen shares, in English. Keys are dotted ids; ru.ts
// has the same keys, which its type and the key-parity guard check.
//
// Families:
//   common.*        the shell, the vocabulary, token names, states, time and the shared error lines
//   common.lens.*   the specialist layer (mono, Core's own names allowed; exempt from the banned words)
//   common.chain.<id>  a network this catalogue has a name for (chain.ts; any other chain shows the
//                   name its configuration gives)
//   link.<code>     a link that cannot be opened: the SDK's LinkError codes, plus link.untrusted and
//                   link.no-canonical-core (messageIdOf in packages/sdk/src/app.ts)
//   core.<Error>    each of Core's refusals, and the three OpenZeppelin errors that can reach a caller
//
// Mono lines (the ribbon, the footer's Core line) are written in sentence case here; the mono
// style sets them in capitals. The marks, the TxRail and the kit's own words live in ui/words.data.ts.
//
// Every key here is used somewhere: tests/guards/keys-used.test.ts fails on a key nothing reads.

const en = {
  // ── The shell ────────────────────────────────────────────
  "common.ribbon": "Local test network · Test dollars",
  "common.ribbon.testnet": "{network} · Test dollars",
  "common.chain.31337": "Local test network",
  "common.chain.84532": "Base Sepolia (test network)",
  "common.chain.8453": "Base",
  "common.footer.withoutUs": "Do it without us",
  "common.footer.nav": "About this site",
  "common.language": "Language",
  "common.language.en": "English",
  "common.language.ru": "Русский",
  "common.lensToggle": "Show details",
  "common.lensHint": "The proof: where each figure comes from, for whoever wants to check. The ? key shows and hides it too.",
  "common.home": "aHand: back to the start",
  "common.skip": "Skip to the content",
  "common.handy.title": "Handy",
  "common.handy.label": "Handy — your guide",
  "common.handy.role": "your guide",
  "common.handy.ask": "Ask Handy about aHand",
  "common.handy.hide": "Hide Handy",
  "common.handy.show": "Show Handy",
  "common.handy.minimize": "Minimize",
  "common.handy.larger": "Larger",
  "common.handy.smaller": "Smaller",
  "common.handy.window": "Open in a window",
  "common.handy.q.landing.1": "What is aHand?",
  "common.handy.q.landing.2": "What can I do here?",
  "common.handy.q.landing.3": "Why a link and not a platform?",
  "common.handy.q.raise.1": "Who will see what I ask?",
  "common.handy.q.raise.2": "What if nobody helps?",
  "common.handy.q.raise.3": "How does the reward work?",
  "common.handy.q.hand.1": "Pass it on or help: what is the difference?",
  "common.handy.q.hand.2": "What do I get if I pass it on?",
  "common.handy.q.hand.3": "Who sent this to me?",
  "common.handy.q.give.1": "What happens after I answer?",
  "common.handy.q.give.2": "Will the asker know who I am?",
  "common.handy.q.shake.1": "Who will I be passing it to?",
  "common.handy.q.shake.2": "Do I have to keep a share?",
  "common.handy.q.thank.1": "Who gets the reward?",
  "common.handy.q.thank.2": "What if I don't thank anyone?",
  "common.handy.q.my.1": "Where are my hands kept?",
  "common.handy.q.paper.1": "What is this paper about, in short?",
  "common.handy.q.paper.2": "Why does a chain need a reward?",
  "common.handy.q.paper.3": "What doesn't aHand solve?",
  "common.handy.q.lens.1": "How is an answer checked before thanks?",
  "common.handy.q.lens.2": "Where is the money until thanks?",
  "common.handy.q.lens.3": "What can't be changed once it's on the network?",
  "common.handy.hello": "Hi, I'm Handy. Ask me anything about aHand.",
  "common.handy.note": "We read questions to make aHand better. We don't know who asked unless you tell us.",
  "common.handy.placeholder": "Ask in any language",
  "common.handy.conversation": "Conversation with Handy",
  "common.handy.exact": "Under the lens",
  "common.handy.helped": "Helped",
  "common.handy.not": "Not it",
  "common.handy.thanks": "Thanks",
  "common.handy.missing": "What was missing? Enter to send",
  "common.handy.unavailable": "Handy is not answering right now. Try again a bit later.",
  "common.loading": "Loading…",
  "common.notFound.title": "Nothing here",
  "common.notFound.body": "This address leads nowhere on this site. A link you were sent opens from the start page.",
  "common.notFound.home": "To the start",
  "common.crash.title": "This screen stopped",
  "common.crash.body": "Something broke while drawing it. Nothing was sent.",
  "common.crash.retry": "Try again",
  "common.offline.kept": "This screen didn't load. Everything open in this tab is still here. Nothing was sent.",
  "common.updated": "This site was updated while this tab was open.",
  "common.updated.kept": "Reload the page to go on. Nothing was sent. A link opened in this tab will have to be opened again.",
  "common.updated.reload": "Reload",
  "common.tabOnly": "Keep the message with the link: after a reload it won't open here.",
  "common.gallery": "Opening the component gallery…",

  // ── A person: the header's button and the sheet it opens (shell/PersonSheet.tsx) ──
  "common.person.open": "You: account, money, your hands, settings",
  "common.person.sheet.me": "Account and this device",
  "common.person.sheet.other": "A person",
  "common.person.me": "You",
  "common.person.other": "Someone",
  "common.person.loggedOut": "Not logged in on this device.",
  "common.person.passkey.add": "Add a passkey",
  "common.person.passkey.another": "Add another passkey",
  "common.person.passkey.hint": "Log in next time with your face, fingerprint or screen lock.",
  "common.person.passkey.has": "{n, plural, one {You have a passkey.} other {You have # passkeys.}}",
  "common.person.passkey.none": "No new passkey was added.",
  "common.person.passkey.full": "That's the most one account can have.",
  "common.person.passkey.unsupported": "This browser can't make passkeys.",
  "common.person.passkey.failed": "The passkey window didn't open. Try again.",
  "common.person.money": "Money",
  "common.person.money.real": "Dollars ({symbol}) on {network}.",
  "common.person.money.unread": "The network can't be read right now.",
  "common.person.hands": "Hands",
  "common.person.hands.raised": "Raised on this device",
  "common.person.hands.shaken": "Passed on from this device",
  "common.person.hands.given": "Answers sent from this device",
  "common.person.settings": "This device",
  "common.person.settings.theme": "Theme",
  "common.person.settings.lens": "Details",
  "common.person.address": "Address",
  "common.person.onlyAddress": "aHand knows a person by their address and nothing else. A name shows only when it is proved to be theirs.",
  "common.person.role.raiser": "Asked for help in the hand on this screen.",
  "common.person.role.onRoute": "On the route of the hand on this screen.",

  // ── Vocabulary: one concept, one word ────────────────────
  "common.word.raise": "Raise a hand",
  "common.word.shake": "Pass it on",
  "common.word.give": "I can help",
  "common.word.waitingForYou": "Waiting for you",
  "common.word.public": "Public",
  "common.word.unlisted": "Unlisted",
  "common.word.dark": "Hidden",
  "common.word.myHands": "My hands",
  "common.word.showQr": "Show QR",
  "common.word.back": "Back",

  // ── Token names and test money ────────────────────────────────────────
  "common.token.usd": "Test dollars",
  "common.token.blacklist": "Test dollars that can block",
  "common.token.usdc.test": "Test USDC",
  "common.faucets": "Test money is free on {network}:",
  "common.explorer": "Open on {host}",

  // ── States of a hand ─────────────────────────────────
  "common.state.expired": "Time's up",
  "common.state.thanked": "Thanked on {date}",
  "common.state.refunded": "The reward went back on {date}",
  "common.state.closed": "This hand is closed.",
  "common.state.checking": "Checking the link…",

  // ── Time ────────────────────────────────────────────────
  "common.time.offline": "Can't reach the network right now.",
  "common.noCore.title": "This contract is not on {chain} yet",
  "common.noCore.body": "Its address is known before it is put anywhere, and on this network nothing is at that address yet. Until it is, nothing can be raised, passed or thanked here, and no money moves.",
  "common.noCore.more": "What is checked about this contract",
  "common.noCore.retry": "Check again",
  "common.lens.cap": "Cap 180 d · less 10 min, so it can't arrive too late",
  // The footer's line under the lens only (shell/Shell.tsx CoreLine, since 2026-11-21);
  // "Unaudited" is said in full on /core (core.unaudited).
  "common.lens.core": "Core {core}",

  // ── Shared error lines ───────────────────────────────
  "common.error.offline": "Can't reach the network right now. Nothing was sent.",
  "common.error.refused": "You said no. Nothing was sent.",
  // Gas paid in ETH (wallet/send.ts "short-eth"): the account's ETH does not cover the cost.
  "common.error.shortEth": "You need about {extra} ETH more for the cost. Nothing was sent.",
  // Gas paid in USDC (wallet/send.ts "short-gas"): the balance does not cover the action and its cost.
  "common.error.shortGas": "You need {extra} more for the cost. Nothing was sent.",
  "common.error.nothingSent": "Nothing was sent.",
  "common.error.nothingLeft": "Nothing left your account.",
  "common.error.unknown": "Something went wrong. Nothing was sent.",
  "common.error.wrongNetwork": "Your account is on another network. Switch it to {network} and try again. Nothing was sent.",
  "common.error.unknownNetwork": "The app you chose doesn't know the network {network}. Add the network in it, then log in again. You are not logged in.",

  // ── A send whose fate is not known yet (wallet/send.ts: "unknown", "dropped") ──
  "common.send.unknown": "It isn't known yet whether this went out. Don't press again: this screen is checking and will say when it knows.",
  "common.send.dropped": "It didn't go through: nothing left your account. You can try again.",
  "common.send.inFlight": "Already sent from this device and on its way. Nothing is sent a second time.",
  "common.send.stopWaiting": "Stop waiting",
  "common.send.stopWaitingNote": "This only stops the screen from waiting. It sends nothing and cancels nothing: it may still go through, and the next visit checks again.",

  // ── A link that cannot be opened (LinkError codes and the two site-side ids) ──
  "link.malformed": "This link is damaged. Ask for it again.",
  "link.unsupported": "This link was made by a newer app.",
  "link.untrusted": "This link names a contract this site doesn't read. Nothing was opened.",
  "link.no-canonical-core": "This link names the main contract, and this site doesn't know one. Nothing was opened.",
  "link.non-canonical": "This link is written in a way its format doesn't allow. Ask for it again.",
  "link.too-long": "This route is too long to ever be thanked.",
  "link.another-hand": "The address shows one hand and the link is for another.",
  "link.not-this-hand": "This link doesn't belong to this hand: its route starts somewhere else.",
  "link.invalid": "This route doesn't add up: a share grows along the way.",
  "link.unmatched-data": "Part of this address doesn't match its link. Ask for it again.",

  // ── Core's refusals (AHandCore.sol, in its order; then OpenZeppelin's three) ──
  "core.ExpiryTooEarly": "That date has already passed on the network's clock. Nothing was sent.",
  "core.ExpiryTooLate": "At most 180 days from now. Nothing was sent.",
  "core.ZeroRootKey": "This hand has no link key, so nobody could pass it on. Nothing was sent.",
  "core.MinClaimTooHigh": "The helper's minimum can't be more than the whole reward. Nothing was sent.",
  "core.NotOpen": "This hand is already closed.",
  "core.NotRaised": "There is no hand with this number.",
  "core.NotRaiser": "Only the account that raised this hand can do that.",
  "core.Expired": "Time's up. This hand can only be sent back now.",
  "core.GiverIsRaiser": "You can't thank yourself.",
  "core.ZeroPayee": "This answer doesn't say where the money lands.",
  "core.InvalidClaim": "This route doesn't add up: a share grows along the way.",
  "core.AnonymousMargin": "Someone on this route kept a share without saying where it lands.",
  "core.InvalidKeySig": "One step on this route wasn't made by whoever held the link.",
  "core.InvalidRouteHash": "This answer was made for a different route.",
  "core.BelowMinClaim": "This route leaves the helper less than the asker promised. It can't go further.",
  "core.InvalidGiverSig": "The helper's confirmation doesn't check out.",
  "core.NotExpired": "Too early to send it back. The hand is still open.",
  "core.NotPayee": "Only the address the money waits for can send it elsewhere. Anyone can still deliver it there.",
  "core.ZeroDestination": "That is the zero address: money sent there is lost. Nothing was sent.",
  "core.NothingPending": "Nothing is waiting for this address.",
  "core.InexactTransfer": "The token moved a different amount than asked. Nothing was sent.",
  "core.NotCore": "Only the contract itself can do that.",
  "core.Reentered": "The contract refused a call made from inside another. Nothing was sent.",
  "core.SafeERC20FailedOperation": "The token refused to move the money. Nothing left your account.",
  "core.InvalidShortString": "The contract couldn't read a name it was given.",
  "core.StringTooLong": "A name given to the contract is too long.",
};

export default en;
