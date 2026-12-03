// The hand screen's words in English. Keys are dotted ids; ru.ts has the
// same keys. Shared words (the verbs, "Checking the link…", the link and Core sentences)
// live in i18n/common and are used from there.
const en = {
  "hand.title": "A hand",
  "hand.shakesLeft": "Room for {n, plural, one {# more pass} other {# more passes}}.",
  "hand.shakesNone": "This route can't go further. You can still help.",
  "hand.noLink": "To pass it on or help, open the link you were sent.",
  "hand.nothing.title": "No link here",
  "hand.nothing.body": "A hand opens from the link you were sent. Paste it on the start page, or open the message it came in.",
  "hand.toStart": "To the start",
  "hand.addressed": "This link shows a route that ends at an address. It can't be passed on or answered from here.",


  "hand.receipt.reading": "Reading how it ended from the chain's own records…",
  "hand.receipt.failed": "Can't read how it ended right now. The hand is closed all the same.",
  "hand.newer.look": "Look for a newer hand by this asker",
  "hand.newer.meta": "Reads {n, plural, one {the one hand} other {the # hands}} raised after this one ({k, plural, one {# request} other {# requests}}). Any of them by the same address counts, even one raised while this one was still open.",
  "hand.newer.metaCapped": "Reads the newest {n, plural, one {# hand} other {# hands}} of the {total, plural, other {#}} raised after this one ({k, plural, one {# request} other {# requests}}). Any of them by the same address counts, even one raised while this one was still open.",
  "hand.newer.nothingAfter": "No hand has been raised after this one yet.",
  "hand.newer.countOffline": "Can't reach the network right now, so the hands raised after this one can't be counted.",
  "hand.newer.countRefused": "The network refused to count the hands raised after this one.",
  "hand.newer.retry": "Try again",
  "hand.newer.reading": "Reading… {done} of {n}",
  "hand.newer.stop": "Stop",
  "hand.newer.stopped": "Stopped after {done} of {n}. What was found so far stays here.",
  "hand.newer.failed": "Can't reach the network right now. What was found so far stays here.",
  "hand.newer.refused": "The network refused this read. What was found so far stays here.",
  "hand.newer.found": "This asker raised hand {number} after this one.",
  "hand.newer.foundMany": "This asker raised {count} more hands after this one.",
  "hand.newer.open": "Hand {number}",
  "hand.newer.ownLink": "It has its own link.",
  "hand.newer.ownLinks": "Each has its own link.",
  "hand.newer.none": "None of them was raised by this asker.",
  "hand.askSender": "Ask whoever sent you the link whether there is a newer one.",

  "hand.give.shaker": "Someone answered this hand. Pass it back to whoever sent you the link.",
  "hand.give.raiser": "This is an answer to your hand.",
  "hand.give.toThank": "Open the answer",
  "hand.give.mine": "Did you raise this hand? Log in with the account that raised it to read the answer.",

  "hand.refund.title": "Send the reward back",
  "hand.refund.title.noReward": "Close this hand",
  "hand.refund.cannot": "This account can't send anything yet. Log in with another one.",
  "hand.refund.checking": "Trying it against the network first…",
  "hand.refund.done": "The reward went back.",
  "hand.refund.pending": "The hand is closed. The transfer to the asker didn't go through, so the reward waits in the contract for them.",
  "hand.refund.pending.where": "Where it waits",
  "hand.refund.doneNoReward": "This hand is closed.",
  "hand.refund.working": "Sending the reward back",
  "hand.refund.working.noReward": "Closing the hand",
  "hand.refund.why": "Core sends the reward back to you and closes the hand.",
  "hand.refund.why.noReward": "Core closes the hand. Nothing is taken.",

  "hand.evidence": "What this link proves",
  "hand.lens.link": "Link · {kind} · {shakes, plural, one {# pass} other {# passes}} · shape {shape}",
  "hand.lens.claim": "checkRoute here · claimBps left {claim} · minClaimBps {min} · last key {key}",
  "hand.lens.data": "hands({id}).dataHash = {hash}",
  "hand.lens.shakes": "passesLeft = {n} · payoutGasK {k}",
  "hand.lens.terms": "raiser {raiser} · token {token} · rootKey {root}",
  "hand.lens.statements": "Added by a holder, not the asker",
  "hand.lens.statementAt": "Pass {n}",
  "hand.lens.statementGive": "The answer",

  // The network, while the page shows a Hand: said instead of "open".
  "hand.offline": "Can't reach the network right now. What you see here may have changed since.",
  "hand.offline.block": "Read at block {n}.",
  "hand.offline.opening": "Can't reach the network right now. Nothing was sent.",
  "hand.retry": "Try again",

  // The way to the Hand's own proof.
  "hand.proofLink": "The hand's passport",
  "hand.proofs": "Proof",
  "hand.checkLink": "Check this link in detail",

  // The labels the app writes over an error, in mono. Core's own names stay as written.
  "hand.code.network": "NETWORK",
  "hand.code.error": "ERROR",
  "hand.code.untrusted": "UNTRUSTED · CHAIN {chain} · CORE {core}",
  "hand.code.noCanonical": "NO MAIN CONTRACT",
  "hand.code.belowMinClaim": "LINK · INVALID · BELOWMINCLAIM",
  "hand.code.link.malformed": "LINK · MALFORMED",
  "hand.code.link.unsupported": "LINK · UNSUPPORTED",
  "hand.code.link.no-canonical-core": "LINK · NO-CANONICAL-CORE",
  "hand.code.link.non-canonical": "LINK · NON-CANONICAL",
  "hand.code.link.too-long": "LINK · TOO-LONG",
  "hand.code.link.another-hand": "LINK · ANOTHER-HAND",
  "hand.code.link.not-this-hand": "LINK · NOT-THIS-HAND",
  "hand.code.link.invalid": "LINK · INVALID",
  "hand.code.link.unmatched-data": "LINK · UNMATCHED-DATA",
};

export default en;
