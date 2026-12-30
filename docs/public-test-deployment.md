# The site and the test site

How this repository is served at two addresses, one on Base and one on Base Sepolia, and how Core gets onto a network. Core, Tip and Signals are on Base ([`8453.json`](../contracts/deployments/8453.json), [`8453-signals.json`](../contracts/deployments/8453-signals.json)).

## Two sites from one commit

`main` is served twice (`SITES` in [`apps/web/deploy.ts`](../apps/web/deploy.ts)):

| | The site | The test site |
|---|---|---|
| Address | `https://ahand.in` | `https://test.ahand.in` |
| Network | the one `PUBLIC_NETWORK` names | always Base Sepolia |
| Root Directory of its Vercel project | `apps/web` | `apps/test-site`, which holds only what `write` makes |
| Build | `bun apps/web/deploy.ts build` | `bun apps/web/deploy.ts build test` |
| Branches it builds | every one (`<branch>.ahand.in`) | `main` alone (`git.deploymentEnabled`) |
| Farcaster's manifest and the notify server | yes | no: the manifest is signed for one address |
| Counts | yes | no: numbers of play are not numbers of use |
| Variables its functions need | `NOTIFY_KEY`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`; to pay the gas of Hands with no reward, `SPONSOR_KEY`, `SPONSOR_REDIS_REST_URL`, `SPONSOR_REDIS_REST_TOKEN` too ([turning it on](sponsor.md#turning-it-on)) | none; to pay the gas of Hands with no reward in test ether, the same three, of its own and never the site's ([a rehearsal](sponsor.md#a-rehearsal-on-the-test-site)) |
| Search engines | welcome | told to leave it out (`X-Robots-Tag: noindex`) |

Both come from the same push, so neither falls behind, and each is rolled back on its own. `bun apps/web/deploy.ts write` writes both `vercel.json`, and `apps/web/tests/vercel.test.ts` holds each to a fresh build of its site. An address stands once, as `site` of its network's configuration: the test site's in `base-sepolia.json`, the site's in `base.json`. To rename the test site change it there, run `write`, and let the tests name what else says it (this page, the README and the name the `branch-domains` workflow leaves alone).

A project with a Root Directory of its own needs two settings besides it: **Include files outside the root directory in the Build Step** on, as it is by default, and **Skip deployment** off. With the second on, Vercel leaves out a project whose own folder a commit does not touch ([monorepos](https://vercel.com/docs/monorepos#skipping-unaffected-projects)), and the test site would fall behind.

Which site a project serves is decided by that Root Directory and nothing else, so it is checked twice. A build stops when the project's production domain (Vercel's `VERCEL_PROJECT_PRODUCTION_URL`) is the other site's address: the two folders were mixed up. It cannot see a domain added to the wrong project, nor a project that had no domain yet when it was built. So after the project is made, after its domain is added and after a commit that moves the site, run `git fetch` and `bun run watch services --site test`: the script of `exit.html` served there must be the one `apps/test-site/vercel.json` records, which the watcher can tell only in a clone that has the served commit. By hand, `curl -sI https://test.ahand.in/` shows `x-robots-tag: noindex`, and `/.well-known/farcaster.json` is a 404.

The site is on Base and the test site on Base Sepolia, and each names the other (`elsewhere`, written by `siteConfig`):

