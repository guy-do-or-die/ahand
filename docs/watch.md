# The watcher

`infra/watch` looks at the money in Core and at the services the public site stands on, and says when something does not hold. It reads what anyone can read. It takes nothing from the people who use aHand: the app sends it nothing, and it keeps no server, no database and no account.

It follows the public site: the network, contracts, tokens, RPCs and relays are those of `publicConfig` in `apps/web/deploy.ts`, the expected code and owner are those of `contracts/deployments`. When the site moves to another network, so does the watcher. Its own numbers are in `infra/watch/marks.ts`.

```sh
bun run watch                    # every check once, with what each saw; fails when one does not hold
bun run watch money              # the money alone, no request to the site
bun run watch services           # the services alone
bun run watch day 2026-12-13     # a day of the chain in numbers; yesterday when no date is given
bun run watch robot              # a whole round on the test network, with WATCH_ROBOT_KEY
```

## The money

Read at one block on two nodes that must give the same answer. The block is one Ethereum already has (`safe`), a few minutes behind the newest.

| Check | What should hold |
|---|---|
| `core-balance` | For each listed token Core holds at least the rewards of its open Hands and everything in `pending` |
| `core-waiting` | No payout waits in Core longer than a day |
| `core-flow` | What left Core in an hour and in a day is below the marks |
| `core-code` | Core, Tip, Signals and its metadata contract have the recorded code |
| `tip-balance` | Tip holds nothing |
| `signals-settings` | Signals' owner, pending owner, measure and metadata contract are the recorded ones, and its donees are the configuration's `funds` |
| `chain-nodes`, `chain-agree`, `chain-fresh` | Two nodes answered, said the same, and the block is under an hour old |

Nothing is summed from events. Rewards are read from `hands`, and a closed Hand never opens again, so a look reads the open Hands and the new ones. `pending` cannot be listed, but a payout can start to wait only in the transaction that closes a Hand: the payee is the raiser of a refund, or is named by the `Pending` events of that second. The amount is then read from `pending` itself. What one look learnt is kept for the next. Without it, or when the chain no longer has its block, the books are counted again from Hand 1.

Only the tokens the app lists are counted. Anyone can raise a Hand in a token of their own, and such a token answers what it likes.

Core has no pause and no owner, so an alarm cannot stop money. It tells you to look, and to say what is known.

## The services

| Check | What should hold |
|---|---|
| `site-commit` | The site serves the commit at the head of `main` (`build.json`) |
| `site-files` | The first page, `exit.html` and `ahand.html` match the hashes in `build.json`, and the script of `exit.html` is the one `apps/web/vercel.json` records |
| `site-card` | A Hand's address names a card of its own, and the card is drawn |
| `site-notify` | The notify server has its key |
| `rpc:<host>` | Each RPC of the app: the right chain, a head under a minute old, logs over the app's window |
| `relay:<host>` | Each relay takes a throwaway event and gives it back on a new connection. The event is addressed to nobody and asks to be dropped after an hour |
| `gas-bundler`, `gas-paymaster` | The bundler takes the app's EntryPoint on this chain. Circle's paymaster takes this USDC, is not paused and has a price |
| `privy` | Privy gives the app's settings to the site and lists every address the configuration expects |
| `site-seen` | The site's host lets the watcher look. When it asks for a challenge, nothing is said of the site itself |

The site gets five requests a look, seven when a build is new or a day has passed. Its host takes frequent asking for an attack, so a look every fifteen minutes is the most.

## What rings

`.github/workflows/watch.yml` looks every quarter of an hour. GitHub may start it late.

- A trouble rings once: the run fails, which GitHub mails to whoever last changed the schedule, and an issue `watch: <check>` opens, assigned to the repository's owner. Later looks pass while it goes on. A second payout that waits, or a second changed setting, rings again in the same issue.
- The issue is closed, with a word, when the check holds again.
- Every answer is asked for again before it counts as wrong. Money then rings at the first look, a service at the second in a row, one relay after two hours.
- What could not be looked at neither rings nor ends. If the nodes cannot be read, `chain-nodes` is what rings.
- The repository is public and so is its log. Of the money it says which check failed, and no more. `bun run watch money` in a clone shows the rest.

Nobody watches the watcher. GitHub switches the schedules of a public repository off after 60 days with nothing happening in it.

## The day in numbers

Once a day the workflow counts the day before, 00:00 to 24:00 UTC: Hands raised, thanked and refunded with their rewards, the time from raise to thanks, the Shakes on thanked Hands, tips, and payouts that wait. The table is on the run's summary page. It names no address. Nothing is stored, since any day can be counted again from the chain.

## The robot person

After the numbers, a round on the test network: a Hand is raised, its link opened, an answer signed by a new key, sent over the app's relays, read from the Hand's inbox and thanked. The answer pays the robot's own account, so a round costs its gas. It goes through the SDK and the relays, not through the app's screens.

It needs the repository secret `WATCH_ROBOT_KEY`: the key of an account made for this alone, with a little test ETH and test USDC. Without it the round is skipped and the log says so. Where money is real it is never played, with or without the key.
