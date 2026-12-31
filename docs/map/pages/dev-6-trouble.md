---
id: trouble
entry: dev
title: Where do I look when…?
after: down
---

What a person says, what usually stands behind it, and what to open first. Whether the site and the services
behind it answer: `bun run watch services`. It does not ask the counters or the open list, whose node has a
`/health` of its own.

| They say | What it usually is | Open |
|---|---|---|
| My answer is refused | Core's own check says no, and the page says why in plain words | [`give/answer.ts`](../../../apps/web/src/screens/give/answer.ts), [Core's name for each](../../core.md#errors-in-plain-words) |
| My answer is not delivered | fewer than two relays took it. The page tries again while it is open; if none took it, it gives a link to send back | [`give/deliver.ts`](../../../apps/web/src/screens/give/deliver.ts), [`outbox.ts`](../../../packages/deliver/src/outbox.ts), [the relays are down](../../runbook.md#the-relays-are-down) |
| I see no answers | My hands is locked until the account confirms once; then Core judges each one that came | [`my/session.ts`](../../../apps/web/src/screens/my/session.ts), [`my/inbox.ts`](../../../apps/web/src/screens/my/inbox.ts), [`my/answers.ts`](../../../apps/web/src/screens/my/answers.ts) |
| Only the first line came | the rest leaves after the raiser's signed reply, while the helper has aHand open. Without a signature, as on the test site, the helper presses “Send the details” | [`give/release.ts`](../../../apps/web/src/screens/give/release.ts) |
| Nothing rang | it was not asked for on that device, which a tab on an iPhone cannot do; or an earlier one is still unread; or the relays lost the wish | [`notify.ts`](../../../apps/web/src/notify.ts), [the server](../../../apps/notify/src/notify.ts), [its limits](../../notify.md#limits) |
| The short link does not open | the relays lost its record; the long link still opens | [`short.ts`](../../../apps/web/src/short.ts), [`short-keep.ts`](../../../apps/web/src/short-keep.ts) |
| I lost the link | the raiser's account makes it again in My hands, on that device or one its copies reached | [a lost link](../../runbook.md#a-lost-link) |
| The link shows no title in a chat | the view server could not read Core or the short link in time, or the hand is hidden and never shows one | [`preview.ts`](../../../apps/view/src/preview.ts), [what it answers](../../view.md#what-it-answers) |
| My share did not come | only the way of the thanked answer is paid, and the hand's `/proof` shows it. A payment that failed waits in Core: `/waiting` | [`proof`](../../../apps/web/src/screens/proof), [`waiting`](../../../apps/web/src/screens/waiting), [limits](../../limits.md) |
| A free hand asks for money | only an account Privy keeps, or Farcaster's phone app, gets one a day and a thanks for it, within a daily cap for all | [`free.ts`](../../../apps/web/src/wallet/free.ts), [its bounds](../../sponsor.md#its-bounds) |
| My public hand is not in the list | the raiser's page offers it once, right after the raise: it was closed then, or the node was down or refused it | [`raise/share.tsx`](../../../apps/web/src/screens/raise/share.tsx), [`check.ts`](../../../infra/bitsocial-node/check.ts), [the node's commands](../../../infra/bitsocial-node/README.md#keeping-it) |
| The page crashed | with a store for the counters, `bun run count` lists crashes by build and screen, and `bun run count details` what people sent | [the details of a crash](../../count.md#the-details-of-a-crash) |
| The site is not the latest | its `/build.json` names the commit it was built from. A browser the server did not answer in six seconds shows the build it kept | [a bad build](../../runbook.md#a-bad-build-was-served), [what a browser keeps](../../app.md#the-site-keeps-itself-in-the-browser), [two sites](../../public-test-deployment.md#two-sites-from-one-commit) |
