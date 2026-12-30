# Runbook

What to do when a part is down. Core has no owner, no pause and no rescue function, so nothing on this page can stop, undo or move money other than by Core's own rules. Each entry says what still works, what to tell people, and what shows it. [The watcher](watch.md) tells when a part of the public site is down: `bun run watch` asks them all at once.

```sh
bun infra/stand/drill.ts --slot 3 --reuse    # on a stand that is up: each server off in turn, and money still moves
```

`drill.ts` switches the stand's servers off one at a time and checks Core's state after every step with plain RPC reads. `tests/e2e/drill.spec.ts` does the same through the browser.

## The same drill on a live network

A stand proves the exits on a local chain. On a live network nothing can be switched off, so the drill leaves the site, the relays and the app's RPC out instead: no browser, and an RPC other than the one in the build's configuration. It needs Hands in the right state on that network first: one past its expiry, a payout waiting in Core, and a Hand the signer raised, with a give address for it.

```sh
export RPC=<an RPC of the chain, not the app's> CORE=0x313469E9EC48AaEAE9470496841c50446E28dB49
bash contracts/exit/ahand.sh refund <expired handId> -- --account <name>      # anyone may send it
bash contracts/exit/ahand.sh withdraw <token> <payee> -- --account <name>     # to the payee: anyone may send it
bun tools/ahand.ts thank-calldata - --rpc "$RPC" --out thank.hex < give.txt   # the give address, read from a file
bash contracts/exit/ahand.sh thank thank.hex -- --gas-limit <worst gas it printed> --account <the raiser>
```

`exit.html`, saved from the site and opened as a file, does the same three with any EIP-1193 wallet once its RPC field names that other RPC. At load it reads the chain with the RPC built into it; with that one down, change the field and press "Read the chain".

The browser half repeats as one script, with Chromium resolving none of aHand's names (the site and every name under it, `*.vercel.app`, the build's RPC, its relays) and refusing every request but the file and one other public RPC:

```sh
bun tests/e2e/fork/survival.ts                                   # a fork of Base Sepolia, its clock moved on: nothing is sent to the network
SURVIVAL_KEY_FILE=<a funded test key> bun tests/e2e/fork/survival.ts --live   # Base Sepolia itself: two Hands of 0.1 test USDC, seven transactions
```

It builds the app from `apps/web/src/config/base-sepolia.json` as the test site does and opens `dist/exit.html` and `dist/ahand.html` from disk. `exit.html` reads a Hand by its hidden link alone and sends it back, sends back a Hand whose payout gas is zero and delivers what then waits, thanks from a give address, and, on the fork, sends back a Hand raised on Base Sepolia before the fork by its number. The kept copy opens a hidden link once its network address is typed under the lens on `/without-us`, and sends that Hand back. Every transaction and every request the pages made are in `tests/e2e/test-results/survival-<fork|live>/results.json`.

## The relays are down

Answers are not delivered in the app. Raise, open, pass, give, thank from a pasted link, refund and withdraw still work.

- The giver's screen says "We couldn't reach them directly. Send this back to whoever sent you the link". The answer then travels as a link, which holds no secret: anyone can carry it back along the route. The raiser pastes it into `/thank`, and Core's `checkGive` is the judge.
- The giver's outbox keeps the answer on the device and tries again, waiting longer each time, while the page is open (`packages/deliver/src/outbox.ts`).
- Shown by `drill.ts` stage 2: the relay off, the answer turned into calldata by `tools/ahand.ts thank-calldata` and thanked with `contracts/exit/ahand.sh thank`.
- On a stand: `bun run stand start --slot N relay`.

## The view server is down

Everything works except link previews. Any static host with an "every path → `index.html`" rule serves the app. On a stand `bun run stand start --slot N static` serves the same folder with the same headers (`infra/stand/static.ts`). Shown by `drill.ts` stage 1.

## The whole site is down