- A link names its network in its own bytes, so one to a Hand on the other network is refused, and the refusal leads on: the same path, `d` and link at the other address ([app](app.md#the-other-site)).
- A number alone (`/12`, `/12/proof`, `/care/12`) names none. At `https://ahand.in` it named a Hand on Base Sepolia until the site left it and names Base's since. Those Hands are in an earlier Core that no site reads any more.
- Everything a browser keeps is kept for one address: the lists of My hands, answers on their way, a login, the kept copy of the site. Nothing of it moves to the other site.
- A passkey works at the address it was made at and no other: the one of aHand's own keys, and Privy's, unless Privy is asked to use the root domain for the app ([passkeys](https://docs.privy.io/authentication/user-authentication/login-methods/passkey)).

## The configuration

The branch `main` is served as a static site, with four Vercel Functions beside it (link previews, notifications, counts and the gas of Hands with no reward, [below](#what-vercel-runs)), at `https://ahand.in` (`https://www.ahand.in` answers with a 308 to it: the link is what people see, send and scan, so the shorter address is the one every link names): the repository's Vercel project builds every pushed branch, and the `branch-domains` workflow registers `<branch>.ahand.in` for it, so `https://next.ahand.in` is only the preview of the branch `next`. This tree builds the site against Base (chain 8453), with the configuration [`apps/web/src/config/base.json`](../apps/web/src/config/base.json) and Circle's real USDC. The rest of this page gives the values of the other one, the test site: the same app against Base Sepolia (chain 84532), with the configuration [`apps/web/src/config/base-sepolia.json`](../apps/web/src/config/base-sepolia.json) at the address `https://test.ahand.in` (every link the app writes and every preview names it, on a branch's preview too), RPC `https://sepolia.base.org` with `https://base-sepolia-rpc.publicnode.com` and `https://base-sepolia.gateway.tenderly.co` behind it (tried in that order, `chain/clients.ts` `transportOf`, and by the view function too), Core `0x313469E9EC48AaEAE9470496841c50446E28dB49` (the CREATE2 address, the same on every chain that has the deterministic deployer), Circle's test USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e` (6 decimals), Multicall3 as the forwarder (the file names none, so the chain's own from viem/chains), and the six relays `@ahand/deliver` recommends (`RECOMMENDED_RELAYS` in `packages/deliver/src/relays.ts`: `wss://nos.lol`, `wss://relay.nos.social`, `wss://relay.ditto.pub`, `wss://relay.coinos.io`, `wss://nostr.data.haus`, `wss://relay.ahand.in`; a test holds the configuration to that list, and the CSP's `connect-src` is written from it). `chain.local` is false: the build has no dev wallet and no gallery; a visitor logs in on the app's own screen, with Privy behind it: email, Google, X, Farcaster, Discord, GitHub, a passkey or a crypto wallet (`privy.appId` `clt69jwp204btq1o3q72cupji`, see [app.md](app.md#logging-in-through-privy)).

The file names its chain by id only. Everything else about the chain comes from viem/chains for that id ([`apps/web/src/config/chains.ts`](../apps/web/src/config/chains.ts), which knows Ethereum, Sepolia, Base, Base Sepolia and the stand's anvil): such a field left in an older file is passed over, and a file on any other id is refused:

| From viem/chains | Here | What it changes |
|---|---|---|
| name | `Base Sepolia` | the name a wallet stores when it adds the network; screens show the catalogue's name for chain 84532, «Base Sepolia (тестовая сеть)» in Russian |
| test network | yes | the header's ribbon says "Base Sepolia (test network) · Test dollars" («Base Sepolia (тестовая сеть) · Тестовые доллары»), the wallet is told the chain is a testnet, USDC is called "Test USDC" («Тестовые USDC») and /raise starts at the $5 chip |
| explorer | `https://sepolia.basescan.org` | handed to the wallet as `blockExplorerUrls`; every transaction a screen shows (raise, send back, a closed Hand, thanks, /waiting, the passport) and Core's address on `/core` and `/without-us` link to it |
| pace | 200 ms | Base makes a block every 200 ms (blocks 61 429 229 and 61 441 608 are 2 476 s apart). The SDK's `findBlockAt` guesses a block from a time with it: five reads find a Hand's block, where 2 000 took 35. viem says 200 since 2.58.1 (before, Base took the OP Stack's 2 000); a test in `apps/web/src/chain/clients.test.ts` holds it |
| settles on Ethereum | yes (`sourceId`) | a block is final once Ethereum has it, and the transaction's line goes on to "Final" |
| Multicall3 | `0xcA11bde05977b3631167028862bE2a173976CA11` | the forwarder, when the file names none |

Three optional fields describe a public site (a stand's configuration has none of them):

| Field | Value here | What it changes |
|---|---|---|
| `faucets` | Circle's USDC faucet, Base's list of ETH faucets | where test money comes from is said on /raise when the reward runs short ("You need $5 and a little ETH for the cost"), and in the person sheet under "Add money" (and under "Take out" when the account has no ETH); refused on a network that is not a test network |
| `previews` | `true` | the view server's Vercel Function writes a Hand's address's link-preview tags and its card (below): /raise's "In a chat it looks like this" shows the title, details and reward as a chat will, and `/core` says a Hand's address and its card carry what this server adds. `false` is for a static-only host: no rewrite reaches the function, the preview is the site's name only and /raise says so |
| `keep` | `true` | the site keeps itself in the browser: the build carries its files again in two packs, `/assets/kept~….txt`, and `/sw.js` stores them, each checked against `build.json`. It answers from them when the server does not, and a kept file under `/assets/` at any time, without a request; `/core` says what the device keeps. A build without it ships the remover and takes the store away (see [app.md](app.md#the-site-keeps-itself-in-the-browser)) |

The field `funds` names the funds Signals' owner lists, by address, with `via` for who holds the account when it is not the fund itself. This file has none, as it names no `signals`, and the two addresses `base.json` names, Protocol Guild's one-year contract and GiveDirectly's account at Endaoment, hold nothing on this network. A name lists nothing and shows nothing by itself: the screens read the list from Signals.

The app tags what it sends with aHand's Builder Code (ERC-8021, `AHAND_BUILDER_CODE` of the SDK, see [sdk.md](sdk.md)) unless the file says `"attribution": false`; this file says nothing, so the site tags. The tag is the same in every visibility mode, so it never tells them apart; the exit page sends untagged.

Two chain fields set how the site meets the network (a stand sets neither):

| Field | Value here | What it changes |
|---|---|---|
| `chain.pollMs` | `2000` | how often the app asks for news: the block watcher, viem's and wagmi's polling, `exit.html`'s refresh (four times this). Absent, it is the block time but at least a second; here it keeps the public RPC from being asked five times a second |
| `chain.logWindow` | `200` | the widest `eth_getLogs` range the public RPC takes (wider: HTTP 413, `{"code":-32614,"message":"eth_getLogs is limited to a 200 range"}`). Every log read starts at it. Absent, reads start at 2 000 blocks and a refused window shrinks by itself |

A build whose Core is not on its network says so on every screen that reads Core ("This contract is not on Base Sepolia (test network) yet", in Russian too) with a Check again button; `/core` shows the derivation and the empty `eth_getCode`. A network that does not answer still says "Can't reach the network right now."

## What Vercel runs

This is the site's project; the test site's differs as the table above says. The project's Root Directory is `apps/web`, the app's own folder, so its settings live in [`apps/web/vercel.json`](../apps/web/vercel.json). `bun apps/web/deploy.ts write` writes it; nobody edits it by hand.

| Field | Value | Why |
|---|---|---|
| `framework` | `null` ("Other") | the output is plain files; no preset should add its own routes |
| `installCommand` | `cd ../.. && npx -y bun@1.4.4 install --frozen-lockfile` | the workspace is the repository root, of which `apps/web` is one member; installing there installs the whole tree from `bun.lock` |
| `buildCommand` | `cd ../.. && npx -y bun@1.4.4 apps/web/deploy.ts build` | prints Bun's version and stops on a Bun older than 1.3.2, builds `apps/web` with the configuration of the network `PUBLIC_NETWORK` names into `apps/web/dist`, stops if `exit.html` names a file it does not carry, builds the worker (`sw.js`) and the copy people keep (`ahand.html`), writes `build.json` beside them, and fails if `vercel.json` is stale. Always a production build, whatever `NODE_ENV` the caller has |
| `outputDirectory` | `dist` | relative to the Root Directory: `apps/web/dist` |
| `functions` | `api/view.mjs`: `includeFiles` `view/**`, `maxDuration` 10; `api/notify.mjs`: `includeFiles` `notify/**`, `maxDuration` 60; `api/count.mjs`: `includeFiles` `count/**`, `maxDuration` 5; `api/sponsor.mjs`: `includeFiles` `sponsor/**`, `maxDuration` 30 | the view server's link previews as one Vercel Function (Node.js 24), the notify server as another ([notifications](notify.md)), with the configuration's `notify`, the count server as a third ([counts](count.md)), with its `count`, and the server that pays the gas of Hands with no reward as a fourth ([gas paid by aHand](sponsor.md)), with its `sponsor`; the folder the build makes for each goes in whole; the notify server's runs on after its answer to try once more a thanks the client had no room for or did not answer, so it has a minute |
| `rewrites` | `/(h/?\|(?:[0-9]+/)?(?:0x[0-9a-fA-F]{40}/)?[0-9]+\|[A-Za-z0-9_-]{12}\|[A-Za-z0-9_-]{16})` and `/og/(generic\|site\|(?:[0-9]+/)?(?:0x[0-9a-fA-F]{40}/)?[0-9]+\|[A-Za-z0-9_-]{12}\|[A-Za-z0-9_-]{16})\.png` → `/api/view`, `/assets/(.*)` → `/api/view`, then `/((?:[^/]*/)*[^/.]*)` → `/index.html` | a Hand's address (its number alone on the site's chain, after another chain, after another Core, with `?d=…`), a short link's card key or open key, a bare link's `/h/` and their cards go to the function; every other app path (no dot in its last part) is the app, whose `index.html` carries the site's own card; Vercel serves an existing file first, and a missing file with an extension stays a 404, as `infra/stand/static.ts` does. A missing file under `/assets/` (a tab opened before an update asks for the code it knows) is the function's 404 with `no-store`: Vercel's own would carry the `headers` rule's year there, and a browser that kept it would go without the file even once a build that has it is back. The groups are unnamed, so Vercel adds nothing to the query and `d` arrives as written |
| `rewrites`, the notify server | `/api/notify/(.*)` → `/api/notify`, first | the notify server's six addresses (ready, sent, thanked, tipped, commented, farcaster); any other under it is the function's own 404 |
| `rewrites`, the count server | `/api/count/details` → `/api/count` | the count server's second address; its first is the function's own |
| `headers` | the stand's headers, plus Privy | the CSP with the configuration's RPC and relays in `connect-src` and Privy's sources (`auth.privy.io`, `*.rpc.privy.systems`, WalletConnect's relay and wallet list and Coinbase's relay in `connect-src`; `auth.privy.io` and WalletConnect's verify frame in `frame-src`/`child-src`; the wallet list's icons in `img-src`; see [app.md](app.md#headers)), `no-referrer`, `nosniff`, COOP `same-origin`, the Permissions-Policy; `exit.html` gets its own CSP with its inline script's sha256, any https RPC and `data:` fonts; the copy people keep, `ahand.html`, states its whole policy in its own meta tag and gets only `frame-ancestors 'none'` as a header, so `vercel.json` does not move with the app's code; `/assets/*` immutable; `build.json`, `sw.js` and `push/site/sw.js` no-cache; with `keep` or `notify`, `worker-src 'self'` on the app's pages |

Vercel reads `vercel.json` before it builds, so its headers are literal. `write` also writes `apps/web/api/view.mjs` and `apps/web/api/package.json`; the build stops when any of the three is stale. `apps/web/tests/vercel.test.ts` (part of `bun run check`) builds the public app, requires the file to be exactly what that build needs, compares its headers with `infra/stand/static.ts` for the same configuration, and plays its routes through Vercel's own route compiler (`@vercel/routing-utils`). Any change to the app moves `exit.html`'s hash: run `bun apps/web/deploy.ts write` and commit the file with the change. A stale file fails both that test and the Vercel build, instead of shipping an `exit.html` whose script its own header blocks.

Vercel documents only "Bun 1" in its build image. `bun.lock` carries `configVersion`, which Bun 1.3.2 and later read as the isolated linker; Bun 1.2.x ignores it, installs hoisted, and the build still passes while `exit.html` keeps `url(../node_modules/@fontsource…)` fonts that 404 on the site (seen with Bun 1.2.23 on a clean clone; 1.3.14 and 1.4.4 inline them). So the build stops on a Bun older than 1.3.2, and on any `exit.html` with a `url(../…)` or `node_modules` in it. Since 2026-11-21 both commands run `npx -y bun@1.4.4` (`BUN` in apps/web/deploy.ts, the same version CI pins and a test checks): the image's own Bun was 1.3.14, which rewrites a lockfile written by 1.4 (it drops `libc` and adds `hasInstallScript`), so `--frozen-lockfile` refused it once Privy's packages entered the lock.

## Notifications: the notify server as a Vercel Function

With `"notify": true` in the configuration the build bundles `apps/notify` (`src/function-entry.ts`) into `apps/web/notify/handler.mjs` with Bun for Node, and writes `notify.json` beside it: the configuration's relays, chain id, its RPCs and the Cores it trusts on that chain. `apps/web/api/notify.mjs` re-exports it, as `api/view.mjs` does the view server. It has no store. Its one secret is its own key, the variable `NOTIFY_KEY` of the Vercel project: 32 bytes of hex, made once and never written into the repository.

```
openssl rand -hex 32
```

Without it the function answers the webhook and 503 to everything else. Change it when it may have been seen: from the next deployment the pages write for the new key, and the watches already on relays go silent until the page that wrote each opens again. Set a rate limit by IP address over `/api/notify/*` in the project's firewall before setting the key, and leave the key out while there is none: the function has no limit of its own, repeated calls can use up what a Farcaster client lets one person be told in a day, and a thanks that meets a full or silent client holds the function up to a minute ([why](notify.md#limits)). A call about a wrap ends with its answer. What it does: [notifications](notify.md).

## Counts: the count server as a Vercel Function

With `"count": true` in the configuration the page names its commit (`<meta name="ahand-build">`) and sends its numbers ([counts](count.md)), and the build bundles `apps/count` (`src/function-entry.ts`) into `apps/web/count/handler.mjs` and writes `count.json` beside it: that commit and the names of the build's scripts. `apps/web/api/count.mjs` re-exports it. To turn it on:

1. Make a Redis database at Upstash (the free plan is enough), in the region the functions run in.
2. Add a rate limit by IP address over `/api/count` in the project's firewall, a rule of its own, a hundred requests a minute. The Hobby plan takes one such rule a project. Leave it to `/api/notify` then, never over both: counts would use up what notifications from the same Wi-Fi need. Without its own rule one address can fill a day's counts as fast as it sends them. The store's month is safe from the counts either way, for the server itself stops at 5 000 events a day ([why](count.md#the-store)).
3. Put the database's two values into the project's environment, for Production alone: `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`, the token that may write.
4. Deploy again: a function reads its environment as it is built. Then `bun run count` with the read-only token prints what came.

Without the two values the function answers 503 and each visit asks once. `"count": false` takes it all out of the next build: the page then carries no code that counts.

## Link previews: the view server as a Vercel Function

A chat's robot fetches what stands before `#`. For a Hand's address it now gets `index.html` as built with the view server's Open Graph and Twitter tags added before `</head>` (and the Hand's title as the page title once `d` matched Core's dataHash), and `og:image` names `/og/<the Hand's path>.png?d=…`, a 1200×630 PNG. A bare link's `/h/` gets the generic card the same way. Every other page is the static `index.html`, which the build writes with the site's own card (in English; its picture, `/og/site.png`, is the function's).

How it is wired:

- **`apps/web/api/view.mjs`** is the function Vercel finds (zero configuration, Node.js runtime). It is one line, `export { default } from "../view/handler.mjs"`, written by `bun apps/web/deploy.ts write`. Its `package.json` beside it says `"type": "module"` and `engines.node` `24.x` (Vercel runs it on `nodejs24.x`), and has no dependencies, so the Node.js builder, which installs the nearest `package.json`, installs nothing (`apps/web/package.json` is the app's own, whose dependencies the function does not need).
- **`apps/web/view/`** (ignored by git) is made by the build command after the app: `buildFunction` bundles `apps/view/src/function-entry.ts` with Bun for Node (ESM, split: `og.tsx` with satori and resvg is its own chunk, loaded with the first card), and puts beside it the built `index.html` (the same bytes as `dist/index.html`), `view.json` (the view server's `VIEW_*` settings from the public configuration: its RPCs, its chain, the trusted and canonical Core, the relays, the site, the listed tokens as `VIEW_TOKENS`, and the Hands the site does not show as `VIEW_NOT_SHOWN` when the configuration lists one), the view server's fonts and lockup, and `@resvg/resvg-js` with the prebuilt binaries installed beside it (on Vercel's build image `linux-x64-gnu`), copied as files. Vercel's builder for the function runs after the build command (its frontend builder runs first), traces `api/view.mjs` with `@vercel/nft` and adds `includeFiles` `view/**` whole.
- **`apps/view/src/function.ts`** (`viewFunction`) is the view server as one web-standard handler, `(Request) => Promise<Response>`: the same reader (`preview.ts`: the chain's terms, the title only after `d` matched), the same tags (`meta.ts`), the same card (`og.tsx`, which draws the shared `packages/card`) and headers (`headers.ts`) as `server.ts`. Cards are drawn on the request's thread (no worker pool in a function) and remembered while the instance lives. The site in `og:url` and `og:image` is the configuration's `site` (`VIEW_SITE`), never a header the request brings. It sends no Strict-Transport-Security and compresses nothing (Vercel does both for every answer). Anything that goes wrong on a page gives `index.html` as built.
- **Headers.** A page with tags carries the very CSP and headers `vercel.json` sends for that path (it adds no inline script); `Cache-Control: no-cache` and `Vary: Accept-Language` as the view server. A card: `image/png`, `Cache-Control: public, max-age=300` (a Hand changes state; robots keep a card five minutes), `Vary: Accept-Language`. Neither has `s-maxage`, so Vercel's CDN does not keep them: every robot's fetch reaches the function, and the view server's own five-second memory of a reading and its memory of drawn cards spare the RPC.

How it is checked (`bun run check`):

- `apps/web/tests/vercel.test.ts` plays the routes through `@vercel/routing-utils`: both shapes of a Hand's address (any chain number, a Core in either case) and three card paths reach the function with the app's headers; `/84532/12/proof`, `/84532/12/`, a short Core and `/og` without `.png` stay the app; other `/og/…` names are 404s; a configuration with `previews` false has no function and no rewrite to it. It calls `viewFunction` with Requests against anvil (Hands raised through the SDK): an unlisted Hand's tags in English and Russian, the page equal to `index.html` once the tags are taken out, the headers equal to the static ones, HEAD and POST; its card 1200×630 with its Cache-Control, hidden another; a numbered address (terms only), a public Hand (details); an unknown Hand, a changed `d`, `d` given twice, a hidden Hand's number with a wrong `d`, chains 84532 and 1, an untrusted Core and a 20 000-character `d`: the generic card; hostile words (`</title><script>…`, a fake meta tag, an RLO) escaped and isolated; a refunded Hand read again. Then it builds the function's folder, gathers its files as Vercel does (`@vercel/nft`, held at the version Vercel's `@vercel/node` builder depends on, 1.10.0, from the repository root with the Root Directory as the process folder, plus `includeFiles`), copies only those out and has `node` (`NODE_BIN`) import the entry and answer a card and a page.
- `bun tests/e2e/fork/run.ts` (step 7) does the same against the Base Sepolia fork under Node 24 (`FORK_NODE`): Hands raised from anvil's account 5 through the SDK, then a page for each shape (unlisted with `d`, numbered, public, a hidden Hand's number, unknown, a changed `d`, chain 8453, a huge `d`) and three cards.

`build.json` is written by the build as the stand writes it (`tools/manifest.ts` `buildRecord`): the hash of every file, the command that recomputes it, the commit and the dirty flag. Where the build has no `.git` folder, the commit is `VERCEL_GIT_COMMIT_SHA`. `/core` shows it as "served by this site".

## Putting Core on the network

Core is on Base Sepolia at `0x313469E9EC48AaEAE9470496841c50446E28dB49`, the Core this tree builds, with AHandTip over it; their blocks and commit are in `contracts/deployments/84532.json`, and `script/check-deployment.sh` holds for them against `https://sepolia.base.org`. AHandSignals over this Core is in `contracts/deployments/84532-signals.json`, with no donee listed. It is this tree's Signals too, and `script/check-signals-deployment.sh` holds for it. The configuration for Base Sepolia names no `signals`, so on the test site a raiser's reply is not signed and there is no 👎. It replaced the earlier Core, `0xA04fBac5B6e3DB6f4a2e077A79452C8C460eb9A7`, the same code built by solc 0.8.35 ([reviews](reviews.md)), which stays on the chain as the last entry of `contracts/deployments/84532-history.json`; this branch no longer reads it. The check workflow's step "Deployed Core is the Core this tree builds" reads the record. Steps 1 to 5 deploy Core, Tip and Signals together, for a redeploy or another network.

1. Put Base Sepolia ETH on the deployer's address. On a fork of Base on 2026-12-20 the four transactions took 9 227 043 gas: Core 2 481 752, Tip 849 628, Signals' metadata contract 561 860, Signals 5 333 803. At Base Sepolia's 0.006 gwei that is about 0.000055 ETH, and the L1 data part moves with Sepolia's blob fee (about 0.000000004 ETH on 2026-12-06). 0.001 ETH leaves a wide margin. (The same on Base mainnet is about 0.000056 ETH with its L1 part, $0.07 at $1 315; on Ethereum at 0.29 gwei about 0.0027 ETH, $3.52; prices of 2026-12-06.) The sender gets no right in any of them: Core and Tip have no owner, the metadata contract has none, and Signals' owner is `SIGNALS_OWNER`, which the script requires off the local chain.
2. Deploy Core, Tip and Signals from a clone of this branch with `contracts/lib` in place (the three `git clone` lines of `.github/actions/setup/action.yml`), with the key in a Foundry keystore or a Ledger:

   ```sh
   cd contracts && "${FOUNDRY_BIN:-$HOME/.foundry/bin}/forge" build
   DEPLOY_OVERWRITE=true DEPLOY_TIP=true SIGNALS_OWNER=<owner of Signals> \
     bash script/deploy-core-and-signals.sh https://sepolia.base.org --account <keystore name> --sender <deployer address>
   ```

   `DEPLOY_OVERWRITE=true` is for deployment files that are already there, as they are in this branch: without it the script stops before any transaction. It writes `contracts/deployments/84532.json` (Core and `tip`) with `commit` and `dirty` from git, ends that step with `deployment deployments/84532.json holds on chain 84532` from `script/check-deployment.sh`, and moves the record it wrote over into `84532-history.json` (`script/retire.sh`). Then it writes `84532-signals.json` and ends with `deployment deployments/84532-signals.json holds on chain 84532`. Core must be at `0x313469E9EC48AaEAE9470496841c50446E28dB49`. Run again, it sends nothing and keeps what is there.
3. Back at the root, rewrite the ABI package's copy of the deployment file and the Vercel file (the build now takes the deployment's block, commit and dirty flag into the configuration, so `exit.html` changes) and check:

   ```sh
   bun run --cwd packages/abi generate
   bun apps/web/deploy.ts write
   bun run --cwd apps/web test tests/vercel.test.ts
   ```

   The test is started in `apps/web`, as every test of the app is: that folder's `bunfig.toml` takes away the functions an old Safari lacks before a test runs, and it is read only from the folder the tests start in.

4. Publish Core's source, so that the explorer shows its code and its Contract → Write Contract tab, which `/without-us` step 3 relies on. Sourcify needs no key (Blockscout reads it); BaseScan needs an Etherscan API key (one key works for every Etherscan chain):

   ```sh
   cd contracts
   "${FOUNDRY_BIN:-$HOME/.foundry/bin}/forge" verify-contract 0x313469E9EC48AaEAE9470496841c50446E28dB49 src/AHandCore.sol:AHandCore --chain 84532 --verifier sourcify
   "${FOUNDRY_BIN:-$HOME/.foundry/bin}/forge" verify-contract 0x313469E9EC48AaEAE9470496841c50446E28dB49 src/AHandCore.sol:AHandCore --chain 84532 --verifier etherscan --etherscan-api-key "$ETHERSCAN_API_KEY"
   ```

5. For a redeploy or another network, commit the new deployment file, `packages/abi/src/generated.ts` and both `vercel.json`, and push the branch. In the first Vercel build log read the `vercel: bun <version>` line.

Visitors of the test site need test USDC, and with a crypto wallet a little Base Sepolia ETH; Circle's faucet (network Base Sepolia) and Base's list of ETH faucets are linked on /raise when the reward runs short, and in the person sheet. Someone with no crypto app logs in with email, a social account or a passkey: Privy makes them a wallet, which pays its gas from its own USDC. A Hand with no reward needs nothing while aHand [pays its gas](sponsor.md). On `https://ahand.in` there is no faucet: people send USDC on Base to their own address, and a crypto wallet needs a little ETH on Base. Someone with a crypto app picks "Wallet" on the same screen: on a computer the browser's extension wallets (EIP-6963), on a phone, under "Another wallet", WalletConnect's list (the wallet app opens and asks), or the site opened inside the wallet app's own browser.

### Privy's dashboard

Each configuration has its own Privy app. `base-sepolia.json` names `clt69jwp204btq1o3q72cupji`, the test network's: the test site, the ports on this machine and Privy's test accounts log in there. `base.json` names `clxza1y1i002l14812i4gmrq3`, the one for real dollars: only the site's own addresses and Farcaster's web client, and no test accounts. A wallet Privy keeps belongs to one app, so someone who logged in by email on the test network gets another, empty one on Base. The steps below hold for both apps, except the domains (step 7).

Privy's docs say each way in the app asks for must also be on in Privy's dashboard (dashboard.privy.io, in each app; [login methods](https://docs.privy.io/authentication/user-authentication/login-methods/oauth)). So check each in the dashboard's login methods:

1. **Email**: on.
2. **Socials**: Google, Twitter (X), Farcaster, Discord and GitHub on: the login screen offers these five. Apple is offered only by Privy's own window (`?login=privy`). Privy's shared OAuth credentials work for testing; for a launch put the app's own Google OAuth client there (its consent screen then names aHand, not Privy), and, if the dashboard keeps a list of allowed OAuth redirect URLs, allow every page of `https://www.ahand.in` and `https://ahand.in`: Privy sends the person back to the very page they logged in from (its `redirect_to` is the page's own address, `/raise`, `/give`, a Hand's page…).
3. **External wallets**: on (Privy asks a wallet for a sign-in message as the login). **Passkeys**: on. "Allow sign up with passkey" (`passkeys_for_signup_enabled` in the settings Privy's SDK loads) decides whether a passkey can start a new account. Off, a passkey only logs in to an account that added one in the person sheet ("Add a passkey"). On, the login screen can make one: after the device's prompt closed with nobody in, the row "Passkey" gets "Create" beside it.
4. **Embedded wallets → Ethereum**: "create on login" for users without wallets (the app also asks for it); leave Privy's own confirmation screens to the app's setting (`showWalletUIs`, which the app sets from the lens: on with it, off without).
5. **Bot protection (Cloudflare Turnstile)**: off. On, it needs `https://challenges.cloudflare.com` as a script source, which the app's CSP does not allow (no script from another origin).
6. **WalletConnect**: nothing is needed; Privy uses its own project id. To use aHand's own (its name and usage in WalletConnect's dashboard), create a project at cloud.reown.com, add `https://*.ahand.in` and `https://ahand.in` to its allowed domains, and put its id in Privy's dashboard under the external wallets' WalletConnect setting.
7. **Domains**: the dashboard's allowed domains should be exactly `privy.origins` in `base-sepolia.json` (`https://ahand.in`, `https://*.ahand.in` and the six localhost ports) and one more, `https://farcaster.xyz`: Farcaster's web client frames the app, and Privy's key frame loads only where every page around it is listed. That exact address, never `https://*.farcaster.xyz`: the app's own `frame-ancestors` names no other either. Without it nobody can log in by email there ([app](app.md#inside-a-farcaster-client)). In `base-sepolia.json` it is not in `privy.origins`, which is about the site's own address. For `base.json`'s app the list is exactly its `privy.origins`, `https://ahand.in`, `https://www.ahand.in` and `https://farcaster.xyz`, which that file names so that `infra/watch` checks the dashboard still lists all three. No `https://*.ahand.in` and no localhost there: a branch's preview or a machine must not log in to the app that holds real dollars. A page on any allowed domain sets Privy's confirmation windows for itself (this app shows them only with the lens on), so a page on any of them can have a person log in and then sign with their Privy wallet without a window: keep no other domain there. The app only compares its own address with `privy.origins`; a new address of the site goes into both.

## Proving it on a fork first

```sh
FORK_BLOCK=$(jq .deployBlock contracts/deployments/84532.json) bun tests/e2e/fork/run.ts
# FORK_PORT (32200) and FORK_SITE_PORT (32202) move it; FORK_KEEP=1 keeps it up; FORK_NODE names the Node for the function
```

It forks Base Sepolia with anvil as chain 84532 at `FORK_BLOCK`, which must be a block before Core came: the record's `deployBlock` is one. Without it the script takes a block near the head where Core is not there yet, else looks for the last block before Core among the last 200 000 (some eleven hours) and stops when Core is older. It builds the public app against the fork, serves it with `infra/stand/static.ts`, checks the "not on Base Sepolia yet" sentence in both languages on every screen that reads Core, deploys Core with `contracts/script/deploy.sh` from anvil's public test account 0 (unlocked, `--unlocked --sender`), runs `check-deployment.sh`, writes 1 000 test USDC into Circle's balance slot for anvil accounts 1 to 5, and drives the life in Chromium: raise from an injected test wallet (`tests/e2e/lib/fork/key-wallet.ts`, anvil key 1), pass at 0%, help with a pasted payee, `/check` of the give link, thank by pasting that link into `/thank` (the public relays are blocked in the test), then `/core` and the passport. It also checks the ribbon in both languages, `/core`'s sentence on the preview tags this server adds and its explorer link, the one line under the reward on /raise ("You can add to it later.") and no issuer line in the calm view, the link preview with chain 84532 and the Hand's own words, the explorer link of the thanks, and a phone-style browser that sets only `window.ethereum` being offered and connecting. Then the SDK's own loop (`infra/stand/loop.ts --only usd`) runs on the same fork, and the view server's Vercel Function is built against the fork, gathered as Vercel gathers it, and called under `FORK_NODE` (Node 24, as Vercel runs it) for every shape of a Hand's address and its cards. Nothing is sent to Base Sepolia itself; the fork's deployment file goes to `tests/e2e/test-results/fork/`, never to `contracts/deployments`.

## What this site does not do

- Previews only for a Hand's address and its card. `/`, `/raise` and every other page are `index.html` as built, without the view server's generic tags; a hidden Hand's address carries nothing before `#`, so it unfurls as that plain page.
- A card or a page with tags is not kept by Vercel's CDN (no `s-maxage`): each fetch runs the function, and its reads go to `https://sepolia.base.org`, then to the two RPCs behind it. When all three refuse, the page gets the generic card, never an error.
- The three RPCs are public and rate-limited: under load they refuse requests, and when all three do, a screen says "Can't reach the network right now" until the next read succeeds.
- Google, X, Discord and GitHub leave the page and come back by a fresh load. The raise form is kept as it is typed (in this tab's `sessionStorage`, for at most a day, across that trip and any reload), and so is an opened link (in this tab's `sessionStorage`, used only on a way back within ten minutes and erased by the next load of the app in that tab, used or not: the one exception to the rule that a reload forgets an opened link); where that storage refuses, someone who logs in with Google from a link opens the link once more, and the screen says so ([app.md](app.md#logging-in-through-privy)).
- Privy's dashboard decides which sites may use the app id (step 7 above: exactly `privy.origins`). `privy.origins` in `base-sepolia.json` is the part the app expects: `https://*.ahand.in` (so `www.ahand.in`, which redirects, and every branch's site), `https://ahand.in` and `http://localhost:` 3000, 3001, 3300, 3400, 3411 and 5173; on any other address (a `vercel.app` preview) the app says logging in doesn't work on this site address and offers the browser's wallets. A new domain needs adding in both places, or Privy's key frame refuses to load. Which phone apps list themselves (EIP-6963) or only set `window.ethereum` is checked on a real phone, not here.
- The explorer's Write Contract tab exists only once Core's source is verified there (step 4).
- Delivery of answers goes through five public Nostr relays of different operators and aHand's own (`docs/delivery.md`). When none takes the message, the giver's link is the way: the giver sends it, the raiser pastes it into `/thank`.
- No dev wallet and no gallery: they ship only in builds whose chain is the local one.
