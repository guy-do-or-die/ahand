# aHand's own relay

**It runs at `wss://relay.ahand.in` since 2026-12-21, and the app does not use it yet**: it is not in the list of relays ("Putting it in the list" below).

One more relay beside the five public ones delivery uses ([docs/delivery.md](../../docs/delivery.md#recommended-relays)): a copy of every gift wrap, short-link blob and watch on a machine the project pays for and watches. The public relays keep what they like for as long as they like; this one keeps what aHand writes, and nothing else.

It is [nostr-rs-relay](https://github.com/scsibug/nostr-rs-relay) 0.10.0 (Rust, MIT, SQLite) as its project publishes it (`scsibug/nostr-rs-relay`), with this folder's `config.toml`, on the server that runs the Bitsocial node (`infra/bitsocial-node`), behind the same Caddy. `infra/relay` stays what it is: the in-memory relay for local stands and tests.

## Why these choices

| Choice | Why |
|---|---|
| nostr-rs-relay, not strfry | four of the five recommended relays run strfry; another program means one strfry fault or policy cannot take out every copy. Its config takes a list of allowed kinds, sizes and `limit_scrapers` as plain keys; strfry needs a write-policy plugin for the same |
| kinds 1059, 30078 and 5 only | the kinds `infra/relay` keeps, and all aHand writes: gift wraps and short-link blobs (1059), a watch for the notify server (30078, `packages/deliver/src/notify.ts`) and a request to delete one (5); anything more is someone else's traffic on aHand's bill |
| no NIP-42 | a read that had to sign would prove to the relay that the reader holds the key |
| `limit_scrapers` | every read aHand makes names ids, a recipient (`#p`), an author with `#p`, or an author with a kind (the notify server's read of a watch); a filter of a kind alone, which lists everyone's wraps or watches, brings nothing |
| beside the Bitsocial node, not a machine of its own | it takes about 15 MB of memory and next to no traffic, and the server is paid for already. The price: one fault takes both. For the relay that is one copy fewer of several |
| 10 GB of disk and no more | anyone may write to it, and it has no limit of its own on what it keeps. Its data is a disk of its own in one file, so a flood stops the relay's writes and never the node beside it |

What it does not change: a relay of its own is one more copy, not a promise anyone else can check. Delivery still counts "delivered" at two relays of any operator, and readers ask every relay.

## Cost

Nothing beyond the server the Bitsocial node runs on (`infra/bitsocial-node/README.md`).

## Deploying

What needs the project owner's own account or domain is marked **owner**.

1. The Bitsocial node first: its Caddy is the server's one door on 443.
2. **owner**: in the DNS of `ahand.in`, an A record `relay` pointing at the server.
3. From the repository's root, the first time and for every new version:

   ```
   infra/own-relay/deploy.sh <user>@<server>
   ```

4. Probe it (publishes a few gift wraps and one blob, then checks that a note of a kind aHand does not write is refused and that a filter that names nobody brings nothing):

   ```
   bun packages/deliver/scripts/probe.ts wss://relay.ahand.in --own
   ```

5. Measure it as the others were: the probe's publish and read times go into its entry in `RECOMMENDED_RELAYS`, and its retention is read again after a day and after a week (`DELIVER_LIVE_PUBLISH=1` and `DELIVER_LIVE_RELAYS=1`, `packages/deliver/tests/live.test.ts`, once it is in the list).

## Putting it in the list

Only once the probe passes on `wss://relay.ahand.in`. Four files change together, as for any relay (`docs/delivery.md`: the relay list and the CSP change together):

1. `packages/deliver/src/relays.ts`: append to `RECOMMENDED_RELAYS`

   ```ts
   {
     url: "wss://relay.ahand.in",
     operator: "aHand",
     hosting: "AWS",
     software: "nostr-rs-relay 0.10.0",
     storage: "disk",
     maxMessageBytes: 131_072,
     publishMs: /* the probe's publish time */,
     readMs: /* the probe's read time */,
     notes: "the project's own relay (infra/own-relay): kinds 1059, 30078 and 5 only, no authentication, a filter must name ids, or two of authors, kinds and tags",
   },
   ```

2. `apps/web/src/config/base-sepolia.json` and `apps/web/src/config/base.json`: append `"wss://relay.ahand.in"` to `relays` (a test holds each configuration to the recommended list, in order).
3. `bun apps/web/deploy.ts write`: the CSP's `connect-src` in `apps/web/vercel.json` gains the relay.

Then `bun run test:deliver`, `bun run --cwd apps/web test`, and the docs' table of recommended relays in `docs/delivery.md` gets its row.

## Watching it

On the server, in `/srv/ahand-relay`: `sudo docker compose logs -f relay`, and `df -h /srv/ahand-relay/data` for how full its disk is. The database grows by about 5 kB per message; at ten thousand messages a month that is about 50 MB.
