# aHand

aHand lets someone ask for help and put a reward behind the request. The request travels as a link
from person to person; each person who passes it on can keep a share of the reward, and whoever
helps sends an answer back along the route. When the raiser says thanks, one call to the contract
(`contracts/src/AHandCore.sol`, "Core") pays the helper and everyone on the route at once; without
thanks, the reward goes back to the raiser after the end date. The web app, the SDK and the
command-line tool only talk to Core, and none of them is needed to get money out. Core is on Base
Sepolia, a test network, unaudited ([limits](docs/limits.md)); rewards are in test USDC.

## aHand mod (ETHGlobal Agentic Markets)

Track: Continuity, with no partner prize.

- **Problem.** A raiser reads an answer before saying thanks, so a raiser can read it and take the
  reward back at the expiry.
- **The mod.** A guarded Hand seals answers not to the raiser but to the mod, an AI
  moderator: an agent in an Intel TDX enclave on Phala Cloud. It checks each answer against a rule
  fixed at the raise (hidden facts compared by code; a model in a TEE may only veto) and shows the
  raiser cards with no content. The raiser's guard clone pays on the raiser's Pick, or on the mod's
  Award after the deadline if the raiser vanished. The words open only after one transaction paid
  the helper and the route. The mod earns 1% through the link's first pass, only if the Hand is thanked.
- **One extension of many.** Core did not change: the guard is a contract on top of it, as Tip
  and Signals are, and anyone can build another the same way. And any agent can be a shaker, pass a Hand on and
  keep a share, as any person can; the mod is only one such agent, the first one we built.
- **Live:** <https://am.ahand.in> (`/raise` with the Mod piece, the helper's `/give`, the raiser's `/g/`).
  How it works and what it can't promise: [docs/guard.md](docs/guard.md).

**What to judge.** Only the mod and what it needs are this submission; Core, Tip, Signals and the
plain app are older (see "Before and during the weekend" below).

| Piece | Where |
|---|---|
| The mod: sealed inbox, checks, cards, Award, reveal | [`apps/mod/src`](apps/mod/src) (`engine.ts`, `gate.ts`, `cards.ts`, `award.ts`), image in [`apps/mod/compose.yml`](apps/mod/compose.yml) |
| The guard contract, one clone per guarded Hand | [`contracts/src/guard`](contracts/src/guard) |
| Attestation the site checks before sealing | [`packages/sdk/src/quote.ts`](packages/sdk/src/quote.ts), [`apps/mod/scripts/measure.ts`](apps/mod/scripts/measure.ts) |
| The screens: raise with the Mod switch, give, the raiser's cards | [`apps/web/src/screens/raise`](apps/web/src/screens/raise), [`give`](apps/web/src/screens/give), [`guarded`](apps/web/src/screens/guarded) |
| The measurement | [`tests/mod-eval`](tests/mod-eval), results in [EVAL.md](docs/hackathon/EVAL.md) |

