# The node of aHand's Bitsocial community

**It runs at `https://list-test.ahand.in` since 2026-12-21**, with the community of the test site. The community for Hands on Base stands beside it at `https://list.ahand.in` since 2026-12-22. It also takes posts from the pages of a branch's preview (`https://<branch>.ahand.in`), as a test network's node. This folder is the program and the steps. The server, its payment and the DNS record are the project owner's (marked **owner** below).

A public Hand can stand in an open list for readers of another network (`lists` in the site's configuration, `apps/web/src/lists.ts`). For the Bitsocial kind that list is a community, and a community lives on a node. This one:

- takes a Hand's post at `POST /relay`, already signed by the raiser's own key for that Hand. It cannot change a word and is not the post's author;
- lets a post in only if its link opens a live public Hand in Core and its title and details are the Hand's own (`check.ts`), whichever way the post came;
- closes the post when Core says the Hand was thanked, refunded or ran out of time (`watch.ts`);
- gives the open Hands it holds and the thanked ones, apart, at `GET /hands` and what is said under one at `GET /comments?hand=<chain>/<core>/<number>`, for the site's page of open Hands and its comments;
- takes a comment under an open Hand at `POST /comment`, signed by its author, and from any other Bitsocial client the usual way (`talk.ts`). A comment is plain text of at most 1,000 characters. Another client may put it under another comment, and the site shows all of them in the order of time. A rewritten one is refused, so what people answered to stays what it was. Its author may delete it.
- takes the why of a 👎 under a Hand that ended, at `POST /comment` with `down: {tx, log}`: the words after `👎 ` whose bare hash is the `textHash` of Signals' `Down` of that Hand at that place of that transaction, read from its receipt (`talk.ts` `whyHolds`). One why a 👎: the same place again is refused (`why-said`), so copies cannot fill a post's 500. Under a closed Hand nothing else is taken, and a comment that begins with 👎, after any marks of format or spaces, without such a proof is taken nowhere. The site reads the same words from the relays as well, so a node that does not take them loses nothing.

- says to the site a Hand's link is on that a comment came (`tell.ts`, `POST /api/notify/commented` with the Hand and the comment's id), so its notify server can tell the raiser ([notifications](../../docs/notify.md)). The raiser's own comment is not told of.

An answer for the reward is not a comment: it goes privately through the Hand's link.

The Hand does not depend on it. With the node off, a raise ends as always and one quiet line says the Hand is not in the list.

## What runs

Three programs on one server (`compose.yml`), each started again after a fault or a reboot:

| Program | What for | Open to the world |
|---|---|---|
| Caddy | the node's one address over HTTPS, its certificate from Let's Encrypt | TCP 80 and 443: `POST /relay`, `POST /comment`, `GET /hands`, `GET /comments`, `GET /health` and the WebSocket browsers speak libp2p over. Every other path is 404 |
| Kubo (pkcprotocol's build) | the peer-to-peer side, reachable from a browser as pkc-js asks (`docs/reachability.md` there) | TCP and UDP 4001, UDP 443 |
| the node (`node.ts`) | the community, the check, the watcher | nothing: loopback and a socket file |

Limits: 32 KB a request, 20 posts and comments at once from one address and one more every ten seconds, 120 reads at once and two more a second, 30 comments at once from all other clients together and one more every 20 seconds (they come with nobody's address), 500 comments under one Hand, 8 handled together, at most two checks a second over time. Addresses are kept in memory for the limit alone. Nothing logs them.

It asks for 2 GB of memory, 10 GB of disk and a public IPv4 address. A cloud instance with one core and 2 GB fits (Vultr's `vc2-1c-2gb`, $10 a month on 2026-12-21, by its public list of plans). Look at the hoster's rules on peer-to-peer programs first, and at whether UDP reaches the machine: a platform that passes HTTP and TCP alone (Railway) leaves the node half its addresses.

## Putting it on a server

1. **owner**: rent a server with Ubuntu 24.04 or Debian 13 and an SSH key for a user who is `root` or may `sudo` without a password.
2. **owner**: in the DNS of `ahand.in`, an A record for the host the site's configuration names (`lists[].node`), pointing at the server.
3. One command, from the repository, with `bun install` done:

   ```
   infra/bitsocial-node/deploy.sh <user>@<server> base-sepolia --community <folder>
   ```

   `<folder>` is an existing community: `node-state.json` and `pkc/`, its key among them. **Stop that node first and never start it again: two nodes must never run one community.** The script refuses a database that was not closed, a server that already keeps a community, and a name that does not point at the server.

   For a new community leave `--community` out: the node stops and logs the key it made. Put that key into the configuration's `lists` and run the command again. A community with a name (`ahand.bso`) has it there too, as `name`: a post is signed with it, and the node does not start when the two differ.
4. The script ends with `It is up.` once `https://<host>/health` answers. Only then may a site whose configuration names this node be deployed.

A new version goes the same way, without `--community`.

### A second community beside it

Each network's Hands have a community of their own, so test Hands never stand among real ones. The second one is a node alone, with its own folder, key and address, behind the same Kubo and Caddy (`beside.yml`):

```
NEW_COMMUNITY=1 infra/bitsocial-node/beside.sh <user>@<server> base 18501
```

It asks for a `lists` entry in `base.json` with the new address in `node` (any key in `community` the first time) and for the DNS record of that address. The node makes the community and gives its key at `/health`: put it into the configuration and run the command once more without `NEW_COMMUNITY`. From then on the node does not start when the two differ. Its folder on the server is `/srv/ahand-bitsocial-base`, the keeper's commands work there the same way, and `backup.sh` takes `base` as its third word.

`report` in a `lists` entry is the mail address for complaints: it stands in the community's description. Name one that people read before real Hands stand in the list.

## Keeping it

On the server, in `/srv/ahand-bitsocial`:

| | |
|---|---|
| `sudo docker compose exec node node keeper.js posts` | every post and its state |
| `… keeper.js remove <hand's number>` | a complaint: out of the list, and the Hand cannot be posted again. `restore` puts it back |
| `… keeper.js purge <hand's number>` | the node also stops serving it. Copies others made stay. There is no way back |
| `… keeper.js comments <hand's number>` | what is said under a Hand, with each comment's id |
| `… keeper.js remove <comment's id>` | a comment out of the list. `restore` and `purge` work with it too |
| `… keeper.js quiet`, `talk` | takes no comments, takes them again. Those there stay |
| `… keeper.js pause`, `resume` | takes no new posts, keeps the ones there |
| `sudo docker compose logs -f node` | what it does, one JSON line each |

`https://<host>/health` answers 200 while Core is read, 503 once it has not been for two minutes.

The community's key is in `data/community`. Whoever has it is the community, and losing it loses the address. `infra/bitsocial-node/backup.sh <user>@<server> <file.tar.gz>` makes a copy. Keep it as a key, off the server.

## Checking it here

```
cd infra/bitsocial-node && bun test && bunx tsc -p .
```

pkc-js and Kubo (about 700 MB) are installed in the image alone, so this folder is not a workspace. `bun run check` typechecks and tests it without them. `OFFLINE=1` in `.env` keeps both from every tracker and gateway, and `NETWORK=container:<one with no network>` runs all three with no network at all.
