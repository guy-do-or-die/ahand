# What the hackathon added, by area

ETHGlobal Agentic Markets, Continuity track. Everything below comes from git:
`git diff --stat pre-agentic-markets..HEAD` and `git log --oneline pre-agentic-markets..HEAD` on the branch `am`. The tag
`pre-agentic-markets` is `bdd6de08` (3 Dec 16:29 UTC), aHand as it stood before the hackathon.

- **622 commits**, 4 Dec to 6 Dec.
- **512 files** changed: 174 added, 325 modified, 9 renamed, 4 deleted.
- **+41,354 / −3,770 lines.**
- Of these, 7 commits (`bdd6de08...0f4129e3`, all 4 Dec) were site work inside the window, before
  the mod. The submission itself is `0f4129e3...am`: 615 commits, 444 files, +40,451 / −3,143. The
  README's table gives both compare links.

What existed before, and stays the base: **Core** (`AHandCore`: raise, give, thank, refund),
**Tip** and **Signals** (thanks, Downs, Replies) on Base Sepolia, the SDK, the Nostr delivery, the
link preview service, and **the plain app** (raise, give, thank, my Hands, the lens) at ahand.in.
The hackathon adds the opt-in **guarded Hand**: answers sealed to the raiser's mod, an agent in a
TEE that checks them and shows the raiser content-free cards before anyone is paid.

## Lines by area

| Area | Files | Lines |
| --- | ---: | --- |
| `apps/mod` (new) | 74 | +12,409 |
| `apps/web` | 201 | +8,636 / −1,232 |
| `contracts` | 49 | +6,792 / −1,233 |
| `packages/sdk` | 38 | +4,130 / −532 |
| `tools` | 21 | +2,730 / −20 |
| `tests/mod-eval` (new) | 4 | +1,513 |
| `tests/demo` | 23 | +1,197 / −99 |
| `docs` | 26 | +1,013 / −163 |
| `periphery` (new) | 4 | +885 |
| `infra/stand` | 9 | +839 / −25 |
| `packages/deliver` | 9 | +315 / −28 |
| `apps/view` | 13 | +245 / −164 |
| `packages/abi`, `packages/card` | 10 | +202 / −98 |
| `tests/e2e` | 24 | +160 / −161 |
| `README.md`, CI, lock, root | 6 | +287 / −15 |

## Contracts

- `contracts/src/guard/AHandGuard.sol`: a guard clone per raiser; it raises in Core and thanks only on the raiser's EIP-712 Pick or the mod's Award after the deadline.
- `contracts/src/guard/AHandGuardFactory.sol`: makes the clones.
- `contracts/src/guard/IAHandGuard.sol`: the guard's interface and raise arguments.
- `contracts/script/DeployGuard.s.sol`, `contracts/script/deploy-guard.sh`: CREATE2 deployment of the factory.
- `contracts/script/tests/deploy-guard.test.ts`: checks the deploy script.
- `contracts/deployments/84532-guard.json`: the factory on Base Sepolia.
- `contracts/test/Guard.t.sol`: the guard's tests, with fork tests against Circle's USDC.
- `contracts/test/Core.oda.t.sol`, `contracts/test/Tip.oda.t.sol`, `contracts/test/Oda1280.t.sol`, `contracts/test/Oda1280Swap.t.sol`: findings of outside and automated reviews pinned as tests.
- `contracts/src/AHandCore.sol`: withdraw in parts above a token's transfer cap (+19 / −9). Core was redeployed for it (`d7adda25`); the old Core is in `contracts/deployments/history.md`.
- `contracts/src/AHandSignals.sol`, `contracts/src/AHandTip.sol`: renames (objection becomes Down, asker becomes raiser) and review fixes.
- `periphery/script/RegisterAhandEth.s.sol`: registers `ahand.eth` on ENSv2, Ethereum Sepolia.

## The mod (`apps/mod`, all new)

- `apps/mod/src/main.ts`: one process, its keys in RAM, no disk.
- `apps/mod/src/api.ts`: the HTTP types the service, SDK, CLI and page share.
- `apps/mod/src/http.ts`: the public HTTP API; every answer signed by the mod's key.
- `apps/mod/src/keys.ts`: the mod's keys.
- `apps/mod/src/tee.ts`: the TDX quote that binds the keys to the running code.
- `apps/mod/src/engine.ts`: the core as the service calls it.
- `apps/mod/src/rule.ts`: a guarded Hand's rule, checked by code at `POST /v1/rules`.
- `apps/mod/src/gate.ts`: the probe gate, one model call that classes each check.
- `apps/mod/src/suggest.ts`: checks suggested for a question before the raise, rate-limited.
- `apps/mod/src/sieve.ts`: the model-free stages: size, deadline, duplicates, junk, counters.
- `apps/mod/src/fields.ts`: hidden facts as one-value fields, compared by code only.
- `apps/mod/src/observe.ts`: what is observed about an answer, by code and by the model's enum-only schema.
- `apps/mod/src/model.ts`: the model, Phala ACI in a GPU TEE, Venice E2EE as fallback.
- `apps/mod/src/stub.ts`: the stand-in model for stands and tests, no network.
- `apps/mod/src/verdict.ts`: the verdict as a pure function.
- `apps/mod/src/cards.ts`: the raiser's card, built from enums and counters, never the answer's text.
- `apps/mod/src/phrases.ts`: the phrase table, the only source of a card's words.
- `apps/mod/src/leak.ts`: rules against leakage through the card.
- `apps/mod/src/rank.ts`: ranking of cards.
- `apps/mod/src/mine.ts`: the helper sees their own card.
- `apps/mod/src/revise.ts`: one revision per helper.
- `apps/mod/src/award.ts`: payment and reveal; the award after the deadline.
- `apps/mod/src/chain.ts`: the chain reads and the mod's own transactions.
- `apps/mod/src/nostr.ts`: listens for sealed answers, sends only the reveal.
- `apps/mod/src/ens.ts`, `apps/mod/src/ensname.ts`, `apps/mod/src/spawn.ts`: ENS names per Hand and rules that name a person by ENS name.
- `apps/mod/src/log.ts`: a logger of codes and numbers only.
- `apps/mod/scripts/`: the reproducible compose, preflight, measurements, one real model call, deploy.
- `apps/mod/Dockerfile`, `apps/mod/compose.yml`, `apps/mod/enclave/`: the image for the Phala CVM.
- `apps/mod/tests/`: the mod's unit and service tests.

