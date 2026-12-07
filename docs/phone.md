# A phone screen

A proposal (2026-12-08), not yet a rule of [the app](app.md). The owner kept two of its rules on 2026-12-08, the Hand pinned over its conversation and Back inside a Farcaster client, kept the strip and the gesture's word on the screens, and kept the lens for proof alone. It says what a screen of `apps/web` holds when the lens is off, and why, so that a person who arrives on a phone by a link sees what is happening and the one thing to do. On a wide screen the same rules hold: one component at any width.

Most people meet aHand on a phone: a link in a chat, or the Farcaster client's frame of about 420 px. The round's screens were drawn so that everything true stands on the screen at once. On a desktop that reads as a calm page. At 390 px it is two to three screens of text in which the action is one of twenty things. The atlas pictures of 2026-12-08 show it ([audit](#what-the-audit-found)).

## The screen, top to bottom

1. **The heading says what is happening now**, in the reader's words: "Your hand is up", "How can you help?", "Someone raised a hand:". The gesture's own name stands behind it as a quiet word, to teach it.
2. **The subject**: the one thing the screen is about. The Hand card, the answer as a message, the split of the reward, the form.
3. **At most one line under it**, and one short line under a control.
4. **Status in one line**: where the action has got to (the transaction's line), or what it still waits for, said over the action.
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
| Back is always there | A browser's Back walks the app's history, and every screen's steps are entries of it ([What a screen made belongs to its history entry](app.md#getting-around)). A Farcaster client's frame has no browser's Back: the app asks the client for its own button (`sdk.back`) while there is a step to go back to, and it takes the tab one entry back. |
| One component for one function | The owner's rule: an existing component is extended, never given a sibling. Every role below names the one component that carries it, and [the duplicates](#duplicates-to-merge) are listed to be merged. |

## Type and space

Every value is a token of `design/tokens.css`. A phone screen uses five steps of type out of the twenty-five the file has.

| Role | Token | Size | Why this one |
|---|---|---|---|
| The screen's heading | `--fs-title-m-sm` | 28 px, weight 800, line 1.06 | the largest that keeps a two-line heading and the subject's first line on the first screen at 360 px |
| A section's heading, the card's title | `--fs-card-title` | 19 px, weight 800 | one step under the heading, as the sections already use (`design/sections.css`) |
| Body, every control | `--fs-body-lg` | 16 px | a field under 16 px makes Safari on an iPhone zoom the page when it is touched |
| The one line, status | `--fs-body-sm` | 14 px at `--ink-quiet` | 60% ink is the lightest step that passes WCAG AA at this size on paper and on card (measured in tokens.css) |
| Exact values (addresses, Core's names) | `--fs-mono-md` | 12 px mono | only under the lens |

Space is the 4 px grid the tokens are written on: 12 px inside a group (`.ah-stack`), 24 px between groups (`--gap-section`), 24 px at the screen's sides (`--pad-screen`), 72 px between the sections of a form (`design/sections.css`). *Taste*: the exact steps. The reason is only that one rhythm reads as one screen.

## Which component carries each role

| Role | Component |
|---|---|
| Heading | the screen's `h1` (written by hand on each screen today, see [open](#open)) |
| Subject | `ui/HandCard.tsx` (the route), `ui/ReceiptTable.tsx` (the split), the compose surface of `screens/raise/parts.tsx` |
| A conversation | `ui/Chat.tsx` and its field `ChatBox`, the same on the asker's page, the helper's page, /thank and Handy's chat (`shell/HandyChat.tsx`) |
| One line | a paragraph in `.ah-label` |
| Status | `ui/TxRail.tsx`, `ui/StepList.tsx` while working (a step done is `ui/Tick.tsx`, the tick a message's mark draws), `ui/ErrorBand.tsx` for what went wrong, `.ah-note` for "check this" |
| The action | `ui/SwipeButton.tsx` for a gesture, `ui/ActButton.tsx` or the copy row's ink button otherwise, inside `Go` on a screen in sections |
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

Inside a Farcaster client the stop-gap of the NS show (a style rule that hid `.ah-miniapp-quiet` items, the strip, the word and the card's rows under `html[data-miniapp]`) is replaced by these rules, which hold in every browser. Only Handy stays off the page there.

## Duplicates to merge

Places where one function has two components today. None is merged on this branch.

| Function | Today | Merge into |
|---|---|---|
| A screen's heading | an `h1` written by hand with its classes on a dozen screens, `Title` in `screens/my/parts.tsx` and `screens/give/index.tsx`, `Heading` in `screens/waiting/index.tsx` | one `Title` in `ui/`, one size |
| A section of a screen | `Section` in `ui/Sectioned.tsx`, and separate ones in `screens/my/parts.tsx`, `screens/care/index.tsx` and `shell/PersonSheet.tsx` | `ui/Sectioned.tsx`'s `Section`, with a plain form for a screen that is not a form |
| A disclosure | `ui/Disclose.tsx` (the lens's evidence) and `Opens` in `screens/raise/parts.tsx` (controls folded away), both drawn with `.ah-disclose` | `Disclose`, with a calm form for controls |
| The one ink action | `ui/ActButton.tsx`, and a bare button with `.ah-act` in `ui/CopyRow.tsx` and `screens/without-us` | `ActButton` |
| A conversation's frame | `Thread` in `screens/my/Answer.tsx` (the asker's side) and `AnswerThread` in `screens/give/Thread.tsx` (the helper's): each builds the lines and the field round `ui/Chat.tsx` | one conversation in `ui/`, fed by either side's messages |
| A tick | `ui/Tick.tsx` for a message's mark and a step that is done, and a text "✓" on /check, the passport, `ui/RouteProofs.tsx`, `ui/ShakeBack.tsx` and `ui/GiveBack.tsx` | `Tick` |
| A line in the human voice | `Line` in `screens/my/parts.tsx`, a paragraph with `.ah-label` everywhere else | the paragraph, or `Line` lifted into `ui/` and used everywhere |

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

1. **The shade of a form's sections reads as switched off on a phone.** On /give and /shake "Who gets the thanks?" and its chips stand at 30% ink until scrolled to, and look disabled to someone who does not know the screen. The rule "a piece at a time" needs one section in front, not the rest grey. A lighter shade or none is the owner's choice.
2. **Headings change size at 768 px** (`md:` classes on a dozen hand-written `h1`s, 28, 32 and 40 px). That is a per-width variant. One heading component (`Title` of `screens/my/parts.tsx`, lifted into `ui/`) at one size would hold the rule.
3. **The device's font.** The owner's rule says the device's font. The tokens load Schibsted Grotesk and Onest. Either the rule or the tokens change.
4. **The browser smokes** (`tests/e2e`) that read the calm view of these screens (the rows under a link now behind "Other ways", the card's rows) are not run on this branch yet. They turn the lens on where they read what is now the lens's, once the owner keeps these rules.
5. **[The app](app.md) still describes the screens as they were** (the rows under a ready link, the card's rows, the stop-gap inside a Farcaster client). Its paragraphs change with the owner's verdict, and this page then folds into it.
