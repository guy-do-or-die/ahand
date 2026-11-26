// The pass screen's words in English. Keys are dotted ids; ru.ts has the
// same keys. "Where should your share land?" and its three choices are the kit's (ui/words.data.ts).
const en = {
  "pass.title": "Pass it on",
  // The sections strip (ui/SectionStrip.tsx): each names a section and what it is set to now.
  "pass.nav.label": "Sections of this screen",
  "pass.nav.none": "none",
  "pass.nav.hand": "The hand",
  "pass.hand.label": "The hand you are passing on",
  "pass.share.title": "How much do you keep?",
  "pass.slider": "Your share",
  "pass.share": "{pct} — about {amount} if this route is thanked",
  "pass.shareNone": "0% — you keep nothing, it all travels on",
  "pass.shareMax": "At most {pct}: the rest is what the asker promised the helper.",
  "pass.noReward": "This hand carries no reward, so there is no share to keep.",
  "pass.make": "Make my link",
  "pass.making": "Making your link here, in this tab…",
  "pass.working": "Making your link",
  "pass.made": "Your link is ready",
  "pass.readBack.share": "This link pays {payee} {pct} if its route is thanked.",
  "pass.readBack.calm": "You get {pct} if the asker thanks someone further down this link.",
  "pass.readBack.none": "This link keeps no share for you: everything travels on.",
  "pass.readBack.named": "This link names {payee} on its route and keeps no share: everything travels on.",
  "pass.readBack.named.calm": "You are named on this link's route. It keeps no share: everything travels on.",
  "pass.sendIt": "Send it to people who might know the right person or can help themselves.",
  "pass.oldLink": "Whoever sent you the link can pass it to others too. That's normal.",
  "pass.toHand": "See what they will see",
  "pass.noLink": "To pass it on, open the link you were sent.",
  "pass.toStart": "To the start",
  "pass.closed": "This hand is closed. There is nothing to pass on.",
  "pass.timeUp": "Time's up. There is nothing to pass on now.",
  "pass.waiting": "Waiting for the network's clock before anything is made.",
  "pass.answer": "This is an answer, not a link to pass on. Pass the answer back the way it came.",
  "pass.cannot": "This route can't go further. You can still help.",
  "pass.lens.terms": "Shake · payee {payee} · claimBps {claim} → nextClaimBps {next} · signed by the link key in this tab",
  "pass.lens.read": "Read back from the written link · {shakes} shakes · shape {shape}",
};

export default en;
