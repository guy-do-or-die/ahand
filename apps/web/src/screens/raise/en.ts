// The raise screen's words in English. Keys are dotted ids; ru.ts has
// the same keys. Keys with a `lens` segment are the specialist layer: Core's own names stand there.
const en = {
  "raise.nav.label": "Sections of this screen",
  "raise.nav.ask": "Ask",
  "raise.nav.preview": "Preview",
  "raise.nav.none": "none",

  // 1. What are you looking for?
  "raise.what": "What are you looking for?",
  "raise.what.hint": "People see the title first. Details are optional.",
  "raise.what.count": "Title: {n} of {max} characters",
  "raise.what.tooLong": "The title is too long: {n} of {max} characters. Move the rest to the details.",
  "raise.details.label": "Details",
  "raise.details.placeholder": "Dates, budget, what matters to you.",
  "raise.details.count": "Details: {n} of {max} characters",
  "raise.details.tooLong": "The details are too long: {n} of {max} characters.",

  // 2. Reward
  "raise.reward.label": "Reward",
  "raise.reward.custom": "Your call",
  "raise.reward.customLabel": "Your amount, zero included",
  "raise.reward.none": "No reward: a thank-you only.",
  "raise.reward.locked": "Locked until you thank someone. If you don't, after {date} you or anyone can send all of it back to you with one tap.",
  "raise.reward.issuer": "Held in USDC. Its issuer can freeze addresses. Then that money waits.",
  "raise.reward.issuerTest": "Held in test USDC on {network}: it is worth nothing. Its issuer can freeze addresses. Then that money waits.",
  "raise.reward.issuerStand": "Held in test dollars, standing in for USDC. USDC's issuer can freeze addresses. Then that money waits.",
  "raise.reward.later": "You can add to it later.",
  "raise.reward.lens.token": "Token {address} · {decimals} decimals, read from the token",

  // 3. Open until
  "raise.expiry.label": "Open until",
  "raise.expiry.for": "Days it stays open",
  "raise.expiry.until": "If you thank nobody by then, the reward can be sent back to you.",
  "raise.expiry.untilNone": "You can extend the date later.",
  "raise.expiry.utc": "The link's preview counts days in UTC and will show {date}.",
  "raise.expiry.how": "How the date is counted",
  "raise.expiry.nudge": "Long hands need a nudge. After you raise it, you'll get a button to add a calendar reminder.",
  "raise.expiry.lens.formula": "expiry = min(now + {days} d, now + MAX_EXPIRY_PERIOD − 600 s) = {expiry}",
  "raise.expiry.lens.now": "now = block {block} · {timestamp} · MAX_EXPIRY_PERIOD = {cap} s, read from the contract",

  // 4. Who can see it
  "raise.who.label": "Who can see it",
  "raise.who.public.site": "The title and the details are open to everyone. You let aHand show the hand to others and help look for an answer.",
  "raise.who.unlisted.site": "It travels only by your link. The link's preview shows the title, and the details open only with the whole link.",
  "raise.who.hidden.site": "Everything is inside the link. Nothing shows outside it: the preview has no title and does not say which hand it is.",
  "raise.who.shared": "With the whole link a person reads everything. The reward, the dates, your address and its name are public in every mode.",
  "raise.who.halves": "How a link reads",
  "raise.who.halvesBody": "The site never receives what stands after # in the address. The code this site serves reads it in your browser, because that is how a link opens.",
  "raise.who.noPreviews": "On this test site a chat's link preview shows only the site's name.",
  "raise.who.untitled": "Your title goes here",
  "raise.who.tooLong": "With these words the address would be too long for sites and link previews to open. Shorten them, or choose “Hidden”: then the words travel inside the link.",

  // 5. Fine-tune
  "raise.fine.label": "Fine-tune",
  "raise.fine.calm": "the helper gets at least {pct}",
  "raise.fine.minClaim": "The helper gets at least {pct}",
  "raise.fine.minClaimWhy": "Whoever passes it on can keep a share only out of what is above this.",
  "raise.fine.minClaimMoney": "That's {helper} of {whole}. Up to {rest} together to those who pass it on.",
  "raise.fine.minClaimHalf": "That's {helper} of {whole}. The first to pass it on may keep the other {rest}.",
  "raise.fine.minClaimAll": "All {helper}. Nobody who passes it on can keep a share, so it may not travel far.",
  "raise.fine.room": "Room for each payout: {k}",
  "raise.fine.roomWhy": "Why 250: a payout in dollars takes about 168 thousand units of work after the next network upgrade, and 250 thousand leaves room to spare. The price: at worst it leaves room for {passes} paid passes instead of {more}.",
  "raise.fine.roomNow": "With {k}: room for {passes} paid passes at worst.",
  "raise.fine.lens.terms": "minClaimBps = {bps} · payoutGasK = {k}",

  // 6. Preview
  "raise.preview.label": "How it will look to whoever gets the link",
  "raise.preview.chat": "In a chat",
  "raise.preview.page": "On the page",

  // 7. The swipe and its steps
  "raise.swipe": "Raise without a reward",
  "raise.swipe.needTitle": "Write what you're looking for first.",
  "raise.swipe.noClock": "Can't reach the network right now.",
  "raise.steps.label": "Steps",
  "raise.working": "Raising your hand",
  "raise.steps.logIn": "Logging you in",
  "raise.steps.keys": "Making the link",
  "raise.steps.aside": "Setting the {amount} reward aside",
  "raise.steps.up": "Raising the hand",
  "raise.why.keys": "The “aHand keys” confirmation makes your link and the inbox for answers.",
  "raise.why.keysAgain": "A second time, to check this device gets the same keys.",
  "raise.why.aside": "Core will take exactly {amount}, only for this hand.",
  "raise.why.up": "The hand goes up on {network} with the {amount} reward. Nothing more is taken.",
  "raise.why.upFree": "The hand goes up on {network}. Nothing is taken.",
  "raise.steps.tried": "Before anything is sent, we check that it will go through.",

  // 8. States
  "raise.up": "Your hand is up",
  "raise.pending": "Your last raise is still on its way",
  "raise.pending.note": "Nothing is sent again: this screen follows the one already sent.",
  "raise.pending.batch": "Your account took this raise as one batch and has not named it on the network yet.",
  "raise.pending.aside": "You can raise another hand meanwhile. This screen looks for the one on its way each time it opens.",

  // 9. Share
  "raise.share.line": "Send it to people who might know the right person or can help themselves.",
  "raise.share.qrNote": "The code carries the whole link inside, as digits: it shows nothing before the #.",
  "raise.share.reminder": "Add a reminder",
  "raise.share.checked": "This link opens hand {id} with your words.",
  "raise.share.tabOnly": "Answers come to this hand's own page. Its link can be shown there again.",
  "raise.share.listing": "Adding it to the aHand list on {lists}…",
  "raise.share.listed": "It is also in the aHand list on {lists}.",
  "raise.share.listed.open": "See open hands",
  "raise.share.notListed": "Not added to the aHand list on {lists}.",
  "raise.share.lens.listed": "{list}: {id} · author {author}",
  "raise.share.own": "Open this hand",
  "raise.share.again": "Raise another hand",
  "raise.share.evidence": "What the contract recorded",
  "raise.share.lens.raised": "Raised · hand {id} · block {block} · tx {tx}",
  "raise.share.lens.size": "Link {bytes} bytes · shape {shape} · QR {qrBytes} bytes",
  "raise.show": "Show the link",
  "raise.show.why": "Your account rebuilds this hand's link after one confirmation.",

  // An account whose confirmations differ
  "raise.locked.band": "Your account can't rebuild this link later. Save it now. Until you do, this device keeps a locked copy, for one day at most.",
  "raise.locked.inbox": "Replies to this hand can be read on this device only.",
  "raise.locked.tick": "I saved the link",
  "raise.locked.leave": "Tick “I saved the link” before you leave.",
  "raise.locked.gone": "The copy on this device is gone. The link you saved is the only one.",

  // Errors
  "raise.error.short": "You need {amount} and a little ETH for the cost. Nothing was sent.",
  "raise.error.noEth": "You need a little ETH on {network} for the cost. Nothing was sent.",
  "raise.error.shortUsdc": "You need {amount} and {extra} more for the cost. Nothing was sent.",
  "raise.error.storage": "This browser keeps nothing for this site, so a hand can't be raised here. Nothing was sent.",
  "raise.error.reused": "This device already used this link key, so the raise was stopped. Nothing was sent.",
  "raise.error.cannotSend": "This account can't send from here. Nothing was sent.",
  "raise.error.reverted": "The raise didn't go through. The reward stayed with you.",
  "raise.error.lostSight": "We lost sight of your raise. Reload this page to look for it again: nothing is sent twice.",
  "raise.error.connectToLook": "Log in with the account that sent this raise, and this screen will look for it. Nothing is sent again.",
  "raise.error.otherAccount": "This raise was sent from another account. Log in with that one to look for it. Nothing is sent again.",
  "raise.error.copyLost": "This device can no longer open its locked copy of the link. After the hand's end, the reward can still be sent back to you.",
  "raise.error.otherTerms": "The contract recorded other terms than this screen sent. Don't share this hand. After its end, it can be sent back to you.",
  "raise.error.facts": "Can't read the contract's limits or the token right now. Nothing was sent.",

  // A raise whose fate is not known yet, or that never went
  "raise.error.unknown": "It isn't known yet whether your raise went out. Don't raise it again: this screen is checking and will show your hand once it finds it.",
  "raise.error.dropped": "Your last raise didn't go through: nothing left your account, and the reward is still yours. You can raise it again.",
  "raise.error.allowSent": "The permission step went out and its cost was paid, but the raise itself did not: no reward moved. The next try skips the permission step.",
  "raise.error.allowUnknown": "It isn't known whether the permission step went out. The raise itself was not sent and no reward moved. The next try checks the permission first.",
  "raise.error.allowDropped": "The permission step didn't go through and the raise was not sent: nothing left your account.",
  "raise.error.accountChanged": "The account changed from {was} to {now} in the middle of the raise, so it stopped. Nothing was sent.",
  "raise.error.accountChangedAllow": "The account changed from {was} to {now} after the permission step, so the raise stopped. The permission step went out from {was} and its cost was paid. No reward moved.",
  "raise.error.tooLarge": "A public hand's words must fit in {max} characters of its address. These take {bytes}. Shorten them, or choose Unlisted or Hidden, where the details travel inside the link. Nothing was sent.",
  "raise.size": "In the address before #: {bytes} of at most {max} characters.",
  "raise.swipe.amount": "Put {amount} aside and raise",
  "raise.pending.unknown": "Is your raise on its way?",
  "raise.pending.offline": "The screen keeps checking once the network answers.",
  "raise.my.checking": "Checking whether this raise went out…",
  "raise.my.dropped": "This raise didn't go through: nothing left your account.",
};

export default en;
