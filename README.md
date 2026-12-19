# aHand

aHand lets someone ask for help and put a reward behind the request. The request travels as a link
from person to person; each person who passes it on can keep a share of the reward, and whoever
helps sends an answer, sealed, to the one who asked. When the raiser says thanks, one call to the contract pays
the giver and everyone on the route at once; without thanks, the whole reward goes back to the raiser
after the end date. The contract (`contracts/src/AHandCore.sol`, "Core") holds the rewards and does
the arithmetic; the web app, the SDK and the command-line tool are ways to talk to it, and none of
them is needed to get money out.

## State

- Core and Tip are on Base and on Base Sepolia, a test network, at the same addresses: their
  addresses and blocks are in [`contracts/deployments/8453.json`](contracts/deployments/8453.json)
  and [`contracts/deployments/84532.json`](contracts/deployments/84532.json), and anyone can check
  that the code there is the Core this tree builds ([deploy](docs/deploy.md)).
- Core is unaudited. What was checked: [reviews](docs/reviews.md). What it can't promise, by design:
  [limits](docs/limits.md).
- The app at `https://ahand.in` is served against Base, and its rewards are in real USDC
  ([`apps/web/src/config/base.json`](apps/web/src/config/base.json)).
- To try aHand or to build on it, use `https://test.ahand.in`: the same commit as `https://ahand.in`, and always on
  Base Sepolia. Test USDC comes from [Circle's faucet](https://faucet.circle.com). Links, the SDK and the
  addresses of Core and Tip are the same on both networks; only the chain differs.

## What you need

- [Bun](https://bun.sh) 1.4.4.
- [Foundry](https://getfoundry.sh) 1.8.6 (`forge`, `cast`, `anvil`). Every script calls it by path:
  `$FOUNDRY_BIN`, default `~/.foundry/bin`.
- `jq`, for the exit kit's self-test; `node`, for one test of the Vercel Function (`NODE_BIN`).

## The contract libraries

`contracts/lib` is not in the repository. Fetch the three libraries, pinned as the CI gate
(`.github/actions/setup/action.yml`) pins them: the two Core and its tests build against, and
Uniswap v4-core, whose types AHandSignals imports (Core does not):

```sh
mkdir -p contracts/lib
git clone --depth 1 --branch v1.16.2 https://github.com/foundry-rs/forge-std contracts/lib/forge-std
git clone --depth 1 --branch v5.6.1 https://github.com/OpenZeppelin/openzeppelin-contracts contracts/lib/openzeppelin-contracts
git clone --depth 1 --branch v4.0.0 https://github.com/Uniswap/v4-core contracts/lib/v4-core
```

`contracts/lib/` is ignored by git, and nothing under it is ever staged or committed.

## Install and check

```sh
bun install --frozen-lockfile
bun run check
```

`bun run check` is the whole gate, the same steps as CI: Core's source unchanged byte for byte, the
typecheck, `forge build`, the ABI package equal to the build, every forge test, the SDK vectors and
gas fixtures unchanged after Core rewrote them, the exit kit's self-test, the tests of every package
and app, and the web app's build. Each step is also a script of its own in `package.json`
(`test:sdk`, `test:web`, `test:view` and the rest). `infra/gate/gate.ts` runs them: the steps that
rewrite generated files first, then the rest in lanes side by side, each step's output printed
whole when it ends, and a table of the times at the end. The stand's tests take slots 6 and 7
(`STAND_TEST_SLOTS="a,b"` picks others).

## The local stand

A stand is a whole aHand on this computer: anvil with its clock 40 days ahead, Core and the test
contracts deployed, a test relay, and the built app served by the view server.

```sh
bun run stand up --slot 3            # --dev runs the Vite dev server instead of a build
bun infra/stand/seed.ts --slot 3     # fixture Hands for every screen state (each run a new set)
bun run stand status --slot 3        # --json for the machine-readable form
bun run stand down --slot 3          # or --all
```

Ten stands can run side by side, one per slot (0 to 9, default `STAND_SLOT`, else 0); each slot owns
four ports and the folder `infra/stand/.run/<slot>/` (`stand.json` names its site, RPC and relay). The
ports (`infra/stand/ports.ts`):

| | chain (anvil) | relay | site | dev server |
|---|---|---|---|---|
| fixed layout | 18545 + 10s | 18547 + 10s | 18300 + 10s | 18301 + 10s |
| `STAND_PORT_BASE=B` | B + 10s | B + 10s + 1 | B + 10s + 2 | B + 10s + 3 |

`STAND_PORT_BASE` (1024 to 65000) moves every slot when the fixed ports are taken; every command that
touches a slot must see the same value. `bun run stand stop|start --slot N <service>` stops or starts
one service of a slot, and `bun run stand build --slot N` rebuilds its app.

## Test ports

The tests that start their own chains, relays or servers read these variables for their ports:

| Variable | Tests | Default |
|---|---|---|
| `SDK_TEST_PORT_BASE` | `packages/sdk` (B to B + 3) | 15051, 15052, 16201, 16202 |
| `DELIVER_TEST_PORTS` | `packages/deliver` | 15120-15149 |
| `RELAY_TEST_PORTS` | `infra/relay` | 15100-15119 |
| `NOTIFY_TEST_PORTS` | `apps/notify` (a relay and a stand-in for a Farcaster client) | 15150-15159 |
| `HAND_TEST_PORT_BASE` | `apps/web` chain, wallet and outbox tests (B to B + 4) | 16110, 16111, 16112, 25051, 19060 |
| `RAISE_TEST_PORT` | `apps/web` raise flow | a free port |
| `VERCEL_TEST_PORT` | `apps/web/tests/vercel.test.ts` | a free port |
| `TOOLS_TEST_PORT_BASE` | `tools` (from B up) | 18350 |
| `STAND_TEST_SLOTS` | `infra/stand` (two slots it brings up and down) | 6,7 |
| `FIXTURES_TEST_PORT`, `STAND_STATIC_TEST_PORT` | `infra/stand` | 16060, 16001 |
| `SELFTEST_PORT` | `contracts/exit/selftest.sh` | first free of 18945-18954 |

The view server's own tests (`apps/view`) take free ports. The server itself reads `VIEW_PORT`
(default 8080) with the rest of its `VIEW_*` settings ([view server](docs/view.md)).

## Browser suites

The Playwright suites in `tests/e2e` run against a running stand, by hand (CI does not run them).
Chromium only; the first time, `bunx playwright install chromium`. For the guards and the whole suite
bring the stand up with `--count`, so the app sends its [numbers](docs/count.md) as the public build
does: on a stand without it the guards that read them fail.

```sh
bun infra/stand/stand.ts up --slot 3 --count                     # and the same for each slot of STAND_SLOTS
STAND_SLOT=3 bunx playwright test tests/e2e/smoke                # one file per screen and flow
STAND_SLOT=3 bunx playwright test tests/e2e/guards               # a11y, fail-closed, hygiene, counts, Russian, the wall clock
STAND_BASE_URL=http://127.0.0.1:18330 bunx playwright test ...   # any served build instead of a slot
STAND_SLOTS=3,4 bunx playwright test tests/e2e                     # the whole suite, one worker per stand
```

The site comes from the slot's `stand.json`, so a stand on `STAND_PORT_BASE` needs nothing more.
One stand is one chain, so its spec files run one at a time. With `STAND_SLOTS` (stands up on
each slot first) every worker takes a slot of its own and the files are shared out among them;
two stands about halve the suite's time.
The default project is `phone` (390×844); `--project desk` adds 1280×800. Each spec file that needs a chain seeds its
own fixtures and names the slot or the URL it was written for in its header. Also there:
`clock.spec.ts`, `drill.spec.ts`, `shots.spec.ts` and `lens-shots.spec.ts` (screenshots), and
`bun tests/e2e/fork/run.ts`, which proves the public test build on a local fork of Base Sepolia.

User scenarios, a Hand's whole life and the first loop among them, are played by the demo engine
in `tests/demo` (its README): several people at once in the browser, the same scenario as a test, a
live show (`bun run show <scenario>`, `--ru` in Russian) and an entry of `tests/demo/CATALOGUE.md`;
`bun tests/demo/atlas.ts` pictures every screen in every seeded state.

## Where to read on

- [docs/how-it-works.md](docs/how-it-works.md): one Hand from raise to thanks, step by step.
- [docs/core.md](docs/core.md): the contract, its functions, events, errors and check order.
- [docs/app.md](docs/app.md): the web app, `apps/web`.
- [packages/sdk/README.md](packages/sdk/README.md): using the SDK: a whole round in one program, and every name by role.
- [docs/sdk.md](docs/sdk.md): how the SDK, `packages/sdk`, works.
- [docs/links.md](docs/links.md): the link format, and the command-line tool `tools/ahand.ts`.
- [docs/delivery.md](docs/delivery.md): how an answer reaches the raiser over Nostr relays.
- [docs/count.md](docs/count.md): the numbers the app sends to its own site, `apps/count`.
- [docs/view.md](docs/view.md): the view server for link previews, `apps/view`.
- [docs/public-test-deployment.md](docs/public-test-deployment.md): how the site is served, and the build against Base Sepolia.
- [docs/watch.md](docs/watch.md): the watcher of the public site and of the money in Core, `infra/watch`.
- [docs/limits.md](docs/limits.md): what Core, the token and this site can't promise.
- [docs/defaults.md](docs/defaults.md): the choices the app makes that Core leaves open.
- [docs/deploy.md](docs/deploy.md): how Core gets its address, and checking that it is this Core.
- [docs/runbook.md](docs/runbook.md): what still works when a part is down.
- [docs/app-duties.md](docs/app-duties.md): what Core leaves to any app, with the code and tests that meet it.
- [docs/without-the-site.md](docs/without-the-site.md): moving money with `exit.html`, `ahand.sh` or a block explorer.
- [docs/evidence.md](docs/evidence.md): which check shows each property, and what it does not show.
- [docs/glossary.md](docs/glossary.md): one concept, one word, in English and Russian.
- [contracts/exit/README.md](contracts/exit/README.md): getting money out with nothing but `cast`.
- [CONTRIBUTING.md](CONTRIBUTING.md): building, checking, and the rules for text and commits.
- [SECURITY.md](SECURITY.md): reporting a vulnerability.

## Licences

The contracts (`contracts`), the SDK (`packages/sdk`), the ABI package (`packages/abi`), the delivery
package (`packages/deliver`) and the command-line tools (`tools`) are under the MIT licence, the root
`LICENSE`, which holds for every part without a `LICENSE` of its own. The web
app (`apps/web`), the view server (`apps/view`), the notify and count servers (`apps/notify`,
`apps/count`), the preview card (`packages/card`), the local stand (`infra/stand`), the test relay
(`infra/relay`), the configuration of aHand's own relay (`infra/own-relay`), the watcher
(`infra/watch`) and the demo engine (`tests/demo`) are under the GNU Affero General Public License,
version 3 only (AGPL-3.0-only); each of them carries its `LICENSE` file.
The whitepaper (`docs/whitepaper`, its text and figures, and the copies the web app builds from them
in `apps/web/public/paper` and `apps/web/src/screens/paper/content.*.ts`) is under Creative Commons
Attribution 4.0 International (CC BY 4.0); the scripts in `docs/whitepaper/tools` are under the MIT licence.
The code and fonts of others that the builds carry, and their licences, are in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
