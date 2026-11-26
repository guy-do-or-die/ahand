// The waiting screen's words in English. Keys are dotted ids; ru.ts has the same keys.
// This is the one screen where "safe" may stand, and only in waiting.safe (the words guard allows it here).
// Keys with a `lens` segment are the specialist layer: Core's own names, in mono.
const en = {
  "waiting.title": "Money that waits",
  "waiting.title.nothing": "Everything went through",
  "waiting.title.mine": "{amount} waits for you",
  "waiting.title.mineMany": "Money waits for you",
  "waiting.title.someone": "{amount} waits for someone",
  "waiting.title.someoneMany": "Money waits for someone",
  "waiting.lead.guest": "Money that could not be delivered at once waits here. Connect your account to see yours.",
  "waiting.lead.guest.logIn": "Money that could not be delivered at once waits here. Log in to see yours.",
  "waiting.lead.nothing": "If a payment cannot be delivered at once, it waits here.",
  "waiting.lead.mine": "This money could not reach you at once.",
  "waiting.lead.someone": "Anyone can deliver it: the money goes only to the one it is owed to.",
  "waiting.done.calm": "{amount} sent.",

  // Whose money
  "waiting.look.label": "Whose money? Paste any address to look",
  "waiting.look.go": "Look",
  "waiting.look.readOnly": "Looking only reads. Nothing is sent.",
  "waiting.look.bad": "That isn't a whole address yet: 0x and forty characters.",
  "waiting.look.mine": "Show my own",
  "waiting.for": "For this address",

  // What waits
  "waiting.heading": "Waiting for this address",
  "waiting.reading": "Reading the contract…",
  "waiting.offline": "Can't reach the network right now. Nothing was sent, and the money is where it was.",

  // The two actions
  "waiting.takeOut": "Take it out",
  "waiting.takeOut.where": "Where the money lands",
  "waiting.takeOut.here": "To my account",
  "waiting.takeOut.elsewhere": "Somewhere else",
  "waiting.takeOut.toLabel": "Paste the address it should land at",
  "waiting.takeOut.only": "Only this address can send its money somewhere else.",
  "waiting.deliver": "Deliver",
  "waiting.working": "Sending the money",
  "waiting.deliver.note": "Whoever presses, it lands only at this address.",
  // Nobody connected: Deliver is still on the row, and its press opens "Connect a wallet"
  "waiting.deliver.visitor": "Anyone can deliver it. You'll be asked to Connect a wallet first. Whoever presses, the money lands only at this address.",
  "waiting.deliver.visitorLogIn": "Anyone can deliver it. You'll be asked to Log in first. Whoever presses, the money lands only at this address.",
  "waiting.cost.checking": "Working out what it costs…",

  // When nobody here can pay the cost
  "waiting.safe": "This money is safe where it is. Anyone can press Deliver. It always lands at this address.",
  "waiting.friend": "Send this page to anyone who can press Deliver:",

  // When it doesn't go
  "waiting.stuck": "The token won't move this money to this address right now.",
  "waiting.kept": "The money stays waiting. Nothing was lost.",
  "waiting.stuck.said": "What the token said",
  "waiting.issuer": "Why would a token refuse? Its issuer can freeze an address, and then that money waits.",
  "waiting.failed": "It didn't go through.",

  // After it went
  "waiting.done": "Sent: {amount} reached the address below.",
  "waiting.done.to": "Landed at",

  // Do it without us
  "waiting.withoutUs": "Do it without us",
  "waiting.withoutUs.body": "The same action from a terminal, with no site. Anyone can run it. Only the address the money waits for can change where it lands.",
  "waiting.withoutUs.more": "Every way to do it without us",

  // Hands this device knows
  "waiting.events.heading": "From hands this device knows",
  "waiting.events.reading": "Reading what those hands left…",
  "waiting.events.noHands": "This device knows no hands yet. The amounts above are read from the public record itself.",
  "waiting.events.none": "No hand this device knows left money waiting for this address.",
  "waiting.events.hand": "Hand {hand}",
  "waiting.events.waited": "{amount} started waiting here",
  "waiting.events.took": "{amount} taken out",

  // The lens: Core's own names
  "waiting.lens.perToken": "Waiting money is counted per token and address, not per hand: pending(token, payee).",
  "waiting.lens.view": "pending({token}, {payee}) = {amount} · block {block}",
  "waiting.lens.bounded": "Pending logs are read only in each hand's closing block, by its handId. Withdrawn carries no handId, so it is shown for what was taken out here.",
  "waiting.lens.pending": "Pending · block {block} · log {index} · tx {tx}",
  "waiting.lens.withdrawn": "Withdrawn · block {block} · log {index} · tx {tx}",
  "waiting.lens.calldata": "calldata",
};

export default en;
