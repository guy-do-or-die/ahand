# aHand

aHand lets someone ask for help and put a reward behind the request. The request travels as a link
from person to person; each person who passes it on can keep a share of the reward, and whoever
helps sends an answer back along the route. When the raiser says thanks, one call to the contract pays
the giver and everyone on the route at once; without thanks, the whole reward goes back to the raiser
after the end date. The contract (`contracts/src/AHandCore.sol`, "Core") holds the rewards and does
the arithmetic; the web app, the SDK and the command-line tool are ways to talk to it, and none of
them is needed to get money out.

## State

- Core is on Base Sepolia, a test network: its address and block are in
  [`contracts/deployments/84532.json`](contracts/deployments/84532.json), and anyone can check that
  the code there is the Core this tree builds ([deploy](docs/deploy.md)). It is on no main network.
- Core is unaudited. What it can't promise, by design: [limits](docs/limits.md).
- The app is served against Base Sepolia as a test site ([public test deployment](docs/public-test-deployment.md)).
  Its rewards are in test USDC, which is worth nothing.
- The hackathon branch `am` runs on Ethereum Sepolia instead, by one switch in
  `apps/web/deploy.ts`: Core there is the build after the audit fixes (`withdraw` takes an amount),
  not the Core on Base Sepolia, so it has its own CREATE2 address, `0xA04fBac5B6e3DB6f4a2e077A79452C8C460eb9A7` (its
  deployment record joins `contracts/deployments/` once it is deployed there), and Circle's test
  USDC.

## aHand mod (ETHGlobal Agentic Markets)

A raiser reads an answer before saying thanks, so a raiser can read it and take the reward back
at the expiry. aHand mod closes that with an opt-in **Hand with a mod** (a guarded Hand): answers
are sealed not to the raiser but to **the mod**, the raiser's own moderator: an agent in an Intel
TDX enclave on Phala that holds the answers for moderation.
The mod checks each answer against a rule fixed at the raise (hidden facts, such as a pet's name,
compared by code; a model in a TEE may only veto), shows the raiser cards that carry no content,
and the raiser's guard clone pays on the raiser's Pick, or, if the raiser vanished, on the mod's
Award, which anyone may ask the mod for after the deadline (`tools/guard.ts award`; no timer
calls it yet). The words open only after one transaction paid the helper and everyone who passed
the link on. ENS (ENSv2) is where anyone finds the mod and checks it: `mod.ahand.eth`, one name per
guarded Hand (such as `h11155111-a04fbac5-7.mod.ahand.eth`), a public map of who may write which
record. Everything lives on one chain, Ethereum Sepolia: Core, the guards, USDC and the names.
How it works and what it can't promise: [docs/guard.md](docs/guard.md). The raiser's page `/g/`
shows the status, the counters and the cards, signs the Pick and opens the checked reveal; the
command line does the same with `tools/guard.ts` (`pick`, `reveal`) and asks for the Award (`award`).
A raiser may also name the person sought by ENS name: that person confirms the answer with their
name's account on `/consent`, and the mod checks the name on Ethereum mainnet, read only, among
decoys; only an answer the person confirmed is awarded.

