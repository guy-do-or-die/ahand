# Gas paid by aHand

A Hand with no reward locks no money, but raising it and thanking for it are transactions, and somebody pays their gas. A person who has just logged in by email has neither USDC nor ether, so without help their first Hand stops at a cent. For such Hands aHand pays: `apps/sponsor`, a small server of the site's own at `/api/sponsor`.

It pays for two things and nothing else: `raise` with a reward of zero, and `thank` for a Hand whose reward is zero, asked by its own raiser. Passing a Hand on and answering it are signatures and cost nothing anyway. A Hand with a reward pays its own gas, in USDC or in ETH ([app](app.md#logging-in-through-privy)).

It works for a wallet Privy keeps. A crypto wallet, and the account a Farcaster client gives, send their own transactions and pay for them in ETH: no server can pay in their place.

## How it goes

1. The app asks `GET /api/sponsor`. While the day has room it answers `{"open": true}`, and the cost line says "sending it is free for you". Otherwise the line says the cost, as for any other Hand.
2. The person presses once. Their wallet signs one ERC-4337 operation: this one call, from their own address, with no paymaster and no fee. An address's first operation also carries its EIP-7702 delegation to Simple7702Account, the same one gas in USDC uses.
3. The app posts the operation with the person's Privy access token. The server checks it, puts it in a transaction of its own to EntryPoint 0.8 and pays for that transaction.
4. The app follows the operation on the chain, as it follows one it gave a bundler.

The server can send what was signed, once, or not send it. It cannot change the call, act for the person or hold anything of theirs. If it is closed, out of money or gone, the line under the button says what the action costs, and the person pays as everyone did before.

A person who was told it is free is never charged by the same press. When the server turns them down, the app says so and that nothing was sent, the line shows the cost, and the next press is theirs to make. Who had their share of the day is not asked again in that tab. A lost thanks can be given up ("Stop waiting"): Core takes one thanks for a Hand, so another press is safe.

## What it checks

In this order, the cheapest first:

- the operation holds only fields it reads: no paymaster, no other factory; its fees are zero, and its gas limits within the bounds of what it does: 300 000 for a raise, 400 000 for a thanks and 30 000 more for each pass, 1 000 000 at the most (`src/rules.ts`);
- its call is one `execute` to Core with no ether, whose call is `raise` with a zero reward or `thank`, byte for byte, and after it at most a Builder Code;
- the token is Privy's for this app, by the public keys Privy serves, and not past its time (`src/login.ts`);
- the operation was not taken before, and the person and the address have room left in their day;
- for a thanks, the Hand's reward is zero now and its raiser is the sender;
- the address has no code or the known delegation; a delegation it brings is to that contract, for this network alone, signed by the sender and good now;
- the whole transaction, tried on the latest block (`eth_simulateV1`), runs, and Core logs the raise or the thanks;
- the most it can cost fits in what the server holds and in the day, and is not above 25 000 gwei: past that the network is too dear, or a node's word on the fee is wrong.

The checks have 12 seconds; past them nothing is sent. A node that fails goes behind the others, so its silence is waited for once.

What the trial shows can differ in the block. A sender can change their account's code between the two, and a helper's own contract, which Core asks about their signature, can tell a trial from a block. The server then pays for an operation that raises and thanks nothing. It can use its own gas limit at the most, that much is counted in the day, and nothing but gas leaves the server's account.

## Its bounds

- A person and an address have `PER_DAY` operations a day each (6): a few Hands with their thanks.
- A day has a bound for everybody, counted at the most each transaction may cost, about three times what it does: `DAY_ETH`, 0.00135 ETH, about two dollars on 2026-12-21, some four hundred first Hands. A full day then really spends some 70 cents.
- The server's account holds a few dollars. That is the one bound nothing can get past, whatever is wrong with the rest: keep little on it.

Accounts by email are free to make, so the first bound only slows somebody down. A person who wants to can use up a day; others then pay their own gas until midnight in UTC. It takes some 20 to 60 accounts to use up a day.

On a fork of Base Sepolia (2026-12-21) a first raise took 207 000 gas, a later one 167 000 and a thanks with no passes 154 000. At Base's 0.006 gwei and 1 477 dollars an ether that is $0.0018, $0.0015 and $0.0014, and Ethereum's part of the cost is a small addition.

## Its answers

`eth_sendUserOperation` as ERC-7769 has it. An error in JSON-RPC means the operation was certainly not sent, and the app may go another way. Only a node's own word on the transaction, or a limit before the node, counts as such; a gateway's error may come after it was passed on, so the server looks for the transaction by its hash first. When it still may have been sent, the answer is a bare 502: the app then looks for it by its hash and sends nothing again. The same operation asked again is not sent again; each press of the app's makes another one with the same nonce, and only one of them can run. The two lookups of a bundler answer `null`; the app reads the chain.

## What it keeps

One Redis hash a day, beside the [counts](count.md) and in the same store: gwei spent, a number under a mark for each person and each address, and a mark for each operation. A mark is an HMAC of the day and the id under the server's key: without that key it cannot be read back, matched to the chain or to another day's. The hash ends a day after its day. The log says what was done or refused and why, and names nobody.

What anybody can see: the transaction, from the server's address, with the person's address in it. So the Hands aHand paid for are marked on the chain as such. Privy is asked for its public keys only, never about a person. The site's host sees each request as it comes: the IP address, the person's address and their Privy login together. The server keeps none of the three.

## Turning it on

`"sponsor": true` in the configuration builds the function into the site; the test site leaves it out. It pays nothing until its project's environment has:

For Production alone, so that no preview pays:

- `SPONSOR_KEY`: the key of a new account of its own, 32 bytes of hex, used for nothing else. It must hold no code.
- `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`: the store, the same as the counts'.
- `SPONSOR_DAY_ETH`, optional: another bound for a day, at most 0.05.

Then limit `/api/sponsor` by IP address in the project's firewall, or give this server a Redis database of its own: refused requests are not counted in the day, and each reads the store and a node. An answer to "is it open" is kept for 30 seconds and shared by all who ask.

To stop it, take the key out or empty the account, and build again.

## Tests

- `apps/sponsor/tests/sponsor.test.ts`: what passes and what is refused, the login, the bounds, the three ways a sending ends. `apps/sponsor/tests/redis.test.ts` runs the store's scripts on a real Redis.
- `apps/web/src/wallet/freeop.test.ts`: the app's side.
- `bun apps/web/tests/sponsor-fork.ts`: the app's own send and this server over the real EntryPoint, account and Core on a local fork: a person with nothing raises and thanks, then everything it must refuse, and nodes that fail. Run by hand; it reads a public RPC.

Licence: `@ahand/sponsor` is AGPL-3.0-only (`apps/sponsor/LICENSE`).
