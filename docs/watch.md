# The watcher

`infra/watch` looks at the money in Core and at the services the public site stands on, and says when something does not hold. It reads what anyone can read. It takes nothing from the people who use aHand: the app sends it nothing, and it keeps no server, no database and no account.

It follows the two public sites ([two sites](public-test-deployment.md#two-sites-from-one-commit)), each on its own: the network, contracts, tokens, RPCs and relays are those of `siteConfig` in `apps/web/deploy.ts`, the expected code and owner are those of `contracts/deployments`. When a site moves to another network, so does the watcher. Its own numbers are in `infra/watch/marks.ts`.

```sh
bun run watch                    # every check once, with what each saw; fails when one does not hold
bun run watch money              # the money alone, no request to the site
bun run watch services           # the services alone
bun run watch day 2026-12-13     # a day of the chain in numbers; yesterday when no date is given
bun run watch robot              # a whole round on the test network, with WATCH_ROBOT_KEY
bun run watch --site test        # any of these for the test site and its network
```

## The money

Read at one block on two nodes that must give the same answer. The block is one Ethereum already has (`safe`), a few minutes behind the newest, and the newest that two nodes have reached: a node that stands still holds no other back. When two nodes differ the next is asked, the answer two share is taken, and the odd one is told.

| Check | What should hold |
|---|---|
| `core-balance` | For each listed token Core holds at least the rewards of its open Hands and everything in `pending` |
| `core-payees` | Every payee Core may keep a payout for is known: Core holds nothing beyond what it is known to owe. Money sent to it by mistake is named in `coreHolds` |
| `core-waiting` | No payout waits in Core longer than a day. Payouts below the least amount are told by their sum |
| `core-flow` | What left Core in an hour and in a day is below the marks. A first look cannot say |
| `core-code` | Core, Tip, Signals and its metadata contract have the recorded code |
| `tip-balance` | Tip holds nothing |
| `signals-settings` | Signals' owner, pending owner, measure and metadata contract are the recorded ones, and its donees are the configuration's `funds` |
| `chain-nodes`, `chain-agree`, `chain-fresh` | Two nodes gave the same answer, no other node gave another one, and the block is under an hour old |

Nothing is summed from events. Rewards are read from `hands`, and a closed Hand never opens again, so a look reads the open Hands and the new ones. `pending` cannot be listed, but a payout can start to wait only in the transaction that closes a Hand: the payee is the raiser of a refund, or is named by the logs of the thank. The amount is then read from `pending` itself. The logs of thanks are read by windows, many Hands at once, for four minutes a look at most. A Hand counts as read when its payouts add up to its reward, so a node that leaves logs out is not believed.

What one look learnt is kept for the next. Without it, or when it is of another chain or the chain no longer has its block, the Hands are counted again from Hand 1. That count is exact for what the state says, whatever the age. Nodes drop old blocks, though: on Base Sepolia two of the four kept about a month on 2026-12-14. A thanked Hand whose logs nobody gives is asked for again at every look. `core-payees` goes by the money, not by the logs, so a payee no node names, or one a node leaves out, shows there too. One thing it cannot tell is a payout nobody knows of and a theft of exactly its size.

Only the tokens the app lists are counted. Anyone can raise a Hand in a token of their own, and such a token answers what it likes.

Core has no pause and no owner, so an alarm cannot stop money. It tells you to look, and to say what is known.

## The services

| Check | What should hold |
|---|---|
| `site-commit` | The site serves the commit at the head of `main` (`build.json`) |
| `site-files` | The first page, `exit.html` and `ahand.html` match the hashes in `build.json`, and the script of `exit.html` is the one the site's `vercel.json` records |
| `site-card` | A Hand's address names a card of its own, and the card is drawn |
| `site-notify` | The notify server has its key |
| `site-sponsor` | Where aHand pays for Hands with no reward: it can pay for a thanks now. A full day, an empty account and a missing key or store all ring, and the issue is public: whoever filled the day sees that it worked |
| `rpc:<host>` | Each RPC of the app: the right chain, a head under a minute old, and over the app's window of logs every raise Core's state names (none to hold it to when no Hand was raised for two weeks). A spare for plain reads (`READS_ONLY` in services.ts: Base's public node, which refuses eth_getLogs) is held to the chain and the head alone |
| `relay:<host>` | Each relay takes a throwaway event and gives it back on a new connection. The event is addressed to nobody and asks to be dropped after an hour |
| `gas-bundler`, `gas-paymaster` | The bundler takes the app's EntryPoint on this chain. Circle's paymaster takes this USDC, is not paused and has a price |
| `privy` | Privy gives the app's settings to the site and lists every address the configuration expects |
| `site-seen` | The site's host lets the watcher look. When it asks for a challenge, nothing is said of the site itself |

The site gets six requests a look, eight when a build is new or a day has passed, and as many once more in the same run when something of the site failed. Its host takes frequent asking for an attack, so a look every fifteen minutes is the most, and there is no second look when the look before was half an hour ago or less.

## What rings

`.github/workflows/watch.yml` looks at the site and at the test site, each in a job with a memory of its own. It asks GitHub for a look every quarter of an hour, and GitHub starts far fewer: from 24 to 30 December 2026 the looks stood 3 to 11 hours apart, six on average. So a trouble may stand for hours before anything looks at it: at that pace money and what the app has one of ring some three hours after they fail, eleven at the worst, and the rest some nine hours, nineteen at the worst. For a look now, run `bun run watch` in a clone or start the workflow by hand.

- A trouble rings once: the run fails, which GitHub mails to whoever last changed the schedule, and an issue `watch: <check>` (for the test site `watch test: <check>`) opens, assigned to the repository's owner. Later looks pass while it goes on. A second payout that waits, or a second changed setting, rings again in the same issue. So does money that goes further wrong: when it passes the least amount in `marks.ts`, and each time it doubles. A loss that is mostly made good and then grows again rings again too.
- The issue is closed, with a word, when the check holds again.
- Every answer is asked for again, seconds later, before it counts as wrong. Money then rings at the first look that sees it.
- What the app has one of and no spare (`site-files`, `site-card`, `site-notify`, `site-sponsor`, `gas-bundler`, `privy`) is looked at once more in the same run, three minutes later, and rings if it fails again. If it holds by then, nothing is said.
- Every other service, `chain-nodes` and `chain-fresh` ring at the second look in a row. One relay, `core-payees` and `site-seen` must also have been failing for 100 minutes. That is time and not a number of looks, so they do not wait for days when looks are rare.
- When the memory is lost, an open issue says that its trouble was told. Money that is still wrong then rings once more in the same issue: how far it had gone is lost too.
- A look that finds no memory rings as `memory`, which is over at the next look that finds one. Without this a check that must fail at two looks in a row could never ring if the memory never came back. The very first look rings so, and means nothing more.
- Whether Core holds what it owes is asked by two checks, and they do not ring alike. For the debts the watcher knows, one missing unit rings at once (`core-balance`). Money in Core that nobody is known for rings only from the least amount, 1 USDC, and at the second look (`core-payees`), since anyone may send Core a unit. While old thanks are still being read it waits for eight looks: each reads a part of them. Both rest on what the watcher can know: which tokens the app lists, for one it does not list is not looked at, and the logs the nodes still give, for a payout whose log nobody gives is money nobody is known for, not a known debt.
- What could not be looked at neither rings nor ends. If the money cannot be read, because the nodes are away or no two say the same, `chain-nodes` is what rings.
- The repository is public and so is its log. Of the money it says which check failed, and no more. `bun run watch money` in a clone shows the rest.

Nobody watches the watcher. GitHub switches the schedules of a public repository off after 60 days with nothing happening in it.

## The day in numbers

Once a day the workflow counts the day before, 00:00 to 24:00 UTC: Hands raised, thanked and refunded with their rewards, the time from raise to thanks, the Shakes on thanked Hands, tips, and payouts that wait. The table is on the run's summary page. It names no address. The numbers are those two nodes share. When no two do, the check `day` rings. Nothing is stored: a day can be counted again for as long as two nodes keep its blocks.

## The robot person

After the numbers, a round on the test network: a Hand is raised, its link opened, an answer signed by a new key, sent over the app's relays, read from the Hand's inbox and thanked. The answer pays the robot's own account, so a round costs its gas. It goes through the SDK and the relays, not through the app's screens.

It needs the repository secret `WATCH_ROBOT_KEY`: the key of an account made for this alone, with a little test ETH and test USDC. Without it the round is skipped and the log says so. Where money is real it is never played, with or without the key, so the workflow plays it for the test site (`--site test`).