**Why one chain.** With the money and the names side by side, the guard reads the Hand's ENS name
on chain when the mod's Award pays, through a swappable reader (`ENSv2HandNameReader`, by the
UniversalResolver): remove the name, or point it at another key, and the Award reverts with
`NameGone`. The raiser's Pick and the refund never touch ENS. Base stays one configuration switch
away, with another reader (Durin's names on Base, for example). On a main network this does not
carry over as it is: a thank over three Shakes costs about $0.003 on Base and from $0.09 to $13 on
Ethereum ([the whitepaper's table](docs/whitepaper/whitepaper.en.md)), so production would keep the
money on Base and the names on Ethereum, and the guard could no longer read the name itself until
names live next to Core. The on-chain name check is a property of this one-chain demo.

Track: Continuity. Partner prize: ENS, Best Integration of AI Agents with ENSv2. Live: the branch's
site, am.ahand.in, on test networks with test USDC.

### Before and during the weekend

| What | Commits | Claimed |
|---|---|---|
| aHand as it stood before the hackathon: Core, the SDK, the app, the site | up to `bdd6de08` (3 Dec 16:29 UTC), tag `pre-agentic-markets` | no |
| Registering `ahand.eth` on ENSv2 Sepolia, inside the window | `c57f12b7` (author date 3 Dec 21:39 UTC; its hash changed when the branch was rebased) and `7f5021a3` | yes |
| Work on the site inside the window, before aHand mod: bare addresses under `/h/`, paths without the site's chain, the site's own card | [`bdd6de08...0f4129e3`](https://github.com/guy-do-or-die/ahand/compare/bdd6de08...0f4129e3): `07f956ed`, `a3bd2b60`, `287ffb52`, `1d1ac187`, `0cb1e0fc`, `d95ee1f0`, `0f4129e3`, all 4 Dec | no |
| This submission: the guard, the mod, the names, the guarded give, the demo | [`0f4129e3...am`](https://github.com/guy-do-or-die/ahand/compare/0f4129e3...am) | yes |

Parallel sessions worked on their own branches; their commits were replayed one by one onto `am`
as a linear history, so each step is its own commit. How AI was used, in building it and inside
the product: [docs/hackathon/AI.md](docs/hackathon/AI.md); the plan and
the prompts: [PLAN.md](docs/hackathon/PLAN.md), [PROMPTS.md](docs/hackathon/PROMPTS.md).

### How the weekend went

- **3–4 December.** The window opens, with aHand as it stood at `bdd6de08` (3 Dec 16:29 UTC).
  `ahand.eth` is registered on ENSv2 Sepolia; research on ENSv2 (registries, resolvers, roles) and
  on the hackathon's rules and prizes.
- **4–5 December.** A review of aHand's weaknesses, and the choice of what to build: the Hand with a
  mod.
- **5 December.** Built by parallel AI sessions, each on its own files; an adversarial review of the
  branch; the move to one chain, Ethereum Sepolia, so the guard checks the Hand's name itself.

### Where each value lives

| In code (the SDK and the mod's image) | In the compose the quote attests (ENS must agree) | From ENS at run time |
|---|---|---|
| the root `ahand.eth` and the mod's name `mod.ahand.eth`; the UniversalResolver; the pin of compose hashes and OS measurements, the security anchor, since the name's owner can rewrite records; the card's phrase table | Core, the guard factory, USDC, the guard's implementation (and the name reader built into it) | the mod's gas key (`addr(60)`), its endpoint (ENSIP-26), the restart log `ahand.instance` (a hint), the spawner, the allowed compose hashes, the demo Hand, the token, each guarded Hand's name, the ERC-8004 link (ENSIP-25) |

The quote is what makes the mod trustworthy; ENS is how any wallet or agent finds it and checks that
nobody swapped it, without code of ours in between.

### Where it is in the tree

- The guard, one clone per raiser, and its ENS name reader: `contracts/src/guard/`.
- The mod, its service and its core: `packages/mod`; its HTTP interface:
  `packages/mod/src/api.ts`.
- ENS names and record keys: `packages/sdk/src/guard-names.ts`; the per-Hand name spawner:
  `periphery/`.
- The demo scripts: `tools/mod/` ([what each shows](tools/mod/README.md)).

### Honest limits

- The mod is an oracle: trust rests on Intel TDX, the image's measurements, the SDK's pin and the
  model's TEE. The model gateway sees an answer's text, with the hidden values removed first.
- It is not zero knowledge. "Passed" means "knows the fact", not "is the person".
- The raiser can still refund or pay a puppet; the Award after the deadline protects against a
  raiser who vanished, not a clever one, and only if someone asks the mod for it before the expiry:
  nothing triggers it on its own yet. A restart of the mod refunds every open guarded Hand.
- One person holds every root today: the ENS name, the Phala account, the site's deployment.
- ENSv2 on Sepolia is a pre-release; ENSIP-25 and 26 are drafts. The guard's name reader pins
  ENSv2's UniversalResolver, an upgradeable proxy on ENS's side: an upgrade there, or the Sepolia
  pre-release being deployed anew, would stop the mod's Awards on live Hands (Picks and refunds keep
  working), and a new reader means a new guard factory.
- On Base Sepolia the live Core predates the audit fixes' `withdraw` with an amount, so a guard
  deployed against it cannot use `withdrawPending` there; only a Core after the audit fixes can.
- A rule that names a person reads Ethereum mainnet, which has no ENSv2 yet: a .eth name's life
  comes from the old registrar. A holder change and back between the raise and the answer is not
  seen. The RPC sees a batch of 16 names, not which one is sought.
- The owner of `ahand.eth` stays the root of `mod.ahand.eth`: the public role graph shows the owner
  as root and the mod's gas key as the only writer below it. The owner can still change records or
  a Hand's name; the helper's check turns any such change into a refusal, not a redirect.

The full list: [docs/guard.md](docs/guard.md#honest-limits).

### Predecessors

- Arrow's information paradox (1962): a buyer cannot value information without seeing it, and once
  seen it need not be bought.
- "NDAI Agreements" (Stephenson, Miller, Sun, Annem, Parikh, 2025,
  [arXiv:2502.07924](https://arxiv.org/abs/2502.07924)): AI agents in TEEs as an "ironclad NDA"
  for disclosure without appropriation.
- Escrow with an evaluator in the style of ERC-8183, named in the hackathon's partner pages.

What differs here: the answer is sealed even from the one who pays; the evaluator can choose
nothing but which signed Give is thanked and cannot redirect the money; the payout is split along
the chain of people who passed the request on. Short-lived names with a right to one record are not
new on ENS; what is new is what the names point to.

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
Chromium only; the first time, `bunx playwright install chromium`.

```sh
STAND_SLOT=3 bunx playwright test tests/e2e/smoke                # one file per screen and flow
STAND_SLOT=3 bunx playwright test tests/e2e/guards               # a11y, fail-closed, hygiene, Russian, the wall clock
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
- [docs/sdk.md](docs/sdk.md): the SDK, `packages/sdk`.
- [docs/links.md](docs/links.md): the link format, and the command-line tool `tools/ahand.ts`.
- [docs/delivery.md](docs/delivery.md): how an answer reaches the raiser over Nostr relays.
- [docs/view.md](docs/view.md): the view server for link previews, `apps/view`.
- [docs/public-test-deployment.md](docs/public-test-deployment.md): the build served on Base Sepolia.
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
package (`packages/deliver`) and the command-line tools (`tools`) are under the MIT licence. The web
app (`apps/web`), the view server (`apps/view`), the preview card (`packages/card`), the local stand
(`infra/stand`), the test relay (`infra/relay`) and the demo engine (`tests/demo`) are under the GNU
Affero General Public License, version 3 only (AGPL-3.0-only); each of them carries its `LICENSE` file.
The whitepaper (`docs/whitepaper`, its text and figures, and the copies the web app builds from them
in `apps/web/public/paper` and `apps/web/src/screens/paper/content.*.ts`) is under Creative Commons
Attribution 4.0 International (CC BY 4.0); the scripts in `docs/whitepaper/tools` are under the MIT licence.
The code and fonts of others that the builds carry, and their licences, are in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