Money moves without it: with `exit.html` from any copy, with `contracts/exit/ahand.sh` and Foundry's `cast` ([its README](../contracts/exit/README.md)), or with a block explorer's Write Contract tab. `/without-us` explains all three. A link can be passed on with `bun tools/ahand.ts shake`. Shown by `drill.ts` stage 3: `ahand.sh refund`, `withdraw`, `status` and `pending` with nothing serving the app.

## A bad build was served

A build that ran a script it should not have can leave anything in a visitor's Cache Storage. The next good build's worker answers only with its own files, checked against the sha256 each carries (`apps/web/keep`, [the site keeps itself](app.md#the-site-keeps-itself-in-the-browser)), so a fix deploys as usual. To leave nothing behind at all, ship a build without `keep`: its `/sw.js` is the remover, and a browser that fetches it empties the store and takes the worker off. `Clear-Site-Data` is not the way: the one kind of it that removes the worker and its store, `"storage"`, also erases [what the device stores](app.md#what-the-device-stores), the keys of the Hands raised on it among them.

## The RPC is down

Every chain read and write stops. Reading a link's route and words still works, and `/check` runs its offline half. Screens say "Can't reach the network right now" and claim nothing that depends on now. Fix: put another RPC in the build's configuration (`rpcUrls`, `apps/web/src/config/`). `exit.html` and `ahand.sh` take any RPC address.

A money action already sent is never sent a second time. The device keeps each one before the wallet is asked (`/raise` in its Hand record, `/thank` in its inbox record, the rest in the `sends` store), and a screen opened again, or open in another tab when its button is pressed, follows it until it lands, reverts or is dropped (`apps/web/src/wallet/useKeptSend.ts`, [what the device stores](app.md#what-the-device-stores)). In a browser that refuses to store anything a thank, and a send of the `sends` store, still goes, and a page loaded again does not know of it. A store that stops answering is waited for three seconds at a time and no longer (`apps/web/src/store/answered.ts`). Where the device kept only a step before the last, as the permission before a tip, the last one is looked for on the chain before it is said not to have gone and offered again (`lastStep` in `apps/web/src/wallet/useKeptSend.ts`). It is called dropped only once its nonce went to another transaction and its effect is not on the chain. The nodes behind one address may stand at different blocks, so the nonce has to be used at least ten blocks and twenty seconds below the latest one, and the effect is looked for up to there at the least. The wait is counted from the wallet's answer (or a reload), never from before the wallet was asked: ten blocks and 150 seconds of the chain's time. After that, a send whose nonce is still free is not seen yet, never dropped: the screen says so, sends nothing and keeps looking, and the person may stop waiting. That is offered only after a whole look has found nothing, which for a send from days ago takes minutes (or after ten minutes of looks no node would finish), and one more look is made at the press, and made again while the network does not let it finish: a send it finds is told as sent, one that stands in a node's pool is waited for, and only otherwise is the button free. The next press of the same action in that visit looks once more before anything is asked of the wallet (`lookAgain` in `apps/web/src/wallet/send.ts`): a look the network cut short is made again, and with no network nothing is sent; one that came meanwhile is told as sent and nothing goes twice; one that may still come leaves the new send only a way that shares its nonce, so after an operation, paid in USDC or by aHand, no transaction paid in ETH goes, and after a transaction no operation of either kind; and when that nonce is used by the time the new one is ready, nothing is asked of the wallet and the first is followed again, for it may be what landed; nor is anything asked while a nonce below that one is free, since the new one would take it and leave the first free to run (`fateOf` in `apps/web/src/chain/finality.ts`, `opFateOf` in `apps/web/src/wallet/userop.ts`). `/thank` lets the raiser stop as soon as the wallet's answer is lost, after the same one look, and leaves a second press to Core: it takes one thanks for a Hand, so the second costs its gas at the most. `/raise` may be left at once, to raise another hand meanwhile: the same words raised again are looked for in the same way, and a raise of them sent from another tab is followed (`sameOnItsWay` in `apps/web/src/screens/raise/flow.ts`), and other words are another Hand, which goes up beside the first. A wallet's word that a batch failed, with no transaction named, ends nothing: it says so of a batch the person sped up too, so the chain is asked in the same way.

## Many people behind one Wi-Fi

The public services count requests by internet address, and a hall on one Wi-Fi is one address. On a local stand with the public configuration's pace an open Hand page asked the RPC about once a second, and the page of an answer just sent about twice a second. With a hundred people asking and each of the three RPCs answering 20 requests a second, a quarter of the reads failed and a phone still opened the Hand in two to four seconds.

The page where a raiser reads the answers asks about each answer once, four at a time, and again only about those the network did not answer for. In the same conditions 30 answers were all shown within 10 seconds of opening the page, 133 good ones among 200 messages within 35, and one more that came while the page was open within two. Before a large meeting:

- Open the raiser's page early, on its own connection (a phone's hotspot), and leave it open.
- Answers stand in the order they came, the newest last. A few Hands rather than one keep each list short.

## The sequencer stops near an expiry

On Base a sequencer outage can stop blocks. A thank sent in the last minutes may then land after the expiry, where Core refuses it (`Expired`), and only a refund remains. Core has no grace period.

- Prevention is the only remedy: extend well before the end. `extend` works until the expiry second and keeps every route. `/care` warns in the last ten minutes, by the chain's clock, and offers a calendar reminder.
- If a thank was missed, anyone can `refund` after the expiry. The raiser can raise a new Hand, but every link of the old one opens as closed.

## A token turns hostile

See [limits](limits.md#the-token).

- A frozen or refusing **payee**: that payout becomes `Pending`, and the rest of the route is paid. The payee takes it out later, to another address if need be, with `withdraw`: all of it on `/waiting`, or with `ahand.sh pending` and `ahand.sh withdraw`, which also sends a part when the token will not move the whole sum in one transfer. Anyone may send it to the payee, all of it or a part. An amount above what waits takes all that waits, so a part that left first never fails a call for all of it.
- A frozen **Core** or a token that stopped: nothing can move it. Say so, and promise no date.
- A token that takes a cut: `Paid` means the amount left Core, not that the payee received it all.

## Signals changes

Signals' owner keeps the list of donees, the measure and the picture contract. None of them touches Core or any Hand's money.

- **The measure** (`setMeasure`): goes out in one step with a build of the app whose configuration names the new measure (`signals.measure`) and lists its token, so the page names it by its symbol. The app reads the measure from the chain, so an older build promises no 👎 that Signals would refuse, but until the new build is out it names an unlisted measure by its short address. From the change on, a Hand in the old measure takes no 👎 and no plain donation (`TokenNotMeasure`), and a swap donation that names the old one is refused (`MeasureChanged`).
- **A new Signals**: every signed reply, author's consent and consent to a 🤝 given for the old one is void there, and `counted` and `downed` start at nothing ([limits](limits.md#25-a-reader-names-one-signals-and-a-new-one-starts-from-nothing)). Deploy it only once every Hand's window for a 👎 has closed, and put its address in the build's configuration (`signals.address`) in the same release, with `bun apps/web/deploy.ts write` for the exit page. Readers that count Signals name the new address; the old contract keeps what it recorded.

## A lost link

- **The raiser, on the same device**: `/my/raised` rebuilds the link after one keys confirmation. From a clone: `bun tools/ahand.ts recover --book <16 hex> --rpc <rpc> <handId>`, with the keys signature on standard input (`--turn` if the account changed its keys since). The description does not come back: it is never on chain.
- **The raiser, on another device**: the Hand stands in `/my/raised` by its number once its account is in, and its reward can be added to, extended or sent back there. If the first device gave its copy to the relays ([delivery](delivery.md#what-a-persons-devices-keep-on-the-relays)), the account's confirmation there brings its words and its link too. Otherwise the link needs the first device's 16-character code (not a secret), under the lens on `/my/raised`.
- **Nobody can rebuild it**: nobody can be thanked. After the expiry anyone can `refund`, and the reward goes back to the raiser.
- **Someone who passed it on** asks whoever sent it for it again. The Shakes already made still count.
