# Links

```
http://127.0.0.1:18330/31337/14?d=AgFP…#AQ…
└──────── site ───────┘└ chain/hand ┘└ d ┘└ the link: never sent to any server ┘
```

The format is `packages/sdk/src/link.ts` (its header comment is the byte layout) and `packages/sdk/src/address.ts`. `packages/sdk/tests/link-vectors.json` holds 27 links that readers written apart from each other, in TypeScript, Python and Go, open with the same answer; the SDK is checked against them.

From a clone, with no site: `pbpaste | bun tools/ahand.ts inspect - --rpc $RPC` prints any address's head, each Shake, where it ends, its sizes and the Hand's state, and never prints the secret (a live link's seed shows only as present). Give the address as `-`, or pipe it in with no argument, so a live link stays out of shell history; as an argument it works, with a warning.

## Kinds

| Kind | Carries | Made by |
|---|---|---|
| live | the route so far and the **one secret**: a 16-byte seed whose key signs the next Shake | `encodeLive`, `shake` |
| give | the route and a Give signed by the last key and by the giver; **no secret** | `encodeGive` |
| addressed | a route whose next shaker is a personal key, no seed | `encodeAddressed` |

A live link with no Shakes carries a 16-byte pin: the first bytes of the EIP-712 hash of the Hand's terms, so after a reorg it is refused on a Hand with other terms instead of misused (`pinOf`; test "the pin" in `packages/sdk/tests/link.test.ts`). Each Shake adds 86 bytes; the first adds 70, because the pin goes. The giver's signature travels as it is, so an ERC-6492 wrapper of an undeployed account travels unchanged.

## Three shapes of the address

| Shape | Address | A server sees |
|---|---|---|
| bare | `<site>/h/#<link>` | that it is a Hand, not which |
| numbered | `<site>/<handId>#<link>` | which Hand |
| described | `<site>/<handId>?d=<data>#<link>` | which Hand and the public part of its description |

The site's own root, `<site>/`, is the site and no Hand: a server or a preview robot, which never sees what follows `#`, tells a Hand's address from the site's by its path. A bare address stands under `/h/` for that, and its preview is the generic card, while the site's own pages get the site's card. A Hand on the site's own chain leaves the chain's number out of its path, as a link leaves out the canonical Core: `LinkOptions.siteChain` names the site's chain, and the same Hand on another chain is written with its chain first, `<site>/<chainId>/<handId>`. A site keeps its chain, so an address written once never comes to name another chain's Hand; a site that moves must say so on every number it wrote before ([two sites](public-test-deployment.md#two-sites-from-one-commit)). Writing the site's own chain is refused as non-canonical, so each address has one spelling, and a reader that knows no site chain refuses an address that leaves it out (`no-site-chain`); the tools take the chain their RPC serves (`packages/sdk/tests/address.test.ts`, "the site's chain").

In the SDK the attachments in `d` are the public part (`publicPart`) and those after `#` the link part (`linkPart`): `describeHand` returns both, `toAddress` and `LinkOptions` take the public part, `openLink` returns both, and `viewOf` returns the public part matched.

A link or an address that leaves Core's address out names the canonical Core, `0x313469E9EC48AaEAE9470496841c50446E28dB49`, the same on every chain (`CANONICAL_CORE`; see [the SDK](sdk.md)). With another Core, its address stands in the link and in the path before the number: `<site>/<core>/<handId>` (and `<site>/<chainId>/<core>/<handId>` on another chain), in lower case. `d` is checked against the `dataHash` Core keeps before a word of it is shown. A shaker may keep the shape or hide more of it, never show more (`canReshape` in `packages/sdk/src/describe.ts`, test "allows the same shape or bare, never showing more"). A QR code always carries the bare address with everything inside, as decimal digits.

## Three modes, and who sees what

| Mode | Address | Server and preview robots | The page's code in your browser | On chain, always public |
|---|---|---|---|---|
| public | described; title, details and the inbox key in `d` | Hand number, title, details, and by its open short link how many times it was passed on | everything, and the link's secret | raiser, token, reward, dates, root key, the description's hash |
| **unlisted** (default) | described; the title in `d`; details, salt and inbox key inside the link | Hand number, title | everything, and the link's secret | the same |
| hidden | bare; everything inside | nothing | everything, and the link's secret | the same |

The server never receives what stands after `#`; **the code the site serves reads it in your browser, because that is how a link opens.** A dishonest or look-alike site could copy a link or write another payee into a Shake. Hidden is not encryption. On screen the modes are called Public, Unlisted and Hidden (with their own words in each language), and the code calls them the same: `public`, `unlisted`, `hidden`. Built by `describeHand` (`packages/sdk/src/describe.ts`, tests "public: …", "unlisted: …", "hidden: …" in `describe.test.ts`). A public Hand carries its whole description in `d`, because no index has to exist for it to be read. An open list may name public Hands ([the app](app.md), "Open Hands"), and it passes this same `d` on. How long `d` may be is the site's limit, not the format's (`PUBLIC_PART_MAX_CHARS`, 8,192 base64url characters, in `@ahand/sdk/app`).

A preview server sees only the part before `#`: it should show a title only after `d` matched the `dataHash` Core keeps (`viewOf` does both), and a generic card for a bare address, a mismatch or a Core it does not trust. [The view server](view.md) is that server. A public Hand's open short link is the one way the server sees a link: its record holds the whole address for anyone with the path, and the view server reads its route only to say how many times the Hand was passed on ([view](view.md#how-far-a-hand-travelled)). An unlisted or hidden Hand's preview never learns that.

A site may also not show a Hand at all: its configuration lists the Hand's path, and the site then refuses the Hand by the number its address or its link's first bytes name, before it opens the link (a short link, which carries no number, is first turned into its long address by the relays), draws its words nowhere, and its preview is the generic card ([app](app.md#a-hand-the-site-does-not-show)). The link itself is untouched: it opens on any other copy of the site, and a short link's record stays on the relays.

## The description

The Hand's words stand behind its `dataHash`, which Core keeps and never reads (`packages/sdk/src/data.ts`):

```
dataHash = keccak256(abi.encode(keccak256("aHand.data/1"), names, values))
```

A list of named statements, each a name of 1 to 32 bytes of text (padded with zeros to 32, no zero character in it) and a 32-byte value, sorted by name; a name stands at most once. A statement about a text has the hash of the text as its value (`textValue`), the text brought to Unicode NFC with LF line ends first (`normalizeText`). A value may be the `dataHash` of another list, so lists nest. New statements are new names, which older readers skip; another arrangement would be another format tag, so a `dataHash` of one format is never read as another's. The same formula is written in Solidity in `contracts/test/SdkVectors.t.sol`, and the SDK is checked against it.

This build uses `title`, `content`, `salt`, `private`, `inbox.n1` (the raiser's 32-byte inbox key for answers) and `reply.a1` (the address of the Hand's reply key, which signs the raiser's replies; always in the root list: [sdk](sdk.md#the-signed-reply)). A reader says `attached`, `none` or `lost` (`readDescription`); a lost description still lets the link pass. A text that two statements name (details that repeat the title) is attached once: a link in which an attachment stands twice does not open.

The arrangements (`describeHand`): a public Hand's root list holds `title`, `content`, `inbox.n1` and `reply.a1`; an unlisted Hand's holds `title`, `private` and `reply.a1`, where `private` is the `dataHash` of {`content`, `salt`, `inbox.n1`}; a hidden Hand's holds only `private` and `reply.a1`, where `private` is the `dataHash` of {`title`, `content`, `salt`, `inbox.n1`}. So every word of an unlisted or hidden Hand stands behind the salt, except an unlisted title, which `d` shows anyway: publishing the root list (Signals' `mintThank`, [sdk](sdk.md)) confirms no guess of what stands behind the salt, while an unlisted title can then be guessed and checked by anyone, not only by those who had the link ([limits](limits.md#23-only-the-one-recorded-as-having-asked-speaks-for-the-asking-side)).

### The salt is also the key of a 👎's words

The salt of an unlisted or hidden Hand is in every link of it, live, passed on or a give link, and in the raiser's record on the device, and never before `#` or on the chain. So it is the one secret that every holder of a link shares with the raiser and nobody else has. The words of a 👎 on such a Hand are keyed by it: `whyKeysOf("link", salt, hand)` (`packages/sdk/src/why.ts`), a labelled SHA-256 (`aHand.why/1 `) of the chain, Core, number and salt, from which come the key that commits `textHash` and the recipient and conversation keys of the record on the relays. Unlisted and hidden do not differ here. A card's short link alone carries no salt and reads no words. A public Hand has no salt, and its words key comes from its dataHash, which anyone reads in Core ([signals](signals.md#a-down)).

## The root key

The first key of a Hand's link is derived, not stored (`packages/sdk/src/keys.ts`):

- The raiser's account confirms one text in the shape of EIP-4361 (`keysText(host, {chainId, core, raiser}, turn)`), which names the site, so a wallet that knows the shape warns when another site asks for it. Its nonce is `aHandKeys` and the turn: 1 at first, and one more each time the person changes the account's keys ([delivery](delivery.md#what-a-persons-devices-keep-on-the-relays)).
- `master = HKDF-Extract("aHand.keys.text/1", signature)` (`masterOfText`). Before the text there was an EIP-712 message that names no site, domain `aHand keys`/`1` (`keysTypedData`), with `master = HKDF-Extract("aHand.keys/1", signature)` (`masterOf`). A Hand raised with it keeps its keys, and a device that raised such Hands asks for it once more. From either master: the root seed `rootSeedOf(master, book, n) = HKDF-Expand(master, "aHand.root/1" ‖ book ‖ n)` (16 bytes); the inbox secret `inboxSecretOf(master, book, n) = HKDF-Expand(master, "aHand.inbox/1" ‖ book ‖ n)` (32 bytes). A third key, `storeKeyOf(master) = HKDF-Expand(master, "aHand.store/1")` (32 bytes), is the account's store key: the app seals with it what a device keeps for the account ([app](app.md#what-the-device-stores)); it signs nothing and opens nothing on any network. What the account's earlier confirmations gave is sealed on a device with another one, `earlierStoreKeyOf(master) = HKDF-Expand(master, "aHand.store.earlier/1")`. A fourth output, `keysMarkOf(master) = HKDF-Expand(master, "aHand.mark/1")` (16 bytes), is not a key and not a secret: a device keeps it from an account's first confirmation and compares every later one with it, so a signer that stops answering the same way is noticed before anything is made from its new answer ([app](app.md#what-the-device-stores)). An account whose confirmation gives no master can have 32 secret bytes of its own instead (a passkey's PRF output, or a key file's secret): `masterOfOwnSecret(secret, {chainId, core, raiser}) = HKDF-Extract("aHand.keys.own/1" ‖ chainId (32) ‖ core (20) ‖ raiser (20), secret)`, and the same expands follow from it.
- `book` is 8 random bytes per device and raiser; `n` is the raiser's own Hand number in that book, which the application reserves before anything is signed and never reuses. Two devices can never make the same root key.
- After a lost device, rebuild a root link from a clone: `pbpaste | bun tools/ahand.ts recover --book <16 hex> --rpc $RPC <handId>` reads the keys signature from standard input (never from an argument), finds `n` in that book and prints the root key's first characters; it takes the signature of either form, the text's for the site `--host` (ahand.in unless named) and the turn `--turn` (1); `--print-link` prints the live link itself, under a warning.
- The description is never on chain, so a link rebuilt from the keys has no words; the full recovery is the saved link.

## Errors

A link that does not open says why, and nothing else is opened: `malformed` (damaged), `unsupported` (a newer format), `untrusted` (a Core or chain this site doesn't read: `UntrustedCore`; a chain that is not the site's own is said in the app as the hand being on another network, `link.otherChain`, and leads to the site that reads it when the build names one), `no-canonical-core` (no Core's address, and the reader was told it knows no canonical Core), `non-canonical` (written in a way the format does not allow), `another-hand`, `not-this-hand` (the route does not start at the Hand's root key, `refusal` `InvalidKeySig` with no position; or the pin differs), `invalid` (Core would refuse it, or every Give that ends it: a route below the Hand's minimum or ending at the zero key; `refusal` names Core's error, with its position where Core's is certain, and is absent only for a seed that gives no key, about one seed in 2^128), `too-long` (more Shakes than one transaction carries, or more than 128 KiB, `MAX_LINK_BYTES`; both are the reader's limits and options), `unmatched-data`. Fail-closed is tested in `packages/sdk/tests/chain.test.ts` and `packages/sdk/tests/errors.test.ts`.

## Measured sizes

From `packages/sdk/tests/sizes.test.ts`: canonical Core, Hand 1, a 68-byte title, 157-byte details, `inbox.n1` included, each Shake paid (a payee and a 1% share), site `https://ahand.app`. "QR digits" is the bare address with everything inside.

| mode | Shakes | link, bytes | address, chars | of it `d`, chars | QR digits | QR text, chars |
|---|---|---|---|---|---|---|
| public | 0 | 37 | 549 | 471 | 939 | 960 |
| public | 1 | 107 | 642 | 471 | 1107 | 1128 |
| public | 3 | 279 | 871 | 471 | 1521 | 1542 |
| public | 6 | 537 | 1215 | 471 | 2143 | 2164 |
| public | 10 | 881 | 1674 | 471 | 2971 | 2992 |
| unlisted | 0 | 319 | 657 | 203 | 1131 | 1152 |
| unlisted | 1 | 389 | 750 | 203 | 1300 | 1321 |
| unlisted | 3 | 561 | 979 | 203 | 1714 | 1735 |
| unlisted | 6 | 819 | 1323 | 203 | 2335 | 2356 |
| unlisted | 10 | 1163 | 1782 | 203 | 3164 | 3185 |
| hidden | 0 | 471 | 649 | 0 | 1134 | 1155 |
| hidden | 1 | 541 | 743 | 0 | 1302 | 1323 |
| hidden | 3 | 713 | 972 | 0 | 1717 | 1738 |
| hidden | 6 | 971 | 1316 | 0 | 2338 | 2359 |
| hidden | 10 | 1315 | 1775 | 0 | 3166 | 3187 |

The test asserts the link bytes at 0 Shakes (37, 319, 471) and the hidden QR digits (1 134); address lengths depend on the site and the Hand number and are printed, not asserted.

How far a link can go: `shakesLeft` counts the passes that still fit one thank at the worst gas: 66 at `payoutGasK` 200, 55 at 250 (`packages/sdk/tests/gas.test.ts`); reading stops past 369 Shakes (`LONGEST_ROUTE` in `packages/sdk/src/gas.ts`) and past 128 KiB (`MAX_LINK_BYTES` in `packages/sdk/src/link.ts`).

## Short links

A short link points at a whole address kept on relays (`packages/sdk/src/short.ts` for the format, `packages/deliver/src/short.ts` for the relays, `apps/web/src/short.ts` in the app). The long address is always shown beside it: it works without relays.

| Mode | Short link | On `https://ahand.in` | QR |
|---|---|---|---|
| public | `<site>/<open key>`, nothing after `#` | 29 characters | the link itself |
| unlisted (and any numbered address) | `<site>/<card key>#<0x22 ‖ K>` | 57 | `<site>/h/#` and K as 41 digits |
| hidden | `<site>/h/#<0x22 ‖ K>` | 43 | the same, 41 digits |

A query parameter that a site adds before `#` (`?fbclid=…`) is someone else's: a reader skips it, in a short link as in a long one.

**What is stored.** A record's text is 16 random bytes of salt (22 characters) and then the address without its site. K, after `#`, is the first 16 bytes of a labelled SHA-256 of that salt and that address. So the key itself says what it points at: a reader takes only the record whose text hashes to it, and nobody, not even someone who holds the link, can put another record in its place. The card key (12 bytes, 16 characters) is the same hash of what stood before `#`, under a salt derived from the record's; it finds a second record that holds only that, for a site and a preview robot. A public Hand's open key (9 bytes, 12 characters) is the same hash of the whole address: a public Hand hides nothing, and its first live link is meant to be open, so the key only finds the record and checks it. A preview server reads the route in an open record too, checked against the Hand's root key, and says how many passes it holds; a card key's record holds no link to read.

**On a relay.** A record is a gift wrap (kind 1059) with one `p` tag: the public half of a secret derived from the key alone. It is sealed with a NIP-44 conversation key derived from the key too, and signed by a key used once and thrown away. A relay, and anyone who lists it, sees a wrap like anyone's private message: no class of aHand records, nothing that names the Hand, no key that could ask the relay to delete it. Each record is padded to a size bucket.

**Others' events under the same tag.** Anyone who reads a relay sees the `p` tag and may send other events to it. They never open as the link's record: the reader decrypts each with the conversation key, a hash and no curve multiplication, checks it against the key, and checks a signature only for the one it takes. It reads 500 events a page, page after page (`fetchBlob`). Measured on a laptop against the stand's relay, with every event sealed by someone who holds the link: 1 000 others' events before the record cost 0.19 s, 9 000 cost 0.59 s. A relay that keeps only the first event under one tag ([infra/short-relay](../infra/short-relay/README.md), the configuration's `firstRelays`) gets a link's records before any other relay shows them, so there nobody's events can come before them: read with it, the same link opened in 0.02 s.

**How long a key holds.** Records can be listed, so a guess at a key is checked offline against the tags, with no relay asked. K's 128 bits are out of reach; a card key's 96 bits cost about $300 million for any one of a million links at a rented GPU's speed (SHA-256, about 22 billion a second for $0.30 an hour), and forging a record for a given card key's path costs about $3·10¹⁴. An open key's 72 bits hold only against forging (about $18 million for one): what it finds is public by its mode.
