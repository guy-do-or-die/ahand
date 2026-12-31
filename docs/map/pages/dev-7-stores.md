---
id: stores
entry: dev
title: Where is what kept?
after: dev-functions
---

aHand has no database of accounts or hands: the chain, the relays and the person's own browser hold them. What
stands beside those three is small, and a wallet of one's own moves money without it. The same for people:
[what is kept about me](people-3-kept.md).

| Where | What | How long | More |
|---|---|---|---|
| Core, Tip and Signals | rewards, dates, accounts, the hash of the words; tips; Signals | for good | [Core](../../core.md), [Signals](../../signals.md) |
| The browser, `ahand` in IndexedDB | the person's hands, answers, messages, sends on their way, keys that cannot be made again | until the person or the browser clears the site's data | [each of its stores](../../app.md#what-the-device-stores), [`db.ts`](../../../apps/web/src/store/db.ts) |
| The browser, the site itself | the newest two builds, to open while the server does not answer | until cleared, or a build without `keep` | [how it keeps itself](../../app.md#the-site-keeps-itself-in-the-browser) |
| Our own relay | sealed messages, and copies of a person's hands for their other devices; short links, and the words beside a 👎; watches, a person's wish to be told | 365 days; 180; up to 90 | [how long it keeps](../../../infra/own-relay/README.md#how-long-it-keeps) |
| The five other relays | the same, but one takes no watches | they promise nothing: a short link is given back to those that lost it | [`short-keep.ts`](../../../apps/web/src/short-keep.ts), [the relays](../../delivery.md#recommended-relays) |
| The open list's node | its key, the posts and their comments | until someone removes them | [keeping it](../../../infra/bitsocial-node/README.md#keeping-it) |
| The sponsor's Redis | what the day has cost and who had a free raise; which hands had their thanks paid, and how many an address may still thank for | the day's own until the next day ends; the rest 200 days | [what it keeps](../../sponsor.md#what-it-keeps) |
| The counters' Redis | the numbers of each day; the details of a crash | 400 days; 30 | [the store](../../count.md#the-store) |
| The watcher | what its last look learnt, in GitHub's cache; only a saving | until the cache is dropped | [`memory.ts`](../../../infra/watch/memory.ts) |
| Privy | logins, and the accounts made for those by email, a social account or a passkey | by its own rules | [logging in](../../app.md#logging-in-through-privy) |

The view server remembers recent answers in memory alone. The notify server writes nothing down.
