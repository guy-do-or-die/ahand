---
id: change
entry: dev
title: Where do I change…?
group: Work on it
after: stores
---

The files for each kind of change, and the check to run after it. Before a push `bun run check` runs all of
them but the browser suites, `show`, the contracts' tests on a copy of Base and this map's own check.

After any change to the app also run `bun apps/web/deploy.ts write` and commit what it writes: the exit page's
hash in `vercel.json` moves with it, and without that `test:web` fails and Vercel does not build.

| To change | Go to | Check with |
|---|---|---|
| A word on a screen | the screen's [`en.ts` and `ru.ts`](../../../apps/web/src/screens/raise), or the shared ones in [`i18n/common`](../../../apps/web/src/i18n/common); what things are called: [the glossary](../../glossary.md) | `bun run test:web` |
| What a screen does | [`apps/web/src/screens`](../../../apps/web/src/screens), a folder a screen; controls in [`src/ui`](../../../apps/web/src/ui) | `bun run test:web`, then [the browser suites](../../../README.md#browser-suites) |
| A colour or a space | [`tokens.css`](../../../apps/web/src/design/tokens.css). A colour is repeated by hand: in [`tokens.ts`](../../../apps/web/src/design/tokens.ts) for Privy's window, in [`Card.tsx`](../../../packages/card/src/Card.tsx) for link previews and in a few more, so search for its value | `bun run test:web`, and the copies by eye |
| A new screen or address | [`routes.ts`](../../../apps/web/src/routes.ts), a folder in `src/screens`, its states in [`tests/demo/atlas.ts`](../../../tests/demo/atlas.ts) | `bun run check:atlas` |
| How the app sends, and who pays the cost | [`send.ts`](../../../apps/web/src/wallet/send.ts), [`free.ts`](../../../apps/web/src/wallet/free.ts); what aHand pays: [`rules.ts`](../../../apps/sponsor/src/rules.ts) | `bun run test:web`, `bun run test:sponsor` |
| The link, or what the words commit to | [`link.ts`](../../../packages/sdk/src/link.ts), [`describe.ts`](../../../packages/sdk/src/describe.ts), and [links](../../links.md). Links already sent must go on opening | `bun run test:sdk` |
| How answers travel | [`packages/deliver/src`](../../../packages/deliver/src); the app's side in [`give/deliver.ts`](../../../apps/web/src/screens/give/deliver.ts) | `bun run test:deliver`, `bun run test:relay`, `bun run test:web` |
| Who is told, and in what words | [`apps/notify/src`](../../../apps/notify/src), its words in [`words.ts`](../../../apps/notify/src/words.ts) | `bun run test:notify` |
| A link's title and picture in a chat | [`apps/view/src`](../../../apps/view/src), the card in [`packages/card/src`](../../../packages/card/src) | `bun run test:view`, `bun run test:card` |
| What is counted | [`count.ts`](../../../apps/web/src/count.ts) and [`apps/count/src`](../../../apps/count/src); first [what is not counted](../../count.md) | `bun run test:count`, `bun run test:web` |
| Tip or Signals | [`contracts/src`](../../../contracts/src) and its [tests](../../../contracts/test), then a new deployment | `BASE_RPC_URL=https://mainnet.base.org bun run test:contracts`; without that address the tests on a copy of Base, the swaps among them, are skipped and it still says ok |
| Core | nothing: it is [frozen byte for byte](../../../CONTRIBUTING.md#core-is-frozen), so a change is a new Core | `bun run check:core` |
| The address of Core or Tip | [the deployment records](../../../contracts/deployments), then [`addresses.ts`](../../../tools/addresses.ts) with `write`, and the three steps its header names | `bun run check:abi`, `bun run check:addresses` |
| The address of Signals | its [record](../../../contracts/deployments/README.md), then `signals` in [the site's configuration](../../../apps/web/src/config), and the table in both languages of [the whitepaper](../../whitepaper/whitepaper.en.md), then `bun apps/web/paper/build.ts` | `bun run test:web`, and the whitepaper's by eye |
| What the site is told: chain, relays, services | [`apps/web/src/config`](../../../apps/web/src/config), one JSON a site | `bun run test:web` |
| The open list's rules | [`infra/bitsocial-node`](../../../infra/bitsocial-node), then [a release by hand](../../../infra/bitsocial-node/README.md#putting-it-on-a-server): `deploy.sh` for the test site's list, `beside.sh` for the one on Base | `bun run test:bitsocial-node` |
| The ways out without the site | the exit page in [`apps/web/exit`](../../../apps/web/exit), the exit script in [`contracts/exit`](../../../contracts/exit), the command line in [`ahand.ts`](../../../tools/ahand.ts) | `bun run test:web`, `bun run test:exit`, `bun run test:tools` |
| What the watcher looks at | [`infra/watch`](../../../infra/watch) | `bun run test:watch` |
| The gate, or what CI runs | [`gate.ts`](../../../infra/gate/gate.ts), [`check.yml`](../../../.github/workflows/check.yml) | `bun run test:gate` |
| A use case or its video | [`tests/demo/scenarios`](../../../tests/demo/scenarios) | `bun run check:catalogue`, `bun run show` |
| A written page | [`docs`](../../../docs), listed in [its README](../../README.md) | `bun run test:docs` |
| A new app, package or service | its folder, then a box for it [on this map](../README.md#change-it) | `bun run test:docs` names a folder with no box |
| This map | [`docs/map`](../README.md) | `bun tools/map/check.ts` |
