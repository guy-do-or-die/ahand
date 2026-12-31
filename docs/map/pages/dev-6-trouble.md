---
id: trouble
entry: dev
title: Where do I look when…?
after: down
---

What a person says, what usually stands behind it, and what to open first. Whether the site and the services
behind it answer: `bun run watch services`.

| They say | What it usually is | Open |
|---|---|---|
| My answer is refused | Core's own check says no; “Show details” on the page names the rule | [`give/answer.ts`](../../../apps/web/src/screens/give/answer.ts), [the errors in plain words](../../core.md#errors-in-plain-words) |
| My answer is not delivered | fewer than two relays took it. The page tries again while it is open, and gives a link to send back | [`give/deliver.ts`](../../../apps/web/src/screens/give/deliver.ts), [`outbox.ts`](../../../packages/deliver/src/outbox.ts), [the relays are down](../../runbook.md#the-relays-are-down) |
| I see no answers | My hands is locked until the account confirms once; then Core judges each one that came | [`my/session.ts`](../../../apps/web/src/screens/my/session.ts), [`my/inbox.ts`](../../../apps/web/src/screens/my/inbox.ts), [`my/answers.ts`](../../../apps/web/src/screens/my/answers.ts) |
| Only the first line came | the rest leaves after the raiser's reply, while the helper has aHand open | [`give/release.ts`](../../../apps/web/src/screens/give/release.ts) |
| Nothing rang | it was not asked for on that device, or the relays lost the wish | [`notify.ts`](../../../apps/web/src/notify.ts), [the server](../../../apps/notify/src/notify.ts), [its limits](../../notify.md#limits) |
| The short link does not open | the relays lost its record; the long link still opens | [`short.ts`](../../../apps/web/src/short.ts), [`short-keep.ts`](../../../apps/web/src/short-keep.ts) |
| I lost the link | the account can make it again, on the device that raised the hand | [a lost link](../../runbook.md#a-lost-link) |
| The link shows no title in a chat | the view server did not answer, or the hand is hidden and never shows one | [`preview.ts`](../../../apps/view/src/preview.ts), [what it answers](../../view.md#what-it-answers) |
| My share did not come | when a payment fails, it waits in Core: `/waiting` | [`waiting`](../../../apps/web/src/screens/waiting), [limits](../../limits.md) |
| A free hand asks for money | one a day, and all of them share a daily cap | [`free.ts`](../../../apps/web/src/wallet/free.ts), [its bounds](../../sponsor.md#its-bounds) |
| My public hand is not in the list | its node does not answer, or the link or the words do not match Core | [`check.ts`](../../../infra/bitsocial-node/check.ts), [the node's commands](../../../infra/bitsocial-node/README.md#keeping-it) |
| The page crashed | with a store for the counters, `bun run count details` prints what people sent | [the details of a crash](../../count.md#the-details-of-a-crash) |
| The site is not the latest | its `/build.json` names the commit it was built from | [a bad build](../../runbook.md#a-bad-build-was-served), [two sites](../../public-test-deployment.md#two-sites-from-one-commit) |
