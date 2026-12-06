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
- The hackathon branch `am` is served at am.ahand.in on the same chain and Core, with guarded Hands
  on ([aHand mod](#ahand-mod-ethglobal-agentic-markets)).

## aHand mod (ETHGlobal Agentic Markets)

A raiser reads an answer before saying thanks, so a raiser can read it and take the reward back at
the expiry. aHand mod closes that with an opt-in **Hand with a mod** (a guarded Hand): answers are
sealed not to the raiser but to **the mod**, the raiser's own moderator, an agent in an Intel TDX
enclave on Phala Cloud that holds the answers for moderation.

The mod checks each answer against a rule fixed at the raise (hidden facts, such as a pet's name,
compared by code; a model in a TEE may only veto) and shows the raiser cards that carry no content.
The raiser's guard clone pays on the raiser's Pick, which the mod relays, or, if the raiser
vanished, on the mod's Award, which anyone may ask the mod for after the deadline
(`tools/guard.ts award`; no timer calls it yet). The words open only after one transaction paid the
helper and everyone who passed the link on. How it works and what it can't promise:
[docs/guard.md](docs/guard.md).

The mod takes 1% of the reward through the first pass of the link: the raise passes the link on
once, to the mod's J_id, before it is published, and Core pays that share at the thank like any
pass-on margin, so the mod earns only when the Hand is thanked. It does not pay for the enclave's
rent on Phala or the model's calls yet ([the mod's share](docs/guard.md#the-mods-share)).

Track: Continuity, with no partner prize.

### Where it runs

Everything is on Base Sepolia (chain 84532), the test network aHand already lives on:

| What | Address |
|---|---|
| Core, the Core this tree builds | `0xA04fBac5B6e3DB6f4a2e077A79452C8C460eb9A7` |
| Tip, over that Core | `0xe12Cc0ced85226da8b88d1045d6b21474ab688d6` |
| Signals, over that Core (owner `0x830bc5551e429DDbc4E9Ac78436f8Bf13Eca8434`) | `0x5C61C80cC9CCA752f80dfE5781d4972963A82d1A` |
| The guard factory | `0xCD7650Cf06d6E544ebCB75411236EC185E47cBe1` |
| The guard's implementation, which every clone copies | `0x53727bb5A0b7ed66c76b6f3AC4C36BABf8f5b89a` |
| USDC, Circle's test USDC | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` |
| J_id, the mod's gas key | `0xe582c074684e29Eae0cC5c6Be7EBD7502D92a204` |

The records: [`84532.json`](contracts/deployments/84532.json),
[`84532-signals.json`](contracts/deployments/84532-signals.json),
[`84532-guard.json`](contracts/deployments/84532-guard.json).

- **The mod** runs in a Phala Cloud TDX CVM, app id `acda32cd1c82ea4a66227314985e4b11512480b3`, at
  <https://acda32cd1c82ea4a66227314985e4b11512480b3-8080.dstack-pha1-prod5.phala.network>. Its code
  is `apps/mod`; the docker compose it runs is [`apps/mod/compose.yml`](apps/mod/compose.yml), and
  the measurements a helper's app accepts are pinned in
  [`packages/sdk/src/quote.ts`](packages/sdk/src/quote.ts).
- **The model** behind the veto is `google/gemma-4-31b-it` (the compose's `MODEL_ID`) through
  Phala's confidential inference, in a GPU TEE, with a signed receipt for every call.
- **The site**, <https://am.ahand.in>, pins the mod's records in its build (`guard.pinned` in
  [`apps/web/src/config/base-sepolia.json`](apps/web/src/config/base-sepolia.json): the guard
  factory, the mod's origin and J_id). `/raise` with its Mod piece on checks the mod's quote, asks
  its gate about the checks, then raises a guarded Hand, the helper's `/give` runs the check before sealing, and the raiser's page `/g/`
  shows the cards, signs the Pick and opens the checked reveal. `tools/guard.ts` does the same from
  the command line, off a stand with `--rpc`.

### Check it yourself

1. **The running image.** `bun apps/mod/scripts/measure.ts <the mod's origin> --compose
   apps/mod/compose.yml` asks the mod for a quote over a fresh nonce and checks it: Intel's root
   through Phala's PCCS (Intel's PCS when it does not answer), TCB up to date, not a debug TD, RTMR0–3 replayed from the event log, the
   compose hash equal to `sha256(app_compose)`, exactly two encrypted variables, and the docker
   compose byte for byte `apps/mod/compose.yml`. The MRTD, RTMR0–2 and compose hash it prints are
   the ones `quote.ts` pins.
2. **The compose is this source.** `bun apps/mod/scripts/compose.ts --check apps/mod/compose.yml
   --model aci --freeze-at 1796536800` rebuilds the compose inside the pinned `oven/bun` image
   (Docker needed) and compares it byte for byte with the compose the mod runs.
3. **The contracts are this source.** Sourcify holds an exact match, creation and runtime, of each:
   [Core](https://repo.sourcify.dev/84532/0xA04fBac5B6e3DB6f4a2e077A79452C8C460eb9A7),
   [Tip](https://repo.sourcify.dev/84532/0xe12Cc0ced85226da8b88d1045d6b21474ab688d6),
   [Signals](https://repo.sourcify.dev/84532/0x5C61C80cC9CCA752f80dfE5781d4972963A82d1A),
   [the guard factory](https://repo.sourcify.dev/84532/0xCD7650Cf06d6E544ebCB75411236EC185E47cBe1),
   [the guard's implementation](https://repo.sourcify.dev/84532/0x53727bb5A0b7ed66c76b6f3AC4C36BABf8f5b89a).
4. **A live round on the guard with one thank.** Hand 7, the lost dog Bruno, a guarded Hand with a
   control question on the guard factory above, took two answers: the finder's met 4 of 4 checks with
   the control answer right, a scammer's failed it. The raiser's signed Thank, relayed by the mod from
   J_id, is [`0x29097ac9…a4bda9`](https://base-sepolia.blockscout.com/tx/0x29097ac9ce859bfce45b1b0e614edcd7573ec733c882b9c9afbfeba4c7a4bda9):
   the guard's `Thanked`, then Core's `Thanked` and `Paid`, the helper's share and the mod's 1%. The
   words were revealed after it and matched the fingerprint Core holds for that Give. Hand 8 stays
   open for a week for anyone to answer.

### Names

Per-Hand ENSv2 names were built during the weekend and are off. Their contracts, which nothing
deployed uses, were then taken out of the tree and stand in the branch's history, last at
[`1936ed42`](https://github.com/guy-do-or-die/ahand/tree/1936ed42): the spawner of one name per guarded Hand
([`periphery/src/AHandSpawner.sol`](https://github.com/guy-do-or-die/ahand/blob/1936ed42/periphery/src/AHandSpawner.sol)) and the guard's name reader
([`ENSv2HandNameReader`](https://github.com/guy-do-or-die/ahand/blob/1936ed42/contracts/src/guard/ENSv2HandNameReader.sol)), with their tests. The
SDK's readers and the mod's writer are in the tree, off. The guard reads no name. The money lives on Base and
ENSv2 on Ethereum, and a guard on one chain cannot read a name on the other, so a name would add no
security: the quote and the build's pins are what make the mod trustworthy. Names would serve
discovery, letting any wallet or agent find the mod and its records, never authority. The guard
factory on Base Sepolia has no name reader, and the site reads nothing from ENS.

One use of ENS stays: a raiser may name the person sought by an ENS name. That person confirms the
answer with their name's account on `/consent`, and the mod checks the name on Ethereum mainnet,
read only, among decoys; only an answer the person confirmed is awarded.

### Before and during the weekend

| What | Commits | Claimed |
|---|---|---|
| aHand as it stood before the hackathon: Core, the SDK, the app, the site | up to `bdd6de08` (3 Dec 16:29 UTC), tag `pre-agentic-markets` | no |
| Registering `ahand.eth` on ENSv2 Sepolia, inside the window | `c57f12b7` (author date 3 Dec 21:39 UTC; its hash changed when the branch was rebased) and `7f5021a3` | yes |
| Work on the site inside the window, before aHand mod: bare addresses under `/h/`, paths without the site's chain, the site's own card | [`bdd6de08...0f4129e3`](https://github.com/guy-do-or-die/ahand/compare/bdd6de08...0f4129e3): `07f956ed`, `a3bd2b60`, `287ffb52`, `1d1ac187`, `0cb1e0fc`, `d95ee1f0`, `0f4129e3`, all 4 Dec | no |
| This submission: the guard, the mod, the names (built, off, their contracts in the history at `1936ed42`), the guarded raise and give, the demo | [`0f4129e3...am`](https://github.com/guy-do-or-die/ahand/compare/0f4129e3...am) | yes |

Parallel sessions worked on their own branches; their commits were replayed one by one onto `am`
as a linear history, so each step is its own commit. How AI was used, in building it and inside
the product: [docs/hackathon/AI.md](docs/hackathon/AI.md); the plan, what was cut and the prompts:
[PLAN.md](docs/hackathon/PLAN.md), [PROMPTS.md](docs/hackathon/PROMPTS.md).

### How the weekend went

- **3–4 December.** The window opens, with aHand as it stood at `bdd6de08` (3 Dec 16:29 UTC).
  `ahand.eth` is registered on ENSv2 Sepolia; research on ENSv2 (registries, resolvers, roles) and
  on the hackathon's rules and prizes.
- **4–5 December.** A review of aHand's weaknesses, and the choice of what to build: the Hand with a
  mod.
- **5–6 December.** Built by parallel AI sessions, each on its own files; an adversarial review of
  the branch; the mod deployed on Phala; the guarded Hands on Base Sepolia with the names built and
  off; a live round paid on chain.

### Where each value lives

| In code (the SDK and the mod's image) | In the compose the quote attests | In the site's build |
|---|---|---|
| the pins of the OS measurements and the compose hash (`quote.ts`), the security anchor; the mod's name in a Hand's description, `mod.ahand.eth`, which nothing resolves while names are off; the card's phrase table | the chain and its two RPCs, Core, the guard factory, USDC, the relays, the mainnet RPC, names off, the reveal's depth, the model's gateway, the npm lock; only the model's key and J_id's key come from the encrypted environment | the guard factory, the mod's origin and J_id (`guard.pinned`), with Core and USDC; the helper's check holds the quote to them |

The quote is what makes the mod trustworthy; the site's build says which mod a helper's app talks to.

### Where it is in the tree

- The guard, one clone per raiser: `contracts/src/guard/`.
- The mod, its service and its core: `apps/mod`; its HTTP interface: `apps/mod/src/api.ts`; the
  compose writer and the measuring script: `apps/mod/scripts/`.
- The helper's check before sealing: `packages/sdk/src/guard.ts`, the quote's part in
  `packages/sdk/src/quote.ts`.
- ENS names and record keys, off: `packages/sdk/src/guard-names.ts`; the script that registered
  `ahand.eth` on ENSv2 Sepolia: `periphery/`.
- The demo scripts: `tools/mod/` ([what each shows](tools/mod/README.md)).

### Honest limits

- The mod is an oracle: trust rests on Intel TDX, the image's measurements, the SDK's pins and the
  model's TEE. Whoever runs the machine, with physical access to it, can break TDX (TEE.fail,
  DDRop).
- The model's provider reads the answer's text, with the hidden values removed first.
- Every restart of the mod draws new keys, so every open guarded Hand ends in a refund.
- The enclave installs its npm packages at start from the committed lock
  (`apps/mod/enclave/bun.lock`): the npm registry serves them, and the lock's hashes, which the
  quoted compose carries, check each one.
- The mod's rules change only with a new image: a new measurement, new pins in the SDK, a new build
  of the site.
- The mod does not yet pay for itself: J_id pays the gas of each Pick it relays and each Award, the
  operator pays for the model, and the 1% share does not yet cover its rent and model calls.
- The words wait for the thank to reach Base Sepolia's safe head, two to three minutes behind the
  latest block: a raiser waits that long after "Say thanks".
- It is not zero knowledge. "Passed" means "knows the fact", not "is the person".
- The raiser can still refund or pay a puppet; the Award after the deadline protects against a
  raiser who vanished, not a clever one, and only if someone asks the mod for it before the expiry.
- The site's build names the mod a helper's app seals to, and one person holds every root today:
  the Phala account and the site's deployment.
- A rule that names a person reads Ethereum mainnet, which has no ENSv2 yet: a .eth name's life
  comes from the old registrar. A holder change and back between the raise and the answer is not
  seen. The RPC sees a batch of 16 names, not which one is sought.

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
the chain of people who passed the request on.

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
