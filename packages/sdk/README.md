# @ahand/sdk

aHand in TypeScript. Someone raises a hand with a reward, the request travels as a link from person
to person, and one thank pays everyone on the way. This package makes and reads the links, checks
them, builds the calls to the contract ("Core") and reads the chain. It runs in a browser, in Bun
and in Node, beside your own [viem](https://viem.sh), and needs no server and no indexer.

| Who | Does | Signs with | Sends a transaction |
|---|---|---|---|
| raiser | **raises** a Hand: puts a reward in Core and gets the first link | their account | yes |
| shaker | **shakes**: passes the link on, and may keep a margin of the reward | the link's own key | no |
| giver | **gives**: answers the link | the link's own key, then their account | no |
| raiser | **thanks** a Give: Core pays the giver and every shaker at once | their account | yes |

## Install

The package is not on npm yet: build it from a clone of the repository. Set the clone up first as
the [repository's README](../../README.md) says (Bun, Foundry, the contract libraries,
`bun install --frozen-lockfile`), then:

```sh
bun run build:contracts             # its lint warnings are no failure
bun run --cwd packages/sdk pack     # the last line is the tarball's path, in packages/sdk/.pack/
```

In your own project, with that path:

```sh
bun add /path/to/ahand-sdk-0.1.0.tgz viem    # or: npm install /path/to/ahand-sdk-0.1.0.tgz viem
```

The package is ES modules only, so the project is one too (`"type": "module"` in its `package.json`).
TypeScript finds it with `"moduleResolution": "bundler"` or `"nodenext"` and `"target": "es2022"` or
later. Node runs `.ts` files that import each other by their `.ts` names, which TypeScript takes with
`"allowImportingTsExtensions": true`.

## A whole round

The program below is complete: save it as `round.ts` and run `bun round.ts`, or `node round.ts` with
Node 24. It starts a local chain with Core and a test dollar on it, so it needs `anvil` of
[Foundry](https://getfoundry.sh) in `~/.foundry/bin` (or in the folder `FOUNDRY_BIN` names), and no
network. In the repository it is [`examples/round.ts`](examples/round.ts), run by
`bun run --cwd packages/sdk example`.

```ts
/**
 * One whole round on a chain of its own: raise, shake, give, thank.
 * Four parts, one per person. All that goes from one to the next is a link.
 */
import { createWalletClient, erc20Abi, formatUnits, http, parseEventLogs, parseUnits, type PrivateKeyAccount } from "viem";
import { generatePrivateKey, privateKeyToAccount, privateKeyToAddress } from "viem/accounts";
import { foundry } from "viem/chains";

import {
  CORE_ABI,
  answerData,
  approveCall,
  carryFor,
  chainNow,
  checkGiveOnChain,
  describeHand,
  domain,
  encodeGive,
  encodeLive,
  expiryAfter,
  getHandFor,
  handLogsAt,
  keyOfSeed,
  newSeed,
  openAddress,
  packAttachments,
  raiseCall,
  readDescription,
  readHand,
  readLimits,
  receiptOf,
  shake,
  signGive,
  signGiveWithKey,
  simulate,
  thankCall,
  toAddress,
  walletKind,
  worstThankGas,
  type Call,
  type Give,
} from "@ahand/sdk";
import { ANVIL_KEYS, startChain } from "@ahand/sdk/testing";

// The chain: a local one with Core and a test dollar on it. In an application these are yours:
// a viem client, the Cores you trust and the token of the reward.
const chain = await startChain();
const { client, core } = chain;
const token = chain.tokens[0]!;
const getHand = getHandFor({ [chain.chainId]: client }, [{ chainId: chain.chainId, core }]);
const site = "https://ahand.example";

const raiser = privateKeyToAccount(ANVIL_KEYS[1]!);
const shaker = privateKeyToAccount(generatePrivateKey());
const giver = privateKeyToAccount(generatePrivateKey());

/** The SDK builds calls and never sends one: sending is the application's. */
async function send(account: PrivateKeyAccount, call: Call) {
  const wallet = createWalletClient({ account, chain: foundry, transport: http(chain.rpc) });
  const receipt = await client.waitForTransactionReceipt({ hash: await wallet.sendTransaction(call) });
  if (receipt.status !== "success") throw new Error(`transaction ${receipt.transactionHash} reverted`);
  return receipt;
}

const balanceOf = (address: `0x${string}`) =>
  client.readContract({ address: token.address, abi: erc20Abi, functionName: "balanceOf", args: [address] });
const money = (amount: bigint) => `${formatUnits(amount, token.decimals)} ${token.symbol}`;

try {
  // ---------------------------------------------------------------- raise: the raiser
  // The seed is the link's secret. Whoever has the link can pass it on or answer; nobody else can.
  const seed = newSeed();
  const words = describeHand({ mode: "unlisted", title: "Who can fix a 1962 accordion?", content: "Two keys stick. I can ship it." });
  const { maxExpiryPeriod } = await readLimits(client, core);
  const now = await chainNow(client); // the chain's clock, never Date.now()
  const reward = parseUnits("40", token.decimals);

  await send(raiser, approveCall(token.address, core, reward));
  const raised = await send(
    raiser,
    raiseCall(core, {
      token: token.address,
      reward,
      expiry: expiryAfter(now.timestamp, 30 * 24 * 60 * 60, maxExpiryPeriod),
      rootKey: privateKeyToAddress(keyOfSeed(seed)),
      payoutGasK: 250, // each payout may use 250 thousand gas
      minClaimBps: 7000, // the giver is left with at least 70 %
      dataHash: words.dataHash,
    }),
  );
  const { handId } = parseEventLogs({ abi: CORE_ABI, eventName: "Raised", logs: raised.logs })[0]!.args;

  const { hand } = await readHand(client, core, handId);
  const shown = words.publicPart && packAttachments(words.publicPart); // a hidden Hand has no public part
  const raisedLink = await encodeLive(
    { domain: domain(chain.chainId, core), hand, signedShakes: [], seed, attachments: words.linkPart },
    { publicPart: shown },
  );
  const raisedAddress = toAddress({ site, link: raisedLink, shape: words.shape, publicPart: words.publicPart });
  console.log(`raised   hand ${handId} for ${money(reward)}`);

  // ---------------------------------------------------------------- shake: someone who knows someone
  // No wallet and no gas: the link's own key signs. The margin is what this Shake does not pass
  // on: 1 000 basis points, 10 % of the reward.
  const received = await openAddress(raisedAddress, getHand); // throws unless the link is this Hand's
  const carry = carryFor(received, received.seen.shape);
  const publicPart = carry.publicPart && packAttachments(carry.publicPart);
  const passed = await shake(
    received,
    { payee: shaker.address, nextClaimBps: received.end.claimBps - 1000 },
    { publicPart },
    carry.linkPart,
  );
  const shakenAddress = toAddress({ site, link: passed.link, shape: received.seen.shape, publicPart: carry.publicPart });
  console.log(`shaken   "${readDescription(received).title}" goes on with ${(received.end.claimBps - 1000) / 100} % left`);

  // ---------------------------------------------------------------- give: the one who can help
  // Two signatures and no transaction: the link's last key, and the giver's own account.
  const held = await openAddress(shakenAddress, getHand);
  const answer = answerData("Bring it on Friday, I have the reeds."); // keep answer.salt, send answer.words
  const give: Give = {
    signer: giver.address, // who answers
    payee: giver.address, // where the money goes: any other address will do
    claimBps: held.end.claimBps,
    routeHash: held.end.routeHash,
    dataHash: answer.dataHash,
  };
  const signedGive = {
    give,
    keySig: await signGiveWithKey(held.linkKey!, held.domain, held.hand, give),
    giverSig: await signGive(giver, await walletKind(client, giver.address), held.domain, held.hand, give),
  };
  // No secret inside: it goes back to the raiser, with the words beside it.
  const givenLink = await encodeGive({ domain: held.domain, hand: held.hand, signedShakes: held.signedShakes, signedGive });
  const givenAddress = toAddress({ site, link: givenLink, shape: "bare" });
  console.log(`given    "${answer.words}"`);

  // ---------------------------------------------------------------- thank: the raiser again
  const came = await openAddress(givenAddress, getHand);
  if (!came.signedGive) throw new Error("this link carries no Give");
  await checkGiveOnChain(client, core, handId, came.signedShakes, came.signedGive); // Core's own answer

  // Sent with its worst gas, not the wallet's estimate, so that every payout gets its full limit.
  const { gasLimit, fits } = worstThankGas(came.hand, came.signedShakes, came.signedGive);
  if (!fits) throw new Error("this route is too long for one transaction");
  const thank: Call = { ...thankCall(core, handId, came.signedShakes, came.signedGive), gas: BigInt(gasLimit) };
  const asked = await simulate(client, thank, raiser.address);
  if (!asked.ok) throw new Error(`Core would refuse: ${asked.refusal.name}`);
  await send(raiser, thank);

  const closed = await readHand(client, core, handId);
  const receipt = receiptOf(await handLogsAt(client, core, handId, closed.coreHand.closedAt));
  console.log(`thanked  ${receipt.rows.map((row) => row.eventName).join(", ")}`);
  console.log(`shaker   +${money(await balanceOf(shaker.address))}`);
  console.log(`giver    +${money(await balanceOf(giver.address))}`);
} finally {
  await chain.stop();
}
```

It prints:

```text
raised   hand 1 for 40 mUSD
shaken   "Who can fix a 1962 accordion?" goes on with 90 % left
given    "Bring it on Friday, I have the reeds."
thanked  Thanked, Shaken, Paid, Given, Paid
shaker   +4 mUSD
giver    +36 mUSD
```

### What to keep from it

- **The link is the secret.** `raisedAddress` and `shakenAddress` carry a seed after `#`: whoever
  holds the address can pass the Hand on or answer it. A browser never sends that part to a site, so
  keep it out of logs, queries and analytics too. `givenAddress` carries no secret.
- **`seed` is the raiser's to keep.** Lose the first link and the seed, and nobody new can be asked.
  The reward is not lost: it goes back after the expiry. `keysText`, `masterOfText` and `rootSeedOf`
  derive the seed from the raiser's account instead, so that it can be made again.
- **Open before you trust.** `openAddress` proves the whole route against the Hand that Core keeps
  and throws if Core would refuse it. Only then read the words (`readDescription`) or sign. Before a
  thank, ask Core itself (`checkGiveOnChain`): a giver's account may be a contract, which only the
  chain can ask.
- **`publicPart` goes with the link.** It is the part of the description that stands before `#`
  (next section). `encodeLive` and `shake` take it packed, in their options, and `toAddress` takes it
  as it is. `carryFor` hands a shaker both parts.
- **`answer.salt` stays with the giver.** With it they can prove their words later; the raiser gets
  the words alone.
- **Claims are in basis points of the whole reward** (`BPS` is 10 000). A claim is what a link still
  carries for those after it. A link starts at 10 000; a Shake takes `claimBps` and passes on
  `nextClaimBps`, and the difference is its margin. The giver gets the claim that is left, which must
  not be under the Hand's `minClaimBps`.

### Who may see the words

`describeHand` takes a `title`, a `content` that may be left out, and one of three modes. The mode decides what stands before `#`, where a site, a
proxy and a messenger's preview robot can read it; the rest rides inside the link.

| `mode` | Before `#` | `publicPart` | `shape` of the address |
|---|---|---|---|
| `"public"` | the Hand's number, title and details | all the words | `"described"` |
| `"unlisted"` | the Hand's number and title | the title | `"described"` |
| `"hidden"` | nothing, not even which Hand | none: leave it out | `"bare"` |

The reward, the raiser and the dates are on the chain for anyone in every mode.

### Variations

- **A shaker who keeps nothing** needs no address: `payee: zeroAddress` (viem's) and `nextClaimBps`
  equal to `received.end.claimBps`. With the zero address a margin is refused (`AnonymousMargin`).
- **An answer paid elsewhere:** `signer` is whoever signs, `payee` is any address they choose. Both
  signatures cover it.
- **Nobody helped:** from the expiry on, anyone may send the refund, and the whole reward goes to the
  raiser.

```ts
import { chainNow, readHand, refundCall, simulate } from "@ahand/sdk";
import { startChain } from "@ahand/sdk/testing";
import { createTestClient, http, type Address } from "viem";
import { foundry } from "viem/chains";

type Chain = Awaited<ReturnType<typeof startChain>>;

/** Moves the local chain past a Hand's expiry and returns the refund, ready to send. */
export async function refundAfterExpiry({ client, core, rpc }: Chain, handId: bigint, sender: Address) {
  const call = refundCall(core, handId);
  const early = await simulate(client, call, sender);
  if (!early.ok) console.log(early.refusal.name); // NotExpired, and nothing was sent

  const { coreHand } = await readHand(client, core, handId);
  const { timestamp } = await chainNow(client);
  const clock = createTestClient({ chain: foundry, mode: "anvil", transport: http(rpc) });
  await clock.increaseTime({ seconds: coreHand.expiry - timestamp });
  await clock.mine({ blocks: 1 });
  return call;
}
```

`startChain` returns the chain's `client`, `rpc`, `chainId`, `core` and `tokens`, and `stop`. Of
anvil's accounts, `ANVIL_KEYS[0]` deploys, and `ANVIL_KEYS[1]` to `ANVIL_KEYS[5]` hold a million of
each test token. The chain's clock runs 40 days ahead of yours, so a program that reads the machine's
clock instead of the chain's fails there at once.

## Your own chain

Replace `startChain` with a client of yours. Core stands at one address on every chain it is
deployed on, `CANONICAL_CORE`; today those are Base, and Base Sepolia, a test network.

```ts
import { CANONICAL_CORE, chainNow, getHandFor, readHand, setLogWindow } from "@ahand/sdk";
import { createPublicClient, http } from "viem";
import { baseSepolia } from "viem/chains";

const client = createPublicClient({ chain: baseSepolia, transport: http() }); // or your provider's URL
setLogWindow(client, 200); // this network's public RPC takes 200 blocks of logs a request
const getHand = getHandFor({ [baseSepolia.id]: client }, [{ chainId: baseSepolia.id, core: CANONICAL_CORE }]);

const { coreHand, stateAt } = await readHand(client, CANONICAL_CORE, 1n);
const now = await chainNow(client);
console.log(coreHand.reward, stateAt(now.timestamp)); // "missing", "open", "expired", "thanked" or "refunded"
```

There the raiser's account needs test ether for gas and test USDC for the reward (the token is
`0x036CbD53842c5426634e7929541eC2318f3dCF7e`, six decimals). Shakers and givers need neither.

## Errors

What opens or checks something throws when it is refused, and the class says who refused. Three
say it in what they return instead: `readDescription` (`status` is `"lost"` when words are missing),
`readHand` (`stateAt` says `"missing"` for a number nobody raised) and `simulate`.

| Thrown | By | Read | Means |
|---|---|---|---|
| `LinkError` | everything that opens or writes a link or an address | `code`; `refusal` where Core would refuse too | the link is damaged, of another Hand, or not valid (the codes are below) |
| `UntrustedCore` | `getHandFor`, so also `openAddress` | `chainId`, `core` | the link names a chain or a Core that is not in your list |
| `CoreRefused` | `getHandFor`, `checkRouteOnChain`, `checkGiveOnChain` | `name`, `position` | Core was asked and says no, by its own error's name. From `getHandFor` it is `NotRaised`: this chain has no such Hand, as with a link made on another local chain |
| `Refusal` | `checkRoute`, `checkGive` | `error`, `position` | Core was not asked, and would say no |
| `DescriptionTooLarge` | `describeHand`, when given `publicPartMaxChars` | `chars`, `max` | the public words are longer than your site allows in an address |
| `NotAKeySignatureError` | `masterOf`, `masterOfText` | the message | the signature is not the raiser's own key's, so no keys are made from it |
| `TypeError`, `RangeError`, `Error` | any | the message | a mistake in the call, or a network that did not answer (viem's own errors pass through unchanged) |

`simulate` returns `{ ok: false, refusal }`, with Core's error in `refusal.name`. Ask it before every transaction, and name as `from` the account that will send it: a thank from
anyone but the raiser answers `NotRaiser`, a second thank `NotOpen`, a refund before its time
`NotExpired`. An error that came from viem
says only that the transaction failed: `decodeCoreError(error)?.name` finds Core's error inside it,
and is `undefined` when it is not Core's. Core's errors, one by one:
[docs/core.md](../../docs/core.md).

| `LinkError.code` | The link or the address |
|---|---|
| `malformed` | is damaged or cut short, or is no link at all; also an address with nothing after `#` |
| `non-canonical` | is not written the one way it can be: most often a link cut short, like the row above |
| `unsupported` | is of a newer format |
| `not-this-hand` | was not made for the Hand Core keeps under this number |
| `another-hand` | names one Hand before `#` and another after it |
| `invalid` | would be refused by Core: `refusal` names the error |
| `unmatched-data` | carries words that nothing signed in it stands for |
| `too-long` | is longer than one transaction can carry |
| `no-canonical-core`, `no-site-chain` | leaves out a Core or a chain that your options say you do not know |

```ts
import { CoreRefused, LinkError, UntrustedCore, openAddress, type Hand, type LinkHead } from "@ahand/sdk";

export async function open(address: string, getHand: (head: LinkHead) => Promise<Hand>) {
  try {
    return await openAddress(address, getHand);
  } catch (error) {
    if (error instanceof UntrustedCore) return "a link to a contract this application does not read";
    if (error instanceof CoreRefused) return `no such Hand: ${error.name}`; // NotRaised
    if (error instanceof LinkError) return `this link does not open: ${error.code}`;
    throw error; // the network
  }
}
```

## What the SDK does not do

- **It trusts no Core for you.** A link names the contract it is for, and anyone can deploy one that
  agrees with any link. `getHandFor` answers only for the chains and Cores you list, and throws for
  the rest. Do not turn that into a warning with a button.
- **It does not vouch for Core.** Core is unaudited, and what it cannot promise by design is in
  [docs/limits.md](../../docs/limits.md).
- **It sends nothing.** Every call comes back as `{ to, data }`, and the transaction, its
  confirmation and its retry are yours. Send a thank with `worstThankGas(…).gasLimit`: an estimate
  finds the least gas that goes through, and with it a payout can be left waiting in Core.
- **It keeps nothing.** Links, seeds, salts and the Gives already seen live where you put them. Keep
  the Gives: `judgeGive` compares a new one with them and says when a shaker was cut out of the route.
- **It delivers nothing.** Links travel as people send them. `@ahand/deliver`, also in the
  repository, carries an answer back to the raiser over Nostr relays
  ([docs/delivery.md](../../docs/delivery.md)).
- **It reads no clock.** "Now" is the latest block's time (`chainNow`), as Core judges it.
- **It does not choose a payee.** Core pays any address but zero, its own included. Ask
  `payeeProblem` before anyone signs one.
- **It cannot take a link back.** A link sent is a link out until the Hand is thanked or refunded.

Everything Core leaves to an application, with this repository's own code for each:
[docs/app-duties.md](../../docs/app-duties.md).

## Reference

[REFERENCE.md](REFERENCE.md) lists every name with its type, by role. It is written from the code's
comments, and a test keeps it equal to them. How the parts work and why is in
[docs/sdk.md](../../docs/sdk.md); the link's format is in [docs/links.md](../../docs/links.md).

Two more entries: `@ahand/sdk/app` holds choices of this repository's own application (a price
snapshot, message ids, the length of a public address), which yours may make otherwise;
`@ahand/sdk/testing` holds the local chain (`startChain`, and anvil's public test keys in
`ANVIL_KEYS`), for tests and examples only.

## Licence

MIT.
