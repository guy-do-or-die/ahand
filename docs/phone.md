# A phone screen

The rules of a phone screen, as [the app](app.md) follows them. Written as a proposal on 2026-12-08. That day the owner kept two of its rules, the Hand pinned over its conversation and Back inside a Farcaster client, kept the strip and the gesture's word on the screens, and kept the lens for proof alone. It says what a screen of `apps/web` holds when the lens is off, and why, so that a person who arrives on a phone by a link sees what is happening and the one thing to do. On a wide screen the same rules hold: one component at any width.

Most people meet aHand on a phone: a link in a chat, or the Farcaster client's frame of about 420 px. The round's screens were drawn so that everything true stands on the screen at once. On a desktop that reads as a calm page. At 390 px it is two to three screens of text in which the action is one of twenty things. The atlas pictures of 2026-12-08 show it ([audit](#what-the-audit-found)).

## The screen, top to bottom

1. **The heading says what is happening now**, in the reader's words: "Your hand is up", "How can you help?", "Someone raised a hand:". The gesture's own name stands behind it as a quiet word, to teach it.
2. **The subject**: the one thing the screen is about. The Hand card, the answer as a message, the split of the reward, the form.
3. **At most one line under it**, and one short line under a control.
4. **Status in one line**: where the action has got to (the transaction's line), or what it still waits for, said over the action. Why it did not go is said there too.
5. **The action at the foot**, within the thumb's reach: one gesture button, or one ink button where the action is no gesture. The Hand's own screen has two, because that screen is the choice between them.
6. **What is wanted now and then stands where and when it is needed**: the other ways on as one row under the action that opens them, a line at the moment it matters. The lens ("Show details") is proof alone: the chain's machinery, its names and exact values.

## The rules and their reasons

Each rule names its reason from aHand. Where the reason is only taste, it says so.

| Rule | Reason |
|---|---|
| One action per screen, at the foot | A round is a chain of single moves: raise, hand the link on, pass it on or help, thank. Most people arrive by a link at one screen and do one thing ([Getting around](app.md#getting-around)). On a phone the foot is where the thumb is, and `Go` (ui/Sectioned.tsx) already keeps the action there while the page scrolls. |
| The heading says what is happening now | Someone who arrives in the middle of a story reads the top first. A heading that names the state ("Your hand is up") orients them, a gesture's name does not. |
| One line under a control | The owner's rule for copy. A second sentence under a control is read as a second thing to do. |
| Status in one line | A person needs to know whether it worked, not each step. The four steps of a transaction already collapse to one line in the calm view (`ui/TxRail.tsx`). |
| The lens is proof alone | Under "Show details" stands what the chain says and how it is checked: addresses, records, Core's names, exact values. Those who look there are those who check, so something a person may want that is no proof never hides there (the owner, 2026-12-08: "it may be useful to an ordinary user"). `ui/Proof.tsx` keeps that contract. A first try of this page put what only explains under the lens too: it read clean and hid what people need. |
| A thing is said where and when it is needed | A line about what happens if nobody is thanked stands where that is decided (the share on /shake, who decides on /give, the reward back at the date on /raise) and where it happens (a Hand whose time is up), not on every card. The other ways to hand a link on (the code, the long link, a reminder, printing) are one quiet row, "Other ways", under the link's action, which opens them as a list in a sheet. A tip is a quiet line under Thank. |
| What a person needs to act safely is never the lens's | Proof's own contract, kept: a warning, an error, the test network's band, a cost before it is paid, a refusal and its reason, that the raiser's words are not checked, that an address is public in every mode. |
| A line that is not true here is not said here | Inside a Farcaster client the cast keeps the link and a reload takes it from there (`link-intake.ts`), so "keep the message with the link" is not said there. This is the content, not a style for the client. |
| The strip and the gesture's word stay | A form keeps its navigation: the strip names its sections and moves to one, in the calm view as before. The gesture's word stays behind the top of the screen where the gesture is made: the product teaches its own terms, raise, shake, give and thank, and the screens are where people meet them (the owner, 2026-12-08, after the pictures with and without it). On a phone the word lies under the strip's items. Taking it off a screen stays a one-line change. |
| One component at any width | The owner's rule. A screen that is calm on a phone is calm on a desktop. No rule here depends on the window's width. |
| Tone and space, hairlines, no frames | Already the rule ([Surfaces](app.md#getting-around), `design/talk.css`). Nothing here adds a frame. |
| A conversation lies on the page | A conversation is drawn by one component, `ui/Chat.tsx`, on both sides of a Hand and with Handy. Handy's lies on the page, and so do the asker's and the helper's: no card under it and no padding round it. A card under a conversation put a surface under a surface, and on a phone its padding took the width the messages need. "Thank" stands under the conversation. |
| The Hand stays a press away from its conversation | Reading a long conversation, the reader wants the messages, not the card over them, and still needs to know which Hand it is about. Once more than half of the card has gone up out of the window, one line stands pinned over the window's top with the Hand's title, as a messenger pins a message over a chat, and a press brings the card back. It is the strip of a form (`ui/SectionStrip.tsx`, `pinned`) with one item, not a new bar. A short conversation never pins it. |
| Back is always there | A browser's Back walks the app's history, and every screen's steps are entries of it ([What a screen made belongs to its history entry](app.md#getting-around)). A Farcaster client's frame has no browser's Back. Asking the client for its own button (`sdk.back`) is switched off: on 2026-12-09 Farcaster's Android app reloaded the mini app the first time the button was shown. |
| One component for one function | The owner's rule: an existing component is extended, never given a sibling. Every role below names the one component that carries it, and [the duplicates](#duplicates-merged) are merged. |

## Type and space

Every value is a token of `design/tokens.css`. A phone screen uses five steps of type out of the twenty-five the file has.

| Role | Token | Size | Why this one |
|---|---|---|---|
| The screen's heading | `--fs-title-m`, `--fs-title` from 768 px | 32 px, 40 px on a wide screen, weight 800, line 1.06 | one component, `ui/Title.tsx`, on every screen. It grows on a wide screen: the owner's choice, 2026-12-08 |
| A section's heading, the card's title | `--fs-card-title` | 19 px, weight 800 | one step under the heading, as the sections already use (`design/sections.css`) |
| Body, every control | `--fs-body-lg` | 16 px | a field under 16 px makes Safari on an iPhone zoom the page when it is touched |
| The one line, status | `--fs-body-sm` | 14 px at `--ink-quiet` | 60% ink is the lightest step that passes WCAG AA at this size on paper and on card (measured in tokens.css) |
| Exact values (addresses, Core's names) | `--fs-mono-md` | 12 px mono | only under the lens |

Space is the 4 px grid the tokens are written on: 12 px inside a group (`.ah-stack`), 24 px between groups (`--gap-section`), 24 px at the screen's sides (`--pad-screen`), 72 px between the sections of a form (`design/sections.css`). *Taste*: the exact steps. The reason is only that one rhythm reads as one screen.

## Which component carries each role

| Role | Component |
|---|---|
| Heading | `ui/Title.tsx` |
| Subject | `ui/HandCard.tsx` (the route), `ui/ReceiptTable.tsx` (the split), the compose surface of `screens/raise/parts.tsx` |
| A conversation | `ui/Chat.tsx` and its field `ChatBox`, the same on the asker's page, the helper's page, /thank and Handy's chat (`shell/HandyChat.tsx`) |
| One line | a paragraph in `.ah-label` |
| Status | `ui/TxRail.tsx`, `ui/StepList.tsx` while working (a step done is `ui/Tick.tsx`, the tick a message's mark draws), `ui/ErrorBand.tsx` for what went wrong, `.ah-note` for "check this" |
| The action | `ui/SwipeButton.tsx` for a gesture, `ui/ActButton.tsx` or the copy row's ink button otherwise, inside `Go`, which holds why it did not go (`said`) over it |
| Lesser ways on | `ui/Rows.tsx`, under the action |
| The lens | `ui/Proof.tsx`, `ui/Disclose.tsx`, `ui/Source.tsx`, `ui/Mark.tsx` |

## Applied on this branch: the round

| Screen | With the lens off now |
|---|---|
| Raise | the strip and the word as before. Under the date one line, that the reward can be sent back to the raiser if nobody is thanked: who may send it is said on a Hand whose time is up, that the date moves on /care when it nears. The line about the preview's UTC day is the lens's. The fine-tune of the split stays folded in one line. The preview keeps its switch between the chat and the page (the owner, 2026-12-08: it is for anyone, not a specialist). Of the three ways of seeing, the chosen one says what it does and the other two are their names. The line that the reward, the dates and the address are public stays: it is about safety. |
| Raised, the link to share | the heading, the status line, the Hand as a chat shows it, one line, Copy link (Share first in a Farcaster client), when to open a short link, and one row, "Other ways", which opens the QR code, the long link and a reminder in a sheet. The link as text is the lens's, and comes back when copying fails. |
| A Hand opened | the card without its rows of what happens if, the two gestures. "Keep the message with the link" stays in a browser and is not said in a Farcaster client. |
| Pass it on, answer | as they were: the strip, the word, the sections, their shade and the pinned action. |
| My hand with an answer | the card without its rows of terms, then the answer: its conversation on the page itself, with no card under it, and Thank under it. Two answers are parted by a hairline. "Waiting for answers while this page is open" is said while there is no answer. The tip stays a quiet line under Thank. The rows under the page (show the link again, add to the reward, keep it open) stay: the last one says how many days are left, which is a warning. The line that a helper may object if you reply and thank someone else stays: it is about what follows from a reply. |
| The helper's page after the answer | the card without its rows of what happens if, then the conversation. It already lay on the page with no card under it, as Handy's does: the asker's side now matches it. |
| Thank | the word over the heading as before, and after the thanks what it cost, as before. |

Beyond the round:

| Screen | With the lens off now |
|---|---|
| The passport | its ways on (check again, download, print the receipt, open the Hand) are a list of quiet rows under the checks, not four equal buttons |
| /care | the way back to the Hand is a plain link under the reminder, not a second button beside its button |
| /print, /check | the screen's one action is the ink button (`ui/ActButton.tsx`), as on every other screen |
| /waiting, /without-us, My hands with nobody in | already one screen with one action |
| The landing | its one action and one quiet question already, its gesture cards teach the four names |
| /core | not moved: the contract's page for those who check, five screens of facts at 390 px with two framed blocks, as [the app](app.md) leaves the specialist screens for later |

Inside a Farcaster client the stop-gap of the NS show (a style rule that hid `.ah-miniapp-quiet` items, the strip, the word and the card's rows under `html[data-miniapp]`) is replaced by these rules, which hold in every browser. Handy stands over the page there as in any browser (the owner, 2026-12-08: the same rule for every phone, the person tucks it to the edge with one move). No style of the page depends on the client.

## Decide, then confirm

The owner, using the app on his phone: after "Thank" on his hand the next screen asked "Say thanks" again, under the same 🙏. And an action that cannot be undone was meant to need more than a tap. Proposed and kept on 2026-12-09, built: `ui/hold.ts`, `ui/ActButton.tsx` `hold`, tests in `apps/web/src/ui/hold.test.tsx`. The rule:

1. **A gesture's button is the decision, pressed once.** The button with the gesture's hand (✋ 🤝 🙌 🙏) stands where a person decides: "Raise a hand" on the landing, "Pass it on" and "I can help" on a Hand, "Thank" under an answer. A tap is enough: nothing has happened yet, the next screen is where it will.
2. **The next screen says what will happen, and its button is the confirmation, in other words and with no hand.** It names the consequence: "Send $20 to the helper", "Put $20 aside and raise", "Send my answer to the asker". It never repeats the decision's word and hand. Where a screen is both, the decision and its consequence (the raise form, /thank opened from a pasted link), its one button is the confirmation.
3. **What cannot be undone is confirmed by holding the button**, not by a tap: about 0.7 s, the button's fill growing from left to right as it is held, the action going when the fill reaches the end, nothing going when the finger lifts earlier ("Hold to send" stands in the button for a moment then).

| Cannot be undone, held | A tap is enough |
|---|---|
| raise (the reward is put aside), thank, tip, add to the reward, take out, send the reward back, an objection (👎), send an answer (a signed answer cannot be called back) | open a screen, pass it on (the link is made here and goes nowhere until shared), copy, share, keep it open longer (only the date moves), log in |

**Hold, not swipe.** A swipe along the button fights the page's own scroll, a phone's edge-swipe Back and a Farcaster client's sheet, and it needs the thumb to travel. A hold keeps the thumb where it is.

**For everyone.** The keyboard holds Space or Enter the same 0.7 s. VoiceOver and TalkBack have "double-tap and hold", which holds. Where a press comes with no hold at all (a switch, an assistive tool that only clicks), the first press turns the button to "Press again to confirm" for five seconds, said aloud (`aria-live`), and a second press confirms. With reduced motion the fill does not grow: it fills in three still steps, and the hold is as long.

**One component.** Every confirmation is `ui/ActButton.tsx`, with `hold` where it cannot be undone, and the hold itself is one hook, `ui/hold.ts`. `ui/SwipeButton.tsx`, the gesture's button with its hand, stands only where a person decides, and is a tap. With nobody logged in a confirmation's press opens the way in, so it is not held then.

**On the screens.** My hand's "Thank" (🙏, a tap) opens /thank, whose button is "Pay out $20" ("Close it with thanks" with no reward), held, with no hand. The landing's "Raise a hand" (✋, a tap) opens the form, whose button is "Put $20 aside and raise" ("Raise without a reward"), held. "I can help" (🙌) opens /give, whose "Send my answer" is held, with no hand. "Pass it on" (🤝) opens /shake, whose "Make my link" is a tap, with no hand. A tip ("Send a $3 tip"), an objection, adding to the reward, taking money out, delivering waiting money and sending the reward back are held. The glossary's word for thanking is now the decision's, "Thank".

## Duplicates merged

Places where one function had two components, and what each became on this branch.

| Function | Was | Now |
|---|---|---|
| A screen's heading | an `h1` written by hand with its classes on a score of screens, `Title` in `screens/my/parts.tsx` | `ui/Title.tsx` |
| A section of a screen | `Section` in `ui/Sectioned.tsx`, and separate ones in `screens/my/parts.tsx`, `screens/care/index.tsx` and `shell/PersonSheet.tsx`, each with its own heading | `ui/Sectioned.tsx`'s `Section`, with a hairline over it (`rule`), a line under its heading (`lead`) or an h3 inside a sheet, and one look for its heading |
| A disclosure | `ui/Disclose.tsx` (the lens's evidence) and `Opens` in `screens/raise/parts.tsx` (controls folded away) | `Disclose`, `controls` for what stands folded in the calm view |
| The one ink action | `ui/ActButton.tsx`, and a bare button or link with `.ah-act` in `ui/CopyRow.tsx` and `screens/without-us` | `ActButton`, a link with `href` |
| A tick | a message's own tick, a text "✓" in a step that is done, on /check, the passport, `ui/RouteProofs.tsx`, `ui/ShakeBack.tsx` and `ui/GiveBack.tsx`, and "✗"/"✕" beside them | `ui/Tick.tsx`, a cross with `fail` |
| A line in the human voice | `Line` in `screens/my/parts.tsx`, a paragraph with `.ah-label` everywhere else | the paragraph |

Kept apart, and why: the asker's conversation (`Thread` in `screens/my/Answer.tsx`) and the helper's (`AnswerThread` in `screens/give/Thread.tsx`) are drawn by the same `ui/Chat.tsx` and `ChatBox`. What differs is where each reads its messages (the asker's sealed inbox and outbox, the helper's chat key) and what follows a reply (a receipt for the helper, the held gist for the asker): data, not drawing. `Section`s of the local workbench (`gallery/`, `screens/dev-wallet/`) stay their own: no person sees them.

## What the audit found

The atlas at 390 px, Russian, light, the lens off (`tests/demo/atlas.ts`, measured by the page's own boxes). "Lines" counts the lines of paragraphs that explain, outside the card, the headings and the controls.

Before and after this branch, as "before → after", measured while the strip and the word were off: with them back, Raise, Pass it on and Answer count the strip's items again (four, three and three controls). On /give and /shake the length stays: the sections' room and their shade are [open](#open).

| Screen | Its one thing | Screens tall | Controls | Lines | What competed |
|---|---|---|---|---|---|
| Raise | Raise a hand | 2.8 → 2.5 | 22 → 14 | 12 → 8 | the strip of four and the word "raise" behind it, three ways of seeing with two or three lines each, three lines under the date, the fine-tune, the preview's switch, sections in shade that look switched off |
| Raised | Copy link | 1.4 → 1.1 | 6 → 3 | 5 → 4 | the link as text under the button, a line on when to open it, three rows, a line on where the answers come, two links |
| A Hand opened | Pass it on, I can help | 1.3 → 1.2 | 3 → 3 | 2 → 2 | the row of what happens if nobody is thanked |
| Pass it on | Make my link | 1.7 → 1.7 | 12 → 9 | 5 → 5 | the strip and the word "shake", the chips of who gets the thanks in shade, the Hand a second time at the end |
| Answer | Send the answer | 1.7 → 1.7 | 8 → 5 | 4 → 4 | the strip and the word "give", a three-line line under the words, who gets the thanks in shade |
| My hand with an answer | Thank | 1.8 → 1.5 | 8 → 7 | 8 → 7 | three rows of terms on the card push the answer and Thank under the first screen, a waiting line, the tip, three rows |
| Thank | Say thanks | 1.2 → 1.1 | 1 → 1 | 1 → 1 | the word "thank" and an empty band above the heading |

## Open

1. **The shade of a form's sections** reads as switched off to someone who does not know the screen. The owner keeps it as it is (2026-12-08).
2. **Headings** are one component now, `ui/Title.tsx`, 32 px and 40 px from 768 px. The owner chose to keep the growth on a wide screen (2026-12-08): the one place a width changes a size.
3. **The device's font.** The owner's rule says the device's font. The tokens load Schibsted Grotesk and Onest. The owner decides later.
4. **The browser specs** of these screens (all of `tests/e2e/smoke`, the guards hygiene and russian, `tests/e2e/drill.spec.ts`, and the Base Sepolia fork through `tests/e2e/fork/run.ts` with `FORK_BLOCK` before Core came) open the other ways through `tests/e2e/lib/ways.ts`, read what is now the lens's with the lens on, and pass. Four had failed before this branch and are fixed here, none of them in the app: the gallery took the earlier Core for the one its fields refuse, the Russian guard expected a sentence /give no longer says, and the fork spec opened Hands by paths with the site's chain and expected the preview's address on the request's origin and index.html without the site's own card.