## SDK and delivery

- `packages/sdk/src/guard.ts`: the mod's wire types a helper's app reads.
- `packages/sdk/src/quote.ts`: checks the mod's fresh TDX quote, with Phala's and Intel's collateral services in turn.
- `packages/sdk/src/guard-names.ts`, `packages/sdk/src/ens.ts`, `packages/sdk/src/ensname.ts`: the ENS names a guarded Hand is found and checked by.
- `packages/sdk/src/abi-guard.ts`: the guard and factory ABIs.
- `packages/sdk/src/down.ts`: Downs in Signals (renamed from `objection.ts`).
- `packages/deliver/src/sealed.ts`: a payload sealed to the mod with NIP-44 v2.
- `packages/deliver/src/nip98.ts`: NIP-98 HTTP auth for the mod's API.

## Web

- `apps/web/src/screens/raise/mod-piece.tsx`: the Mod piece of /raise, off by default.
- `apps/web/src/screens/raise/guarded.ts`, `apps/web/src/screens/raise/rule.ts`, `apps/web/src/screens/raise/send.ts`: raising a guarded Hand from that piece.
- `apps/web/src/screens/give/Guarded.tsx`: what a guarded Hand asks of an answer, before the helper writes.
- `apps/web/src/screens/give/seal.ts`: the answer sealed to the mod.
- `apps/web/src/screens/give/OwnCard.tsx`, `apps/web/src/screens/give/own-card.ts`: the helper's own card.
- `apps/web/src/screens/guarded/`: the raiser's page `/g/<hand>`: status, counters, cards, reveal, restart log and ENS roles under the lens.
- `apps/web/src/screens/consent/`: /consent, where the person a rule names by ENS name says "it's me".
- `apps/web/src/screens/down/`: the 👎 screen, renamed from the objection screen.
- `apps/web/src/chain/hand-path.ts`, `apps/web/src/chain/paths.ts`: paths without the site's own chain and Core.
- `apps/web/src/screens/landing/en.ts`, `apps/web/src/screens/landing/ru.ts`: landing lines on the AI moderator.
- `apps/web/src/config/ethereum-sepolia.json`: the names' chain.
- `apps/view/src/tags.ts`: the site's own preview card.

## Tools

- `tools/guard.ts`: a guarded Hand from the command line: raise, pick, award.
- `tools/mod/scenario.ts`: demo people answer a Hand.
- `tools/mod/attack.ts`: reverting attacks sent as real transactions.
- `tools/mod/flood.ts`: a flood of junk answers, local relays only.
- `tools/mod/fork.ts`: a guarded Hand on an anvil fork.
- `tools/mod/asker-cannot-open.ts`: shows the raiser's key cannot open an answer sealed to the mod.
- `tools/mod/lib.ts`, `tools/mod/hands/`: shared helpers and demo Hands.
- `tools/ens-mod.mjs`: reads and checks the ENS tree of guarded Hands, read-only.

## Infra and stand

- `infra/stand/mod.ts`: the mod in operator mode on a stand slot, and a whole guarded round.
- `infra/stand/guard-factory.ts`: the guard factory beside the slot's Core, pinned in the build.
- `infra/stand/model.ts`: which model the stand's mod uses.
- `infra/stand/ports.ts`: a port for the mod; `infra/stand/stand.ts`, `infra/stand/seed.ts` wire it in.

## Tests

- `tests/demo/scenarios/guarded.ts`: a guarded Hand on the stand, raised on /raise.
- `tests/demo/scenarios/guarded-revision.ts`: the helper sees their card and revises once.
- `tests/demo/scenarios/mod-pitch.ts`: the pitch video's scenario.
- `tests/mod-eval/`: the mod core on labelled answers; results in `tests/mod-eval/RESULTS-code.md`.
- `tests/e2e/`: specs updated for the renames and new paths.
- `apps/web/src/screens/give/flow-guard.test.ts`, `apps/web/src/screens/guarded/guarded.test.ts`, `apps/web/src/screens/raise/guarded.test.ts`: the guarded screens.
- `tools/tests/guard.test.ts`, `packages/sdk/tests/guard.test.ts`, `packages/sdk/tests/quote.test.ts`: the CLI and SDK parts.

## Docs

- `docs/guard.md`: the guarded Hand: sealed answers and the mod.
- `docs/hackathon/PLAN.md`: the weekend plan, cut lines, who built what.
- `docs/hackathon/AI.md`: how AI was used.
- `docs/hackathon/EVAL.md`: how well the mod ranks answers.
- `docs/hackathon/PROMPTS.md`: the prompts behind the work.
- `docs/hackathon/INVENTORY.md`: this page.
- `README.md`: the hackathon section, the pre-existing/new split and compare links.
- `docs/glossary.md`, `docs/sdk.md`, `docs/app.md`, `docs/limits.md`, the whitepaper: updated for the mod and the renames.
