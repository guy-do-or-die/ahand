# Reference

<!-- Written by scripts/reference.ts from the code's own comments: change the comment, then run `bun run --cwd packages/sdk reference`. -->

Every name the SDK exports, under the role it is for. Start with the [README](README.md): a whole round needs about thirty of them.

- [Opening a link and reading a Hand](#opening-a-link-and-reading-a-hand)
- [Raiser](#raiser)
- [Shaker](#shaker)
- [Giver](#giver)
- [Raiser: checking a Give and thanking it](#raiser-checking-a-give-and-thanking-it)
- [Anyone: refunds and waiting money](#anyone-refunds-and-waiting-money)
- [Reading the chain](#reading-the-chain)
- [Verifier: the passport](#verifier-the-passport)
- [Signals: replies, marks and donations](#signals-replies-marks-and-donations)
- [Application](#application)
- [The format itself](#the-format-itself)

## Opening a link and reading a Hand

What every role starts with: a link proven against the Hand Core keeps, the Hand's state, and the raiser's words.

### `openAddress`

```ts
openAddress(address: string, getHand: (head: LinkHead) => Promise<Hand>, options?: LinkOptions): Promise<OpenedAddress>
```

The reader's side: the whole address. What is seen before `#` must agree with the link after it. (`src/address.ts`)

### `openLink`

```ts
openLink(bytes: Uint8Array, getHand: (head: LinkHead) => Promise<Hand>, options?: LinkOptions): Promise<OpenedLink>
```

Reads a link against the Hand it names. `getHand` answers with the Hand's terms as Core keeps them (`hands(handId)` on the chain and the Core the link names); the link then proves them: its first signature, or its pin, fits no other terms. What only the chain knows stays the application's to ask: whether the Hand is open, its expiry and its reward. Of several faults Core would refuse, the error names the first in Core's order: the Give's own fields, then per Shake its claim and its signature, then the Give against the route. (`src/link.ts`)

### `getHandFor`

```ts
getHandFor(clients: Record<number, PublicClient>, trusted: TrustedCore[]): (named: { chainId?: number; core?: Address; handId?: bigint; }) => Promise<Hand>
```

A `getHand` for `openAddress` and `viewOf` that fails closed: any chain or Core outside `trusted`, or a chain without a client, throws `UntrustedCore`; a Hand never raised throws Core's own `NotRaised`. The terms come from `hands(id)`, as Core judges signatures by them. (`src/chain.ts`)

### `readHand`

```ts
readHand(client: PublicClient, core: Address, handId: bigint): Promise<{ coreHand: CoreHand; hand: Hand; stateAt(now: number): HandState; shakesCount?: number; }>
```

Reads `hands(id)`, and `thanks(id)` for a closed Hand. `stateAt(now)` takes a block's timestamp, never the device's clock. `shakesCount` is there for a thanked Hand only: the number of Shakes on the route Core paid, as `thanks(id)` keeps it. (`src/chain.ts`)

### `readDescription`

```ts
readDescription(opened: OpenedLink): ReadDescription
```

The Hand's description, from `opened.ofHand` only: what hangs on the dataHash Core keeps for the Hand. Lists a shaker hung on its own Shake are never read here (they are not the raiser's words). Reads the root list and, if it names one, the hidden list behind `private`. (`src/describe.ts`)

### `readDescriptionOf`

```ts
readDescriptionOf(hand: Pick<Hand, "dataHash">, matched: MatchedData): ReadDescription
```

The same reader for a Hand and the data matched against its dataHash, where there is no opened link: a described address's `d` (`viewOf`'s `publicPart`), on the Hand's page and in a preview server's cards. (`src/describe.ts`)

### `chainNow`

```ts
chainNow(client: PublicClient): Promise<{ number: bigint; timestamp: number; }>
```

The latest block: the one clock of the whole system. (`src/chain.ts`)

### `toAddress`

```ts
toAddress(parts: AddressParts, options?: LinkOptions): string
```

Writes the address. The number before `#` is taken from the link itself, so the two cannot differ. A site whose own address has a query, a fragment or white space is refused: the number or the link would be lost in it. (`src/address.ts`)

### `viewOf`

```ts
viewOf(address: string, getHand: (seen: SeenAddress) => Promise<Hand>, options?: LinkOptions): Promise<{ seen: SeenAddress; hand?: Hand; publicPart?: MatchedData; }>
```

The site's side: what it may show of a Hand from the address alone, each word checked against the dataHash Core keeps. `getHand` is the site's own and answers only for the chains and Cores the site trusts: the Core an address names is a claim, and a contract of the claimant's own would confirm any description. For a described address, `publicPart` is the public part of the description, matched. (`src/address.ts`)

### `seenIn`

```ts
seenIn(address: string, options?: LinkOptions): SeenAddress
```

Reads the part of an address before `#`, as it is written: nothing is decoded, trimmed or resolved, so each address has one spelling. The site (scheme, host, a path of its own) is not the link's and is not judged. Query parameters other than `d` are someone else's and are skipped. (`src/address.ts`)

### `peekLink`

```ts
peekLink(bytes: Uint8Array, options?: LinkOptions): LinkHead
```

Reads what a link names, without the network and without checking the rest of it. (`src/link.ts`)

### `fromText`

```ts
fromText(text: string, options?: Pick<LinkOptions, "maxBytes">): Uint8Array
```

Reads either form: a string of digits is the decimal form, anything else base64url. Each link has one string in each form: loose bits at the end of base64url and leading zeros are refused. A text longer than a link of `options.maxBytes` (`MAX_LINK_BYTES`) can be is refused unread. (`src/link.ts`)

### `toDigits`

```ts
toDigits(bytes: Uint8Array): string
```

For a QR code: the same bytes as one decimal number, which a QR code packs in its numeric mode. (`src/link.ts`)

### `toText`

```ts
toText(bytes: Uint8Array): string
```

For a link sent as text: base64url without padding. A version 1 link starts with E or F. (`src/link.ts`)

### `domain`

```ts
domain(chainId: number, core: Address): Eip712Domain
```

The signing domain of the Core at `core` on chain `chainId`. (`src/types.ts`)

### `LinkError`

```ts
class LinkError extends Error { refusal?: { name: RefusalName; position?: number; }; code: LinkErrorCode; }
```

A link or an address that does not open, or that could not be written: `code` says why, and nothing of it was opened. Where Core itself would refuse what the link holds, `refusal` names Core's error. (`src/link.ts`)

### `UntrustedCore`

```ts
class UntrustedCore extends Error { chainId: number; core: `0x${string}`; }
```

A link named a chain or a Core outside the configured list. Not a LinkError: its own class. (`src/chain.ts`)

### `BPS`

```ts
const BPS: 10000
```

The whole reward, in basis points: `BPS` in Core. (`src/types.ts`)

### `CANONICAL_CORE`

```ts
const CANONICAL_CORE: `0x${string}`
```

The canonical Core's address, the same on every chain (tests check it is `coreAddressOf(CANONICAL_CORE_BUILD)`). (`src/canonical.ts`)

### `LinkErrorCode`

```ts
type LinkErrorCode = "malformed" | "unsupported" | "no-canonical-core" | "no-site-chain" | "non-canonical" | "too-long" | "another-hand" | "not-this-hand" | "invalid" | "unmatched-data";
```

Why a link or an address was refused; `docs/links.md` says what each means for the person holding it. (`src/link.ts`)

### `LinkHead`

```ts
interface LinkHead { version: number; kind: "live" | "addressed" | "give"; chainId: number; core: Address; handId: bigint; shakes: number; }
```

What a link names: enough to ask Core for the Hand's terms. (`src/link.ts`)

### `LinkOptions`

```ts
interface LinkOptions { canonicalCore?: Address | null; siteChain?: number; maxShakes?: number; publicPart?: Uint8Array; maxBytes?: number; }
```

What an application tells the readers and writers of links: every field has a default, and most callers give none. (`src/link.ts`)

### `MatchedData`

```ts
interface MatchedData { statements: Statement[][]; texts: string[]; }
```

Attachments read and checked against the hashes they stand behind. (`src/link.ts`)

### `OpenedLink`

```ts
interface OpenedLink { head: LinkHead; domain: Eip712Domain; hand: Hand; signedShakes: SignedShake[]; end: RouteEnd; seed?: Hex; linkKey?: Hex; signedGive?: SignedGive; statements: Statement[][]; texts: string[]; ofHand: MatchedData; publicPart: MatchedData; linkPart: MatchedData; }
```

A link read and proven against the Hand it names. (`src/link.ts`)

### `Hand`

```ts
interface Hand { handId: bigint; raiser: Address; token: Address; rootKey: Address; payoutGasK: number; minClaimBps: number; dataHash: Hex; }
```

What a Shake or a Give names its Hand by: its number, its raiser and all that the raiser sets for good in `raise`. Reward and expiry are not signed. An application reads these from `Raised` or from `hands(handId)`. (`src/types.ts`)

### `Shake`

```ts
interface Shake { nextKey: Address; payee: Address; claimBps: number; nextClaimBps: number; dataHash: Hex; }
```

One link of a route: the key it came from passes the Hand on to `nextKey`. (`src/types.ts`)

### `Give`

```ts
interface Give { signer: Address; payee: Address; claimBps: number; routeHash: Hex; dataHash: Hex; }
```

The end of a route: `signer` gave, `payee` gets what the route left. (`src/types.ts`)

### `SignedShake`

```ts
interface SignedShake { shake: Shake; keySig: Hex; }
```

A Shake with the signature of the key it came from. (`src/types.ts`)

### `SignedGive`

```ts
interface SignedGive { give: Give; keySig: Hex; giverSig: Hex; }
```

A Give with the signature of the route's last key and the signature of its signer. (`src/types.ts`)

### `Eip712Domain`

```ts
interface Eip712Domain { name: string; version: string; chainId: number; verifyingContract: Address; }
```

The four fields of a signing domain; `domain` makes Core's. (`src/types.ts`)

### `AddressShape`

```ts
type AddressShape = "bare" | "numbered" | "described";
```

How much an address shows before `#`: that it is a Hand, which one, or which one with the public part of its description. (`src/address.ts`)

### `SeenAddress`

```ts
interface SeenAddress { shape: AddressShape; chainId?: number; core?: Address; handId?: bigint; publicPart?: Uint8Array; }
```

What stands before `#`: what a site, a proxy or a preview robot can read. (`src/address.ts`)

### `AddressParts`

```ts
interface AddressParts { site: string; link: Uint8Array; shape: AddressShape; publicPart?: Attachments; form?: "text" | "digits"; }
```

What `toAddress` writes an address from. (`src/address.ts`)

### `OpenedAddress`

```ts
interface OpenedAddress extends OpenedLink { seen: SeenAddress; }
```

An opened link and what its address showed before `#`. (`src/address.ts`)

### `HandState`

```ts
type HandState = "missing" | "open" | "expired" | "thanked" | "refunded";
```

A Hand's state at a block's time. "expired": still open on chain, but its time is up. (`src/chain.ts`)

### `CoreHand`

```ts
interface CoreHand { handId: bigint; raiser: Address; expiry: number; openedAt: number; closedAt: number; token: Address; payoutGasK: number; minClaimBps: number; reward: bigint; rootKey: Address; dataHash: Hex; }
```

Every field of Core's `hands(id)`, typed. (`src/chain.ts`)

### `TrustedCore`

```ts
interface TrustedCore { chainId: number; core: Address; }
```

A Core the build trusts on one chain. (`src/chain.ts`)

### `ReadDescription`

```ts
interface ReadDescription { status: "none" | "attached" | "lost"; title?: string; content?: string; inbox?: Hex; reply?: Address; }
```

What `readDescription` returns: the raiser's words, as far as they arrived. (`src/describe.ts`)

## Raiser

Describes a Hand, raises it, writes its first link, and keeps the keys that rebuild that link.

### `describeHand`

```ts
describeHand(d: Description, limits?: DescribeLimits): Described
```

The statements, texts and dataHash of a new Hand's description, arranged for its mode. Texts are normalised here; an empty details text counts as none. A public description whose `d` would pass `limits.publicPartMaxChars` throws `DescriptionTooLarge`; unlisted and hidden have no such limit here (an unlisted title is bounded only by what the address carries). (`src/describe.ts`)

### `expiryAfter`

```ts
expiryAfter(now: number, seconds: number, maxExpiryPeriod: number, margin?: number): number
```

min(now + seconds, now + maxExpiryPeriod - margin); `now` is `chainNow().timestamp`. (`src/chain.ts`)

### `readLimits`

```ts
readLimits(client: PublicClient, core: Address): Promise<{ maxExpiryPeriod: number; name: string; version: string; }>
```

Reads what Core fixes for every Hand: the longest time an expiry may lie ahead, in seconds, and the name and version of its signing domain. (`src/chain.ts`)

### `newSeed`

```ts
newSeed(): Hex
```

A fresh seed from the system's generator: the first bytes of a fresh random key. (`src/link.ts`)

### `keyOfSeed`

```ts
keyOfSeed(seed: Hex): Hex
```

The link key a seed stands for. (`src/link.ts`)

### `approveCall`

```ts
approveCall(token: Address, spender: Address, amount: bigint): Call
```

Lets Core take `amount` of `token` from the raiser: the step before `raise` or `fund`. Not needed for a reward of zero. (`src/tx.ts`)

### `raiseCall`

```ts
raiseCall(core: Address, terms: RaiseTerms): Call
```

Raises a Hand. A reward of zero is valid: Core then never touches the token. (`src/tx.ts`)

### `simulate`

```ts
simulate(client: PublicClient, call: Call, from: Address): Promise<{ ok: true; gas: bigint; } | { ok: false; refusal: CoreRefusal; }>
```

Asks the chain what the call would do if `from` sent it now: an `eth_call`, then an estimate of its gas. A refusal by Core comes back decoded; anything else (a token's own error, a network that cannot be reached) is thrown as viem threw it. (`src/tx.ts`)

### `packAttachments`

```ts
packAttachments(attachments: Attachments | undefined): Uint8Array
```

Attachments as they travel, in a link or outside it: their number, then the kind, length and bytes of each, in ascending order. None at all is no bytes at all. (`src/link.ts`)

### `encodeLive`

```ts
encodeLive(route: LinkRoute & { seed: Hex; }, options?: LinkOptions): Promise<Uint8Array>
```

The link a shaker passes on: the route so far and the one secret, the seed of its last key. There is no way to give it a second secret. (`src/link.ts`)

### `fundCall`

```ts
fundCall(core: Address, handId: bigint, amount: bigint): Call
```

Adds `amount` to an open Hand's reward. Only the raiser, only before expiry. (`src/tx.ts`)

### `extendCall`

```ts
extendCall(core: Address, handId: bigint, expiry: number): Call
```

Moves an open Hand's expiry later. Only the raiser, only before the current expiry. (`src/tx.ts`)

### `castLine`

```ts
castLine(call: Call, opts?: { rpc?: string; from?: string; }): string
```

"cast send <to> <data> --rpc-url $RPC": the same call for a terminal, with `--value` when it carries ether and `--from` when a sender is named. How it signs (`--ledger`, `--account`, `--private-key`) is left to the person who runs it. (`src/tx.ts`)

### `findLaterHands`

```ts
findLaterHands(client: PublicClient, core: Address, handId: bigint, raiser: Address | undefined, options?: { forwarder?: Address | null; batch?: number; cap?: number; }): Promise<LaterLook>
```

Later Hands by the same raiser (by anyone, when none is named), found by Hand numbers rather than by logs. Core numbers its Hands 1, 2, 3… (`handsCount` is the newest), so every Hand raised after this one has a larger number, and `hands(id).raiser` says whose it is. "Later" means raised after this one: a Hand raised while this one was still open counts too. (`src/chain.ts`)

### `keysTypedData`

```ts
keysTypedData(chainId: number, core: Address, raiser: Address): { domain: { name: string; version: string; chainId: number; verifyingContract: `0x${string}`; }; types: { readonly Keys: readonly [{ readonly name: "purpose"; readonly type: "string"; }, { readonly name: "raiser"; readonly type: "address"; }]; }; primaryType: "Keys"; message: { purpose: string; raiser: `0x${string}`; }; }
```

The EIP-712 keys message: domain {name: "aHand keys", version: "1", chainId, verifyingContract: core}. (`src/keys.ts`)

### `masterOf`

```ts
masterOf(signature: Hex, signed: KeysMessage): Promise<Hex>
```

HKDF extract over the raiser's signature of the keys message: 32 bytes. Throws unless the signature is a key's and recovers to `signed.raiser` over `keysTypedData(signed…)`. (`src/keys.ts`)

### `rootSeedOf`

```ts
rootSeedOf(master: Hex, book: Hex, n: number): Promise<Hex>
```

The link seed of the raiser's Hand number `n` in `book`: 16 bytes. (`src/keys.ts`)

### `inboxSecretOf`

```ts
inboxSecretOf(master: Hex, book: Hex, n: number): Promise<Hex>
```

The inbox secret of the raiser's Hand number `n` in `book`: 32 bytes, another HKDF info. (`src/keys.ts`)

### `replySecretOf`

```ts
replySecretOf(master: Hex, book: Hex, n: number): Promise<Hex>
```

The reply secret of the raiser's Hand number `n` in `book`: 32 bytes, another HKDF info. It signs the raiser's replies (reply.ts) and nothing else; its address stands in the Hand's description as `reply.a1`. Kept apart from the inbox secret, which reads and signs the conversation, so a leak of one is not a leak of the other. (`src/keys.ts`)

### `postSecretOf`

```ts
postSecretOf(master: Hex, book: Hex, n: number, list: string): Promise<Hex>
```

The post secret of the raiser's Hand number `n` in `book` for one kind of open list (`list`, such as "bitsocial"): 32 bytes, another HKDF info. It is the secret of the key that signs the Hand's entry there, on the curve that list uses (an ed25519 seed for Bitsocial, bitsocial.ts), so the raiser is the entry's author and whoever keeps the list only checks and passes it on. One key per Hand and kind of list: two entries of one raiser do not share an author, and no secret is used on two curves. It signs nothing else, and no other key follows from it. (`src/keys.ts`)

### `storeKeyOf`

```ts
storeKeyOf(master: Hex): Promise<Hex>
```

The account's store key: 32 bytes for a symmetric cipher (the app uses AES-256-GCM), the same on every device the account's key signs on, and unrelated to any root seed or inbox secret. (`src/keys.ts`)

### `earlierStoreKeyOf`

```ts
earlierStoreKeyOf(master: Hex): Promise<Hex>
```

The key a device seals the masters of the account's earlier confirmations with, apart from its store key: what opens the records of one device, and may be carried over a reload, does not open the account's keys. (`src/keys.ts`)

### `keysMarkOf`

```ts
keysMarkOf(master: Hex): Promise<Hex>
```

A mark of a master: 16 bytes that are the same whenever the keys confirmation gave the same master, and unrelated to every key made from it. Not a secret. A device keeps it from an account's first confirmation and compares it on every later one, so a signer that stops answering the same way is noticed before anything is made from its new answer. (`src/keys.ts`)

### `masterOfOwnSecret`

```ts
masterOfOwnSecret(secret: Hex, signed: KeysMessage): Promise<Hex>
```

The master an account's own secret gives on a chain and Core: 32 bytes, as `masterOf` gives. (`src/keys.ts`)

### `newOwnSecret`

```ts
newOwnSecret(): Hex
```

32 random bytes: an account's own secret, for a key file made without a passkey. (`src/keys.ts`)

### `passkeySaltOf`

```ts
passkeySaltOf(signed: KeysMessage): Hex
```

The input a passkey's PRF is evaluated with (`extensions.prf.eval.first`) for an account on a chain and Core: 32 bytes, one per account, so a passkey's answer for one account tells nothing of its answer for another. (`src/keys.ts`)

### `passkeyUserOf`

```ts
passkeyUserOf(signed: KeysMessage): Hex
```

The first 16 bytes of the user handle a passkey for this account is made with. The other 16 are random, so a second passkey for the same account never takes the first one's place in a credential manager (they replace a passkey with the same handle); these 16 tell, when a passkey answers, whether it was made for this account. Not a secret. (`src/keys.ts`)

### `passkeyIsFor`

```ts
passkeyIsFor(userHandle: Hex, signed: KeysMessage): boolean
```

Whether a passkey's user handle names this account (`passkeyUserOf` as its first 16 bytes). (`src/keys.ts`)

### `keyFileLine`

```ts
keyFileLine(secret: Hex, signed: KeysMessage): string
```

A key file's key line: the tag, the chain, Core, the raiser, the secret and 4 check bytes, in one line of plain text. Whoever has the line has the account's keys on that chain and Core. (`src/keys.ts`)

### `readKeyFile`

```ts
readKeyFile(text: string): { secret: Hex; signed: KeysMessage; } | undefined
```

The secret and what it is for, from the key line anywhere in a file's text; undefined when there is none or it does not check. (`src/keys.ts`)

### `newBook`

```ts
newBook(): Hex
```

8 random bytes, one per device and raiser. (`src/keys.ts`)

### `rootKeyOf`

```ts
rootKeyOf(master: Hex, book: Hex, n: number): Promise<Address>
```

The root key address of Hand number `n` in `book`: the address Core keeps as `rootKey`. (`src/keys.ts`)

### `matchRoot`

```ts
matchRoot(master: Hex, book: Hex, rootKey: Address, maxN?: number): Promise<number | undefined>
```

The `n` whose root key is `rootKey`, searching 0 to `maxN`. (`src/keys.ts`)

### `DescriptionTooLarge`

```ts
class DescriptionTooLarge extends Error { name: "DescriptionTooLarge"; chars: number; max: number; }
```

A public description whose `d` would be longer than the application allows (`publicPartMaxChars`; `PUBLIC_PART_MAX_CHARS` in `@ahand/sdk/app`). Nothing was raised: shorten the words, or describe the Hand unlisted or hidden, where the details ride after `#`. (`src/describe.ts`)

### `NotAKeySignatureError`

```ts
class NotAKeySignatureError extends Error { }
```

`masterOf`'s refusal of a signature that is not the raiser's own key's (a smart account's, a wrapped or a passkey's): an app tells it apart from any other failure by this class. (`src/keys.ts`)

### `EXPIRY_MARGIN`

```ts
const EXPIRY_MARGIN: 600
```

The seconds kept below Core's cap when an expiry is chosen. (`src/chain.ts`)

### `LATER_HANDS_BATCH`

```ts
const LATER_HANDS_BATCH: 200
```

How many Hands one request of `findLaterHands` reads through the forwarder. (`src/chain.ts`)

### `LATER_HANDS_CAP`

```ts
const LATER_HANDS_CAP: 20000
```

How many of the Hands raised after a Hand `findLaterHands` reads at most: the newest ones. (`src/chain.ts`)

### `CORE_ABI`

```ts
const CORE_ABI
```

AHandCore's ABI exactly as forge builds it (`aHandCoreAbi` of `@ahand/abi`), under the SDK's name: every call, read and event decoding here uses it, and so can an application. (`src/tx.ts`)

### `STATEMENT`

```ts
const STATEMENT
```

The names of the statements in a Hand's description. (`src/describe.ts`)

### `KEYS_DOMAIN_NAME`

```ts
const KEYS_DOMAIN_NAME: "aHand keys"
```

The signing domain of the keys message: not Core's, so its signature is never a Shake or a Give. (`src/keys.ts`)

### `KEYS_DOMAIN_VERSION`

```ts
const KEYS_DOMAIN_VERSION: "1"
```

The version in that domain. (`src/keys.ts`)

### `KEYS_PURPOSE`

```ts
const KEYS_PURPOSE: "Rebuilds my aHand links and opens replies to me. I sign this only on a site I trust."
```

The message's own words are the warning the wallet shows. (`src/keys.ts`)

### `KEYS_TYPES`

```ts
const KEYS_TYPES: { readonly Keys: readonly [{ readonly name: "purpose"; readonly type: "string"; }, { readonly name: "raiser"; readonly type: "address"; }]; }
```

The keys message as `signTypedData` takes it. (`src/keys.ts`)

### `KEY_FILE_TAG`

```ts
const KEY_FILE_TAG: "aHand-key/1"
```

The first word of a key file's key line, and its version. (`src/keys.ts`)

### `OWN_SECRET_BYTES`

```ts
const OWN_SECRET_BYTES: 32
```

How many bytes an account's own secret is: a PRF output's size, and a random secret's. (`src/keys.ts`)

### `BOOK_BYTES`

```ts
const BOOK_BYTES: 8
```

How many bytes a book's id is (`newBook`). (`src/keys.ts`)

### `MATCH_ROOT_MAX_N`

```ts
const MATCH_ROOT_MAX_N: 1000
```

How far `matchRoot` looks by default: Hand numbers 0 to 1 000 of one book. (`src/keys.ts`)

### `Attachments`

```ts
interface Attachments { statements?: Statement[][]; texts?: string[]; }
```

What may travel with a link without being part of the route; each is checked against a hash. (`src/link.ts`)

### `LinkRoute`

```ts
interface LinkRoute { domain: Eip712Domain; hand: Hand; signedShakes: readonly SignedShake[]; attachments?: Attachments; }
```

A route to write as a link: only one Core would take is written. (`src/link.ts`)

### `LaterHand`

```ts
interface LaterHand { handId: bigint; openedAt: number; rootKey: Address; }
```

A Hand found by `findLaterHands`: its number, when it was raised (the chain's time) and its root key. (`src/chain.ts`)

### `LaterLook`

```ts
interface LaterLook { handsCount: bigint; after: bigint; reads: number; capped: boolean; requests: number; run(onProgress?: (found: LaterHand[], done: number) => void | boolean): Promise<LaterHand[]>; }
```

A planned look for later Hands: what it will read, said before it reads, so a screen can ask first. (`src/chain.ts`)

### `Call`

```ts
interface Call { to: Address; data: Hex; value?: bigint; gas?: bigint; }
```

One call, the same bytes for wagmi, EIP-5792 batches, exit.html and cast. (`src/tx.ts`)

### `RaiseTerms`

```ts
interface RaiseTerms { token: Address; reward: bigint; expiry: number; rootKey: Address; payoutGasK: number; minClaimBps: number; dataHash: Hex; }
```

The terms of `raise`. The reward may be zero. (`src/tx.ts`)

### `DescribeMode`

```ts
type DescribeMode = "public" | "unlisted" | "hidden";
```

How much of a description stands before `#`: all of it, the title, or nothing. (`src/describe.ts`)

### `Description`

```ts
interface Description { mode: DescribeMode; title: string; content?: string; inbox?: Hex; reply?: Address; salt?: Hex; }
```

What `describeHand` takes: the raiser's words and who may see them. (`src/describe.ts`)

### `Described`

```ts
interface Described { dataHash: Hex; shape: AddressShape; linkPart?: Attachments; publicPart?: Attachments; salt?: Hex; }
```

What `describeHand` returns: the hash for Core and the two parts for the link. (`src/describe.ts`)

### `DescribeLimits`

```ts
interface DescribeLimits { publicPartMaxChars?: number; }
```

What an application allows a description to take. (`src/describe.ts`)

### `KeysMessage`

```ts
interface KeysMessage { chainId: number; core: Address; raiser: Address; }
```

What the keys message was signed for: the arguments of `keysTypedData`. (`src/keys.ts`)

### `signHandPost`

```ts
signHandPost(secret: Hex, post: HandPost): SignedHandPost
```

Signs a Hand's post with its post secret (`postSecretOf`): the publication a community's node passes on as it is. (`src/bitsocial.ts`)

### `cborOf`

```ts
cborOf(value: CborValue): Uint8Array
```

Deterministic CBOR as pkc-js (cborg) writes it: map keys by length, then byte by byte; undefined fields left out. (`src/bitsocial.ts`)

### `bitsocialAddressOf`

```ts
bitsocialAddressOf(publicKey: Uint8Array): string
```

The author address pkc-js shows for an ed25519 public key: the libp2p peer id (base58btc of the identity multihash of its protobuf). (`src/bitsocial.ts`)

### `bitsocialAuthorOf`

```ts
bitsocialAuthorOf(secret: Hex): { publicKey: Uint8Array; address: string; }
```

The post key's public half and its author address, from a post secret. (`src/bitsocial.ts`)

### `bitsocialWalletProofText`

```ts
bitsocialWalletProofText(authorAddress: string, wallet: string, timestamp: number): string
```

BSIP-22: the text a wallet signs (EIP-191) to say "this author key is mine". (`src/bitsocial.ts`)

### `BITSOCIAL_PROTOCOL_VERSION`

```ts
const BITSOCIAL_PROTOCOL_VERSION: "1.0.0"
```

The pkc-js protocol version a post is written for. (`src/bitsocial.ts`)

### `CborValue`

```ts
type CborValue = string | number | boolean | null | readonly CborValue[] | { readonly [key: string]: CborValue | undefined; };
```

A value a post's signed fields may hold. (`src/bitsocial.ts`)

### `HandPost`

```ts
interface HandPost { communityPublicKey: string; communityName?: string; title: string; content: string; link: string; timestamp?: number; author?: { readonly [key: string]: CborValue | undefined; }; }
```

What the raiser's post says: the Hand's own words and its link. (`src/bitsocial.ts`)

### `SignedHandPost`

```ts
interface SignedHandPost { communityPublicKey: string; communityName?: string; protocolVersion: string; timestamp: number; title: string; content?: string; link: string; author?: HandPost["author"]; signature: { signature: string; publicKey: string; type: "ed25519"; signedPropertyNames: string[]; }; }
```

A post signed for a community: what a node's relay route takes as it is. (`src/bitsocial.ts`)

### `handPostContent`

```ts
handPostContent(details: string, terms: PostTerms): string
```

A post's text: the Hand's terms in one line, then its details. The raiser's app writes it and a community's node, which reads the same terms from Core, expects this text or the details alone. (`src/bitsocial.ts`)

### `signHandComment`

```ts
signHandComment(secret: Hex, comment: HandComment): Signed<HandComment & { parentCid: string; timestamp: number; }>
```

Signs a comment under a Hand's post: the publication a community's node passes on as it is. (`src/bitsocial.ts`)

### `readHandComment`

```ts
readHandComment(publication: unknown, at: Pick<HandComment, "communityPublicKey" | "communityName" | "postCid">): ReadComment | undefined
```

Reads a comment somebody else handed over (a community's node): undefined unless its author signed these very words, for this community and under this post. So a node can leave a comment out, and cannot write or change one. (`src/bitsocial.ts`)

### `signRaiserMark`

```ts
signRaiserMark(inboxSecret: Hex, mark: RaiserMark): Hex
```

The raiser's word that a comment's author is the raiser: a signature by the Hand's inbox secret, whose public half the Hand's description names. Anybody may post a public Hand into a list, so being the post's author proves nothing. (`src/bitsocial.ts`)

### `isRaiserMark`

```ts
isRaiserMark(signature: unknown, inbox: Hex, mark: RaiserMark): boolean
```

Whether the mark is the raiser's, by the inbox key of the Hand's own description. (`src/bitsocial.ts`)

### `COMMENT_MAX`

```ts
const COMMENT_MAX: 1000
```

The longest comment a node of an aHand community takes. (`src/bitsocial.ts`)

### `PostTerms`

```ts
interface PostTerms { reward: bigint; decimals?: number; expiry: number; }
```

What a post says of its Hand's terms, in one line: a list's own reader sees no card. (`src/bitsocial.ts`)

### `HandComment`

```ts
interface HandComment { communityPublicKey: string; communityName?: string; postCid: string; content: string; timestamp?: number; author?: { displayName?: string; wallets?: { eth: BitsocialWallet; }; }; }
```

A public comment under a Hand's post. (`src/bitsocial.ts`)

### `ReadComment`

```ts
interface ReadComment { author: string; publicKey: Uint8Array; wallet?: Address; content: string; timestamp: number; }
```

What a comment's own signature stands for. (`src/bitsocial.ts`)

### `RaiserMark`

```ts
interface RaiserMark { chainId: number; core: Address; handId: bigint; author: string; }
```

The Hand and the comment's author a raiser's mark binds. (`src/bitsocial.ts`)

### `bitsocialWalletOf`

```ts
bitsocialWalletOf(authorAddress: string, wallet: Address, timestamp: number, signature: Hex): BitsocialWallet | undefined
```

The entry a comment carries under `author.wallets.eth`, from the wallet's answer to `bitsocialWalletProofText`. Undefined when the answer is not that account's own key over that text: BSIP-22 knows no contract account, and a node refuses the whole comment over a bad entry. (`src/bitsocial.ts`)

### `BitsocialWallet`

```ts
type BitsocialWallet = { address: Address; timestamp: number; signature: { signature: Hex; type: "eip191"; }; };
```

BSIP-22: one entry of `author.wallets`, a wallet's own word that an author key is its. (`src/bitsocial.ts`)

### `keysText`

```ts
keysText(host: string, signed: KeysMessage, turn?: number): string
```

The keys confirmation as an app asks it: one text for everything an account has in aHand, in the shape of EIP-4361, so a wallet that knows it compares `host` with the site that asks and warns when they differ. Every part of it is fixed for an account and a turn: the same text, and so the same signature, on every device. It is good for no login: its nonce never changes. `turn` counts from 1 and goes up when the person changes the keys (`movedText`). (`src/keys.ts`)

### `masterOfText`

```ts
masterOfText(signature: Hex, host: string, signed: KeysMessage, turn?: number): Promise<Hex>
```

The master from the raiser's signature of `keysText(host, signed, turn)`. Refuses what `masterOf` refuses. (`src/keys.ts`)

### `movedText`

```ts
movedText(host: string, signed: KeysMessage, turn: number): string
```

What an account signs beside it when it goes over to the keys of `turn`: a word to its other devices, and no secret. They take it only with this signature, so whoever got the earlier keys can't send them anywhere. (`src/keys.ts`)

### `saidMoved`

```ts
saidMoved(signature: Hex, host: string, signed: KeysMessage, turn: number): Promise<boolean>
```

Whether the raiser itself said that its keys are of `turn` now: its own signature of `movedText`. (`src/keys.ts`)

### `movedKeysOf`

```ts
movedKeysOf(secret: Hex): Promise<CopyKeys>
```

Where a device with the keys of one turn looks for the word that the account has gone over to later ones: made from one of that turn's two copy secrets (`copySecretsOf`), so there is a place for each side and no key a relay sees stands for both. (`src/keys.ts`)

### `movedSignerOf`

```ts
movedSignerOf(secret: Hex): Promise<Hex>
```

The key that word is given to the relays with: made from the same side's secret of the later turn, so whoever has the earlier one can't delete it as its author. (`src/keys.ts`)

### `handCopyKeys`

```ts
handCopyKeys(secret: Hex, rootKey: Address): Promise<CopyKeys>
```

The keys of the copy of what a person has on one Hand, from their secret and the Hand's root key, which Core keeps for everyone: another device lists the Hands by number, makes the keys and asks. (`src/keys.ts`)

### `copySecretsOf`

```ts
copySecretsOf(master: Hex): Promise<CopySecrets>
```

The secrets of an account's sealed copies, from its master. (`src/keys.ts`)

### `linesKeysOf`

```ts
linesKeysOf(secret: Hex): Promise<CopyKeys>
```

The keys of a conversation's own lines, from the secret the conversation is written with (a Hand's inbox secret, a Give's chat key). Whoever writes keeps a sealed copy of each line there, and every device that has the secret reads it. The keys tie the lines to nothing else: not to the inbox, not to the account's copy. (`src/keys.ts`)

### `newCopyCode`

```ts
newCopyCode(): Hex
```

16 random bytes that stand for the account where there is none. Made anew each time the person asks for another device, not before. (`src/keys.ts`)

### `copySecretOfCode`

```ts
copySecretOfCode(code: Hex): Promise<Hex>
```

The secret of the sealed copies of a person without an account: it stands where an account's `given` does. (`src/keys.ts`)

### `CopyKeys`

```ts
interface CopyKeys { rcpt: Hex; conversation: Hex; }
```

What finds and opens a sealed copy: the secret it is sent to, and the key it is sealed with. (`src/keys.ts`)

### `CopySecrets`

```ts
interface CopySecrets { raised: Hex; given: Hex; }
```

The two secrets an account's sealed copies are made from: one for the Hands it raised, one for what it answered and passed on. Neither is ever shown to a relay. Each Hand has keys of its own under each (`handCopyKeys`), so no key a relay sees lives longer than one Hand's story, and none says that a raise and an answer are one person's. (`src/keys.ts`)

### `COPY_CODE_BYTES`

```ts
const COPY_CODE_BYTES: 16
```

How many bytes a person without an account carries from the old device to the new one. (`src/keys.ts`)

## Shaker

Passes the link on, with or without a margin and with or without a name.

### `shake`

```ts
shake(opened: OpenedLink, terms: { payee: Address; nextClaimBps: number; dataHash?: Hex; }, options?: LinkOptions, attachments?: Attachments): Promise<{ link: Uint8Array; seed: Hex; }>
```

Passes a live link on: a fresh seed, a Shake signed by the link's key to the new seed's key, and the new link, which carries the new seed and not the old one. What was attached inside the link travels on with it, unless other `attachments` are given. (`src/link.ts`)

### `carryFor`

```ts
carryFor(opened: OpenedAddress, shape: AddressShape): { linkPart: Attachments; publicPart?: Attachments; }
```

What a shaker passes on with the next link, in `shape`: the same attachments in the same places, or for a bare address everything inside. Use it as (`src/describe.ts`)

### `shakeAs`

```ts
shakeAs(opened: OpenedLink, terms: { payee: Address; nextClaimBps: number; statements?: readonly Statement[]; texts?: readonly string[]; }, account: ShakerSigner, options?: LinkOptions, attachments?: Attachments): Promise<{ link: Uint8Array; seed: Hex; }>
```

Passes a live link on with the shaker's account standing behind the Shake: `shake` with a proof. The next key is made first, the account signs the pass that leads to it, and the Shake's list holds the proof beside whatever `statements` the shaker hangs on the Shake. The account is asked once and signs nothing Core takes. What was attached inside the link travels on with it. (`src/shaker.ts`)

### `shakesLeft`

```ts
shakesLeft(hand: Hand, signedShakes: readonly SignedShake[], options?: { rules?: ThankGasRules; giverCodeGas?: number; giverSigBytes?: number; }): number
```

How many more times a route can be passed on and still be thanked in one transaction, counting each further Shake at its worst: it keeps a margin, and its payee burns the payout's limit. Every byte of the calldata is counted at its highest price, so the answer never promises a Shake that the worst gas would then refuse. The Give is counted as signed by a key, unless the application names what a contract giver needs: the gas of its check and the size of its signature. Zero when the route is already at the limit, or past it. (`src/gas.ts`)

### `readShakers`

```ts
readShakers(opened: Pick<OpenedLink, "domain" | "hand" | "signedShakes" | "statements" | "texts">, askSignerCode?: AskSignerCode): Promise<ShakerReading[]>
```

Reads the proof on every Shake of an opened link, in route order. (`src/shaker.ts`)

### `readShaker`

```ts
readShaker(core: Eip712Domain, hand: Hand, signedShakes: readonly SignedShake[], position: number, attached: Attached, askSignerCode?: AskSignerCode): Promise<ShakerReading>
```

Reads the proof on the Shake at `position`, against the Hand and the route as proven. Offline it proves a key's signature fully, with no network. Anything the account's own key did not make is for the account's code to judge, through `askSignerCode` (the application's call to the chain, `askSigner` in wallet.ts, which also refuses an address with no code); without it the answer is "unchecked". A network that does not answer throws from `askSignerCode`, and so from here: it is never read as a bad proof. (`src/shaker.ts`)

### `encodeAddressed`

```ts
encodeAddressed(route: LinkRoute, options?: LinkOptions): Promise<Uint8Array>
```

A link without a secret: the route ends at an address whose shaker signs for itself, or the route is only shown. It takes no seed and no key. (`src/link.ts`)

### `newKey`

```ts
newKey(): { privateKey: Hex; address: Address; }
```

A fresh link key: whoever holds the private key holds the link from here on. (`src/sign.ts`)

### `signShake`

```ts
signShake(linkKey: Hex, domain: Eip712Domain, hand: Hand, shake: Shake): Promise<Hex>
```

Signs a Shake with the link key it comes from: the root key for the first, then each `nextKey`. (`src/sign.ts`)

### `canReshape`

```ts
canReshape(from: AddressShape, to: AddressShape): boolean
```

Whether a shaker may write a link received in one shape in another: the same shape, or bare. Never one that shows more, which would publish what the raiser hid; bare is the one shape that hides more, and the one a QR code always takes. (`src/describe.ts`)

### `shakerDomain`

```ts
shakerDomain(core: Eip712Domain): Eip712Domain
```

The domain a shaker's proof is signed under: Core's chain and address, and a version Core does not have. (`src/shaker.ts`)

### `besideProof`

```ts
besideProof(statements: readonly Statement[]): Statement[]
```

The statements of a Shake's list that are not the proof's own. (`src/shaker.ts`)

### `besideHash`

```ts
besideHash(statements: readonly Statement[]): Hex
```

What the proof covers of a Shake's list: the hash of the statements beside it, zero for none. (`src/shaker.ts`)

### `shakenByTypedData`

```ts
shakenByTypedData(core: Eip712Domain, hand: Hand, passed: ShakenBy)
```

What a wallet is asked to sign. `core` is Core's own domain; the proof's domain is made from it. (`src/shaker.ts`)

### `shakenByDigest`

```ts
shakenByDigest(core: Eip712Domain, hand: Hand, passed: ShakenBy): Hex
```

The hash a shaker's signature is made on: the same bytes `shakenByTypedData` leads a wallet to. (`src/shaker.ts`)

### `lastKeyOf`

```ts
lastKeyOf(hand: Hand, signedShakes: readonly SignedShake[], position: number): Address
```

The key a Shake at `position` comes from. (`src/shaker.ts`)

### `proofStatements`

```ts
proofStatements(account: Address, signature: Hex, hash: Hex): Promise<{ statements: Statement[]; text?: string; }>
```

The proof's statements for `signature` by `account` over `hash` (`shakenByDigest`), and the text to attach if the signature does not stand in the list. It stands there in a key's one form (`toCoreSignature`) when it already has that form, or when the account's own key made it in another spelling (v 0 or 1, the upper `s`, 64 bytes). Anything else travels exactly as it was made, because only the account's code can read it: a contract account may give 64 or 65 bytes a meaning of its own (Safe's approved hash is r = an owner, s = 0, v = 1), and its code must be asked about the very bytes it made. (`src/shaker.ts`)

### `SHAKER_DOMAIN_VERSION`

```ts
const SHAKER_DOMAIN_VERSION: "shaker/1"
```

The version of the domain a shaker's proof is signed under: Core's own is `core`. (`src/shaker.ts`)

### `SHAKER`

```ts
const SHAKER: "shaker"
```

The names of the proof's statements on a Shake's list. No other statement's name starts this way. (`src/shaker.ts`)

### `SHAKER_R`

```ts
const SHAKER_R: "shaker.r"
```

The proof's signature, first half. (`src/shaker.ts`)

### `SHAKER_VS`

```ts
const SHAKER_VS: "shaker.vs"
```

Its second half with the recovery bit (ERC-2098). (`src/shaker.ts`)

### `SHAKER_SIG`

```ts
const SHAKER_SIG: "shaker.sig"
```

The hash of a signature of any other form, which travels as an attached text. (`src/shaker.ts`)

### `SHAKEN_BY_TYPE_STRING`

```ts
const SHAKEN_BY_TYPE_STRING: string
```

The type a shaker's account signs, with the `Hand` type it names. (`src/shaker.ts`)

### `SHAKEN_BY_TYPEHASH`

```ts
const SHAKEN_BY_TYPEHASH: `0x${string}`
```

keccak256 of `SHAKEN_BY_TYPE_STRING`. (`src/shaker.ts`)

### `SHAKEN_BY_TYPES`

```ts
const SHAKEN_BY_TYPES
```

The same type as a wallet takes it for `signTypedData`. (`src/shaker.ts`)

### `ShakenBy`

```ts
interface ShakenBy { account: Address; lastKey: Address; nextKey: Address; payee: Address; claimBps: number; nextClaimBps: number; dataHash: Hex; }
```

One Shake as its proof names it. (`src/shaker.ts`)

### `ShakerReading`

```ts
type ShakerReading = { status: "none"; } | { status: "proved"; account: Address; by: "key" | "code"; } | { status: "unchecked"; account: Address; } | { status: "refused"; claimed?: Address; reason: "malformed" | "not-its-signature" | "signature-missing"; };
```

What a reader may say about who made a Shake. (`src/shaker.ts`)

### `Attached`

```ts
interface Attached { statements: readonly (readonly Statement[])[]; texts: readonly string[]; }
```

What travelled with the link: the lists and texts it attached (an `OpenedLink` has them). (`src/shaker.ts`)

### `ShakerSigner`

```ts
interface ShakerSigner { address: Address; signTypedData(typedData: ReturnType<typeof shakenByTypedData>): Promise<Hex>; }
```

Anything that signs a shaker's proof as typed data: a viem account, or a wallet behind a client. (`src/shaker.ts`)

## Giver

Puts an answer under a Give and signs it.

### `answerData`

```ts
answerData(words: string, salt?: Hex): AnswerData
```

The Give's `dataHash` for `words`, under `salt` or a fresh one. (`src/answer.ts`)

### `signGiveWithKey`

```ts
signGiveWithKey(key: Hex, domain: Eip712Domain, hand: Hand, give: Give): Promise<Hex>
```

Signs a Give with a private key: the route's last link key, or a giver's own key. (`src/sign.ts`)

### `walletKind`

```ts
walletKind(client: PublicClient, address: Address): Promise<WalletKind>
```

Asks the chain what stands at an address, so `signGive` knows which form its signature takes. (`src/wallet.ts`)

### `signGive`

```ts
signGive(signer: GiveSigner, kind: WalletKind, domain: Eip712Domain, hand: Hand, give: Give): Promise<Hex>
```

Asks the giver's wallet to sign a Give. For a key or a delegated account the answer is brought to Core's 65-byte form; an ERC-6492 wrapper or a contract's own signature is returned as it came. (`src/wallet.ts`)

### `encodeGive`

```ts
encodeGive(route: LinkRoute & { signedGive: SignedGive; }, options?: LinkOptions): Promise<Uint8Array>
```

What the giver sends the raiser: the route and the Give that ends it, with both signatures and no secret. The giver's signature travels as it is; `checkGive` judges it. (`src/link.ts`)

### `isAnswerOf`

```ts
isAnswerOf(dataHash: Hex, words: string, salt: Hex): boolean
```

Whether `words` under `salt` are what the Give's `dataHash` stands for. Never throws: a salt of the wrong length, or words that are not these, are simply not the answer. (`src/answer.ts`)

### `signGiveWithWallet`

```ts
signGiveWithWallet(wallet: GiveSigner, domain: Eip712Domain, hand: Hand, give: Give): Promise<Hex>
```

Asks the giver's wallet to sign a Give and returns what the wallet answered, untouched: a smart wallet's signature is its own format and goes to Core as it is. For a wallet that is a plain key, bring the answer to Core's form with `toCoreSignature`. (`src/sign.ts`)

### `toCoreSignature`

```ts
toCoreSignature(signature: Hex): Hex
```

Core takes a key's signature only as 65 bytes, `r`, `s`, `v`, with `v` 27 or 28 and `s` in the lower half of the curve's order. Wallets and libraries also give the same signature as 64 bytes (ERC-2098), with `v` 0 or 1, or with the higher `s`: this brings each of them to the one form Core takes. The signer stays the same. Anything else is not a key's signature and throws. (`src/sign.ts`)

### `answerSalt`

```ts
answerSalt(): Hex
```

A fresh salt for one Give. (`src/answer.ts`)

### `answerValue`

```ts
answerValue(words: string, salt: Hex): Hex
```

The statement's value: the hash of the salt and then the words' bytes. The words are hashed in the form everyone sees them (`normalizeText`), whatever the device they were typed on. (`src/answer.ts`)

### `isErc6492`

```ts
isErc6492(signature: Hex): boolean
```

Whether a signature is wrapped per ERC-6492 (an account that is not deployed yet). (`src/wallet.ts`)

### `unwrapErc6492`

```ts
unwrapErc6492(signature: Hex): { factory: Address; factoryData: Hex; signature: Hex; } | undefined
```

viem's parser: the factory, its data and the inner signature; undefined for a plain signature. (`src/wallet.ts`)

### `askSigner`

```ts
askSigner(client: PublicClient): AskSignerCode
```

The question the SDK's offline `checkGive` asks when the signer's own key did not sign: what the account's code says about the signature. An account with code is asked by ERC-1271 as Core asks it, and nothing else counts: a key's signature in a form Core does not take (the higher s, a `v` from 0) is not accepted for an account that delegates its code. An account that is not deployed yet is asked by ERC-6492, with viem's `verifyHash` (one `eth_call` that deploys it in simulation first). A plain signature for an address without code is refused, as Core refuses it: there is no code to ask. (`src/wallet.ts`)

### `ANSWER_STATEMENT`

```ts
const ANSWER_STATEMENT: "answer"
```

The statement's name in the Give's list. (`src/answer.ts`)

### `MOST_STATEMENTS_FOR_REPLY`

```ts
const MOST_STATEMENTS_FOR_REPLY: 256
```

The longest root list whose reply key is read. A Down on the raiser shows Signals the whole list, 64 bytes a statement, and `checkReply` says nothing of its length: past about 2 030 statements no transaction carries that Down, so the replies such a key signs promise what cannot be done. This stands far below, with room for a smart account's own bytes, and far above any list written here. (`src/describe.ts`)

### `ANSWER_SALT_BYTES`

```ts
const ANSWER_SALT_BYTES: 32
```

The salt's length in bytes. (`src/answer.ts`)

### `GiveSigner`

```ts
interface GiveSigner { signTypedData(typedData: ReturnType<typeof giveTypedData>): Promise<Hex>; }
```

Anything that signs a Give as typed data: a viem account, or a wallet behind a client. (`src/sign.ts`)

### `AnswerData`

```ts
interface AnswerData { dataHash: Hex; statements: Statement[]; words: string; salt: Hex; }
```

What a giver puts in the Give, and what the giver keeps. (`src/answer.ts`)

### `WalletKind`

```ts
type WalletKind = "key" | "delegated" | "code";
```

What kind of account signs, and what to do with its signature. (`src/wallet.ts`)

## Raiser: checking a Give and thanking it

Checks the route and the Give offline and by Core itself, counts the worst gas, builds the thank and reads its receipt.

### `checkGiveOnChain`

```ts
checkGiveOnChain(client: PublicClient, core: Address, handId: bigint, signedShakes: readonly SignedShake[], signedGive: SignedGive, setup?: AccountSetup): Promise<void>
```

Core's own `checkGive` by `eth_call`, asked with the bytes `thankCall` would write (`forCore`: link keys' signatures in Core's 65-byte form, the giver's unwrapped from ERC-6492). Throws `CoreRefused`. With `setup`, one `eth_call` to the forwarder runs the account's setup call, then Core's `checkGive`. Without it an account that is not deployed yet has no code, so Core refuses its signature: Core does not implement ERC-6492. (`src/chain.ts`)

### `checkRouteOnChain`

```ts
checkRouteOnChain(client: PublicClient, core: Address, handId: bigint, signedShakes: readonly SignedShake[]): Promise<RouteEnd>
```

Core's own `checkRoute` by `eth_call`. Throws `CoreRefused`. (`src/chain.ts`)

### `checkGive`

```ts
checkGive(domain: Eip712Domain, hand: Hand, signedShakes: readonly SignedShake[], signedGive: SignedGive, askSignerCode?: AskSignerCode): Promise<Hex>
```

Checks a route and the Give that ends it, as Core's `checkGive` does, and returns the Give's hash: the `giveHash` Core keeps in `thanks` if the raiser thanks this Give. Throws the `Refusal` Core would revert with. (`src/verify.ts`)

### `checkRoute`

```ts
checkRoute(domain: Eip712Domain, hand: Hand, signedShakes: readonly SignedShake[]): Promise<RouteEnd>
```

Follows the route from the Hand's root key, as Core's `checkRoute` does. Each Shake must start from the claim that reached it and pass on no more, keep nothing without a payee, and be signed by the key it comes from. Throws the `Refusal` Core would revert with. (`src/verify.ts`)

### `judgeGive`

```ts
judgeGive(seen: SeenGive[], incoming: SeenGive): { verdict: GiveVerdict; dropped: DroppedShaker[]; }
```

Judges a Give that arrives against those this device has seen for the same Hand, and names the shakers it left out. (`src/resign.ts`)

### `seenGiveOf`

```ts
seenGiveOf(domain: Eip712Domain, hand: Hand, signedShakes: readonly SignedShake[], signedGive: SignedGive): SeenGive
```

A Give in the form `judgeGive` compares, from what an opened give link holds (`opened.domain`, `opened.hand`, …). (`src/resign.ts`)

### `worstThankGas`

```ts
worstThankGas(hand: Hand, signedShakes: readonly SignedShake[], signedGive: SignedGive, options?: ThankGasOptions): ThankGas
```

The worst gas of thanking this Give along this route. (`src/gas.ts`)

### `thankCall`

```ts
thankCall(core: Address, handId: bigint, signedShakes: readonly SignedShake[], signedGive: SignedGive, dataHash?: Hex): Call
```

Thanks a Give. Always writes the inner signature of a 6492-wrapped Give (viem's parser) and every link key's signature in Core's 65-byte form (`forCore`). (`src/tx.ts`)

### `tipCall`

```ts
tipCall(tip: Address, handId: bigint, signedShakes: readonly SignedShake[], signedGive: SignedGive, amount: bigint): Call
```

Tips an answer and the route it came by (AHandTip `tip`): `amount` is split as `thank` splits the reward, each shaker its margin of it and the Give's payee the rest. The caller lets Tip move the amount first (`approveCall(token, tip, amount)`). Written as `thankCall` writes them. (`src/tx.ts`)

### `receiptOf`

```ts
receiptOf(logs: HandLog[]): Receipt
```

Receipt rows in Core's event order: a thank is `Thanked`, then for each Shake `Shaken` and its `Paid` or `Pending`, then `Given` and the giver's payout; a refund is `Refunded` and one payout. A zero amount has no payout event. Raised, Funded and Extended are history, not receipt rows. Throws if the logs break that order: a receipt is shown only when it holds. (`src/chain.ts`)

### `decodeCoreError`

```ts
decodeCoreError(error: unknown): CoreRefusal | undefined
```

Core's error inside whatever viem threw, if it is one: a `ContractFunctionRevertedError`, a raw call error, an estimate's error, revert data as hex, or a `CoreRefused` already decoded. Anything else (a token's own error, a network failure, a plain revert string) gives undefined. (`src/errors.ts`)

### `giverCodeGasOf`

```ts
giverCodeGasOf(client: PublicClient, domain: Eip712Domain, hand: Hand, signedGive: SignedGive, setup?: AccountSetup, rules?: ThankGasRules): Promise<number>
```

What checking the giver's signature by its code adds to a thank beyond a key's check: the `giverCodeGas` that `worstThankGas` and `shakesLeft` take. `signedGive` is the Give as Core takes it (a 6492 wrapper already unwrapped); `setup` is given for an account that has no code yet; `rules` are the network's, Prague's if left out. (`src/chain.ts`)

### `keySigForCore`

```ts
keySigForCore(keySig: Hex): Hex
```

A link key's signature in the one form Core takes (65 bytes, v 27 or 28, low s), when it is a key's signature written another way (ERC-2098's 64 bytes, v 0 or 1, the higher s): the signer stays the same. Bytes that are no key's signature in any form are returned as they came, so that Core refuses them with its own error and position instead of the SDK guessing. (`src/tx.ts`)

### `forCore`

```ts
forCore(signedShakes: readonly SignedShake[], signedGive: SignedGive): { signedShakes: SignedShake[]; signedGive: SignedGive; }
```

The route and the Give exactly as Core must receive them: every link key's signature (each Shake's and the Give's) in Core's 65-byte form, and the giver's signature unwrapped from ERC-6492. The giver's own signature is otherwise left as it is: it may be a contract's, whose bytes only its code may judge. What `thankCall` writes and what `checkGiveOnChain` asks are the same bytes. (`src/tx.ts`)

### `setupCall`

```ts
setupCall(setup: AccountSetup): Call
```

forwarder.aggregate3([{ factory, factoryData }]): never a call in the sender's own name. The wrapper names any "factory" and any calldata; sent from the raiser's account, "the token, transfer to me" would spend the raiser's money. The forwarder holds nothing and has no allowance, so the call can only act as a stranger. A failing setup fails the whole call. (`src/tx.ts`)

### `refusalOfData`

```ts
refusalOfData(data: Hex): CoreRefusal | undefined
```

Decodes one revert's bytes as one of Core's errors, or undefined. (`src/errors.ts`)

### `isCoreRefusal`

```ts
isCoreRefusal(value: unknown): value is CoreRefusal
```

Whether `value` is a Core refusal (thrown `CoreRefused` or a plain `{ name, position }`). (`src/errors.ts`)

### `payeeProblem`

```ts
payeeProblem(payee: Address, ctx: PayeeContext): PayeeProblem
```

Judges an address as a payee of a Hand, before anyone signs it into a Shake or a Give. (`src/payee.ts`)

### `payeeRefused`

```ts
payeeRefused(problem: PayeeProblem): problem is "zero" | "core" | "tip" | "signals"
```

Whether Core or common sense forbids paying this address at all (as opposed to a flag). (`src/payee.ts`)

### `raiserShakes`

```ts
raiserShakes(raiser: Address, signedShakes: readonly { shake: { nextKey: Address; payee: Address; claimBps: number; nextClaimBps: number; }; }[]): RaiserShake[]
```

The Shakes whose payee or next key is the raiser's address. Core takes both; a share paid back to the raiser, or a link handed to the raiser's own address, is rarely what the shakers meant, so the screen shows each one. A payee counts only where the Shake kept a share. (`src/payee.ts`)

### `routeKeys`

```ts
routeKeys(hand: Hand, signedShakes: readonly SignedShake[]): Address[]
```

The root key, then each Shake's next key. (`src/resign.ts`)

### `checkOrder`

```ts
checkOrder(shakes: number, withGive: boolean): Step[]
```

Core's order for a route of `shakes` Shakes, ended by a Give or not (then: `checkRoute`). (`src/steps.ts`)

### `runSteps`

```ts
runSteps(domain: Eip712Domain, hand: Hand, signedShakes: readonly SignedShake[], signedGive?: SignedGive, askSignerCode?: AskSignerCode): Promise<StepResult[]>
```

Walks Core's order over a route and, if given, the Give that ends it, with no network: pass, fail or not-reached for every step. The giver's signature counts if the signer's own key made it; otherwise `askSignerCode` decides (an account's code), and without it the step fails, as Core fails it for an address without code. Reads no clock. (`src/steps.ts`)

### `firstFailure`

```ts
firstFailure(results: readonly StepResult[]): Step | undefined
```

The step Core would revert at: the first that failed, or undefined when every step passed. (`src/steps.ts`)

### `Refusal`

```ts
class Refusal extends Error { error: RefusalName; position?: number; }
```

Core would refuse this route or this Give with `error`, at `position` for the errors that name one. (`src/verify.ts`)

### `CoreRefused`

```ts
class CoreRefused extends Error { name: "GiverIsRaiser" | "ZeroPayee" | "InvalidClaim" | "AnonymousMargin" | "InvalidKeySig" | "InvalidRouteHash" | "BelowMinClaim" | "InvalidGiverSig" | "Expired" | "ExpiryTooEarly" | "ExpiryTooLate" | "InexactTransfer" | "InvalidShortString" | "MinClaimTooHigh" | "NotCore" | "NotExpired" | "NotOpen" | "NotPayee" | "NotRaised" | "NotRaiser" | "NothingPending" | "Reentered" | "SafeERC20FailedOperation" | "StringTooLong" | "ZeroAmount" | "ZeroDestination" | "ZeroRootKey"; position?: number; args?: readonly unknown[]; }
```

A `CoreRefusal` that can be thrown: what `checkRouteOnChain`, `checkGiveOnChain` and `getHandFor` throw when Core says no. Its `name` is Core's error name. (`src/errors.ts`)

### `THANK_GAS_PRAGUE`

```ts
const THANK_GAS_PRAGUE: ThankGasRules
```

The rules of Prague (Ethereum and Base in 2026), as Core's own test measured them. (`src/gas.ts`)

### `TX_GAS_LIMIT`

```ts
const TX_GAS_LIMIT: 16777216
```

The gas one transaction may use (EIP-7825). (`src/gas.ts`)

### `TX_BYTES_LIMIT`

```ts
const TX_BYTES_LIMIT: 131072
```

The largest transaction ordinary nodes accept, and the bytes of a signed transaction around its calldata. (`src/gas.ts`)

### `TX_ENVELOPE_BYTES`

```ts
const TX_ENVELOPE_BYTES: 256
```

The bytes of a signed transaction around its calldata, counted high. (`src/gas.ts`)

### `LONGEST_ROUTE`

```ts
const LONGEST_ROUTE: number
```

The longest route the SDK writes: what one transaction can carry by its size, with `TX_ENVELOPE_BYTES` kept for what stands around the calldata. (`src/gas.ts`)

### `FORWARDER_ABI`

```ts
const FORWARDER_ABI
```

Multicall3's `aggregate3`: on real networks Multicall3 itself, on the stand a test contract with the same signature. (`src/tx.ts`)

### `TIP_ABI`

```ts
const TIP_ABI
```

AHandTip: anyone tips a Hand's route from their own money, in the Hand's token, beside Core. (`src/tx.ts`)

### `marginOf`

```ts
marginOf(reward: bigint, claimBps: number, nextClaimBps: number): bigint
```

floor(reward × (claim − next) / 10 000): Core's `Math.mulDiv`, exact in bigints. (`src/proof.ts`)

### `ON_CHAIN_ONLY`

```ts
const ON_CHAIN_ONLY: readonly ["NotOpen", "NotRaiser", "Expired"]
```

`thank`'s first checks, which need the chain (who calls, the Hand's state, its time): not run offline. (`src/steps.ts`)

### `GIVE_GATE`

```ts
const GIVE_GATE: readonly RefusalName[]
```

The Give's own fields, checked before the route. (`src/steps.ts`)

### `SHAKE_STEPS`

```ts
const SHAKE_STEPS: readonly RefusalName[]
```

Each Shake's checks, in order. (`src/steps.ts`)

### `GIVE_STEPS`

```ts
const GIVE_STEPS: readonly RefusalName[]
```

The Give's checks after the route, in order. (`src/steps.ts`)

### `RefusalName`

```ts
type RefusalName = "GiverIsRaiser" | "ZeroPayee" | "InvalidClaim" | "AnonymousMargin" | "InvalidKeySig" | "InvalidRouteHash" | "BelowMinClaim" | "InvalidGiverSig";
```

The errors of AHandCore.sol that `checkRoute` and `checkGive` revert with. (`src/verify.ts`)

### `RouteEnd`

```ts
interface RouteEnd { lastKey: Address; claimBps: number; routeHash: Hex; }
```

Where a route ends: what `checkRoute` returns. (`src/verify.ts`)

### `AskSignerCode`

```ts
type AskSignerCode = (signer: Address, hash: Hex, signature: Hex) => Promise<boolean>;
```

Asked when the signer's own key did not sign: what the code at the signer's address says about the signature (ERC-1271). An application answers it with a call to the chain. (`src/verify.ts`)

### `ThankGasRules`

```ts
interface ThankGasRules { base: number; shake: number; payout: number; stating: number; keyCheck: number; }
```

The gas a `thank` can need at worst, counted before the raiser sends it. (`src/gas.ts`)

### `ThankGasOptions`

```ts
interface ThankGasOptions { dataHash?: Hex; rules?: ThankGasRules; giverCodeGas?: number; dataSuffix?: Hex; }
```

What changes the worst gas of a thank beside its route and its Give. (`src/gas.ts`)

### `ThankGas`

```ts
interface ThankGas { gasLimit: number; execution: number; calldataBytes: number; fits: boolean; }
```

The answer of `worstThankGas`. (`src/gas.ts`)

### `ReceiptRow`

```ts
interface ReceiptRow { eventName: HandEventName; payee?: Address; amount?: bigint; position?: number; log: HandLog; }
```

One row of a receipt, in Core's event order (see `receiptOf`). (`src/chain.ts`)

### `Receipt`

```ts
interface Receipt { handId: bigint; rows: ReceiptRow[]; closedBy?: "thank" | "refund"; }
```

What a closed Hand paid and to whom (`receiptOf`). (`src/chain.ts`)

### `AccountSetup`

```ts
interface AccountSetup { forwarder: Address; factory: Address; factoryData: Hex; }
```

What it takes to set up a smart account that is not deployed yet (ERC-6492). (`src/tx.ts`)

### `CoreErrorName`

```ts
type CoreErrorName = Extract<CoreAbiItem, { type: "error"; }>["name"];
```

Every custom error AHandCore.sol can revert with: the names of the errors in its ABI. (`src/errors.ts`)

### `CoreRefusal`

```ts
interface CoreRefusal { name: CoreErrorName; position?: number; args?: readonly unknown[]; }
```

Core refused, with the position for the errors that name one. (`src/errors.ts`)

### `PayeeProblem`

```ts
type PayeeProblem = "ok" | "zero" | "core" | "tip" | "signals" | "raiser" | "token";
```

What is wrong with an address as a payee of this Hand, if anything. (`src/payee.ts`)

### `PayeeContext`

```ts
interface PayeeContext { core: Address; raiser: Address; token: Address; tip?: Address | undefined; signals?: Address | undefined; }
```

What a payee is judged against: this Hand's Core, raiser and token, and the deployment's Tip and Signals if it has them. (`src/payee.ts`)

### `RaiserShake`

```ts
interface RaiserShake { position: number; as: "payee" | "key" | "payee and key"; }
```

A Shake on the route that names the raiser's own address (Core allows it; the app flags it). (`src/payee.ts`)

### `SeenGive`

```ts
interface SeenGive { chainId: number; core: Address; handId: bigint; keys: Address[]; payees: Address[]; signer: Address; payee: Address; giveHash: Hex; }
```

A Give as the raiser's device has seen it: by Hand and route, never by signer. A Hand is its chain, its Core and its number: the same number on another chain or Core is another Hand. (`src/resign.ts`)

### `DroppedShaker`

```ts
interface DroppedShaker { position: number; key: Address; payee?: Address; }
```

A shaker a later route left out. (`src/resign.ts`)

### `GiveVerdict`

```ts
type GiveVerdict = "first" | "same" | "branch" | "re-signed";
```

What `judgeGive` says of a Give that arrives, beside those seen before it. (`src/resign.ts`)

### `Step`

```ts
interface Step { of: "shake" | "give"; position?: number; check: RefusalName; }
```

One step of Core's check order. (`src/steps.ts`)

### `StepResult`

```ts
interface StepResult extends Step { status: "pass" | "fail" | "not-reached"; }
```

A step and how it went: `runSteps` stops judging at the first that fails. (`src/steps.ts`)

## Anyone: refunds and waiting money

Returns an expired Hand's reward and moves what waits in Core.

### `readPending`

```ts
readPending(client: PublicClient, core: Address, token: Address, payee: Address): Promise<bigint>
```

Reads `pending(token, payee)`: the money that waits in Core for `payee` until someone withdraws it. (`src/chain.ts`)

### `refundCall`

```ts
refundCall(core: Address, handId: bigint): Call
```

Returns an expired Hand's whole reward to its raiser. Anyone may send it. (`src/tx.ts`)

### `withdrawCall`

```ts
withdrawCall(core: Address, token: Address, payee: Address, to: Address, amount: bigint): Call
```

Sends `amount` of what waits for `payee` in `token` to `to`: all of it (the sum `readPending` read) or a part, as when the token will not move the whole sum in one transfer. Anyone may send it to the payee; only the payee sends it elsewhere. An amount above what waits when the call runs takes all that waits, so a part that left after the read, whoever sent it, never fails the call, and a payout that lands after the read only adds to what waits on. `Withdrawn` says what was taken. (`src/tx.ts`)

## Reading the chain

Blocks by time, a Hand's events, and log windows a node accepts.

### `findBlockAt`

```ts
findBlockAt(client: PublicClient, timestamp: number): Promise<bigint>
```

The first block at or after `timestamp`. Where several blocks share one second, this is the first of them. Throws when no block has reached the time. (`src/chain.ts`)

### `handLogsAt`

```ts
handLogsAt(client: PublicClient, core: Address, handId: bigint, timestamp: number): Promise<HandLog[]>
```

The Hand's logs in the blocks that carry this second: `openedAt` holds the raise, `closedAt` the whole thank or refund. On Base several blocks share one second; all of them are read. (`src/chain.ts`)

### `handLogs`

```ts
handLogs(client: PublicClient, core: Address, handId: bigint, range: { fromBlock: bigint; toBlock?: bigint; chunk?: number; }): Promise<HandLog[]>
```

A Hand's events from `fromBlock` to `toBlock` (default: the latest), window by window, in chain order. `chunk` is the window to start at (at most 2 000 blocks); a node's refusal shrinks it. (`src/chain.ts`)

### `readThank`

```ts
readThank(client: PublicClient, core: Address, handId: bigint): Promise<{ giveHash: Hex; dataHash: Hex; shakesCount: number; }>
```

Reads `thanks(id)`: the hash of the thanked Give, what the raiser stated with the thank and the number of Shakes on the route Core paid (Shake entries, not people); zero hashes and 0 while nothing was thanked. (`src/chain.ts`)

### `setLogWindow`

```ts
setLogWindow(client: object, size: number): void
```

Makes a client's log reads start at `size` blocks: a chain whose RPCs are known to take less than `LOG_WINDOW` (the app's `chain.logWindow`). A smaller size learnt later from a refusal replaces it. (`src/chain.ts`)

### `logWindowOf`

```ts
logWindowOf(client: object, window?: number): number
```

The window a client's next log read starts at: `window` when it is asked (at most `LOG_WINDOW`), but never above what the client was set to or has learnt. (`src/chain.ts`)

### `logWindowsOver`

```ts
logWindowsOver(client: object, fromBlock: bigint, toBlock: bigint, window?: number): number
```

The requests a read of `[fromBlock, toBlock]` takes at the client's window, while no node refuses it. (`src/chain.ts`)

### `logRangeRefusal`

```ts
logRangeRefusal(error: unknown): LogRangeRefusal | undefined
```

Whether an error is a node refusing an `eth_getLogs` for its size, and how. Walked down the `cause` chain, since viem wraps the node's answer: (`src/chain.ts`)

### `readLogWindows`

```ts
readLogWindows<T>(client: object, range: { fromBlock: bigint; toBlock: bigint; window?: number; }, read: (fromBlock: bigint, toBlock: bigint) => Promise<readonly T[]>): Promise<T[]>
```

Reads `[fromBlock, toBlock]` window by window with `read`, in chain order, and returns every window's items in that order. The first window is the client's (`logWindowOf`). (`src/chain.ts`)

### `handLogsInBlock`

```ts
handLogsInBlock(client: PublicClient, core: Address, handId: bigint, blockHash: Hex): Promise<HandLog[]>
```

The Hand's logs in one block named by its hash (`eth_getLogs` with `blockHash`), in log order. A block hash names one block on one branch, so a saved log can be re-read exactly where it was; a hash the node does not know is an error from the node. (`src/chain.ts`)

### `finalityOf`

```ts
finalityOf(client: PublicClient, blockNumber: bigint): Promise<"in-block" | "safe" | "final">
```

How settled a block is, by the chain's own tags: "final" at or below `finalized`, "safe" at or below `safe` (on Base: its batch is recorded on Ethereum), otherwise "in-block". A chain that does not know the tags answers "in-block". (`src/chain.ts`)

### `LOG_WINDOW`

```ts
const LOG_WINDOW: 2000
```

Base's advice for one `eth_getLogs`: fewer than 2 000 blocks. No read here asks for more. It is where a read starts: a node that takes less (Base Sepolia's public RPC refuses more than 200 blocks) makes the window shrink (`readLogWindows`). (`src/chain.ts`)

### `HandEventName`

```ts
type HandEventName = "Raised" | "Funded" | "Extended" | "Shaken" | "Given" | "Thanked" | "Refunded" | "Paid" | "Pending";
```

The names of Core's events that concern one Hand. (`src/chain.ts`)

### `HandLog`

```ts
interface HandLog { eventName: HandEventName; args: Record<string, bigint | number | Address | Hex>; blockNumber: bigint; blockHash: Hex; transactionHash: Hex; logIndex: number; }
```

One decoded event of a Hand, with where it stands on chain. (`src/chain.ts`)

### `LogRangeRefusal`

```ts
interface LogRangeRefusal { kind: "range" | "results"; limit?: number; }
```

A node's refusal of an `eth_getLogs` for its size: "range" when the node limits how many blocks one request may span (a fact about the node, worth remembering), "results" when the blocks asked hold more logs than it returns at once (a fact about those blocks only). `limit` is the largest range the node named, if it named one. (`src/chain.ts`)

## Verifier: the passport

Collects a Hand's record and checks each part of it, with the chain or from a saved file.

### `collectRecord`

```ts
collectRecord(client: PublicClient, core: Address, handId: bigint, extra?: CollectOptions): Promise<HandRecord>
```

Reads what the passport needs at one block: `hands(id)`, `thanks(id)`, Core's code, the logs in the blocks of the raise and of the closing, `pending` for each payee of the closing, the thank transaction's input, and whether the giver is an account with code. The stretch between is read only with `readBetween`; otherwise `record.between` says how many requests it takes. Throws Core's `NotRaised` for a number no Hand has. (`src/proof.ts`)

### `passportOf`

```ts
passportOf(record: HandRecord, options?: ProofOptions): Promise<Check[]>
```

The passport: the ordered checks below, proven from the record alone. (`src/proof.ts`)

### `exportBundle`

```ts
exportBundle(record: HandRecord): string
```

The record as JSON: bigints as decimal strings, bytes as hex. Holds no secret: a live link is refused. (`src/proof.ts`)

### `verifyBundle`

```ts
verifyBundle(json: string, options?: ProofOptions): Promise<Check[]>
```

Re-runs the passport on a saved bundle, with no network. What a file alone proves is its signatures, hashes and sums ("computed" rows keep their verdict). Its events and views are only what the file says: a "recorded" row that holds within the file reads "recorded", never `true`; one that does not hold even there still fails. `verifyBundleOnChain` re-reads them. (`src/proof.ts`)

### `verifyBundleOnChain`

```ts
verifyBundleOnChain(client: PublicClient, json: string, options?: ProofOptions): Promise<Check[]>
```

Checks a saved bundle against the chain: every log it carries is read again by its block hash (and the Hand's logs in those blocks must be exactly the file's), and `hands(id)`, `thanks(id)`, Core's code, each `pending` and the giver's code are read again at the file's block, and the thank transaction's input by its hash. The first row, `chain`, says whether the file equals the chain; only then do its "recorded" rows count as holding. The client must be on the bundle's chain. (`src/proof.ts`)

### `readBetween`

```ts
readBetween(client: PublicClient, record: HandRecord, chunk?: number): Promise<HandRecord>
```

Reads the stretch between (`record.between`) window by window and returns the record with its logs. (`src/proof.ts`)

### `thankInputOf`

```ts
thankInputOf(txInput: Hex, hand: Hand, giveHashKept: Hex): { signedShakes: SignedShake[]; signedGive: SignedGive; } | undefined
```

Finds a `thank` call anywhere in a transaction's input: as the call itself, or inside a wallet's batch, an ERC-4337 operation, a Safe or an `execute(address,uint256,bytes)`. Every place the selector stands is tried; a decoding is accepted only when it names this Hand and its Give hashes to `giveHash`, the hash Core kept, so a false match cannot be taken. Undefined when none fits. (`src/proof.ts`)

### `handOf`

```ts
handOf(coreHand: CoreHand): Hand
```

The Hand's signed terms, as `hands(id)` keeps them. (`src/proof.ts`)

### `routeOf`

```ts
routeOf(record: HandRecord): { hand: Hand; shakes: Shake[]; give: Give; } | undefined
```

The route and the Give, rebuilt from `Shaken` and `Given` alone: the facts a thank left. (`src/proof.ts`)

### `readBundle`

```ts
readBundle(json: string): HandRecord
```

Reads a bundle back into a record. Throws on anything that is not a bundle of this format. A file from an earlier writer is read as if it used the keys of today (`EARLIER_KEYS`); a file that carries both an earlier key and the key it became is refused, since which one it means cannot be told. (`src/proof.ts`)

### `rereadRecord`

```ts
rereadRecord(client: PublicClient, record: HandRecord): Promise<string[]>
```

Where a record differs from the chain, as sentences; empty when every log and view it carries is the chain's. Reads at the record's block, so the node must still serve that state. (`src/proof.ts`)

### `THANK_TRIES`

```ts
const THANK_TRIES: 16
```

The most places naming this Hand that `thankInputOf` decodes: an honest input has one, a batch a few. (`src/proof.ts`)

### `BUNDLE_FORMAT`

```ts
const BUNDLE_FORMAT: "aHand.proof/1"
```

The format a saved record names itself by. (`src/proof.ts`)

### `BUNDLE_MAX_LOGS`

```ts
const BUNDLE_MAX_LOGS: 10000
```

Bounds on a file, so that reading or re-reading it costs no more than an honest one could: the logs of a Hand (a raise, a closing and every Funded and Extended between), the payees of a closing (each Shake and the Give's payee, with room to spare), and the differences listed before re-reading stops. (`src/proof.ts`)

### `BUNDLE_MAX_PENDING`

```ts
const BUNDLE_MAX_PENDING: number
```

The most payees with waiting money a file may list. (`src/proof.ts`)

### `MAX_DIFFERENCES`

```ts
const MAX_DIFFERENCES: 20
```

How many differences `rereadRecord` lists before it stops. (`src/proof.ts`)

### `BuildFacts`

```ts
interface BuildFacts { commit?: string; dirty?: boolean; buildHash?: Hex; }
```

Facts of what the site served, kept with a record for whoever reads it. Nothing here is trusted about Core: which Core is trusted is the reader's (`ProofOptions.coreBuild`), never the file's. (`src/proof.ts`)

### `Between`

```ts
interface Between { fromBlock: bigint; toBlock: bigint; requests: number; read: boolean; }
```

The blocks between the raise and the closing (or the record's block), where only `Funded` and `Extended` can lie. Present only when `hands(id)` shows a reward or an expiry other than `Raised`'s; its `requests` are known before any is made, so a screen can ask first. (`src/proof.ts`)

### `HandRecord`

```ts
interface HandRecord { chainId: number; core: Address; handId: bigint; block: bigint; coreHand: CoreHand; thank: { giveHash: Hex; dataHash: Hex; }; logs: HandLog[]; between?: Between; pending: { token: Address; payee: Address; amount: bigint; }[]; coreHasCode: boolean; giverHasCode?: boolean; closingTx?: Hex; thankInput?: Hex; giveLink?: Uint8Array; publicPart?: Uint8Array; build?: BuildFacts; }
```

Everything the passport needs, collected once, so a saved record can be checked offline. (`src/proof.ts`)

### `CheckSource`

```ts
type CheckSource = { event: string; block: bigint; tx: Hex; logIndex: number; } | { view: string; block: bigint; } | "computed here";
```

Where a check's value was read: an event, a view of Core, or nowhere but here. (`src/proof.ts`)

### `CheckBasis`

```ts
type CheckBasis = "computed" | "recorded";
```

What a saved file alone can prove about a check: see `passportOf`'s `basisOf`. (`src/proof.ts`)

### `CheckVerdict`

```ts
type CheckVerdict = boolean | "not-checkable" | "recorded";
```

A check's verdict. `true`/`false`: it holds or fails. "not-checkable": what it needs is not here. "recorded": it holds within a saved file, but its events or views were not re-read from the chain (`verifyBundle` with no network); it is never counted as holding. (`src/proof.ts`)

### `Check`

```ts
interface Check { id: string; messageId: string; formula?: string; inputs: Record<string, string>; expected: string; actual: string; verdict: CheckVerdict; source: CheckSource; basis: CheckBasis; }
```

One row of the passport: what was compared, and whether it holds. (`src/proof.ts`)

### `CollectOptions`

```ts
interface CollectOptions { giveLink?: Uint8Array; publicPart?: Uint8Array; build?: BuildFacts; readBetween?: boolean; chunk?: number; }
```

What `collectRecord` may take beside what it reads from the chain. (`src/proof.ts`)

### `ProofOptions`

```ts
interface ProofOptions { coreBuild?: CoreBuild; }
```

What the reader of a record trusts. (`src/proof.ts`)

## Signals: replies, marks and donations

What `AHandSignals` takes and answers. Core knows none of it, and a round needs none of it.

### `replyTypedData`

```ts
replyTypedData(fields: ReplyFields)
```

What the reply key signs. (`src/reply.ts`)

### `replyAddressOf`

```ts
replyAddressOf(replySecret: Hex): Address
```

The address a reply secret signs as: what the Hand's description names under `reply.a1`. (`src/reply.ts`)

### `signReply`

```ts
signReply(replySecret: Hex, fields: ReplyFields): Promise<Hex>
```

The reply key's signature: 65 bytes, r ‖ s ‖ v, s in the curve's lower half and v 27 or 28, the one form OpenZeppelin's ECDSA takes. No wallet is asked; the secret is the one the page holds. (`src/reply.ts`)

### `checkReply`

```ts
checkReply(reply: Address, fields: ReplyFields, signature: Hex): Promise<boolean>
```

Whether `signature` is the signature of the reply key at `reply` (the address the Hand's description names) for exactly these fields, checked as Signals checks it: 65 bytes with a low s and v 27 or 28 that recover to that address. Never throws. (`src/reply.ts`)

### `handEndOf`

```ts
handEndOf(hand: HandTimes): number | undefined
```

When a Hand ended: its thank when it was closed before the expiry, else its expiry, refunded or not. Undefined for a Hand never raised (expiry 0). Before this second no Down is taken. (`src/down.ts`)

### `downWindowEndOf`

```ts
downWindowEndOf(hand: HandTimes): number | undefined
```

The last second a Down is taken on this Hand: its end plus 30 days. (`src/down.ts`)

### `downWindowAt`

```ts
downWindowAt(hand: HandTimes, now: number): "missing" | "before" | "open" | "late"
```

Where `now` (a block's timestamp, never the device's clock) stands against the Hand's window: "missing" never raised, "before" not ended yet, "open" a Down is taken, "late" too late. (`src/down.ts`)

### `measuredPrice`

```ts
measuredPrice(price: bigint, decimals: number): DownPrice | undefined
```

`_measured` of Signals: a price in the measure's smallest units, rounded down to whole millionths of one token of a measure of `decimals`. Undefined when that weighs nothing: Signals refuses it (ZeroDown). (`src/down.ts`)

### `replyDownPrice`

```ts
replyDownPrice(replyReward: bigint, decimals: number): DownPrice | undefined
```

The price of a giver's Down on the raiser for a signed reply that names `replyReward`, before the room is looked at. (`src/down.ts`)

### `raiserDownBase`

```ts
raiserDownBase(replyReward: bigint, handReward: bigint, byWhole: boolean): bigint
```

What a giver's Down on the raiser is priced by: the reward its signed reply names, or with `byWhole` the Hand's reward in Core, `handReward`, as `downRaiser` takes it. The Down's `base`. (`src/down.ts`)

### `giverDownPrice`

```ts
giverDownPrice(handReward: bigint, decimals: number): DownPrice | undefined
```

The price of the asker's Down on the giver of a thanked Hand of reward `handReward`. (`src/down.ts`)

### `roomOf`

```ts
roomOf(handReward: bigint, takenAgainstRaiser: bigint): bigint
```

The room left against a Hand's raiser: 1 % of its reward in Core, less what Downs took. (`src/down.ts`)

### `raiserDownTakes`

```ts
raiserDownTakes(base: bigint, room: bigint, decimals: number): DownPrice | undefined
```

What a giver's Down takes now: 1 % of `base` (`raiserDownBase`), or what is left of the room when that is less. Undefined when nothing is left (NoRoom) or it weighs nothing (ZeroDown). (`src/down.ts`)

### `signalsErrorOf`

```ts

```

The name of the Signals error a selector stands for; undefined for zero or a selector Signals does not have. (`src/down.ts`)

### `decodeSignalsError`

```ts

```

Signals' error inside whatever viem threw on a call, a simulation or an estimate, if it is one: revert data as hex, a `ContractFunctionRevertedError`, or a raw call error, down the causes. (`src/down.ts`)

### `readSignalsSetup`

```ts
readSignalsSetup(client: PublicClient, signals: Address): Promise<{ core: Address; measure: Address; decimals: number; }>
```

Signals' measure and its decimals, and the Core it reads. (`src/down.ts`)

### `readThankedGiver`

```ts
readThankedGiver(client: PublicClient, core: Address, handId: bigint): Promise<{ giveHash: Hex; giver: Address; claimBps: number; shakesCount: number; } | undefined>
```

What a thank keeps in Core beside the Give's hash: its signer, its claim and the number of Shakes. (`src/down.ts`)

### `readHandDowns`

```ts
readHandDowns(client: PublicClient, signals: Address, handId: bigint): Promise<{ againstRaiser: bigint; againstGiver: boolean; }>
```

What the Downs on a Hand took: against its raiser in the Hand's token, and whether the giver's was made. (`src/down.ts`)

### `readRoom`

```ts
readRoom(client: PublicClient, at: { signals: Address; core: Address; handId: bigint; }): Promise<{ room: bigint; taken: bigint; reward: bigint; }>
```

The room left against a Hand's raiser: 1 % of its reward in Core (`hands`) less what Signals records as taken (`downs(handId).againstRaiser`), in the Hand's token's smallest units. (`src/down.ts`)

### `readRaiserDownedBy`

```ts
readRaiserDownedBy(client: PublicClient, signals: Address, handId: bigint, giver: Address): Promise<boolean>
```

Whether `giver` already downed this Hand's raiser: each giver does so once. (`src/down.ts`)

### `readDownWindow`

```ts
readDownWindow(client: PublicClient, core: Address, handId: bigint): Promise<{ end: number; windowEnd: number; } | undefined>
```

A Hand's end and the end of its 30-day window, read from Core; undefined for a Hand never raised. (`src/down.ts`)

### `readDonees`

```ts
readDonees(client: PublicClient, signals: Address): Promise<Donee[]>
```

The donees listed now, by number. A number taken off the list is left out. (`src/down.ts`)

### `readAccountSignals`

```ts
readAccountSignals(client: PublicClient, signals: Address, account: Address): Promise<AccountSignals>
```

What Signals holds of one account. (`src/down.ts`)

### `readRaiseMinted`

```ts
readRaiseMinted(client: PublicClient, signals: Address, handId: bigint): Promise<boolean>
```

Whether Hand `handId`'s ✋ was minted: once a Hand. (`src/down.ts`)

### `readShakeMinted`

```ts
readShakeMinted(client: PublicClient, signals: Address, handId: bigint, account: Address): Promise<boolean>
```

Whether `account` got its 🤝 of Hand `handId`: one an account, however many Shakes of the route name it. (`src/down.ts`)

### `signalsListOf`

```ts
signalsListOf(statements: readonly Statement[]): SignalsList
```

The list Signals is shown, from the statements of the Hand's root list, in any order, as the Hand's dataHash hashes them (data.ts). (`src/down.ts`)

### `signalsReplyOf`

```ts
signalsReplyOf(input: { reward: bigint; sig: Hex; statements: readonly Statement[]; }): SignalsReply
```

The signed reply Signals takes, from the reply key's signature (reply.ts `signReply`) and the Hand's whole root list, as `signalsListOf` gives it. (`src/down.ts`)

### `checkReplyOnChain`

```ts
checkReplyOnChain(client: PublicClient, at: { signals: Address; handId: bigint; giver: Address; }, reply: SignalsReply): Promise<ReplyCheck>
```

Signals' own check of a signed reply for `giver` on a Hand (`checkReply`): the list, the reply key, the signature, the reward, the giver, and that the giver has not downed yet. It does not look at the Hand's end, its window, its token or the room, so it can be asked while the Hand is open. Signals answers with a selector, zero when the signed reply holds; it is named here. (`src/down.ts`)

### `readDowns`

```ts
readDowns(client: PublicClient, signals: Address, handId: bigint, range: { fromBlock: bigint; toBlock?: bigint; chunk?: number; }): Promise<DownLog[]>
```

A Hand's Downs from `fromBlock` (e.g. the block of its end) to `toBlock` (default: the latest), read in windows of at most 2 000 blocks as chain.ts reads Core's logs, in chain order. (`src/down.ts`)

### `downLogOf`

```ts
downLogOf(log: { args: { handId: bigint; from: Address; to: Address; role: number; amount: bigint; weight: bigint; base: bigint; byCounted: boolean; doneeId: bigint; textHash: Hex; }; blockNumber: bigint | null; transactionHash: Hex | null; logIndex: number | null; }): DownLog
```

A `Down` event as `DownLog` says it. (`src/down.ts`)

### `findDownsOn`

```ts
findDownsOn(client: PublicClient, signals: Address, account: Address, range?: { fromBlock?: bigint; toBlock?: bigint; }): Promise<DownLog[]>
```

The Downs put on `account`, the newest first, found without a search of logs over the range: Signals' `downed` of the account only grows, and every Down makes it grow (`ZeroDown` refuses a weight of nothing), so the blocks where it grew are found by halving the range wherever its two ends differ, reading `downed` at past blocks, about k·log2(N/k) reads for k Downs over N blocks. Each such block's logs are then read alone. Past state needs a node that keeps it: one that refuses a block, or answers it with no data, makes this throw. `fromBlock` is Signals' deployment, or 0 where none is known: a read with no data counts as nothing before it, and anywhere where it is not known. (`src/down.ts`)

### `downRaiserCall`

```ts
downRaiserCall(signals: Address, handId: bigint, reply: SignalsReply, terms: RaiserDownTerms): Call
```

A giver's Down on the raiser of Hand `handId`, with the signed reply, priced as `terms.byWhole` says. Sent by the giver itself. (`src/down.ts`)

### `downGiverCall`

```ts
downGiverCall(signals: Address, handId: bigint, give: Give, terms: DownTerms): Call
```

The asker's Down on the signer of `give`, the Give the raiser thanked on Hand `handId`. Sent by the asker itself. (`src/down.ts`)

### `downApprovalCall`

```ts
downApprovalCall(measure: Address, signals: Address, amount: bigint): Call
```

Lets Signals take `amount` of the measure from the payer: the step before a Down paid in fresh units (Signals pays the donee straight from the payer). Not needed out of counted. (`src/down.ts`)

### `downCalls`

```ts
downCalls(input: { measure: Address; signals: Address; amount: bigint; payment: DownPayment; down: Call; }): Call[]
```

The calls of one Down in order: the approval when it is paid in fresh units, then the Down. (`src/down.ts`)

### `namesAuthor`

```ts
namesAuthor(list: SignalsList): boolean
```

Whether a list holds the name `author`, whatever its value. Then only that author is ever recorded as having asked, by `mintThankByAuthor`, and `mintThank` refuses the list (`AuthorNamed`); when the value is not an account, or is the signer of the Give the raiser thanked, nobody ever is. (`src/down.ts`)

### `readAsker`

```ts
readAsker(client: PublicClient, signals: Address, handId: bigint): Promise<Address | undefined>
```

The account Signals records as having asked through Hand `handId` (`minted(handId).asker`); undefined while nobody is. (`src/down.ts`)

### `askingSideOf`

```ts
askingSideOf(hand: { raiser: Address; dataHash: Hex; }, asker: Address | undefined): Address | undefined
```

Who donates on a thanked Hand's asking side and downs its giver, as Signals decides it: the account recorded as having asked (`readAsker`), else the raiser of a Hand without data. On a Hand with data and nobody recorded, nobody does (undefined): Signals says `AskerNotRecorded` until a mint records someone. (`src/down.ts`)

### `mintThankCall`

```ts
mintThankCall(signals: Address, handId: bigint, give: Give, list?: SignalsList): Call
```

Mints a thanked Hand's 🙏 for its raiser and its 🙌 for the Give's signer, unless `mintGive` did, and records the raiser as the one who asked (`mintThank`). `give` is the Give the raiser thanked. A Hand with data needs `list`, its whole root list (`signalsListOf`), and it must not name an author (`namesAuthor`); a Hand without data needs none. Anyone may send it. (`src/down.ts`)

### `mintGiveCall`

```ts
mintGiveCall(signals: Address, handId: bigint, give: Give): Call
```

Mints a thanked Hand's 🙌 for the signer of `give`, the Give the raiser thanked (`mintGive`): once, and no more needed after `mintThankCall`, which mints it too. It takes no list and records nobody as having asked. Anyone may send it. (`src/down.ts`)

### `authorTypedData`

```ts
authorTypedData(at: { chainId: number; signals: Address; }, hand: Hand)
```

What an author signs to let anyone record it as the one who asked through `hand` (`mintThankByAuthor`), under Signals' domain. (`src/down.ts`)

### `mintRaiseCall`

```ts
mintRaiseCall(signals: Address, handId: bigint): Call
```

Mints the ✋ of Hand `handId` for its raiser in Core (`mintRaise`): once a Hand, open, thanked or refunded. Where the Hand's data names an author the ✋ is still the raiser's. Anyone may send it. (`src/down.ts`)

### `mintShakeCall`

```ts
mintShakeCall(signals: Address, handId: bigint, give: Give, shakes: readonly Shake[], position: number, consent?: Hex): Call
```

Mints a thanked Hand's 🤝 for the payee of the Shake at `position`, counted from 0 at the root key (`mintShake`): one an account on a Hand, for a Shake that kept no margin too. `give` is the Give the raiser thanked and `shakes` its whole route in order, both as `routeOf` (proof.ts) rebuilds them from Core's events. The payee sends it itself and needs no `consent`; anyone else brings the payee's signature of `shakerTypedData`. Signals refuses a Shake that names nobody or the Hand's own raiser (`NoShaker`). (`src/down.ts`)

### `shakerTypedData`

```ts
shakerTypedData(at: { chainId: number; signals: Address; }, hand: Hand, shake: { account: Address; position: number; nextKey: Address; })
```

What the payee of a Shake signs to let anyone mint its 🤝 (`mintShakeCall`), under Signals' domain: the Hand, `account`, the payee itself, the Shake's `position` counted from 0 at the root key, and the `nextKey` it passes the Hand on to. All of it is known once the Shake is made, so it can be signed then, before any thank. It holds on every route that names the account at that place with that next key, whatever margin the Shake keeps. This is not `ShakenBy` (shaker.ts), which says who made a Shake and which Signals never reads. (`src/down.ts`)

### `donationOf`

```ts
donationOf(reward: bigint): bigint
```

What a side of a Hand of this reward donates, as Signals works it out: 1 % of it, rounded up to the token's smallest unit. Zero for no reward, which Signals refuses (`NoReward`). (`src/donation.ts`)

### `rootOf`

```ts
rootOf(millionths: bigint): bigint
```

The square root of the whole tokens in a sum of millionths, rounded down: the 👍 of `counted`, the 👎 of `downed`. (`src/donation.ts`)

### `donationCounts`

```ts
donationCounts(amount: bigint, decimals: number, side: DonationSide): { asking: bigint; giving: bigint; }
```

What a donation adds to `counted` of each side, in millionths of one token of a measure of `decimals`. (`src/donation.ts`)

### `readDonation`

```ts
readDonation(client: PublicClient, signals: Address, handId: bigint, side: DonationSide): Promise<{ asker: Address | undefined; giveMinted: boolean; donation: Donation | undefined; }>
```

What Signals holds of a thanked Hand: who is recorded as having asked, whether the 🙌 was minted, and a side's donation. (`src/donation.ts`)

### `donateCall`

```ts
donateCall(signals: Address, handId: bigint, give: Give, doneeId: bigint): Call
```

A donation to a listed donee: Signals takes 1 % of the reward (`donationOf`). Sent by the side that donates; `give` is the Give the raiser thanked. (`src/donation.ts`)

### `donationCalls`

```ts
donationCalls(input: { measure: Address; signals: Address; handId: bigint; give: Give; doneeId: bigint; reward: bigint; allowance: bigint; mint?: Call; }): { step: DonationStep; call: Call; }[]
```

The calls of one donation in order, each only when it is needed: the mint that records who asked (`mintThankCall`, on a Hand with data while nobody is recorded), the approval of exactly 1 % of the reward when Signals may not move that much yet, then the donation. (`src/donation.ts`)

### `REPLY_TYPES`

```ts
const REPLY_TYPES
```

The EIP-712 type the reply key signs. (`src/reply.ts`)

### `SIGNALS_DOMAIN`

```ts
const SIGNALS_DOMAIN: { readonly name: "aHand"; readonly version: "signals"; }
```

Signals' EIP-712 name and version. (`src/reply.ts`)

### `SIGNALS_ABI`

```ts
const SIGNALS_ABI
```

AHandSignals' ABI exactly as forge builds it (`aHandSignalsAbi` of `@ahand/abi`). (`src/down.ts`)

### `SIGNAL`

```ts
const SIGNAL: { readonly raise: 1n; readonly shake: 2n; readonly give: 3n; readonly thank: 4n; readonly up: 5n; readonly down: 6n; }
```

The ids of the six Signals: ✋ raised a Hand, 🤝 passed a thanked Hand on, 🙌 signed the thanked Give, 🙏 asked, 👍 counted, 👎 downed. (`src/down.ts`)

### `DOWN_WINDOW`

```ts
const DOWN_WINDOW: number
```

How long after a Hand's end a Down can be made, in seconds: 30 days. (`src/down.ts`)

### `COUNT_UNIT`

```ts
const COUNT_UNIT: 1000000n
```

One whole token of the measure in the units `counted` and `downed` keep: millionths. (`src/down.ts`)

### `SIGNALS_ERROR_SELECTORS`

```ts
const SIGNALS_ERROR_SELECTORS
```

Each of Signals' errors by its four-byte selector, in lower case. (`src/down.ts`)

### `AUTHOR_NAME`

```ts
const AUTHOR_NAME: `0x${string}`
```

The name under which a Hand's root list names its author (Signals' `AUTHOR`). (`src/down.ts`)

### `AUTHOR_TYPES`

```ts
const AUTHOR_TYPES
```

The EIP-712 type of an author's consent (Signals' `AUTHOR_TYPEHASH`): the Hand itself, by Core's Hand type, so a consent for one Hand does not pass on another raised under its number and data by another raiser. (`src/down.ts`)

### `SHAKER_TYPES`

```ts
const SHAKER_TYPES
```

The EIP-712 type of a payee's consent to its 🤝 (Signals' `SHAKER_TYPEHASH`), the Hand by Core's Hand type as in `AUTHOR_TYPES`. (`src/down.ts`)

### `ReplyFields`

```ts
interface ReplyFields { chainId: number; signals: Address; handId: bigint; giver: Address; reward: bigint; dataHash: Hex; }
```

What a signed reply is about, beside the key that signs it. (`src/reply.ts`)

### `HandTimes`

```ts
interface HandTimes { expiry: number; closedAt: number; }
```

The two fields of Core's `hands(id)` that set a Hand's end. (`src/down.ts`)

### `DownPrice`

```ts
interface DownPrice { amount: bigint; weight: bigint; }
```

What a Down takes of the measure, in its smallest units, and weighs, in millionths of one token. (`src/down.ts`)

### `SignalsErrorName`

```ts
type SignalsErrorName = Extract<SignalsAbiItem, { type: "error"; }>["name"];
```

Every custom error AHandSignals.sol can revert with, its own and OpenZeppelin's. (`src/down.ts`)

### `Donee`

```ts
interface Donee { doneeId: bigint; account: Address; }
```

A donee the owner lists now: the number a Down or a donation names, and where the money goes. (`src/down.ts`)

### `AccountSignals`

```ts
interface AccountSignals { counted: bigint; downed: bigint; raise: bigint; shake: bigint; give: bigint; thank: bigint; up: bigint; down: bigint; }
```

An account's sums and Signals: `counted` and `downed` in millionths of one token, and how many of each of the six Signals (`SIGNAL`) it holds. (`src/down.ts`)

### `SignalsList`

```ts
interface SignalsList { names: Hex[]; values: Hex[]; }
```

A Hand's whole root list as Signals is shown it: the names padded to 32 bytes and sorted, the values in the same order. (`src/down.ts`)

### `SignalsReply`

```ts
interface SignalsReply extends SignalsList { reward: bigint; sig: Hex; }
```

A signed reply as Signals takes it: the reward the reply names, the reply key's signature, and the Hand's whole list. (`src/down.ts`)

### `ReplyCheck`

```ts
type ReplyCheck = { ok: true; } | { ok: false; error: SignalsErrorName | "unknown"; selector: Hex; };
```

What `checkReply` says: the signed reply holds, or the name of the error `downRaiser` would give. (`src/down.ts`)

### `DownLog`

```ts
interface DownLog { handId: bigint; from: Address; to: Address; role: "raiser" | "giver"; amount: bigint; weight: bigint; base: bigint; byCounted: boolean; doneeId: bigint; textHash: Hex; blockNumber: bigint; transactionHash: Hex; logIndex: number; }
```

One Down, as its `Down` event says it. (`src/down.ts`)

### `DownPayment`

```ts
type DownPayment = { byCounted: true; } | { byCounted: false; doneeId: bigint; };
```

How a Down is paid: to a listed donee in fresh units, or out of the payer's counted sum. (`src/down.ts`)

### `DownTerms`

```ts
interface DownTerms { payment: DownPayment; textHash: Hex; }
```

What both Downs carry beside their own fields: how they are paid and what they commit to. (`src/down.ts`)

### `RaiserDownTerms`

```ts
interface RaiserDownTerms extends DownTerms { byWhole: boolean; }
```

What a giver's Down on the raiser carries beside: whether it is priced by the Hand's whole reward (`raiserDownBase`). (`src/down.ts`)

### `DonationSide`

```ts
type DonationSide = "asking" | "giving";
```

The side of a thanked Hand that donates: the one who asked, or the signer of the Give it thanked. (`src/donation.ts`)

### `Donation`

```ts
interface Donation { doneeId: bigint; reached: bigint; }
```

A side's donation on a Hand: the donee's number and what reached it, in millionths of one token. (`src/donation.ts`)

### `DonationStep`

```ts
type DonationStep = "mint" | "approve" | "donate";
```

Which step of a donation a call is. (`src/donation.ts`)

### `WHY_MAX`

```ts
const WHY_MAX: 280
```

The longest why, in characters, as the /down field takes it. (`src/why.ts`)

### `WHY_BUCKET`

```ts
const WHY_BUCKET: 4096
```

Every record is padded to this bucket at least, so the length of the words says nothing. (`src/why.ts`)

### `whyKeysOf`

```ts
whyKeysOf(mode: WhyMode, ikm: Hex, hand: WhyHand): WhyKeys
```

The words keys of one Hand, from `ikm`: the salt of an unlisted or hidden Hand ("link"), or the dataHash of a public one ("public"). The Hand's chain, Core and number go into the key. (`src/why.ts`)

### `publicWhyKeys`

```ts
publicWhyKeys(dataHash: Hex, hand: WhyHand): WhyKeys
```

A public Hand's words keys: anyone works them out from the dataHash Core keeps. (`src/why.ts`)

### `whyKeysOfHand`

```ts
whyKeysOfHand(dataHash: Hex, ofHand: MatchedData, hand: WhyHand): WhyKeys | undefined
```

The words keys of a Hand from what an opened link of it holds (`opened.ofHand`): the salt of an unlisted or hidden Hand, or the dataHash of a public one. Undefined where the Hand hides its words and the link does not carry the list behind `private`, or the root list is not there. (`src/why.ts`)

### `whyTextOf`

```ts
whyTextOf(text: string): string
```

The words as they are committed to: NFC, line ends as LF, trimmed. (`src/why.ts`)

### `textCommitOf`

```ts
textCommitOf(text: string, commit?: Hex): Hex
```

What a 👎's `textHash` is for these words: zero for none; the bare keccak256 of their UTF-8 on a public Hand; on one that hides its words, keccak256 of (domain, `commit`, keccak256 of the words), so nobody without the Hand's link can test a guess. (`src/why.ts`)

### `whyHandOf`

```ts
whyHandOf(hand: WhyHand): string
```

A Hand's name in a record, the same however its Core's address is written. (`src/why.ts`)

### `encodeWhy`

```ts
encodeWhy(record: WhyRecord): string
```

The record as a blob's text: printable, without spaces. (`src/why.ts`)

### `decodeWhy`

```ts
decodeWhy(text: string): WhyRecord | undefined
```

A record read back, or undefined for any text that is not one. (`src/why.ts`)

### `whyFits`

```ts
whyFits(record: WhyRecord, down: Pick<DownLog, "handId" | "textHash" | "transactionHash" | "logIndex">, commit?: Hex): boolean
```

Whether a record's words are this 👎's: its transaction and place, its Hand, and the `textHash` the words make. (`src/why.ts`)

### `verifyWhy`

```ts
verifyWhy(client: PublicClient, record: WhyRecord, at: { signals: Address; hand: WhyHand; commit?: Hex; }): Promise<DownLog | undefined>
```

The 👎 a record's words belong to, from its transaction's receipt: the log at its place, emitted by `signals` and no other contract, Signals' `Down` of this Hand, in a transaction that went through, whose `textHash` the words make. Undefined for anything else, a receipt not found included. (`src/why.ts`)

### `downInLogs`

```ts
downInLogs(logs: readonly Log[], signals: Address, logIndex: number): DownLog | undefined
```

Signals' `Down` at one place among a receipt's logs, if that log is one. (`src/why.ts`)

### `WhyHand`

```ts
interface WhyHand { chainId: number; core: Address; handId: bigint; }
```

Where a Hand stands: a 👎's words are keyed to this Hand alone, not to another raised with the same salt. (`src/why.ts`)

### `WhyMode`

```ts
type WhyMode = "public" | "link";
```

Who reads a Hand's whys: everyone ("public"), or whoever holds a link of the Hand ("link"). (`src/why.ts`)

### `WhyKeys`

```ts
interface WhyKeys { mode: WhyMode; key: Hex; commit?: Hex; reader: { rcpt: Hex; conversation: Hex; }; }
```

What the words of one Hand's 👎 are sealed and committed with. (`src/why.ts`)

### `WhyRecord`

```ts
interface WhyRecord { v: 1; hand: string; kind: "down"; text: string; tx: Hex; log: number; }
```

One 👎's words as they travel: the Hand, the words, and where the 👎 stands on the chain. (`src/why.ts`)

## Application

Costs, gas paid in USDC, attribution, short addresses, and the choices of `@ahand/sdk/app`.

### `usdText`

```ts
usdText(usd: number): string
```

Dollars as people read them: cents from one dollar up, two significant figures below it, so a fraction of a cent is shown as it is ("0.0031") and never rounded to nothing. (`src/money.ts`)

### `costOf`

```ts
costOf(gas: bigint, prices: PriceSnapshot, l1Fee?: bigint): Cost
```

What `gas` costs at a snapshot's prices; `l1Fee` is the part Base charges for the bytes (`l1FeeOf`), if known. (`src/money.ts`)

### `l1FeeOf`

```ts
l1FeeOf(client: PublicClient, txBytes: Hex): Promise<bigint | undefined>
```

The L1 data fee, in wei, that an OP Stack chain charges for a transaction of these bytes (the serialized transaction; the oracle adds room for a signature itself). Undefined where the chain has no oracle (Ethereum, the local stand); an oracle that is there and fails throws. (`src/money.ts`)

### `attributionCodes`

```ts
attributionCodes(attribution?: Attribution): string[]
```

The codes an `Attribution` stands for, aHand's last and never twice. (`src/attribution.ts`)

### `dataSuffix`

```ts
dataSuffix(codes: readonly string[]): Hex
```

The ERC-8021 schema-0 suffix for these codes. Throws for no codes, a code with a comma or a space, or more than 255 bytes of codes. (`src/attribution.ts`)

### `attributionSuffix`

```ts
attributionSuffix(attribution?: Attribution): Hex | undefined
```

The suffix an `Attribution` stands for, or undefined for `false`. (`src/attribution.ts`)

### `codesOf`

```ts
codesOf(input: Hex): string[] | undefined
```

The codes at the end of a transaction's input, or undefined when it ends with no schema-0 suffix. Reads only the end: whatever comes before is left to whoever decodes the call. (`src/attribution.ts`)

### `raiseCalls`

```ts
raiseCalls(core: Address, terms: RaiseTerms, options?: { allowance?: bigint; }): ActionCalls
```

Raises a Hand: the approve of the reward when Core may not take it yet, then the raise. (`src/usdcgas.ts`)

### `fundCalls`

```ts
fundCalls(core: Address, token: Address, handId: bigint, amount: bigint, options?: { allowance?: bigint; }): ActionCalls
```

Adds to a reward: the approve of `amount` when Core may not take it yet, then the fund. (`src/usdcgas.ts`)

### `extendCalls`

```ts
extendCalls(core: Address, handId: bigint, expiry: number): ActionCalls
```

Moves a Hand's expiry later, as one action. (`src/usdcgas.ts`)

### `thankCalls`

```ts
thankCalls(core: Address, handId: bigint, signedShakes: readonly SignedShake[], signedGive: SignedGive, options?: { setup?: AccountSetup; dataHash?: Hex; }): ActionCalls
```

Thanks a Give: the giver's account set up first when it is not deployed yet (`setupCall`), then the thank. (`src/usdcgas.ts`)

### `refundCalls`

```ts
refundCalls(core: Address, handId: bigint): ActionCalls
```

Returns an expired Hand's reward to its raiser, as one action. (`src/usdcgas.ts`)

### `withdrawCalls`

```ts
withdrawCalls(core: Address, token: Address, payee: Address, to: Address, amount: bigint): ActionCalls
```

Sends waiting money on, as one action (`withdrawCall`). (`src/usdcgas.ts`)

### `readCirclePrice`

```ts
readCirclePrice(client: PublicClient, paymaster: Address): Promise<CirclePrice>
```

Reads `fetchPrice`, `feeSpread` and `additionalGasCharge`. Throws as viem throws when the network fails. (`src/usdcgas.ts`)

### `circleCharge`

```ts
circleCharge(gasCost: bigint, gasPrice: bigint, price: CirclePrice): bigint
```

What Circle takes, in USDC units, for `gasCost` wei of gas at `gasPrice`: exactly its `FeeLib` (`calculateUserChargeWithSpread`): its own extra gas at that price added, rounded up by one unit, then the spread. With the operation's most (`maxCost` at `maxFeePerGas`) it is the prefund Circle takes before the calls run; with the gas used and the price paid, the charge. (`src/usdcgas.ts`)

### `circlePrefund`

```ts
circlePrefund(op: OpLimits, price: CirclePrice): bigint
```

The prefund Circle takes from the account before the calls run: the operation's most, priced at its `maxFeePerGas`. (`src/usdcgas.ts`)

### `usdcGasEstimate`

```ts
usdcGasEstimate(callsGas: bigint, gasPrice: bigint, price: CirclePrice, options?: { first?: boolean; }): bigint
```

What a user operation carrying calls estimated at `callsGas` (as transactions) should cost in USDC at `gasPrice`, before anything is signed: for the screen's "about", not for a limit. (`src/usdcgas.ts`)

### `circlePermit`

```ts
circlePermit(usdc: Usdc, chainId: number, owner: Address, gas: Pick<UsdcGas, "paymaster">, value: bigint, nonce: bigint): { domain: { name: string; version: string; chainId: number; verifyingContract: `0x${string}`; }; types: { Permit: { name: string; type: string; }[]; }; primaryType: "Permit"; message: { owner: `0x${string}`; spender: `0x${string}`; value: bigint; nonce: bigint; deadline: bigint; }; }
```

The EIP-2612 permit that lets the paymaster take up to `value` of the person's USDC, with no deadline (Circle's guide: `MAX_UINT256`). The domain is the network's own USDC `name` and `version` (`@ahand/abi`'s `usdcOf`), which differ between Base and Base Sepolia. (`src/usdcgas.ts`)

### `circlePaymasterData`

```ts
circlePaymasterData(usdc: Address, permit?: { value: bigint; signature: Hex; }): Hex
```

The paymaster's data after its address and gas limits: mode 0, then, with a permit, the token, the permit's value and its signature (`encodePacked(uint8 0, USDC, value, signature)`). Without one the paymaster takes the gas from the allowance it already has. (`src/usdcgas.ts`)

### `newSalt`

```ts
newSalt(): Uint8Array
```

Fresh random salt for a record. (`src/short.ts`)

### `makeShortRecords`

```ts
makeShortRecords(rest: string, form: ShortForm, salt?: Uint8Array): ShortMade
```

The records of a short link for `rest` (an address without its site, `restOf`) in `form`: bare for an address that shows nothing before `#` (`/h/`), with a card or open for one that does. A salt whose card or open key would be digits only (a path a reader takes for a Hand's number) is drawn again. (`src/short.ts`)

### `shortKeyOf`

```ts
shortKeyOf(salt: Uint8Array, rest: string): Uint8Array
```

The key after `#` of the record that holds `rest` after `salt`. (`src/short.ts`)

### `openKeyOf`

```ts
openKeyOf(salt: Uint8Array, rest: string): Uint8Array
```

The open key of the record that holds `rest` after `salt`. (`src/short.ts`)

### `cardKeyOf`

```ts
cardKeyOf(salt: Uint8Array, rest: string): Uint8Array
```

The card key of the address `rest` stored after `salt`: it names its open part, what stood before `#`. (`src/short.ts`)

### `shortReader`

```ts
shortReader(key: Uint8Array): ShortReader
```

What finds and opens the full record of a short link's key. (`src/short.ts`)

### `cardReader`

```ts
cardReader(cardKey: Uint8Array): ShortReader
```

What finds and opens a card's record. (`src/short.ts`)

### `openReader`

```ts
openReader(openKey: Uint8Array): ShortReader
```

What finds and opens an open record. (`src/short.ts`)

### `restInRecord`

```ts
restInRecord(key: Uint8Array, text: string): string | undefined
```

The address a full record of `key` holds, or undefined when `text` does not hash to that key. (`src/short.ts`)

### `restInOpenRecord`

```ts
restInOpenRecord(openKey: Uint8Array, text: string): string | undefined
```

The address an open record of `openKey` holds, or undefined when `text` does not hash to that key. (`src/short.ts`)

### `openPartInCard`

```ts
openPartInCard(cardKey: Uint8Array, text: string): string | undefined
```

What stood before `#` that a card's record holds, or undefined when `text` does not hash to `cardKey`. (`src/short.ts`)

### `cardNames`

```ts
cardNames(cardKey: Uint8Array, text: string): boolean
```

Whether the full record's text (`restInRecord` already took it) is the one a card key names. (`src/short.ts`)

### `shortAddressOf`

```ts
shortAddressOf(site: string, made: ShortMade): { link: string; qr: string; }
```

The short link and the QR code's text for `made` on `site`. (`src/short.ts`)

### `shortKeyIn`

```ts
shortKeyIn(fragment: string): Uint8Array | undefined
```

The key K a fragment carries when it is a short link's, or undefined for anything else (any other link). (`src/short.ts`)

### `cardKeyIn`

```ts
cardKeyIn(path: string): Uint8Array | undefined
```

The card key a path is (`/<card key>`), or undefined. (`src/short.ts`)

### `openKeyIn`

```ts
openKeyIn(path: string): Uint8Array | undefined
```

The open key a path is (`/<open key>`), or undefined. (`src/short.ts`)

### `seenShort`

```ts
seenShort(before: string, fragment: string): SeenShort | undefined
```

Reads a short address with a key after `#`: what stood before `#` (empty when the key was pasted alone) and the fragment. Undefined when the fragment is not a short link's key; throws when it is, under a path no short link stands at. Query parameters other than `d` are someone else's (a site a link was posted on adds its own) and are skipped, as `openAddress` skips them. (`src/short.ts`)

### `restOf`

```ts
restOf(address: string, site: string): string
```

What is stored for an address: everything after the site, from the first `/` (path, `?d=`, `#`, link), checked to be an aHand address shape and not too long. The site is left out: the reader puts back the one the short link arrived on. (`src/short.ts`)

### `openPartOf`

```ts
openPartOf(rest: string): string
```

The open part of a stored address: what stood before `#`, without the site. (`src/short.ts`)

### `addressFromRest`

```ts
addressFromRest(site: string, rest: string, { withLink }?: { withLink?: boolean; }): string
```

Puts a stored rest back on a site. A rest that is not a path, or holds white space or a control character, is refused. (`src/short.ts`)

### `messageIdOf`

```ts
messageIdOf(e: CoreRefusal | LinkError | Refusal | UntrustedCore): string
```

The message id a screen shows for a failure: "core.<error>" for Core's refusals and for the SDK's offline `Refusal` (the same errors, predicted), "link.<code>" for a link that cannot be read (among them "link.unsupported" for a newer format and "link.no-canonical-core" for a link that names the canonical Core where the reader was told it knows none), and "link.untrusted" for a contract this site does not read. The position is not part of the id: the sentence takes it as a value. (`src/app.ts`, from `@ahand/sdk/app`)

### `GAS_PRICE_ORACLE`

```ts
const GAS_PRICE_ORACLE: `0x${string}`
```

The OP Stack `GasPriceOracle` predeploy, the same address on Base, Optimism and every OP chain. (`src/money.ts`)

### `AHAND_BUILDER_CODE`

```ts
const AHAND_BUILDER_CODE: "bc_d0zjyt8j"
```

aHand's Builder Code, registered on base.dev. Every transaction to Core is aHand's, whoever builds it. (`src/attribution.ts`)

### `ERC8021_MARKER`

```ts
const ERC8021_MARKER: `0x${string}`
```

The 16 bytes that end every ERC-8021 suffix: the standard's own number, 0x8021, eight times. The ERC fixes them so that a reader can tell a suffix from the end of ordinary calldata. (`src/attribution.ts`)

### `CIRCLE_PAYMASTER_ABI`

```ts
const CIRCLE_PAYMASTER_ABI
```

What Circle Paymaster v0.8 answers about its price; the rest of its ABI is not needed here. (`src/usdcgas.ts`)

### `CIRCLE_VERIFICATION_GAS`

```ts
const CIRCLE_VERIFICATION_GAS: 200000n
```

The paymaster's gas limits, as Circle's guide gives them: its validation (the permit and the prefund) and its `postOp`. (`src/usdcgas.ts`)

### `CIRCLE_POST_OP_GAS`

```ts
const CIRCLE_POST_OP_GAS: 35000n
```

The gas of the paymaster's `postOp`, as Circle's guide gives it. (`src/usdcgas.ts`)

### `PERMIT_CAP`

```ts
const PERMIT_CAP: 50000n
```

The most the paymaster may take, in USDC units: 0.05 USDC, ten raises' gas on Base at the prices of 2026-11-29. The permit names this much and no more, so what Circle could take beyond the gas of the operations already sent, by an upgrade of its proxy, stays this small. (`src/usdcgas.ts`)

### `OP_OVERHEAD_GAS`

```ts
const OP_OVERHEAD_GAS: 180400n
```

The gas a user operation adds to its calls, measured on Base Sepolia on 2026-11-29 with the Core deployed there (approve + raise, Circle paymaster with a permit, Simple7702Account, EntryPoint 0.8): the operation used 400 916 gas where the same two calls cost 220 537 as two transactions, and 462 567 when it also carried the account's EIP-7702 delegation. Base Sepolia's data fee is higher than Base's, so on Base this is an upper bound. (`src/usdcgas.ts`)

### `DELEGATION_GAS`

```ts
const DELEGATION_GAS: 62000n
```

What the delegation adds to the first operation of an address. (`src/usdcgas.ts`)

### `SHORT_KIND`

```ts
const SHORT_KIND: 34
```

The first byte of a short link's key after `#`, which no aHand link of another kind starts with. (`src/short.ts`)

### `SHORT_KEY_BYTES`

```ts
const SHORT_KEY_BYTES: 16
```

The bytes of a short link's key K, after `#`. (`src/short.ts`)

### `CARD_KEY_BYTES`

```ts
const CARD_KEY_BYTES: 12
```

The bytes of a card key, the path of a short link with a card. (`src/short.ts`)

### `CARD_KEY_CHARS`

```ts
const CARD_KEY_CHARS: 16
```

Characters of a card key in a path: 12 bytes in base64url. (`src/short.ts`)

### `OPEN_KEY_BYTES`

```ts
const OPEN_KEY_BYTES: 9
```

The bytes of an open key, the path of an open short link. (`src/short.ts`)

### `OPEN_KEY_CHARS`

```ts
const OPEN_KEY_CHARS: 12
```

Characters of an open key in a path: 9 bytes in base64url. (`src/short.ts`)

### `SALT_BYTES`

```ts
const SALT_BYTES: 16
```

The bytes of a record's salt. (`src/short.ts`)

### `SALT_CHARS`

```ts
const SALT_CHARS: 22
```

Characters of a record's salt, at the start of its text: 16 bytes in base64url. (`src/short.ts`)

### `MAX_RECORD_CHARS`

```ts
const MAX_RECORD_CHARS: 16384
```

The longest text a record holds, salt included (`@ahand/deliver`'s largest bucket). (`src/short.ts`)

### `MAX_STORED_CHARS`

```ts
const MAX_STORED_CHARS: number
```

The longest address a short link stores, in characters: what a record holds after its salt. (`src/short.ts`)

### `PUBLIC_PART_MAX_CHARS`

```ts
const PUBLIC_PART_MAX_CHARS: 8192
```

The most characters the base64url `d` part (the public part) of a public address may take: 8,192, counted as `describeHand` counts them, on the packed attachments written in base64url. Base64url is ASCII, so each character is one byte of the request line, and the packed attachments it carries are three quarters of it. Everything before `#` travels in the request line a browser or a preview robot sends. A server with Bun's default header limit (about 16 KiB) answers 431 to an address of about 16,000 characters before `#`, so a public Hand with about 12 kB of words stopped opening at all. Half of that limit leaves room for the site, the path and whatever a messenger adds. (`src/app.ts`, from `@ahand/sdk/app`)

### `PRICES`

```ts
const PRICES: PriceSnapshot
```

The dated price snapshot this application shows costs with (`costOf`): always with its date, never as a quote. From a fee study of 2026-11-10: Base's base fee was 0.005 gwei plus a tip (read live on 2026-11-09 at 23:52 UTC); Ethereum is at its 2026 average of 0.3 gwei; ETH at $2,400 (quoted at $2,417 on 2026-11-05). (`src/app.ts`, from `@ahand/sdk/app`)

### `PriceSnapshot`

```ts
interface PriceSnapshot { date: string; ethUsd: number; base: { gwei: number; }; ethereum: { gwei: number; }; source: string; }
```

A dated price snapshot; always shown with its date. (`src/money.ts`)

### `Cost`

```ts
interface Cost { base: { eth: string; usd: string; }; ethereum: { eth: string; usd: string; }; }
```

What an action costs on Base and on Ethereum, in ether and in dollars, as text. (`src/money.ts`)

### `Attribution`

```ts
type Attribution = false | { codes?: readonly string[]; };
```

Which codes a transaction carries: (`src/attribution.ts`)

### `Action`

```ts
type Action = "raise" | "fund" | "extend" | "thank" | "refund" | "withdraw";
```

The actions that move money or change a Hand. (`src/usdcgas.ts`)

### `ActionCalls`

```ts
interface ActionCalls { action: Action; calls: Call[]; }
```

One action's calls, in the order they run: the calls of one user operation. (`src/usdcgas.ts`)

### `CirclePrice`

```ts
interface CirclePrice { perEther: bigint; spreadBps: number; extraGas: bigint; }
```

How Circle prices gas now, read from its contract. (`src/usdcgas.ts`)

### `OpLimits`

```ts
interface OpLimits { callGasLimit: bigint; verificationGasLimit: bigint; preVerificationGas: bigint; paymasterVerificationGasLimit?: bigint; paymasterPostOpGasLimit?: bigint; maxFeePerGas: bigint; }
```

A user operation's gas limits, as the bundler fills them. (`src/usdcgas.ts`)

### `ShortForm`

```ts
type ShortForm = "bare" | "card" | "open";
```

How a short link is written: bare (a hidden Hand, a QR code), with a card (unlisted), or open (public). (`src/short.ts`)

### `ShortReader`

```ts
interface ShortReader { rcpt: Hex; conversation: Hex; }
```

What finds and opens the records of one key: the secret a record is sent to (its public half is what a relay is asked for) and the NIP-44 conversation key it is sealed with, both derived from the key alone. With the conversation key a reader tells a record from anyone else's event sent to the same key with one hash, not a curve multiplication. (`src/short.ts`)

### `ShortRecord`

```ts
interface ShortRecord extends ShortReader { text: string; }
```

One record to store: its text, the secret it is sent to and the conversation key it is sealed with. (`src/short.ts`)

### `ShortMade`

```ts
interface ShortMade { form: ShortForm; records: ShortRecord[]; key?: Uint8Array; cardKey?: Uint8Array; openKey?: Uint8Array; }
```

What `makeShortRecords` gives: the records to store and the link that finds them. (`src/short.ts`)

### `SeenShort`

```ts
interface SeenShort { key: Uint8Array; cardKey?: Uint8Array; }
```

What `seenShort` reads out of a short address with a key after `#`. (`src/short.ts`)

## The format itself

Hashes, type strings, statements and the canonical Core's address: for another implementation, a test or a tool. An application rarely needs these.

### `canonicalOf`

```ts
canonicalOf(options: LinkOptions): Address | undefined
```

The Core a link without Core's address names, under these options; undefined if none. (`src/link.ts`)

### `fromBase64Url`

```ts
fromBase64Url(text: string): Uint8Array
```

Reads base64url without padding, in its one spelling: no loose bits at the end. (`src/link.ts`)

### `linkLayout`

```ts
linkLayout(bytes: Uint8Array): LinkLayout
```

Where a link's parts lie (for `/check`'s ruler): the head, each Shake, the secret or the last key, the pin, the Give and the attachments, as offsets and lengths that cover every byte once. It walks the same layout `unpack` reads, with the same flags, and needs no options: it neither proves nor refuses what it measures (a non-canonical or invalid link is measured; `openLink` says what is wrong with it). Throws `LinkError` "unsupported" for another version and "malformed" for bytes that do not follow the layout. No byte's value leaves it. (`src/link.ts`)

### `openPublicPart`

```ts
openPublicPart(publicPart: Uint8Array, hand: Hand, options?: Pick<LinkOptions, "maxBytes">): MatchedData
```

What a site may show of a Hand from attachments that travel where it can see them, without the link: they are checked against the `dataHash` Core keeps for the Hand and nothing else. (`src/link.ts`)

### `pinOf`

```ts
pinOf(chain: Eip712Domain, hand: Hand): Hex
```

What names a Hand's terms on a link that no signature covers yet: the start of the hash a signature over the Hand alone would be made on. (`src/link.ts`)

### `coreAddressOf`

```ts
coreAddressOf(build: CoreBuild): Address
```

The address CREATE2 gives a Core built this way. (`src/canonical.ts`)

### `domainSeparator`

```ts
domainSeparator(domain: Eip712Domain): Hex
```

The EIP-712 hash of a signing domain. (`src/hash.ts`)

### `digest`

```ts
digest(separator: Hex, structHash: Hex): Hex
```

What gets signed: keccak256("\x19\x01" || domainSeparator || structHash). (`src/hash.ts`)

### `handHash`

```ts
handHash(hand: Hand): Hex
```

The Hand as a Shake or a Give names it. (`src/hash.ts`)

### `shakeHash`

```ts
shakeHash(hand: Hand, shake: Shake): Hex
```

The EIP-712 struct hash of a Shake on this Hand. (`src/hash.ts`)

### `giveHash`

```ts
giveHash(hand: Hand, give: Give): Hex
```

The hash Core keeps as `giveHash` in `thanks` when the raiser thanks this Give. (`src/hash.ts`)

### `routeHash`

```ts
routeHash(hand: Hand, shakes: readonly Shake[]): Hex
```

The hash of a route, which its Give names: each Shake's hash is chained onto the hash so far, starting from zero. A route without Shakes hashes to zero. (`src/hash.ts`)

### `extendRouteHash`

```ts
extendRouteHash(hashSoFar: Hex, nextShakeHash: Hex): Hex
```

One step of the route hash: the hash so far with one more Shake's hash chained onto it. (`src/hash.ts`)

### `shakeTypedData`

```ts
shakeTypedData(domain: Eip712Domain, hand: Hand, shake: Shake)
```

What a wallet is asked to sign for a Shake: the same bytes `shakeHash` and `digest` lead to. (`src/sign.ts`)

### `giveTypedData`

```ts
giveTypedData(domain: Eip712Domain, hand: Hand, give: Give)
```

What a wallet is asked to sign for a Give. (`src/sign.ts`)

### `isKeySignature`

```ts
isKeySignature(signature: Hex): boolean
```

Whether `signature` has the one form Core takes from a key: 65 bytes, `v` 27 or 28, `s` in the lower half. (`src/verify.ts`)

### `signedBy`

```ts
signedBy(key: Address, hash: Hex, signature: Hex): Promise<boolean>
```

Whether `key` signed `hash`, as Core's `_signedBy` judges it: only a signature in the form Core takes counts, and one that cannot be read never counts. (`src/verify.ts`)

### `nameOf`

```ts
nameOf(text: string): Hex
```

A name as it is hashed: its text, padded on the right to 32 bytes with zeros. A name with a zero character in it is refused: padded, it could not be told from a shorter name. (`src/data.ts`)

### `dataHashOf`

```ts
dataHashOf(statements: readonly Statement[]): Hex
```

The `dataHash` of a list of statements, in any order; a name that stands twice is refused. (`src/data.ts`)

### `isDataOf`

```ts
isDataOf(dataHash: Hex, statements: readonly Statement[]): boolean
```

Whether `statements` is the whole list behind `dataHash`. (`src/data.ts`)

### `normalizeText`

```ts
normalizeText(input: string): string
```

A text the way it is hashed and attached: Unicode form NFC, line ends LF. Applied to what a person typed before anything is hashed, attached or stored, so the words on every screen are the bytes the dataHash stands for, whatever the device they were typed on. (`src/data.ts`)

### `textValue`

```ts
textValue(text: string): Hex
```

The value of a statement about a text: the hash of the text as everyone will see it, whatever the device it was typed on (`normalizeText`). (`src/data.ts`)

### `calldataGas`

```ts
calldataGas(data: Hex | Uint8Array): number
```

What a transaction pays for these bytes of calldata, at the ordinary price: 4 for a zero byte, 16 for any other. (`src/gas.ts`)

### `thankCalldata`

```ts
thankCalldata(handId: bigint, signedShakes: readonly SignedShake[], signedGive: SignedGive, dataHash?: Hex): Hex
```

The calldata of `thank`; `dataHash` is what the raiser states with it, zero for nothing. (`src/gas.ts`)

### `KEY_TAG`

```ts
const KEY_TAG: "aHand.key/1"
```

The tag under which a seed becomes a link key; another way of making keys is another tag. (`src/link.ts`)

### `LINK_VERSION`

```ts
const LINK_VERSION: 1
```

The version of the format, in a link's first byte: a reader refuses any other (`unsupported`). (`src/link.ts`)

### `MAX_LINK_BYTES`

```ts
const MAX_LINK_BYTES: 131072
```

The most bytes a reader takes by default, in a link and in the attachments that travel outside it: 128 KiB, the largest transaction ordinary nodes accept. The format has no limit; a reader needs one, or a link of any size would be read whole before it could be refused. (`src/link.ts`)

### `EIP712_DOMAIN_NAME`

```ts
const EIP712_DOMAIN_NAME: "aHand"
```

The signing domain Core reports from `eip712Domain()`. (`src/types.ts`)

### `EIP712_DOMAIN_VERSION`

```ts
const EIP712_DOMAIN_VERSION: "core"
```

The version in that domain. (`src/types.ts`)

### `HAND_TYPE_STRING`

```ts
const HAND_TYPE_STRING: "Hand(uint256 handId,address raiser,address token,address rootKey,uint16 payoutGasK,uint16 minClaimBps,bytes32 dataHash)"
```

The type strings, byte for byte as in AHandCore.sol. (`src/types.ts`)

### `SHAKE_TYPE_STRING`

```ts
const SHAKE_TYPE_STRING: string
```

`Shake` with the `Hand` type it names, as Core hashes it. (`src/types.ts`)

### `GIVE_TYPE_STRING`

```ts
const GIVE_TYPE_STRING: string
```

`Give` with the `Hand` type it names, as Core hashes it. (`src/types.ts`)

### `SHAKE_TYPES`

```ts
const SHAKE_TYPES
```

`Shake` and `Hand` as `signTypedData` takes them. (`src/types.ts`)

### `GIVE_TYPES`

```ts
const GIVE_TYPES
```

`Give` and `Hand` as `signTypedData` takes them. (`src/types.ts`)

### `CANONICAL_CORE_BUILD`

```ts
const CANONICAL_CORE_BUILD: CoreBuild
```

The canonical Core's CREATE2 inputs, from its record: the deterministic deployer every EVM chain has, and one salt everywhere, keccak256("aHand.core/1"). (`src/canonical.ts`)

### `HAND_TYPEHASH`

```ts
const HAND_TYPEHASH: `0x${string}`
```

keccak256 of `HAND_TYPE_STRING`. (`src/hash.ts`)

### `SHAKE_TYPEHASH`

```ts
const SHAKE_TYPEHASH: `0x${string}`
```

keccak256 of `SHAKE_TYPE_STRING`. (`src/hash.ts`)

### `GIVE_TYPEHASH`

```ts
const GIVE_TYPEHASH: `0x${string}`
```

keccak256 of `GIVE_TYPE_STRING`. (`src/hash.ts`)

### `CURVE_ORDER`

```ts
const CURVE_ORDER: 115792089237316195423570985008687907852837564279074904382605163141518161494337n
```

The order of the secp256k1 curve, and its half: Core takes only signatures whose `s` is in the lower half. (`src/verify.ts`)

### `HALF_ORDER`

```ts
const HALF_ORDER: bigint
```

Half the curve's order: the highest `s` Core takes. (`src/verify.ts`)

### `DATA_FORMAT`

```ts
const DATA_FORMAT: `0x${string}`
```

The tag of this way of arranging statements. (`src/data.ts`)

### `CORE_ERRORS_ABI`

```ts
const CORE_ERRORS_ABI
```

Core's 27 errors as forge builds its ABI (`@ahand/abi`), in that ABI's order: by name. (`src/errors.ts`)

### `CORE_OWN_ERRORS`

```ts
const CORE_OWN_ERRORS
```

The names of the 24 errors Core itself declares, in the ABI's order (by name, not AHandCore.sol's). (`src/errors.ts`)

### `DELEGATION_MARKER`

```ts
const DELEGATION_MARKER: "0xef0100"
```

The EIP-7702 delegation marker: code 0xef0100 followed by the 20-byte delegate. (`src/wallet.ts`)

### `LinkLayout`

```ts
interface LinkLayout { total: number; kind: LinkHead["kind"]; segments: LinkSegment[]; }
```

Where the parts of a link lie (`linkLayout`): offsets and lengths, never the secret's bytes. (`src/link.ts`)

### `LinkSegment`

```ts
interface LinkSegment { kind: "head" | "shake" | "secret" | "last-key" | "pin" | "give" | "attachments"; start: number; length: number; position?: number; }
```

One part of a link's bytes: where it starts and how long it is, never its value. (`src/link.ts`)

### `CoreBuild`

```ts
interface CoreBuild { factory: Address; salt: Hex; initcodeHash: Hex; }
```

How a Core was created: CREATE2 from `factory`, with `salt`, of the initcode whose keccak256 is `initcodeHash`. (`src/canonical.ts`)

### `Statement`

```ts
interface Statement { name: string; value: Hex; }
```

One statement: a name of up to 32 bytes of text, and a 32-byte value. (`src/data.ts`)