**Try it.** Answer [Hand 8, a lost dog in Lisbon](https://am.ahand.in/8?d=AwHoAgkGYXV0aG9yAAAAAAAAAAAAAAAA5aFx6kILsonotiiXElvQdJL0TrEFZ3VhcmQAAAAAAAAAAAAAAADQJruR8aeMxCv_fc6mj-LOicrVBQhpbmJveC5uMX2opAQFIBiJ5-yj5vv_9Z5E4FD95J5K2gnbYdK90bpcA21vZKyZKvwT3ZV6MF5-ViV7z9AeZf4uiZlNv1udWSY80StUBm1vZC5rMQAAAAAAAAAAAAAAAAS7kZozghWbMF-rvmobVpgNfVNICXJldmVhbC5uMQHtO95QUO_-5jjCrndTZvjeQc2krwzmI0hhRcvW_FXuCXJ1bGUuaGFzaHxi55KDjHBUVKsO1Qf4tU0OMxNzPegOINS7KnPyERLxC3J1bGUucHVibGljapyFL7WBSxGiwZ6GqHNHQeh_qPCRO5yTBTL8OfENaVoFdGl0bGXGZDORNn9SOaTbY5AX5ism2TLUk81sPl4uIu7dAHVuiALNAUxvc3QgZG9nIGluIEJlbMOpbSwgTGlzYm9uOiBCcnVubywgZ2luZ2VyLCBibHVlIGNvbGxhcgoKQnJ1bm8gcmFuIG9mZiBvbiBTYXR1cmRheSBldmVuaW5nIGluIHRoZSBwYXJrIGJ5IHRoZSByaXZlciBpbiBCZWzDqW0uIEEgZ2luZ2VyIG1peGVkLWJyZWVkLCBtZWRpdW0gc2l6ZSwgd2l0aCBhIGJsdWUgY29sbGFyLiAkMSB0byB3aG9ldmVyIGZpbmRzIGhpbS4C2QV7InYiOjIsInF1ZXN0aW9uIjoiTG9zdCBkb2cgaW4gQmVsw6ltLCBMaXNib246IEJydW5vLCBnaW5nZXIsIGJsdWUgY29sbGFyXG5cbkJydW5vIHJhbiBvZmYgb24gU2F0dXJkYXkgZXZlbmluZyBpbiB0aGUgcGFyayBieSB0aGUgcml2ZXIgaW4gQmVsw6ltLiBBIGdpbmdlciBtaXhlZC1icmVlZCwgbWVkaXVtIHNpemUsIHdpdGggYSBibHVlIGNvbGxhci4gJDEgdG8gd2hvZXZlciBmaW5kcyBoaW0uIiwiY2hlY2tzIjpbeyJpZCI6ImMxIiwidGV4dCI6IkdpdmVzIGEgd2F5IHRvIHJlYWNoIHRoZW0ifSx7ImlkIjoiYzIiLCJ0ZXh0IjoiVGhlIGFuc3dlciBwcm92aWRlcyBpbmZvcm1hdGlvbiBhYm91dCBhIGdpbmdlciBkb2cgd2l0aCBhIGJsdWUgY29sbGFyIG5hbWVkIFwiQnJ1bm9cIi4ifSx7ImlkIjoiYzMiLCJ0ZXh0IjoiVGhlIGFuc3dlciByZWZlcnMgdG8gdGhlIGFyZWEgb2YgXCJCZWzDqW0sIExpc2JvblwiIG9yIHRoZSBcInBhcmsgYnkgdGhlIHJpdmVyIGluIEJlbMOpbVwiLiJ9LHsiaWQiOiJjNCIsInRleHQiOiJUaGUgYW5zd2VyIHByb3ZpZGVzIGEgbGVhZCwgYSBzaWdodGluZywgb3IgYSBtZXRob2QgdG8gcmVjb3ZlciB0aGUgZG9nLiJ9XSwiY29udGFjdCI6ZmFsc2UsInNsb3RzIjpbeyJpZCI6ImgxIiwibGFiZWwiOiJXaGF0IGlzIHdyaXR0ZW4gb24gaGlzIHRhZz8iLCJraW5kIjoid29yZCJ9XSwiZGVhZGxpbmUiOjE3OTcxNzQyMDIsImF1dG9Bd2FyZCI6dHJ1ZX0#ELSUBQgBpqzlgsB0aE4p6uDMXGvn69dQLZKiBDyeNAd05K2gKGTeys_CgUvkHxPHHRQ5QTwQARLzwJdZLFm4fxcF15BRnr_d-mTmFqRmJ_EJ8TzcnwphVJFoZGsG_VAbADo4WkUbUuDjp4zG) on the live site
(log in, write an answer, the mod checks it), or raise your own guarded Hand at <https://am.ahand.in/raise>
with the Mod switch on (a raise needs test USDC from <https://faucet.circle.com>, Base Sepolia).

## Where it runs (Base Sepolia, chain 84532)

| What | Address |
|---|---|
| Core | [`0xA04fBac5B6e3DB6f4a2e077A79452C8C460eb9A7`](https://repo.sourcify.dev/84532/0xA04fBac5B6e3DB6f4a2e077A79452C8C460eb9A7) |
| Tip | [`0xe12Cc0ced85226da8b88d1045d6b21474ab688d6`](https://repo.sourcify.dev/84532/0xe12Cc0ced85226da8b88d1045d6b21474ab688d6) |
| Signals | [`0x5C61C80cC9CCA752f80dfE5781d4972963A82d1A`](https://repo.sourcify.dev/84532/0x5C61C80cC9CCA752f80dfE5781d4972963A82d1A) |
| Guard factory | [`0xCD7650Cf06d6E544ebCB75411236EC185E47cBe1`](https://repo.sourcify.dev/84532/0xCD7650Cf06d6E544ebCB75411236EC185E47cBe1) |
| Guard implementation, which every clone copies | [`0x53727bb5A0b7ed66c76b6f3AC4C36BABf8f5b89a`](https://repo.sourcify.dev/84532/0x53727bb5A0b7ed66c76b6f3AC4C36BABf8f5b89a) |
| USDC, Circle's test USDC | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` |
| J_id, the mod's gas key | `0xe582c074684e29Eae0cC5c6Be7EBD7502D92a204` |

Each contract link is Sourcify's exact match, creation and runtime. Records:
[`84532.json`](contracts/deployments/84532.json), [`84532-signals.json`](contracts/deployments/84532-signals.json),
[`84532-guard.json`](contracts/deployments/84532-guard.json). The mod runs in a Phala Cloud TDX CVM
([`apps/mod/compose.yml`](apps/mod/compose.yml)); its model is `google/gemma-4-31b-it` through Phala's
confidential inference; the site pins the factory, the mod's origin and J_id in `guard.pinned` of
[`apps/web/src/config/base-sepolia.json`](apps/web/src/config/base-sepolia.json).

**A live round.** Hand 7, the lost dog Bruno, took two answers: the finder's met 4 of 4 checks, a
scammer's failed the control question. The raiser's Thank, relayed by the mod from J_id, is
[`0x29097ac9…a4bda9`](https://base-sepolia.blockscout.com/tx/0x29097ac9ce859bfce45b1b0e614edcd7573ec733c882b9c9afbfeba4c7a4bda9):
the guard's `Thanked`, Core's `Thanked` and `Paid`, the helper's share and the mod's 1%; the words
revealed after it matched the fingerprint Core holds. Hand 8 (above) stays open for a week for anyone to answer.

## Check it yourself

```sh
bun apps/mod/scripts/measure.ts <the mod's origin> --compose apps/mod/compose.yml   # quote: Intel root, TCB, RTMRs, compose byte for byte
bun apps/mod/scripts/compose.ts --check apps/mod/compose.yml --model aci --freeze-at 1796536800   # the compose is this source (Docker)
cast receipt 0x29097ac9ce859bfce45b1b0e614edcd7573ec733c882b9c9afbfeba4c7a4bda9 --rpc-url https://sepolia.base.org   # the live round's logs
```

The MRTD, RTMR0–2 and compose hash `measure.ts` prints are the ones
[`packages/sdk/src/quote.ts`](packages/sdk/src/quote.ts) pins; the contracts are checked by the
Sourcify links above. `tools/guard.ts` raises, gives, picks and awards from the command line;
the demo scripts: [tools/mod](tools/mod/README.md).

## Before and during the weekend

| What | Commits | Claimed |
|---|---|---|
| aHand before the hackathon: Core, the SDK, the app, the site | up to `bdd6de08` (3 Dec 16:29 UTC), tag `pre-agentic-markets` | no |
| Registering `ahand.eth` on ENSv2 Sepolia, inside the window | `c57f12b7` (rebased, hash changed) and `7f5021a3` | yes |
| Site work inside the window, before the mod: bare `/h/` addresses, paths without the chain, the site's card | [`bdd6de08...0f4129e3`](https://github.com/guy-do-or-die/ahand/compare/bdd6de08...0f4129e3), all 4 Dec | no |
| This submission: the guard, the mod, the names (built, off, last at [`1936ed42`](https://github.com/guy-do-or-die/ahand/tree/1936ed42)), the guarded raise and give, the demo | [`0f4129e3...am`](https://github.com/guy-do-or-die/ahand/compare/0f4129e3...am) | yes |

Everything new since the tag: [`pre-agentic-markets...am`](https://github.com/guy-do-or-die/ahand/compare/pre-agentic-markets...am).
Parallel sessions' commits were replayed onto `am` as a linear history. What is old and what is new,
file by file: [INVENTORY.md](docs/hackathon/INVENTORY.md). How AI was used: [AI.md](docs/hackathon/AI.md);
the plan and the prompts: [PLAN.md](docs/hackathon/PLAN.md), [PROMPTS.md](docs/hackathon/PROMPTS.md).

**Measured.** On a held-out set of 480 synthetic answers built after the last fix, the mod's checks
rank a "pay" answer above a "no" one with AUC 89.0% [84.6–92.6]; no injection met every check ([EVAL.md](docs/hackathon/EVAL.md)).

## Honest limits

- The mod is an oracle: trust rests on Intel TDX, the measurements, the SDK's pins and the model's
  TEE; whoever has physical access to the machine can break TDX.
- The model's provider reads the answer's text, with the hidden values removed first.
- Every restart of the mod draws new keys, so every open guarded Hand ends in a refund.
- It is not zero knowledge: "passed" means "knows the fact", not "is the person".
- The raiser can still refund or pay a puppet; the Award protects only against a raiser who
  vanished, and only if someone asks the mod for it before the expiry (no timer yet).
- The mod does not pay for itself yet, and one person holds every root: the Phala account and the site.

The full list: [docs/guard.md](docs/guard.md#honest-limits).

## What you need

- [Bun](https://bun.sh) 1.4.4.
- [Foundry](https://getfoundry.sh) 1.8.6 (`forge`, `cast`, `anvil`), called by path: `$FOUNDRY_BIN`, default `~/.foundry/bin`.
- `jq`, for the exit kit's self-test; `node`, for one test of the Vercel Function (`NODE_BIN`).

## Install and check

`contracts/lib` is not in the repository (and never committed); fetch it as CI does:

```sh
mkdir -p contracts/lib
git clone --depth 1 --branch v1.16.2 https://github.com/foundry-rs/forge-std contracts/lib/forge-std
git clone --depth 1 --branch v5.6.1 https://github.com/OpenZeppelin/openzeppelin-contracts contracts/lib/openzeppelin-contracts
git clone --depth 1 --branch v4.0.0 https://github.com/Uniswap/v4-core contracts/lib/v4-core
bun install --frozen-lockfile
bun run check        # the whole CI gate; each step is also its own script in package.json
```

## The local stand

A stand is a whole aHand on this computer: anvil, Core, a test relay and the built app.

```sh
bun run stand up --slot 3            # --dev for the Vite dev server
bun infra/stand/seed.ts --slot 3     # fixture Hands for every screen state
bun run stand down --slot 3          # or --all; status --slot 3 shows it
```

Slots 0 to 9 each own four ports from 18545, 18547, 18300 and 18301 plus ten times the slot
(`infra/stand/ports.ts`); `STAND_PORT_BASE` moves them all. Tests that start their own servers read
`SDK_TEST_PORT_BASE`, `DELIVER_TEST_PORTS`, `RELAY_TEST_PORTS`, `HAND_TEST_PORT_BASE`,
`RAISE_TEST_PORT`, `VERCEL_TEST_PORT`, `TOOLS_TEST_PORT_BASE`, `STAND_TEST_SLOTS` (default 6,7),
`FIXTURES_TEST_PORT`, `STAND_STATIC_TEST_PORT` and `SELFTEST_PORT`.

## Browser suites

The Playwright suites run by hand against a stand (`bunx playwright install chromium` first):
`STAND_SLOT=3 bunx playwright test tests/e2e/smoke`, then `tests/e2e/guards`, `clock.spec.ts`,
`drill.spec.ts`, `shots.spec.ts`, `lens-shots.spec.ts`, and `tests/e2e/fork` for the public build on
a fork of Base Sepolia. User scenarios live in the demo engine, [tests/demo](tests/demo/README.md).

## Where to read on

[How it works](docs/how-it-works.md) · [Core](docs/core.md) · [the app](docs/app.md) ·
[the SDK](docs/sdk.md) · [links and the CLI](docs/links.md) · [delivery](docs/delivery.md) ·
[view server](docs/view.md) · [public test deployment](docs/public-test-deployment.md) ·
[limits](docs/limits.md) · [defaults](docs/defaults.md) · [deploy](docs/deploy.md) ·
[runbook](docs/runbook.md) · [app duties](docs/app-duties.md) · [without the site](docs/without-the-site.md) ·
[evidence](docs/evidence.md) · [glossary](docs/glossary.md) · [exit with `cast`](contracts/exit/README.md) ·
[contributing](CONTRIBUTING.md) · [security](SECURITY.md).

## Licences

MIT: `contracts`, `packages/sdk`, `packages/abi`, `packages/deliver`, `tools`, and the scripts in
`docs/whitepaper/tools`. AGPL-3.0-only: `apps/web`, `apps/view`, `packages/card`, `infra/stand`,
`infra/relay`, `tests/demo`, each with its `LICENSE`. CC BY 4.0: the whitepaper (`docs/whitepaper`
and its copies in `apps/web/public/paper` and `apps/web/src/screens/paper/content.*.ts`). Others'
code and fonts in the builds: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
