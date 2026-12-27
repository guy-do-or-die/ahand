# Delivery

How a giver's answer reaches the raiser, and how the short thread after it travels. The package is `@ahand/deliver` (`packages/deliver`); the relay for local tests is `infra/relay`.

What travels here is a **give link** (the giver's signed Give, which carries no secret by format: see [links](links.md)) and short notes. Money never does: a give link pays out only when someone takes it to Core, and Core checks every signature. Delivery is a convenience on top: a give link can also be copied and sent by any other means.

## The carrier: Nostr NIP-17 on public relays

Messages are Nostr direct messages in the NIP-17 form, published to a configured list of public relays and read back from all of them. No relay is built into the package: the app's configuration names them, and [the recommended list](#recommended-relays) is where that configuration starts.

```
envelope (JSON)                     {v, kind: "give" | "note", hand, giveLink?, text?, signedReply?, replyTo}
 └ kind 14  rumor     unsigned      content = the envelope; tag p = recipient; created_at = the message's time
    └ kind 13  seal   signed by the sender's chat key; content = the rumor, NIP-44 v2 encrypted to the recipient
       └ kind 1059  gift wrap       signed by a throwaway key made for this wrap; content = the seal, NIP-44 v2
                                    encrypted to the recipient; tag p = recipient; created_at moved up to two days back
```

`wrapEnvelope` and `unwrapEnvelope` (`packages/deliver/src/wrap.ts`) are the layers alone. Opening a wrap checks, in order: its kind and size; its own id and signature (`verifiedWrap`); decryption of the wrap (a third key fails here); the seal's kind and signature; decryption of the seal; that the seal's author wrote the rumor; the rumor's kind, id and recipient tag; the envelope's shape (`checkEnvelope`, which drops unknown fields); and that `replyTo` is the sender's own key. Tests: `packages/deliver/tests/wrap.test.ts`.

## Keys

| Key | Whose | Where it comes from | Who learns its public half |
|---|---|---|---|
| inbox key | the raiser, one per Hand | `inboxSecretOf` in the SDK, from the raiser's signature over typed data naming the chain and Core ([links](links.md)) | whoever holds the description: the `inbox.n1` attachment, in `d` for a public Hand, inside the link for an unlisted or hidden one |
| chat key | the giver, one per Give | `newChatKey()`, random; the outbox keeps it so the thread survives a reload | the raiser, as the envelope's `replyTo` |
| throwaway key | nobody | made for each gift wrap and forgotten | every relay the wrap reaches |

Neither the inbox key nor a chat key can sign a Shake or a Give. The raiser answers to `replyTo`, signing with the inbox key; the giver reads answers with the chat key.

**The signed reply.** A note from the raiser may carry `signedReply: {sig, reward}`: the Hand's reply key's signature that the raiser replied to the helper who signed the Give, with the reward it names in the token's smallest unit as decimal digits ([sdk](sdk.md#the-signed-reply)). It is optional and came after the first readers: `checkEnvelope` keeps a well-formed one on a note, drops a malformed one or one on a give without refusing the message, and a reader built before it drops it with every other field it does not know, reading the note as it always did. Tests: `packages/deliver/tests/signed-reply.test.ts`, which keeps the reader as it stood before as a fixture.

## What a relay sees

| A relay sees | A relay does not see |
|---|---|
| the recipient's key in the `p` tag: the Hand's inbox key for a give, the giver's chat key for an answer | the envelope: the give link, the text, which Hand, the sender's chat key |
| the wrap's time, moved up to two days back, and the time it arrived | the message's real time (inside the rumor) |
| the wrap's size (no padding) | whether two wraps carry the same message |
| the IP address and connection times of whoever publishes and whoever reads | |
| a reader's filter, which names its key in `#p`: one connection per relay and role names all the keys a page reads for in that role together (every Hand's inbox key on one, every Give's chat key on another); where a relay asks for NIP-42 authentication, the reader signs it with each of those keys on that connection | that the raiser of these Hands answered those: the two roles never share a connection, though the address and the timing let a relay guess it |

So a relay can count the wraps sent to one Hand's inbox key, see when they were read and from which address, and link the reader's address to that key. It also sees which keys one reader reads for in one role: a page asks for all its Hands over one connection, so the relay learns that one person raised these Hands, and for all the Gives it answered over another, so that one person answered these. That it could already work out from the address and the timing of separate connections, and the chain says the first of it too where the Hands share a raiser; one connection only says it outright. The two roles are kept on separate connections so that no request says that the raiser of these Hands answered those: the address and the timing still let a relay guess it. Where it asks for NIP-42 authentication it also gets a signed proof that the reader holds each of those keys, which it could keep and show to others; none of the [recommended relays](#recommended-relays) asks for it. It cannot read the wraps. Who can tie the inbox key to a Hand depends on the mode ([links](links.md)): for a **public** Hand anyone who sees its address, since the key stands in `d`; for an **unlisted** or **hidden** Hand only whoever holds the link, since the key travels inside it. The chain never sees any of this.

### What a person's devices keep on the relays

A person's own devices give each other what only they need, sealed (`packages/deliver/src/copy.ts`, `apps/web/src/store/copies.ts`): the words of a raised Hand with its place in its device's book, and a person's own lines in a conversation. Each is a kind 1059 event with a random key's look, but signed by the very key it is addressed to, so a relay can tell it for such a copy.

- **Keys.** A Hand's copy stands under keys made from the account's secret and the root key Core keeps for that Hand (`handCopyKeys`). Another device reads the account's Hands from Core by number, makes the keys and asks. The secret comes from two confirmations of the account (`copySecretsOf`), and no relay sees anything made from it but keys that stand for one Hand each. A conversation's lines stand under keys made from the key the conversation is written with (`linesKeysOf`).
- **Shown as it comes.** Every relay is asked at once, and a copy is written down as the first of them brings it (`readCopies` `onCopy`): a relay that says nothing holds the end of the read, not what the others gave.
- **The switch.** A person's devices do this by themselves, unless the person turned Sync off in the person sheet of a device (`setSync` in `apps/web/src/store/copies.ts`, the `syncOff` pref). It is on from the start: whoever needs it learns so when the device is gone, and what never left it cannot be brought back. Off, that device gives nothing and asks for nothing, and lets go of the copy secrets. What it gave before stays on the relays, sealed, until it expires. An account with a wallet of its own gives nothing before its second confirmation.
- **The helper's side.** What an account answered and passed on has a secret of its own, which the raiser's side does not use, and is read and written only on the helper's screens. Its copies stand under keys taken in turn: the first, the second and so on. Another device asks for the keys in use and 20 more (`GAP` in `apps/web/src/store/helped.ts`). Neither a key nor its place in the request says which Hand was answered.
- **Without an account** a person carries a link from one device to the other once: `/my/given#d.` and 16 random bytes, which stand where the account's secret does. The device that opens it is asked first, and only reads. The link carries what was answered from that browser while no account was in, and nothing an account wrote there; it can be stopped, and what it already brought stays.
- **What it adds to the table above.** A relay sees that a copy was made, when, how large it is, and which addresses ask for it: the addresses of one person's devices. A request names the copies of all the account's Hands at once, as the request for their inboxes does. On the helper's side it names the same keys on every visit and from every device, even for a person who never answered, so a relay can tell those visits for one person's. The copy follows the message to the Hand's inbox within a second, so a relay can guess which inbox the answer went to, as it can from the chat key the page listens on. A Hand passed on is copied whenever an account was in, with the account kept beside the record on the device and in the sealed copy only: a pass made anonymously stays so for everyone else.
- **Nothing is replaced.** A copy only adds records, so two devices that write at once lose nothing of each other's. A copy asks to be kept for a year and is made anew 60 days before that ends. Each device keeps the signed events and once a day gives a relay those it lost.
- **Nothing is believed.** A Hand that came is shown only if Core keeps it for this account, with the root key and the words' hash the record stands for.

## Sending: the outbox and the "delivered" rule

`openOutbox(transport, store)` (`packages/deliver/src/outbox.ts`) writes every envelope down before sending it, in a small key-value store (IndexedDB in the app), and keeps it until the caller forgets it.

- The gift wrap is made once, on the first attempt, kept in the entry, and **republished unchanged** on every retry, so every relay holds the same event and a reader sees one message.
- Each relay's answer is kept with its reason (`publish` returns `{url, ok, reason}`: the relay's own message, or `timeout:`, `unreachable:`, `closed:`). An `OK` with `duplicate:` counts as acknowledged. A refusal that would repeat (`invalid:`, `blocked:`, `pow:`, `restricted:`, or `auth-required:` after authentication failed) stops retries to that relay for that entry; rate limits, errors, timeouts and lost connections are retried.
- **Retries** wait 10 s after the first attempt, then twice as long each time, up to 10 minutes, while the outbox is open.
- **Delivered** means acknowledged by `DELIVERED_ACKS` = **2** relays, or by every relay when fewer are configured. A reader asks every relay, so one copy is enough to read; the second copy, on another operator's relay, keeps the message if one operator loses what it kept (no public relay announces how long it keeps events, and a well-known one keeps them only in memory). With relays of three or more operators, one that is down does not hold "delivered" back. After that the outbox keeps publishing to the relays that have not acknowledged, for a day from the moment it counted as delivered (`deliveredAt`), so a message that waited offline still reaches them.
- When no relay is left to try and the entry is not delivered, it says so in `error` and stays: `refused by every relay: …`, or, when some relay did acknowledge, `acknowledged by 1 of 3, 2 needed; the others refused for good: …`. Only the refusals are listed.
- **One sender's messages keep their order.** Each entry's time (`at`, seconds: the time the message itself carries) is later than that of the same sender's entry before it, and each keeps the moment it was written in milliseconds (`ms`). So two messages written in one second are two messages with two ids (the same words twice are not taken for one retried message), and the other side reads them in the order they were sent.
- **A key the outbox does not keep.** `send(to, envelope, key, { keepKey: false })` signs the wrap at once and writes down the wrap without the key. The raiser's replies are signed by the Hand's inbox key, which the device does not store; their entries hold the wrap, and a retry needs no key.
- **An answer's salt stays with its sender.** `send(to, giveEnvelope, key, { answerSalt })` keeps the 32 bytes the words were hashed under in the entry (`answerSalt`) and never puts them in the wrap: the recipient opens the words and no salt ([sdk](sdk.md#the-answer-under-the-gives-datahash)). Refused on any envelope but a give.
- `flush()` tries every entry now. An entry whose attempt is still running (a publish waiting out its time limit while offline, say) gets one more attempt right after it, so a flush when the network comes back is a fresh try, not that older attempt's result.

Tests: `packages/deliver/tests/outbox.test.ts` (the same wrap byte for byte with pauses of 100, 200, 400 ms in a scaled-down run; 2 of 3 relays delivered and the third tried until it acknowledges; 1 of 2 not delivered; a final refusal not retried; one acknowledgement and two final refusals named as such; a flush during an attempt makes a fresh try; the remaining relays tried for a day after delivery, not after the message's time; the defaults; a round that listed an entry before it was delivered cannot show it undelivered again; a failing store reported to `onError`).

## Reading

`listen(secret, onEnvelope, since, { hand, onRelay })` subscribes on every relay for gift wraps to the key.

- **One connection per relay, for every key.** A transport reads each relay over one WebSocket, however many keys it listens on (`relayLine` in `packages/deliver/src/transport.ts`). A browser opens connections to one host one at a time, so a connection per key made a page with many Hands wait many seconds for its last ones (measured below). Keys that start listening together go in one subscription, whose filter names them all in `#p` (at most `MAX_KEYS_PER_SUBSCRIPTION`, 100: the stand relay's limit; strfry takes up to 2 047, ditto 20 000); a key that comes later gets a subscription of its own on the open connection. When that would make more than `MAX_SUBSCRIPTIONS` (8; ditto announces 20, the stand relay keeps 20), every subscription is closed and all the keys asked again in as few as fit. A filter for keys with different `since` asks from the earliest, and each listener still drops what falls before its own. Each message goes only to the listeners whose key its `p` tag names. A listener that stops closes its subscription once no other key is left in it; until then its key stays in the filter, and what comes for it is dropped. The last listener to stop closes the connection. The app keeps one transport per role: the raiser's reads every Hand's inbox in a tab (`apps/web/src/screens/my/inbox.ts`), the giver's every Give's chat key (`apps/web/src/screens/give/deliver.ts`). So a tab holds at most two connections to each relay for reading, and no filter names both roles ([what a relay sees](#what-a-relay-sees)); each publish opens its own. Tests: `tests/shared-connection.test.ts`; in the app, "the tab's Hands share one connection to the relay and the Gives' chat keys another" in `apps/web/src/screens/my/inbox.test.ts`.

- **A copy counts only once it verifies and opens.** A relay can send anything under a real event id; a copy whose id is not the hash of its fields, or whose signature fails, is ignored without marking the id, so the genuine copy from another relay still gets through. Test: "forged copies … arrive first from one relay; the genuine copy from another is still heard, once" in `tests/relay-answers.test.ts`.
- **Clock margin.** `since` is lowered by `CLOCK_MARGIN` (15 minutes), so an answer from a phone whose clock is a few minutes slow is not skipped; the relay filter reaches a further two days back for the wraps' moved times. Each message is passed on once (by the rumor's id).
- **The Hand.** With `hand`, only envelopes about that Hand are passed on (`sameHand`: the same chain, Core in any letter case, the same Hand number). The sender writes that field, so a reader waiting on one Hand checks it.
- **An answer cut short.** A filter asks for at most `PAGE_LIMIT` (100) stored events: below every `max_limit` the relays announce (200 at relay.coinos.io) and ditto's `default_limit`, which a filter with no `limit` gets. Relays send the newest first, so an answer that long may be cut, and anyone who knows an inbox key can fill one with wraps: junk to one key would push out the others of the same filter. The keys of a full answer are read again one filter per key (at most `MAX_FILTERS_PER_REQUEST`, 10, to a request: the stand relay's limit), from the oldest `created_at` the answer reached, in pages that move `until` back while a page is full, one page request at a time beside the open subscriptions, each closed once answered. A wrap that names several keys of one page counts for each key whose own filter it matches, and a key's `until` moves back only to the oldest of its `PAGE_LIMIT` newest there: an older one may have come for another key's filter. An answer during which the relay sent a NOTICE counts as full, since a relay may cut an answer short by its size and say so only there (the stand relay's `truncated:`). A key is reported read only when its last page carried fewer than `PAGE_LIMIT` wraps that name it, whatever filter they came for, so a relay that ignores `until` and sends the same newest wraps again does not look as if it sent nothing for the key; past `MAX_PAGES` (20) pages, or when a full page's wraps of the key's own filter reach no further back than the second it started from, it is failed as `cut:`. Tests: `tests/pages.test.ts`.
- **Each relay's read** is reported through `onRelay`, for each key on its own: `read` after the relay sent all it keeps for the subscription that names the key (EOSE) and nothing of it was cut, `failed` with a reason when it cannot be reached, closes a subscription (`CLOSED`, with the relay's reason), does not finish within the time limit, drops the connection first, or keeps more for the key than its pages carry (`cut:`). A failure of the connection is reported for every key on it, and the reconnection reads them all again. The time limit (`timeoutMs`, 3 s) runs from the moment the socket is made for the keys it opens with, and from the request for a key that comes later, so a relay whose connection hangs is failed too. A relay that does not connect in time, or that closed the subscription and waits on an authentication that never completes, is closed and tried again; one that is connected and serving but slow is only reported, and a late EOSE reports it read.
- **Reconnection.** A failed or dropped connection is retried with growing pauses (0.5 s doubling to 30 s). The pause starts afresh only when a connection read in full and then stayed open for `stableMs` (30 s), so neither a relay that accepts connections and refuses subscriptions, nor one that answers and hangs up at once, is hammered. Each reconnection asks again from the listener's `since`: a wrap can reach a relay long after its own time (an outbox that was offline republishes it days later), so the filter is not narrowed to the last read.
- **A connection that says nothing more.** A network that changes under an open page (a phone leaving Wi-Fi, a laptop waking) leaves the socket open and carrying nothing, and no close event comes. A connection that has been silent for `pingMs` (25 s) is asked for a sign of life: one more subscription, `{ids: [64 zeros], limit: 0}`, which matches no event, names no key, and which the relay answers with one short frame; anything the relay says counts. If it stays silent for `timeoutMs`, the connection is closed and made again, which reads everything the relay kept meanwhile. `check()` asks every connection at once and makes a listener that is waiting out a pause connect now: the app calls it when the page becomes visible again, comes back from the back/forward cache, or the browser says it is online. Tests: "a connection that says nothing more" in `tests/relay-answers.test.ts`; in a browser, `tests/e2e/smoke/chat.spec.ts`.
- **Seen arriving, or kept from before.** Each message comes with `meta.live`: true when the relay pushed it over a connection that had already sent everything it kept (after EOSE), false for one a relay kept from before the connection asked. A reader can trust its own clock for the first kind; the second says nothing about when it was written except what its writer's clock claims.
- **NIP-42.** When a relay refuses a subscription with `auth-required:`, the reader authenticates once for each key that subscription reads for, on the same connection, signing with that key (which its filter already names), and asks again once the relay took them all; NIP-42 lets one connection authenticate as several keys. So a relay that asks gets signed proof that one connection holds every key in the filter ([what a relay sees](#what-a-relay-sees)); a connection per key would have kept those proofs apart, at the cost this section measures, and none of the recommended relays asks. A subscription refused again after all its keys authenticated fails the connection; a publisher authenticates with a fresh throwaway key and sends the same event again. The challenge may come before or after the refusal. A challenge longer than 256 characters or with other than printable ASCII is never signed. A relay that refuses the authentication is reported as failed (for a publish, a final refusal); one that wants it and sends no challenge, or does not answer it, runs into the time limit (`timeout:`, tried again). Tests: the "AUTH" and challenge cases in `tests/relay-answers.test.ts`; several keys on one connection in `tests/shared-connection.test.ts`.

**How long a page with many keys waits.** Measured on 2026-12-16 in headless Chromium 159 with `bun packages/deliver/scripts/fanout.ts 45`: one transport over the recommended relays, 45 fresh keys listened on at once (40 Hands and a few Gives' chat keys), the time from the first `listen` until each relay had read each key. Fresh keys have nothing stored, so this is the connections and the relays' answers, not data. nostr.data.haus answered every WebSocket request with HTTP 404 that day and is left out.

| | Sockets per relay | Every key read: nos.lol / relay.nos.social / relay.ditto.pub / relay.coinos.io |
|---|---|---|
| A connection per key, time limit 3 s (as the app ran) | 25 to 32 opened | not within 90 s: 32, 25, 31 and 26 of the 45 keys read; the rest kept running into the limit while waiting their turn to connect, and were closed and tried again |
| A connection per key, time limit 60 s | 45 | 75.0 / 24.6 / 18.4 / 18.4 s |
| One connection per relay | 1 | 0.5 / 0.9 / 1.2 / 1.2 s |

With 200 keys (two subscriptions per connection) every key was read within 0.5 / 0.8 / 1.1 / 1.1 s.

## Recommended relays

`RECOMMENDED_RELAYS` and `UNSUITABLE_RELAYS` in `packages/deliver/src/relays.ts`. Measured from one machine on 2026-11-22 with what delivery sends: one NIP-17 gift wrap (kind 1059, 4 605 bytes, back-dated up to two days as NIP-59 does, random payload, to a fresh recipient key) published anonymously to each of 34 relays, then read back on a new connection by `ids` and by `{kinds: [1059], "#p": [recipient]}` (the listener's own filter), opened with the recipient key and its payload compared. Operators are told apart by the operator key in each relay's NIP-11 document (and its address where they matched); hosting by the network of its address.

| Relay | Operator | Hosting | Software | NIP-11 message limit | Publish / read, ms | Keeps gift wraps |
|---|---|---|---|---|---|---|
| `wss://nos.lol` | nos.lol | Hetzner | strfry 1.1.3 | 131 072 bytes | 191 / 92 | 77 days |
| `wss://relay.nos.social` | Nos | DigitalOcean | strfry 1.0.3 | 262 144 bytes | 191 / 191 | 300 days or more |
| `wss://relay.ditto.pub` | Soapbox | Cloudflare | ditto-relay 2.5.1 | 4 000 000 bytes | 387 / 206 | 300 days or more |
| `wss://relay.coinos.io` | Coinos | Cloudflare | strfry 1.1.0-beta5 | 2 097 152 bytes | 378 / 294 | 250 days or more |
| `wss://nostr.data.haus` | data.haus | Hetzner | strfry 1.1.3 | 131 072 bytes | 285 / 292 | 300 days or more |
| `wss://relay.ahand.in` | aHand | AWS | nostr-rs-relay 0.10.0 | 131 072 bytes | 483 / 384 (2026-12-21) | 365 days from when it came, set by aHand ([own-relay](../infra/own-relay/README.md#how-long-it-keeps)); an event that names its expiration goes then |

Each accepted the gift wrap from anyone, asked for no authentication, and gave it back intact by id and by `#p`, again 5 minutes later and again 21 days later. The five public ones: five operators on three hosting networks, all keeping events on disk; one runs a different relay program, so one strfry fault cannot take out all five. Losing any two still leaves three operators, and losing a whole hosting network leaves at least three relays. A relay may refuse an event well below its message limit (nos.lol refused an 87 769-byte test event); a 2 000-byte give link wraps to about 5 kB.

**aHand's own relay is one more copy, not a place to trust.** `wss://relay.ahand.in` ([infra/own-relay](../infra/own-relay/README.md)) sits on a machine the project pays for and watches. Delivery does not depend on it: "delivered" is any two relays, and a reader asks them all. With it aHand itself can see what [a relay sees](#what-a-relay-sees), which before only strangers could: which inbox key a wrap is for, when it is fetched and from which address. It keeps no log of addresses, and that, like any relay's word, nobody can check from outside. Whoever does not want it takes it out of the configuration's `relays`.

**How long they keep.** No relay announces a limit, and a short link's blob is meant to live 180 days, so it was measured on 2026-12-13: the ids of gift wraps of one age, taken from two relays that keep long, asked of every other relay. Where a relay's share falls to nothing at one age, it has lost what was older. The last column is what they did, not what they promise. Asking a relay for its one oldest wrap misleads: a few survive where nearly all are gone. `wss://relay.primal.net`, first in the list until then, had lost everything older than 14.5 days, so it left the list. nos.lol had lost what was older than 77 days; it stays, as a Hand lasts 30 days unless its raiser chooses longer, and the other four keep longer.

**Changing the list keeps what is stored readable.** A short link is given out only when two relays served its blob back, and an answer counts as delivered at two relays, so at least one copy is on a relay that a list changed in one place still names. Change one relay at a time, and the next one only after the copies on the first have run out.

**A lost short link is given back.** `tendBlobs(relays, events)` asks each relay for a link's signed events by id, gives back only those it no longer serves, and reads them again on a new connection before it counts the relay. Measured on 2026-12-13 with test events 17 and 18 days old: all five relays asked took them again and served them back. How long a relay keeps what it was given back is not measured. The app does this as [app](app.md#what-the-device-stores) says.

**A short link is read past others' events.** A short link's records are found by their `p` tag alone, which anyone who lists a relay sees, so others may send events to it; the reader passes them over at the cost of a hash and reads page after page until it finds the one that hashes to the link's key ([links](links.md#short-links)). The short-link relay ([infra/short-relay](../infra/short-relay/README.md)) keeps only the first event under a tag and is given a link's records first, so a copy there is never behind others'; delivery never writes to it, as an inbox takes many wraps to one key. It is listed apart, in the configuration's `firstRelays`, not deployed yet.

Spares: `wss://relay.nostr.wirednet.jp` (one person, in Japan; keeps 300 days or more, about a second to connect), then `wss://relay.angor.io` (had lost what was older than 103 days). `wss://nostr.azzamo.net` passed on 2026-11-22 and did not answer on 2026-12-13. `wss://nostr.mom` passed too, but it has the same operator key and address as nos.lol, so it adds no second operator.

Not suitable:

| Relay | Why |
|---|---|
| `wss://relay.primal.net` | lost every gift wrap older than 14.5 days, while other kinds of the same age stayed |
| `wss://relay.damus.io` | HTTP 503 on every WebSocket upgrade from a non-browser client; from a browser it accepted the gift wrap, but reading it back by id or by `#p` needs NIP-42 authentication, which it refuses even when signed by the recipient key ("relay needs serviceUrl to be configured before AUTH can work"): it serves gift wraps to nobody |
| `wss://relay.nostr.net` | the same: accepts gift wraps, reading them needs authentication it refuses |
| `wss://relay.snort.social` | keeps events in memory: the gift wrap read back at once was gone 5 minutes later |
| `wss://relay.fountain.fm` | accepts gift wraps; a read of kind 1059 is answered "kinds not supported" |
| `wss://relay.noswhere.com` | accepts gift wraps and never serves them back |
| `wss://auth.nostr1.com` | takes and serves gift wraps only after NIP-42 authentication; this package would authenticate, but every read would prove possession of the inbox key to the relay |

Others refused the gift wrap outright (web-of-trust, paid or members-only relays, relays for other kinds only) or could not be reached.

An app's Content-Security-Policy must allow the same relays in `connect-src`, so the relay list and the CSP change together.

Not measured yet: daily limits per IP address. Two opt-in checks repeat the measurement from `packages/deliver`: `DELIVER_LIVE_RELAYS=1 bun test tests/live.test.ts` reads kind 1059 for a fresh key from every recommended relay and publishes nothing; `DELIVER_LIVE_PUBLISH=1 bun test tests/live.test.ts` publishes one gift wrap per relay, back-dated 47 hours, to a fresh key and reads it back by `#p`. `bun run check` contacts no host beyond 127.0.0.1.

## The local test relay

`infra/relay/relay.ts` is an in-memory NIP-01 relay for local stands and tests, never for real users.

```
PORT=18547 bun infra/relay/relay.ts        # listens on 127.0.0.1
```

- It keeps, once the id and signature verify, gift wraps (kind 1059), an app's own data (kind 30078, a [watch](notify.md); a newer one with the same author and `d` takes the older one's place) and requests to delete (kind 5, which take their author's events away by id). Other kinds get `OK false` with `blocked:`.
- Every filter must name the keys it reads for (`#p`), whose events it reads (`authors`) or the events it wants (`ids`); a filter that would list everything gets `CLOSED` with `restricted:`.
- Limits: 64 KiB per event, 64 MiB and 10 000 events in all (the oldest go first), 20 subscriptions per connection, 10 filters per `REQ`, 100 values per `ids`, `authors`, `kinds` or `#p`, 256 connections (more get HTTP 503). One answer carries at most 8 MiB of stored events, newest first; when that cuts it short, a `NOTICE` starting `truncated:` says how many were sent and the `until` to ask again with, before `EOSE`.
- It listens on loopback only; `HOST` set to any other address is refused unless `RELAY_ALLOW_REMOTE=1`.
- A browser page may connect only from a loopback origin (`localhost`, `*.localhost`, `127.0.0.1`, `[::1]`) or one listed exactly in `RELAY_ALLOWED_ORIGINS` (comma-separated, for a phone on the LAN, say); any other gets HTTP 403, so a web site open in the same browser cannot fill or read the stand's relay. A client that sends no `Origin` (not a browser) is let in.
- It logs counts, never content, ids or keys.
- Tests: `infra/relay/tests/relay.test.ts`; ports 15100–15119 (`RELAY_TEST_PORTS`). The delivery package's tests start it as its own process on ports 15120–15149 (`DELIVER_TEST_PORTS`), next to scripted relays for the cases it never produces (forged copies, `CLOSED`, NIP-42, refusals).

## Telling the recipient

A relay does not tell anyone that a wrap arrived: a page that is not open hears nothing. The site's notify server ([notifications](notify.md)) can: a sender's page says which wrap it sent, and the server reads that very wrap by its id (`fetchWrap`, `src/short.ts`: every relay at once, the first copy whose id and signature verify and whose `p` tag names the recipient) before it tells anyone. Who wants to be told is on the same relays: a watch, an event the recipient's own key signed and only the server can open (`signWatch`, `readWatch`, `openWatch`, `src/notify.ts`).

Licences: `@ahand/deliver` is MIT; `infra/relay` is AGPL-3.0-only (`infra/relay/LICENSE`).
