---
id: run
entry: dev
title: How do I run and check it?
after: change
---

Bun and Foundry are enough: [what you need](../../../README.md#what-you-need) says which versions, and how to fetch
the contract libraries. Then `bun install --frozen-lockfile`, once.

| To | Run |
|---|---|
| See the whole of aHand on this computer, with no network and no money | `bun run stand up --slot 3 --dev`, then open `http://localhost:18331` |
| Fill it with hands in every state | `bun infra/stand/seed.ts --slot 3` |
| Take it down | `bun run stand down --slot 3` |
| Check everything before a push | `bun run check`, one at a time on a computer: its ports are fixed |
| Check one part | its own script: `bun run test:web`, `bun run test:sdk` and the rest in [`package.json`](../../../package.json) |
| Try a screen in a browser test | `STAND_SLOT=3 bunx playwright test tests/e2e/smoke` |
| Watch a use case played by several people | `bun run show`, with a name from [the catalogue](../../../tests/demo/CATALOGUE.md) |
| Take a picture of every screen in every state | `bun tests/demo/atlas.ts` |
| Read a hand's link without the site | `bun tools/ahand.ts inspect - < link.txt` |

More: [stands, ports and slots](../../../README.md#the-local-stand), [the browser suites](../../../README.md#browser-suites),
[how to write a commit](../../../CONTRIBUTING.md#commits).
