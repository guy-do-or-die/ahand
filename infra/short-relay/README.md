# aHand's short-link relay

**Nothing here is deployed.** This folder is the program, its image and the steps; no relay runs from it yet. The Fly.io account, the payment card on it and the DNS record are the project owner's steps (marked **owner** below), as for [the own relay](../own-relay/README.md).

## What it is for

A short link's records (`packages/deliver/src/short.ts`) are gift wraps sent to a key the link derives; that key's public half is their one `p` tag. On a public relay anyone who reads it sees that tag and may send other events to it. The reader passes them over, since only the record that hashes to the link's key opens as its address (`packages/sdk/src/short.ts`), but they may come first, and enough of them slow the link down.

This relay keeps **one event per `p` tag, the first**, and refuses every other. The app gives it a link's records before any other relay shows them to anyone (`storeBlobs`' `first`, the configuration's `firstRelays`), so the first is always the link's own: nobody can know the tag before then. Readers ask it with the public relays, all at once, and take the first record that checks out, so the copy here wins even where the public relays were filled with others' events.

It also keeps a record for as long as the record asks (its `expiration`, 180 days at most and a day to spare), which no public relay promises: a short link then opens for as long as this relay runs. It deletes nothing on request (no kind 5), so nobody can take a link away.

What it does not change: it is one more copy beside the public relays, not instead of them. If it is down, short links live on the public relays as before. Delivery (answers, conversations) never writes here: an inbox takes many wraps to one key.

## Why its own program

| Choice | Why |
|---|---|
| its own program (`relay.ts`, Bun, one SQLite file) | no relay program offers "first event per tag only": strfry would need a write-policy plugin, nostr-rs-relay a gRPC admission server beside it. A relay that takes one kind and answers two filters is about 300 lines, tested here, and different from every public relay's program |
| kind 1059 only, one `p` tag, an `expiration` | exactly what a short link's record is; anything else is someone else's traffic on aHand's bill |
| a filter must name `ids` or `#p` | nobody can list what is kept |
| no NIP-42 | a read that had to sign would prove to the relay that the reader holds the key |
| no PoW asked of a writer | a record is the same signed event on every relay, so PoW would mark aHand's records apart from everyone's wraps, and hashing a 16 kB record many times takes seconds on a phone; the limits below do the work |

## Limits

| Limit | Value | Why |
|---|---|---|
| Events one address writes in a minute | 30 | a link is two records; a page that gives back lost ones a few more |
| Connections one address holds | 20 | a page opens one per relay |
| Event size | 32 KiB | the largest record, 16 384 characters sealed, is about 22 kB |
| Events kept in all | 1 000 000 | about 2 GB at the largest; past that a new record is refused until some end |
| `created_at` | at most 3 days back, 30 minutes ahead | a gift wrap is back-dated up to two days |

**If someone floods it.** Too many connections or requests can make it unreachable, as any server; then short links are read from the public relays, as before it existed, and none is lost. Records under new tags count against the per-address limit and the total; one address can fill a minute's share and no more. To take floods off the machine itself, the relay can stand behind Cloudflare (its free plan carries WebSockets): the proxy's header then names the visitor (`TRUST_PROXY=cf-connecting-ip`).

## Cost

As the own relay: one `shared-cpu-1x` machine with 256 MB and a 1 GB volume, **about $2.35 a month** (Fly.io's prices read on 2026-12-12 for that folder). A million records of the largest size would need a 2 GB volume, $0.15 a month more.

## Deploying

1. **owner** — a Fly.io account with a payment card, `flyctl` installed, `fly auth login` (the same as for the own relay).
2. From this folder:

   ```
   fly apps create ahand-short-relay
   fly volumes create short_data --region fra --size 1 --app ahand-short-relay
   fly deploy --app ahand-short-relay
   ```

   It then answers at `wss://ahand-short-relay.fly.dev/`.
3. **owner** — in the DNS of `ahand.in`, a CNAME `short` → `ahand-short-relay.fly.dev`, then:

   ```
   fly certs add short.ahand.in --app ahand-short-relay
   ```

4. Check it from the repository's root: `bun packages/deliver/scripts/probe.ts wss://short.ahand.in` stores and reads a record.

Locally: `bun infra/short-relay/relay.ts` (memory, 127.0.0.1:8080), or the image: `docker build -t short-relay infra/short-relay && docker run -p 127.0.0.1:8080:8080 -v "$PWD/short-data:/data" short-relay`.

## Putting it in the configuration

Only once it answers at its own name:

1. `apps/web/src/config/base-sepolia.json` and `apps/web/src/config/base.json`: `"firstRelays": ["wss://short.ahand.in"]`.
2. `bun apps/web/deploy.ts write`: the CSP's `connect-src` and the view server's relays (`VIEW_RELAYS`) gain it.

A short link made before that lives on the public relays alone; one made after has its first copy here.

## Watching it

`fly status --app ahand-short-relay` and `fly logs --app ahand-short-relay`: every ten minutes one line of counts (kept, taken, refused, keys already held, clients), never content, ids or keys.
