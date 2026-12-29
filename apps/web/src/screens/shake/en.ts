// The Shake screen's words in English. Keys are dotted ids; ru.ts has the
// same keys. The three choices of who is thanked for a pass are the kit's (ui/words.data.ts).
const en = {
  "shake.title": "Pass it on",
  // The sections strip (ui/SectionStrip.tsx): each names a section and what it is set to now.
  "shake.nav.label": "Sections of this screen",
  "shake.nav.hand": "The hand",
  "shake.hand.label": "The hand you are passing on",
  // The first section, which goes on from "Someone I know" on the Hand: "them" is whoever came to mind.
  "shake.send.nav": "Send",
  "shake.send.title": "Send them your link",
  "shake.send.who": "Anyone who could help or might know who can. A group chat works too.",
  "shake.margin.title": "How much do you keep?",
  "shake.margin.custom": "Other",
  "shake.slider": "Your share",
  // The share's name in the strip, in the heading's own verb: "keep", never a second word for it.
  "shake.margin.nav": "You keep",
  // Asked of this pass: the passer names who the raiser's thanks reaches here, not who helps.
  "shake.payee.ask": "Who is thanked for this pass?",
  "shake.margin": "{pct} — about {amount} if this route is thanked",
  "shake.marginNone": "0% — you keep nothing, it all travels on",
  "shake.marginMax": "At most {pct}: the rest is what the raiser promised the helper.",
  "shake.name.nav": "Your name",
  "shake.name.title": "Pass it on under your name?",
  "shake.name.none": "Anonymously",
  "shake.name.shown": "Everyone this link reaches next will see it.",
  "shake.name.hidden": "They will see that someone passed it on.",
  "shake.name.window": "Your account confirms that this pass is yours.",
  // In the waiting card once the wallet has been slow to confirm the name: the way to go on without it.
  "shake.name.slow": "Your account has not answered yet.",
  "shake.name.goAnonymous": "Make it anonymously",
  "shake.error.refused": "You said no. No link was made.",
  "shake.error.unconfirmed": "Your account didn't confirm. Try again or pass it on anonymously.",
  "shake.make": "Make my link",
  "shake.working": "Making your link",
  "shake.made": "Your link is ready",
  "shake.readBack.margin": "If the raiser thanks someone further down this link, you get {pct}.",
  "shake.readBack.none": "This link keeps no share for you: everything travels on.",
  "shake.readBack.named": "You are named on this link's route. It keeps no share: everything travels on.",
  "shake.sendIt": "Send it to people who might know the right person or can help themselves.",
  "shake.copyNow": "Copy the link now: after a reload it won't be here.",
  "shake.noLink": "To pass it on, open the link you were sent.",
  "shake.toStart": "To the start",
  "shake.closed": "This hand is closed. There is nothing to pass on.",
  "shake.expired": "Time's up. There is nothing to pass on now.",
  "shake.waiting": "Waiting for the network's clock before anything is made.",
  "shake.answer": "This is an answer, not a link to pass on. Pass the answer back the way it came.",
  "shake.cannot": "This route can't go further. You can still help.",
  "shake.lens.terms": "Shake · payee {payee} · claimBps {claim} → nextClaimBps {next} · signed by the link key in this tab",
  "shake.lens.read": "Read back from the written link · {shakes} shakes · shape {shape}",
};

export default en;
