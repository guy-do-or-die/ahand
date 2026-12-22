// The thank screen's words in English. Keys are dotted ids; ru.ts has the same keys.
// Keys with a `lens` segment are the specialist layer: Core's own names in mono are allowed there.
const en = {
  "thank.nav.label": "Sections of this screen",
  "thank.nav.link": "Link",
  "thank.nav.answer": "Answer",
  "thank.nav.split": "Who gets what",
  "thank.nav.hand": "The hand",
  "thank.hand.label": "The hand you are thanking for",
  "thank.tip.hand.label": "The hand you are tipping for",
  "thank.tip.nav.amount": "Tip",
  "thank.title": "Thank",
  "thank.lead": "A helper sent you a link? Paste it here.",
  "thank.answer": "The answer",
  "thank.answer.them": "The helper",
  "thank.input.label": "What came back to you",
  "thank.input.placeholder": "https://…/#…",
  "thank.input.hint": "An address that ends in #… — from a message, or from My hands.",
  "thank.open": "Check it",
  "thank.again": "Check another",
  "thank.checking": "Checking this answer with the contract…",

  // Errors before anything is sent
  "thank.error.notGive": "This is a hand's own link, not an answer to it. Open it from the start page.",
  "thank.error.noForwarder":
    "The helper's account isn't set up on this network yet, and this site has no way to set it up without acting in your name. Ask the helper to answer again from an address they already use.",
  "thank.error.checkFailed": "The contract couldn't check this. Nothing was sent.",
  "thank.error.closed": "This hand is already closed.",
  "thank.error.thankedOther": "This hand was already thanked for another answer.",

  // Step 2 passed
  "thank.checked.how": "Everyone who passed it on is counted, and the helper confirmed it.",
  "thank.checked": "The answer is checked.",
  "thank.lens.checked": "checkGive · eth_call · block {block} · ok",
  "thank.lens.checkedSetup": "checkGive through the forwarder, setup counted in · block {block} · ok",
  "thank.lens.giveHash": "giveHash {hash}",
  "thank.lens.firstSeen": "First seen on this device {time}",

  // Re-signed
  "thank.resigned":
    "This answer came by a shorter route than one you already saw. It drops: {holders}. Thanking it pays them nothing.",
  "thank.resigned.tick": "I know they're left out",
  "thank.resigned.margin": "kept {share}",
  "thank.resigned.noMargin": "kept nothing",
  "thank.resigned.anyway": "Thank this route anyway",
  "thank.resigned.overridden": "You chose to thank this route anyway.",
  "thank.branch": "Another answer came for this hand by a different route. Both routes are fair. You choose which one to thank.",

  // Payees
  "thank.payee.core": "That address is the contract itself. Money sent there waits forever.",
  "thank.payee.tip": "That address is one of aHand's contracts. Money sent there stays there for good.",
  "thank.payee.signals": "That address is one of aHand's contracts. Money sent there stays there for good.",
  "thank.payee.raiser": "One share on this route lands at your own address.",
  "thank.key.raiser": "Pass {n} on this route handed the link to a key at your own address.",
  "thank.payee.token": "One share on this route lands at the token's own address, which usually keeps what it gets.",

  // Fit
  "thank.tooLong": "This route is too long to thank in one go.",
  // The worst case is the thanks' own gas limit (Flow.tsx, wallet/send.ts), not the wallet's
  // estimate. The line says only the gas used is paid for, so the number is not read as the cost.
  "thank.lens.fitLabel": "The worst case",
  "thank.lens.fit":
    "Worst case {gas} gas · {bytes} bytes of calldata · limit 16 777 216 gas. The thanks is sent with the worst case as its limit, so every payout gets all the gas it may use. Only the gas used is paid for.",

  // An account not set up yet
  "thank.setup": "The helper's account isn't set up on this network yet. Saying thanks sets it up first.",
  "thank.twoSteps":
    "Two steps: the first sets up the helper's account, the second says thanks. If you stop after the first, only its cost is spent.",
  "thank.lens.factory": "Factory {factory}",
  "thank.lens.setupRuns": "Setup runs through {forwarder} · not in your name",

  // Who gets what
  "thank.predicted.title": "Who gets what",
  "thank.predicted.note": "Worked out here from who passed it on and the reward held now.",
  "thank.predicted.shaken": "Passed it on",
  "thank.predicted.giver": "Helped",
  "thank.predicted.total": "The whole reward",
  "thank.predicted.waitsIfBlocked":
    "If a payment can't get through, it is held until whoever it belongs to takes it, or anyone delivers it to them.",
  "thank.noReward": "This hand has no reward, so saying thanks moves no money. It closes the hand and records who helped.",
  "thank.lens.shakeFormula": "{reward} × {bps} ÷ 10 000 = {amount}",
  "thank.lens.giveFormula": "{reward} − {paid} = {amount} · claim {bps} bps",

  // The action
  "thank.swipe": "Pay out the reward",
  "thank.swipe.amount": "Pay out {amount}",
  "thank.swipe.noReward": "Close it with thanks",
  "thank.connect": "To say thanks, log in with the account that raised this hand.",
  "thank.costChecking": "Working out what it costs…",
  "thank.step": "Step {step} of {of}",
  "thank.step.setup": "Setting up the helper's account",
  "thank.step.thanks": "Saying thanks",
  "thank.why.setup": "Creates the helper's account, so the thanks can reach it. Nothing is taken.",
  "thank.why.thanks": "Core pays out this hand's reward as it was set. Nothing more is taken.",
  "thank.working": "Thanking the helper",

  // After
  // Never "who got what": Paid is what left the contract, and a token that takes its own cut
  // delivers less. A payout is the word for a Paid and for a Pending alike.
  "thank.left": "{amount} left the contract for {payee}",
  "thank.done": "Thanked. Here is every payout.",
  "thank.waiting": "{amount} is held until the one it belongs to takes it.",
  "thank.waiting.why": "Their payout couldn't move, so it waits in the contract. They can take it out, or anyone can deliver it to them.",
  "thank.noMoney": "No money moved: this hand had no reward.",
  "thank.lens.events": "What the chain recorded",
  "thank.lens.event": "{event} · block {block} · log {index}",

  // What it cost, from the receipt (the contract takes nothing; this went to the network)
  "thank.spent": "Saying thanks cost about ${usd}",
  "thank.spent.steps": "Both steps together cost about ${usd}",
  "thank.spent.reading": "Reading what it cost from the network…",
  "thank.spent.unread": "Couldn't read what it cost from the network just now.",
  "thank.spent.asOf": "at the prices of {date}",
  "thank.lens.tx": "The transaction",
  "thank.lens.tx.hash": "tx {hash}",
  "thank.lens.tx.from": "from {from}",
  "thank.lens.tx.block": "block {block} · {time}",
  "thank.lens.tx.blockOnly": "block {block}",
  "thank.lens.tx.gas": "gas used {gas} · effective price {gwei} gwei",
  "thank.lens.tx.l1": "L1 data fee {eth} ETH",
  "thank.lens.tx.fee": "fee {eth} ETH · ${usd} at ETH ${ethUsd} · prices of {date}",
  "thank.lens.tx.local": "Local test network: test ETH, at this chain's own price",
  "thank.proof": "See the proof",
  "thank.withoutUs": "Do it without us",
  "thank.withoutUs.lead": "The same call, for a terminal with Foundry's cast. Add how you confirm it: --ledger, --account or --private-key.",
  "thank.withoutUs.page": "All the ways to do it without this site",
  "thank.notConfirmed": "The network took it, but its record doesn't show every payment this route promised. Look at the proof before you trust it.",

  // Failures after asking
  "thank.reverted": "The network refused it.",
  "thank.reverted.kept": "The reward is still in the contract. Only the cost of trying was spent.",
  "thank.setupDone": "First step done: the helper's account is set up. Hold the button again to pay out.",
  "thank.firstStepOnly": "The helper's account is set up. The thanks didn't go. Only the first step's cost was spent.",
  "thank.onWay": "A thanks sent from this device is on its way: hand {id}. Nothing is sent again.",
  "thank.onWay.done": "That thanks went through: hand {id}.",
  "thank.onWay.open": "See what was sent to whom",

  // Money to a fund after the thank (Signals' donation, Donate.tsx)
  "thank.fund.row": "Send money to {fund}",
  "thank.fund.row.any": "Send money to a fund",
  "thank.fund.thanked": "The raiser thanked you for this answer.",
  "thank.fund.once": "1 % of the reward, once. It doesn't come back.",
  "thank.fund.marks.both": "{you} for you, {helper} for the helper.",
  "thank.fund.marks.you": "{you} for you.",
  "thank.fund.marks.helper": "{helper} for the helper.",
  "thank.fund.lens.half": "Half of it, {half}, is counted for you, and half for the helper.",
  "thank.fund.lens.halfOwn": "Half of it, {half}, is counted for you, and half for nobody.",
  "thank.fund.lens.next": "The next 👍 comes at {next}.",
  "thank.fund.lens.next.more": "That makes {sum} for you, and the next 👍 comes at {next}.",
  "thank.fund.lens.key": "The helper's Signals go to the key they answered with.",
  "thank.fund.none": "You have {have}, and it takes {amount}: 1 % of the reward.",
  "thank.fund.who": "Log in with the account you used for this hand.",
  "thank.fund.send": "Send {amount}",
  "thank.fund.send.empty": "Send money",
  "thank.fund.step.mint": "Recording the thank",
  "thank.fund.step.donate": "{amount} to {fund}",
  "thank.fund.why.mint": "This confirmation records that this hand was thanked. No money moves.",
  "thank.fund.why.donate": "This confirmation sends the money to {fund}.",
  "thank.fund.why.batch": "This confirmation records that this hand was thanked and sends the money to {fund}.",
  "thank.fund.working": "Sending the money",
  "thank.fund.done": "Sent {amount} to {fund}.",
  "thank.fund.refused": "The contract refused it. Nothing was sent.",
  "thank.fund.unconfirmed": "The network took it, but its record doesn't show the money sent. Open this page again in a minute.",
  // The Signals alone, where no money can be sent (the same row, Donate.tsx)
  "thank.signals.row": "Record {marks}",
  "thank.signals.both": "🙏 and 🙌",
  "thank.signals.still": "No money moves.",
  "thank.signals.send": "Record",
  "thank.signals.working": "Recording",
  "thank.signals.done": "Recorded: {marks}.",

  // A tip (/tip): the same screen, the tipper's own money (AHandTip)
  "thank.tip.lead": "Your own money, on top of the hand's reward. Paste the answer's link.",
  "thank.tip.amount": "How much",
  "thank.tip.balance": "You have {amount}",
  "thank.tip.public": "This answer's route will be seen on the network.",
  "thank.tip.short": "You don't have that much.",
  "thank.tip.swipe": "Send a {amount} tip",
  "thank.tip.swipeEmpty": "Send a tip",
  "thank.tip.step.approve": "Letting the tip go",
  "thank.tip.step.tip": "Sending the tip",
  "thank.tip.why.approve": "This confirmation lets the tip contract move exactly {amount}.",
  "thank.tip.why.tip": "This confirmation sends the tip as shown above.",
  "thank.tip.working": "Sending the tip",
  "thank.tip.done": "Tip sent: {amount}.",
  "thank.tip.notConfirmed": "The network took it, but its record doesn't show the payments shown above. Look at the proof before you trust it.",
  "thank.tip.note": "Worked out here from the shares on the route and the amount you chose.",
  "thank.tip.total": "The whole tip",
  "thank.tip.stays": "Stays with you",
  "thank.tip.blocked": "If the token refuses any of them, the whole tip is refused and nothing leaves you.",
  "thank.tip.payee.token": "One share on this route lands at the token's own address, so this answer can't be tipped.",
};

export default en;
