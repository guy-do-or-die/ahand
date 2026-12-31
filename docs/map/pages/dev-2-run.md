---
id: run
entry: dev
title: How do I run and check it?
after: change
---

`bun run stand up --slot 3 --dev` runs aHand on this computer, `bun run check` checks it. Once before them: Bun
and Foundry, for the full check also `jq` and Node, the contract libraries, as
[what you need](../../../README.md#what-you-need) says, and `bun install --frozen-lockfile`. For the tests of one part
also `bun run build:contracts`, for anything in a browser `bunx playwright install chromium`.

| To | Run |
|---|---|
| See the app work, with a chain, contracts and a relay of its own, no network and no money | `bun run stand up --slot 3 --dev`, then open `http://127.0.0.1:18331` |
| See a link's preview too | the same without `--dev`: a built site at `http://127.0.0.1:18330`, served by the view server |
| Fill it with hands in every state | `bun infra/stand/seed.ts --slot 3` |
| See a notification come | `bun run show notifications`: a stand alone does not ring, and this use case brings [the notify server](../../../tests/demo/README.md#the-sites-own-servers) |
| Take it down | `bun run stand down --slot 3` |
| Check everything before a push | `bun run check`, one at a time on a computer: its ports are fixed |
| Check one part | its own script: `bun run test:web`, `bun run test:sdk` and the rest in [`package.json`](../../../package.json) |
| Try the screens in a browser test | the stand brought up without `--dev`, then `STAND_SLOT=3 bunx playwright test tests/e2e/smoke` |
| Watch a use case played by several people | `bun run show`, with a name from [the catalogue](../../../tests/demo/CATALOGUE.md) |
| Take a picture of every screen in every state | `bun tests/demo/atlas.ts` |
| Read a hand's link without the site | `bun tools/ahand.ts inspect - < link.txt` |

More: [stands, ports and slots](../../../README.md#the-local-stand), [the browser suites](../../../README.md#browser-suites),
[how to write a commit](../../../CONTRIBUTING.md#commits).
