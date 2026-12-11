# aHand's own relay

**Nothing here is deployed.** This folder is the configuration and the steps; no relay runs from it yet, and `wss://relay.ahand.in` does not answer. The Fly.io account, the payment card on it and the DNS record for `relay.ahand.in` are the project owner's steps (marked **owner** below); the rest is one command each once those are done.

One more relay beside the five public ones delivery uses ([docs/delivery.md](../../docs/delivery.md#recommended-relays)): a copy of every gift wrap, short-link blob and watch on a machine the project pays for and watches. The public relays keep what they like for as long as they like; this one keeps what aHand writes, and nothing else.

It is [nostr-rs-relay](https://github.com/scsibug/nostr-rs-relay) 0.10.0 (Rust, MIT, SQLite) as its project publishes it (`scsibug/nostr-rs-relay`), with this folder's `config.toml`, on one Fly.io machine with one volume. `infra/relay` stays what it is: the in-memory relay for local stands and tests.

## Why these choices

| Choice | Why |
|---|---|
| nostr-rs-relay, not strfry | four of the five recommended relays run strfry; another program means one strfry fault or policy cannot take out every copy. Its config takes a list of allowed kinds, sizes and `limit_scrapers` as plain keys; strfry needs a write-policy plugin for the same |
| kinds 1059, 30078 and 5 only | the kinds `infra/relay` keeps, and all aHand writes: gift wraps and short-link blobs (1059), a watch for the notify server (30078, `packages/deliver/src/notify.ts`) and a request to delete one (5); anything more is someone else's traffic on aHand's bill |
| no NIP-42 | a read that had to sign would prove to the relay that the reader holds the key |
| `limit_scrapers` | every read aHand makes names ids, a recipient (`#p`), an author with `#p`, or an author with a kind (the notify server's read of a watch); a filter of a kind alone, which lists everyone's wraps or watches, is refused |
| Fly.io, 256 MB, one volume | the cheapest always-on machine measured on 2026-11-21 (about $2.35 a month with a 1 GB volume); TLS on `*.fly.dev` and on a custom domain is managed by Fly |

What it does not change: a relay of its own is one more copy, not a promise anyone else can check. Delivery still counts "delivered" at two relays of any operator, and readers ask every relay.

## Cost

| Item | Per month |
|---|---|
| shared-cpu-1x, 256 MB, always on | $2.19 |
| volume, 1 GB | $0.15 |
| shared IPv4 and IPv6, one certificate, egress (a few hundred MB) | $0 to $0.01 |
| **Total** | **about $2.35** |

Prices from Fly.io's pricing page, read on 2026-12-12. A machine with 512 MB costs $3.69, if the notify server's watcher later runs beside the relay. Alternatives measured on 2026-11-21: DigitalOcean's $4 droplet, OVHcloud's VPS-1 at $4.54.

## Deploying

None of these steps has been taken. What needs the project owner's own account or domain (the Fly.io account and its payment card, the DNS of `ahand.in`) is marked **owner**. Everything else is one command each, from this folder.

1. **owner** — sign up at fly.io, add a payment card, install `flyctl`, `fly auth login`.
2. Create the app and its volume (the app's name must be free on Fly; change `app` in `fly.toml` if it is not):

   ```
   fly apps create ahand-relay
   fly volumes create relay_data --region fra --size 1 --app ahand-relay
   ```

3. Deploy:

   ```
   fly deploy --app ahand-relay
   ```

   The relay then answers at `wss://ahand-relay.fly.dev/`.
4. Probe it (from the repository's root; publishes one gift wrap and one blob, then checks that a note of a kind aHand does not write and a filter of a kind alone are refused):

   ```
   bun packages/deliver/scripts/probe.ts wss://ahand-relay.fly.dev --own
   ```

5. The address people's browsers will meet: `relay.ahand.in`. **owner** — in the DNS of `ahand.in` (Vercel), add a CNAME `relay` → `ahand-relay.fly.dev`. Then:

   ```
   fly certs add relay.ahand.in --app ahand-relay
   fly certs check relay.ahand.in --app ahand-relay
   bun packages/deliver/scripts/probe.ts wss://relay.ahand.in --own
   ```

6. Measure it as the others were: the probe's publish and read times go into its entry in `RECOMMENDED_RELAYS`, and its retention is read again after a day and after a week (`DELIVER_LIVE_PUBLISH=1` and `DELIVER_LIVE_RELAYS=1`, `packages/deliver/tests/live.test.ts`, once it is in the list).

## Putting it in the list

Only once the probe passes on `wss://relay.ahand.in`. Four files change together, as for any relay (`docs/delivery.md`: the relay list and the CSP change together):

1. `packages/deliver/src/relays.ts`: append to `RECOMMENDED_RELAYS`

   ```ts
   {
     url: "wss://relay.ahand.in",
     operator: "aHand",
     hosting: "Fly.io",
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

`fly status --app ahand-relay` and `fly logs --app ahand-relay`. The volume keeps five daily snapshots (Fly's default). The database grows by about 5 kB per message; at ten thousand messages a month that is about 50 MB.
