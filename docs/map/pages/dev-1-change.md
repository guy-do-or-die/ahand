---
id: change
entry: dev
title: Where do I change…?
group: Work on it
after: dev-functions
---

The files for each kind of change, and the check to run after it. Before a push `bun run check` runs all of
them but the browser suites, `show` and this map's own check.

| To change | Go to | Check with |
|---|---|---|
| A word on a screen | the screen's [`en.ts` and `ru.ts`](../../../apps/web/src/screens/raise), or the shared ones in [`i18n/common`](../../../apps/web/src/i18n/common); what things are called: [the glossary](../../glossary.md) | `bun run test:web` |
| What a screen does | [`apps/web/src/screens`](../../../apps/web/src/screens), a folder a screen; controls in [`src/ui`](../../../apps/web/src/ui), colours in [`src/design`](../../../apps/web/src/design) | `bun run test:web`, then [the browser suites](../../../README.md#browser-suites) |
| A new screen or address | [`routes.ts`](../../../apps/web/src/routes.ts), a folder in `src/screens`, its states in [`tests/demo/atlas.ts`](../../../tests/demo/atlas.ts) | `bun run check:atlas` |
| How the app sends, and who pays the cost | [`send.ts`](../../../apps/web/src/wallet/send.ts), [`free.ts`](../../../apps/web/src/wallet/free.ts); what aHand pays: [`rules.ts`](../../../apps/sponsor/src/rules.ts) | `bun run test:web`, `bun run test:sponsor` |
| The link, or what the words commit to | [`link.ts`](../../../packages/sdk/src/link.ts), [`describe.ts`](../../../packages/sdk/src/describe.ts), and [links](../../links.md). Links already sent must go on opening | `bun run test:sdk` |
| How answers travel | [`packages/deliver/src`](../../../packages/deliver/src); the app's side in [`give/deliver.ts`](../../../apps/web/src/screens/give/deliver.ts) | `bun run test:deliver`, `bun run test:relay`, `bun run test:web` |
| Who is told, and in what words | [`apps/notify/src`](../../../apps/notify/src), its words in [`words.ts`](../../../apps/notify/src/words.ts) | `bun run test:notify` |
| A link's title and picture in a chat | [`apps/view/src`](../../../apps/view/src), the card in [`packages/card/src`](../../../packages/card/src) | `bun run test:view`, `bun run test:card` |
| What is counted | [`count.ts`](../../../apps/web/src/count.ts) and [`apps/count/src`](../../../apps/count/src); first [what is not counted](../../count.md) | `bun run test:count`, `bun run test:web` |
| Tip or Signals | [`contracts/src`](../../../contracts/src) and its [tests](../../../contracts/test), then a new deployment | `bun run test:contracts` |
| Core | nothing: it is [frozen byte for byte](../../../CONTRIBUTING.md#core-is-frozen), so a change is a new Core | `bun run check:core` |
| An address or a network | [the deployment records](../../../contracts/deployments), then `bun tools/addresses.ts write` and [`packages/abi`](../../../packages/abi) | `bun run check:abi`, `bun run check:addresses` |
| What the site is told: chain, relays, services | [`apps/web/src/config`](../../../apps/web/src/config), one JSON a site | `bun run test:web` |
| The open list's rules | [`infra/bitsocial-node`](../../../infra/bitsocial-node) | `bun run test:bitsocial-node` |
| What the watcher looks at | [`infra/watch`](../../../infra/watch) | `bun run test:watch` |
| The gate, or what CI runs | [`gate.ts`](../../../infra/gate/gate.ts), [`check.yml`](../../../.github/workflows/check.yml) | `bun run test:gate` |
| A use case or its video | [`tests/demo/scenarios`](../../../tests/demo/scenarios) | `bun run check:catalogue`, `bun run show` |
| A written page | [`docs`](../../../docs), listed in [its README](../../README.md) | `bun run test:docs` |
| A new app, package or service | its folder, then a box for it [on this map](../README.md#change-it) | `bun run test:docs` names a folder with no box |
| This map | [`docs/map`](../README.md) | `bun tools/map/check.ts` |
