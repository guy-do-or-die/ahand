# Gas paid by aHand

A Hand with no reward locks no money, but raising it and thanking for it are transactions, and somebody pays their gas. A person who has just logged in by email has neither USDC nor ether, so without help their first Hand stops at a cent. For such Hands aHand pays: `apps/sponsor`, a small server of the site's own at `/api/sponsor`.

**It is on** where the configuration has `"sponsor": true`: `apps/web/src/config/base.json` for the site on Base and `base-sepolia.json` for the test site. The word builds the server in and pays nothing by itself: while its project has no key or no store, or the day or the account has too little left, the server answers no, and people pay their own gas. What a site pays for now its address says, `curl -s https://ahand.in/api/sponsor`: on 2026-12-31 the site answered yes to a raise and to a thanks, and `https://test.ahand.in` no to both. [Turning it on](#turning-it-on) says what has to be ready first, and how to stop it.

It pays for two things and nothing else: one `raise` a day with a reward of zero, and the `thank` of a Hand whose reward is zero, asked by its own raiser, once for that Hand, and no more thanks for an address than the raises it paid for that address. Inside a Farcaster phone app it sends the cost ahead instead, and there it does not check what the ether is then used for ([below](#inside-a-farcaster-phone-app)). Passing a Hand on and answering it are signatures and cost nothing anyway. A Hand with a reward pays its own gas, in USDC or in ETH ([app](app.md#logging-in-through-privy)).

The app asks it for a wallet Privy keeps. A crypto wallet, and the account a Farcaster client gives, send their own transactions and pay for them in ETH: they do not sign the operation this server takes. Only inside a Farcaster phone app does aHand send that ETH first. The server itself cannot tell one from the other: Privy's token says who is in, not how they came or which wallet is theirs, so a program that logs in with a key of its own and signs by itself is paid for too, within the same bounds.

It does not pay for keeping a Hand open longer, for closing one after its expiry, for recording Signals, nor for a thanks once the Hand has a reward: its raiser, who had the money to add, pays that one. A thanks to a helper whose account is not on the chain yet takes two steps and is paid by the raiser as well.

## How it goes

1. The app asks `GET /api/sponsor`. It answers what the day has room for, `{"raise": true, "thank": true}`, and the cost line says "sending it is free for you". Otherwise the line says the cost, as for any other Hand.
2. The person presses once. Their wallet signs one ERC-4337 operation: this one call, from their own address, with no paymaster and no fee. An address's first operation also carries its EIP-7702 delegation to Simple7702Account, the same one gas in USDC uses.
3. The app posts the operation with the person's Privy access token. The server checks it, puts it in a transaction of its own to EntryPoint 0.8 and pays for that transaction.
4. The app follows the operation on the chain, as it follows one it gave a bundler.

The server can send what was signed, once, or not send it. It cannot change the call, act for the person or hold anything of theirs. If it is closed, out of money or gone, the line under the button says what the action costs, and the person pays as everyone did before.

A thanks is told free for any Hand with no reward of the person's own. The server pays it only while the address has a free Hand not yet thanked for: a Hand raised at one's own cost, past that, is turned down at the press as below, and thanked for the person's own way.

A person who was told it is free is never charged by the same press. When the server turns them down, the app says so and that nothing was sent, the line shows the cost, and the next press is theirs to make. Who had the day's free raise is not told that another raise is free in that tab until the next day; the thanks of their free Hands still are free. A lost thanks can be given up ("Stop waiting"): Core takes one thanks for a Hand, so another press sends no second thanks; one that goes the person's own way meanwhile may cost its gas and come to nothing.

## What it checks

In this order, the cheapest first:

- the operation holds only fields it reads: no paymaster, no other factory; its fees are zero, and its gas limits within the bounds of what it does: 300 000 for a raise, 400 000 for a thanks and 30 000 more for each pass, 1 000 000 at the most (`src/rules.ts`);
- its call is one `execute` to Core with no ether, whose call is `raise` with a zero reward or `thank`, byte for byte, and after it at most a Builder Code;
- the token is Privy's for this app, by the public keys Privy serves, and not past its time (`src/login.ts`);
- the operation was not taken before; for a raise, neither the person nor the address had the day's raise; for a thanks, no other thanks was paid for that Hand, and the address has a free Hand not yet thanked for;
- for a thanks, the Hand's reward is zero now and its raiser is the sender;
- the address has no code or the known delegation; a delegation it brings is to that contract, for this network alone, signed by the sender and good now;
- the whole transaction, tried on the latest block (`eth_simulateV1`), runs, and Core logs the raise or the thanks;
- the most it can cost fits in what the server holds and in the day, and is not above 25 000 gwei: past that the network is too dear, or a node's word on the fee is wrong.

The checks have 12 seconds; past them nothing is sent. A node that fails goes behind the others, so its silence is waited for once.

What the trial shows can differ in the block. A sender can change their account's code between the two, and a helper's own contract, which Core asks about their signature, can tell a trial from a block. The server then pays for an operation that raises and thanks nothing. It can use its own gas limit at the most, that much is counted in the day, and nothing but gas leaves the server's account.

## Inside a Farcaster phone app

There the person sends with the client's own wallet, which takes no paymaster ("No paymaster support yet", miniapps.farcaster.xyz, wallets) and signs no operation of the server's; Privy does not load there either. So for a Hand with no reward aHand sends the cost of the one action to the person's address first, and the person then sends it as anyone does (`ahand_topUp` in `src/sponsor.ts`, `apps/web/src/wallet/topup.ts`):

- the page asks the client for a Quick Auth token (`sdk.quickAuth.getToken()`, which fetches it from `https://auth.farcaster.xyz` in the page itself, so the page's policy names that address) and sends it as a bearer with the address and the action, "raise" or "thank". The server checks it with the keys of Farcaster's Quick Auth server, `https://auth.farcaster.xyz/.well-known/jwks.json` (RS256 only, `iss` that server, `aud` the site's domain, `miniAppDomain` in sponsor.json), and knows the account by its fid alone (`farcasterLogin` in `src/login.ts`);
- what is sent is the action's gas from a plain account at today's fee, four times over for the wallet's own estimate, with twice its part for Ethereum, and never less than 6 000 gwei (`needOf`, `TOP_UP_LEAST_GWEI`): at Base's 0.006 gwei that is the least, about $0.01. It is sent whatever the address holds, so what aHand says is free is paid by what it sent;
- a raise's at most once a day (UTC) for a Farcaster account and for an address, a thanks' the same, each counted apart from what the server pays otherwise and within the same part of the day's bound as that action;
- the server takes the page's word for what the ether is for: it never asks the chain about a Hand, so not whether the address raised one, whether that one has a reward, nor whether its thanks was paid for already. The app asks only for a Hand with no reward, but a program with a Farcaster account can ask for a thanks with no Hand at all;
- an address with code (a contract wallet, an account delegated by EIP-7702) is not sent to: a plain transfer would leave it no gas to take the ether;
- the page waits until the address holds it, at most 30 seconds by the clock, and only then asks the wallet. Turned down, or not there in time, a press that was told it is free stops with nothing sent, as above.

Unlike an operation the server pays for, the ether is the person's once it lands and may go elsewhere: what can be lost so is the day's bound. Not tried yet on a phone: whether the client gives the token without a window of its own, and how much its wallet wants to see on the address before it sends.

## Its bounds

The first three hold for the operations the server sends for a wallet Privy keeps. What it sends to an address inside a Farcaster phone app has the fourth instead. The rest hold for both.

- One free Hand a day: a Privy login has one raise a day (UTC), and so has an address, whichever login it comes with (`RAISES_PER_DAY` in `src/store.ts`). A second raise the same day is turned down with nothing sent, and the person can raise it paying the cost as for any other Hand.
- One thanks for a Hand: a thanks is not counted by the day or by the person but by its Hand. The first operation paid for a Hand's thanks is kept under the Hand's mark (`HAND_SECONDS`, longer than a Hand can stay open), and any other is turned down, so a free Hand raised today can be thanked for tomorrow, and a thanks lost on its way and pressed again is not paid for twice. Only a thanks the network certainly did not take gives its room back.
- One thanks for each free raise: an address that had a raise paid for has a count of its free Hands not yet thanked for, a paid thanks takes one, and with none left a thanks is turned down. So aHand sends no more of these thanks than raises, and a Hand with no reward raised at its raiser's own cost is thanked for at their cost too. The count is kept as long as a Hand's thanks.
- Inside a Farcaster phone app: the cost of one raise and of one thanks a day (UTC) for a Farcaster account, and the same for an address, each at most 60 000 gwei (`TOP_UP_MOST_GWEI`). A thanks there is tied to no Hand and needs no raise before it.
- A day has a bound for everybody, counted at the most each transaction may cost, about three times what it does: `DAY_ETH`, 0.00135 ETH, about two dollars at 1 576 dollars an ether (2026-12-26). That is some two hundred and fifty free raises, or some two hundred first Hands with their thanks. A full day of ordinary Hands then really spends some 70 cents; one filled on purpose, with operations that use all they may, more than a dollar.
- Raises may fill two thirds of the day (`RAISES`); the rest is the thanks' reserve, so that a day full of new Hands leaves room to thank for those already up. Thanks may use the whole day, the ones inside a Farcaster phone app too, so those can use up the reserve.
- A raise leaves a whole day's bound in the server's account, for thanks alone: with less than that in it no new Hand is paid for, and nothing is sent to an address inside a Farcaster phone app, not even for a thanks.
- The server's account holds a few dollars. That is the one bound nothing can get past, whatever is wrong with the rest: keep little on it.

Accounts are free to make, and one that logs in with a wallet needs no mailbox, only a new key: a program can make them, so one raise a login is fairness, not a bound on the money. A person who wants to can use up the raises of a day, with a new login and a new address for each; others then pay their own gas until midnight in UTC. It takes some two hundred and fifty of each at today's fees. Such logins cannot take the thanks' reserve from the Hands already up: a thanks needs a free raise of the same address before it, so the reserve goes no faster than free Hands are raised. Hands raised at their raiser's own cost do not open it. A thanks is counted at the most its operation may use, which grows with its passes: one with twenty passes counts as some three raises. Filling a day on purpose with such thanks, one for each free raise, takes some hundred logins and addresses.

Farcaster accounts can take the reserve. A thanks inside a Farcaster phone app needs nothing but an account and an address that had none that day, and counts as at least 6 000 gwei, so some two hundred accounts with an address each fill a whole day at today's fees. Whoever raised a free Hand then pays for its thanks until midnight in UTC, or waits for the next day. The day's bound is still all that is lost.

One transaction goes at a time. A request waits for its turn until 17 seconds after it came, or 5 seconds after checks that took longer (`TURN_BY_MS` in `src/sponsor.ts`), so fifteen people who press within the same second are sent one by one while the store and the node answer within some 100 ms each (a store in the function's own region). Of many more, some are turned down with nothing sent and may press again after a minute.

Measured on 2026-12-26 through this server on local forks of Base and of Base Sepolia, with today's Core on both (`apps/web/tests/sponsor-fork.ts`): a first raise took 207 389 gas, delegation and all, its thanks with no passes 154 073 (154 085 on Base Sepolia), and a later raise of the same address 167 256. At Base's 0.006 gwei and 1 576 dollars an ether that is $0.0020, $0.0015 and $0.0016, so a first free Hand with its thanks costs aHand some $0.0034; Base's part for Ethereum's data adds some $0.00002. On Ethereum, at 0.1 gwei, the same would be $0.033, $0.024 and $0.026, but Core is on Base alone.

Those fit the bounds: the app gives a raise's call some 220 000 gas of the 300 000 the server takes and a thanks some 200 000 of 400 000, and a first raise's whole transaction may cost some 3 500 gwei at today's fees, a seventh of `MOST_GWEI`. Past it, or past the call bounds, the server turns the operation down before sending, and the line says the cost. When Base takes up EIP-8037 (Glamsterdam), whose new price of state is said to bring a raise to some 634 000 gas, every free raise is turned down that way until the bounds are measured again and raised.

## Its answers

`eth_sendUserOperation` as ERC-7769 has it. An error in JSON-RPC means the operation was certainly not sent, and the app may go another way. Only a node's own word on the transaction, or a limit before the node, counts as such; a gateway's error may come after it was passed on, so the server looks for the transaction by its hash first. When it still may have been sent, the answer is a bare 502: the app then looks for it by its hash and sends nothing again. The same operation asked again is not sent again; each press of the app's makes another one with the same nonce, and only one of them can run. The two lookups of a bundler answer `null`; the app reads the chain.

The nonce: an operation the app sends here takes the account's next EntryPoint nonce under key 0, the one the app follows it by (`prepareFreeOp` in `apps/web/src/wallet/freeop.ts`), and the server takes no other key. So a lost operation and the one pressed after it share a nonce, and the chain runs one of them at most. An operation paid in USDC takes the same key (`prepareUserOp` in `apps/web/src/wallet/userop.ts`), so of a free operation and one paid in USDC at the same nonce one runs at most too. A transaction in ETH counts another nonce: beside a send let go of that may still come, `sendCalls` sends nothing of the other kind (`SendOptions.after` in `apps/web/src/wallet/send.ts`), and a press told it is free then ends not free, with nothing sent. The price of it: a bundler that still holds an earlier operation of the account turns the next one down as a replacement, and an action that is not the earlier one's second press then goes the ETH way, so a person with USDC and no ETH is asked for ETH until the earlier one has run or the bundler has dropped it.

## What it keeps

One Redis hash a day, in a store of its own: gwei spent, the raises under a mark for each person and each address, and a mark for each operation; for what is sent inside a Farcaster phone app the same marks, of the Farcaster account and of the address. A mark is an HMAC of the day and the id under the server's key: without that key it cannot be read back, matched to the chain or to another day's. The hash ends a day after its day. Beside them, one key for each Hand whose thanks was paid for: a mark of the Hand that holds a mark of the operation, both HMACs under the key and alike every day, ending after 200 days. And one for each address that had a raise paid for: the number of its free Hands not yet thanked for, under a lasting mark of the address, ending 200 days after its last free raise. Of what is sent inside Farcaster phone apps one number is kept the same way, for all of them together, under a mark that is nobody's. None of them names the Hand, the address or the person, though the chain shows which Hands aHand paid for. The log says what was done or refused and why, and names nobody.

What anybody can see: the transaction, from the server's address, with the person's address in it. So the Hands aHand paid for are marked on the chain as such. Privy is asked for its public keys only, never about a person. The site's host sees each request as it comes: the IP address, the person's address and their Privy login together, or inside a Farcaster phone app the IP address, the address and the Farcaster account's number (fid). The server keeps none of them.

## Turning it on

`"sponsor": true` in the configuration builds the function into the site, and the [watcher](watch.md) then asks it at every look whether it can pay for a thanks. So the word goes in last, when the account, the store and the rule below are ready: before that the watcher rings, in public. After it run `bun apps/web/deploy.ts write`. Both configurations have the word. It pays nothing until its project's environment has:

For Production alone, so that no preview pays:

- `SPONSOR_KEY`: the key of a new account of its own, 32 bytes of hex, used for nothing else. It must hold no code.
- `SPONSOR_REDIS_REST_URL`, `SPONSOR_REDIS_REST_TOKEN`: a Redis database of its own, never the [counts](count.md#the-store)'. A request with a good login takes four commands before anything is checked on the chain, and one that is paid for about ten, so somebody with one login can use up a free plan's month, 500 000 commands, in a day, without spending any of the day's bound. Past it the store refuses, nothing is paid, thanks neither, and counts in the same store would stop too. Take a plan paid by use, with a budget.
- `SPONSOR_DAY_ETH`, optional: another bound for a day, at most 0.05.
- `SPONSOR_RAISES`, optional: `off` pays for thanks and for no new Hand.

Then limit `/api/sponsor` by IP address in the project's firewall, answering 429 and nothing else: the app reads a 429 as "not sent", and any other status as "may have been sent". People on one Wi-Fi share an address, so size the rule for a room: 300 requests in ten minutes is a start, and with it one address can make the store do at most some 170 000 commands a day. Refused requests are not counted in the day, and each reads the store and a node. An answer to "is it open" is kept for 30 seconds and shared by all who ask.

To stop it, set `SPONSOR_RAISES=off` and deploy again: no new Hand is paid for, and the thanks of free Hands already up still are, from the thanks' reserve. Take the key out 14 days later, once most of those Hands are thanked or have run out (the site raises a Hand for 7 days unless its raiser chooses longer; who chose longer pays for that thanks). Taking the key out at once, or emptying the account, stops it on the spot and leaves those raisers to pay for their thanks. A change in the environment takes effect with the next deployment. Whatever the server says, a screen that cannot have it free says the cost as for any other Hand.

## A rehearsal on the test site

The test site builds the function where `base-sepolia.json` has `"sponsor": true`, as the site does where `base.json` has it, and pays in test ether on Base Sepolia. Both files have the word, and the watcher looks at the test site too: it rings there while the account or the store is not ready. To rehearse, in the test site's own project, for Production alone: a `SPONSOR_KEY` of a new account with a little Base Sepolia ETH, and a Redis database of its own in `SPONSOR_REDIS_REST_URL`, `SPONSOR_REDIS_REST_TOKEN`. Never the site's key nor its store: the turn to send and the last nonce stand in the store under one name, so two servers on one store would send over each other's nonces and mix their days. Then the word in `base-sepolia.json`, `bun apps/web/deploy.ts write`, and a round from an account with nothing: raise a Hand with no reward, answer it, thank.

## Tests

- `apps/sponsor/tests/sponsor.test.ts`: what passes and what is refused, the login, the bounds, the three ways a sending ends. One raise a day for a login and for an address, the own free Hand's thanks after the day's raise, another's Hand and a Hand with a reward, a lost thanks pressed again, and `SPONSOR_RAISES=off`. `apps/sponsor/tests/redis.test.ts` runs the store's scripts on a real Redis.
- `apps/web/src/wallet/freeop.test.ts`: the app's side; `apps/web/src/wallet/free.test.ts`: what a screen is told is free, by kind.
- `tests/demo`, the scenario `free-hand`: two people in a stand-in of Farcaster's phone app, with no ether, raise and thank through the built app, its own policy and this server, on a stand.
- `bun apps/web/tests/sponsor-fork.ts`: the app's own send and this server over the real EntryPoint, account and Core on a local fork: a person with nothing raises and thanks, then everything it must refuse, and nodes that fail. Run by hand; it reads a public RPC.

Licence: `@ahand/sponsor` is AGPL-3.0-only (`apps/sponsor/LICENSE`).
