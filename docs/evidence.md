# Evidence

What shows each property of the system, and what that does not show. Every row names a check you can run from a clone. Results are not written here: run the check. `bun run check` is the gate (README). The rest needs a stand that is up (`bun run stand up --slot N`).

## Core and the libraries

| Property | Shown by | What it does not show |
|---|---|---|
| Core is unchanged | `bun run check:core`, first and last in the gate | Unaudited ([limits](limits.md#12-unaudited)) |
| Core's own rules hold | `bun run test:contracts`: unit, fuzz, invariant and hostile-token tests in `contracts/test` | A behaviour no test exercises |
| Some of those rules hold for every value of their arguments at once | by hand, not in the gate, with [Halmos](https://github.com/a16z/halmos) installed, in `contracts`: `FOUNDRY_DYNAMIC_TEST_LINKING=false halmos --contract CoreSymbolic` and `--contract SignalsSymbolic`, the `check_` functions of `contracts/test/*.symbolic.t.sol`, which `bun run test:contracts` skips | What no `check_` function states |
| A withdraw does what it must for any caller, payee, destination and amount, over a token that blocks addresses or caps a transfer, and Core's book holds after every step | by hand, not in the gate, with [Echidna](https://github.com/crytic/echidna) installed, in `contracts`: `echidna . --contract CoreWithdrawEchidna --config test/echidna/echidna.yaml`, the harness `contracts/test/echidna/CoreWithdraw.echidna.sol`, which `bun run test:contracts` builds but does not run | What a run of its length does not reach. Core's other functions, which it calls only to set the state up |
| The SDK agrees with Core | `bun run test:vectors`: Core rewrites `contracts/test/fixtures/sdk-vectors.json` and `sdk-gas.json`, and the gate fails on any difference. The SDK's tests read the same files | A Core behaviour no vector covers is covered only by the SDK's own tests against a local chain |
| What the SDK says before a call is what Core, Tip and Signals then do: the refusal by name, who gets how much, the gas of a thank | `packages/sdk/tests/campaign.test.ts`: random Hands on a local chain, a few in the gate; `SDK_CAMPAIGN_LIVES=1000`, with a `SDK_CAMPAIGN_SEED` of one's own, by hand for a long run. A difference is printed with its seed and its shortest list of steps | What no random life reaches. The swap of a donation, which the SDK does not build. One known difference: `askSigner` takes a delegated key's signature with the higher s or a `v` from 0, and Core refuses it |
| The worst gas of a thank is counted before it is sent | `packages/sdk/tests/gas.test.ts`, `live-core.test.ts` | Gas prices of networks other than Prague's rules |
| The code at Core's address is this Core | `bun tools/ahand.ts core-check --rpc <rpc>` and the forge test `DeploymentRecordTest` ([deploy](deploy.md)) | That the deployer exists on a chain where nobody deployed Core |
| A thanked Hand proves itself from the chain | `bun tools/ahand.ts verify --rpc <rpc> <handId>`, and `--bundle` for a saved proof ([how it works](how-it-works.md#6-proof)) | The description: its words travel only in links |

## The whole loop

| Property | Shown by | What it does not show |
|---|---|---|
| Raise, pass, give, deliver, thank, and the receipt equals the balances | `bun infra/stand/loop.ts --slot N`, part `usd` | A public relay: the stand runs its own |
| A blocked payee waits, and anyone delivers it later | `loop.ts`, part `pending` | Only the test token's block list, not USDC's |
| Refund from the expiry on, by anyone | `loop.ts`, part `refund` | Base's own block times |
| A Hand with no reward | `loop.ts`, part `zero-reward` | |
| A second token | `loop.ts`, part `second-token` | A token with other decimals |
| A giver whose account has no code yet is thanked | `loop.ts`, part `undeployed-account`, and `tests/e2e/smoke/thank.spec.ts` | Real smart-wallet factories; the stand's forwarder stands in for Multicall3 |
| Money moves with the relay, the view server and then the whole site off | `bun infra/stand/drill.ts --slot N`, and `tests/e2e/drill.spec.ts` ([runbook](runbook.md)) | A block explorer's forms: no explorer reads a local chain |
| Exit without the site | `bash contracts/exit/selftest.sh`, and `tests/e2e/smoke/exit.spec.ts` | `ahand.sh` with `--ledger` or `--account` |
| Money leaves a live network with no site, relay or app RPC | the commands in the [runbook](runbook.md#the-same-drill-on-a-live-network), and `bun tests/e2e/fork/survival.ts` (`--live` on Base Sepolia itself): `exit.html` and `ahand.html` opened from disk with aHand's names cut off | A block explorer's forms; the Hands it needs: the drill brings none, they are made on that network first |
| The whole life on Base Sepolia's own state | `bun tests/e2e/fork/run.ts`, on a local fork ([public test deployment](public-test-deployment.md#proving-it-on-a-fork-first)) | Anything sent to Base Sepolia itself: the fork sends nothing there |

## The app

| Property | Shown by | What it does not show |
|---|---|---|
| Every screen and flow | `tests/e2e/smoke/` against a stand | A real wallet extension: the stand's dev wallet stands in |
| When it goes wrong between the press and the end, money moves once and the screen says what is true | `tests/e2e/smoke/lost.spec.ts` (a lost answer, a reload, a second tab, the network gone, a no at the second step), `why.spec.ts` (a no to the first), `fund.spec.ts`, `money.spec.ts` | An account whose gas is paid in USDC: its sends are the unit tests of `apps/web/src/wallet` |
| Handy's place in the app | `tests/e2e/smoke/handy.spec.ts`, against a server the test plays | Handy's own server and the truth of its answers |
| People in separate browsers, a Hand's whole life | the demo engine's scenarios (`tests/demo`, its README) | |
| Time is the chain's, not the device's | `tests/e2e/clock.spec.ts`, `tests/e2e/guards/wallclock.spec.ts`, `apps/web/tests/guards/clock.test.ts` | |
| Fail closed on a bad link, another Core or a newer format | `tests/e2e/guards/failclosed.spec.ts` | |
| No seed or live link leaks to the console, storage, the address or a request | `tests/e2e/guards/hygiene.spec.ts`, `apps/web/tests/guards/secrets.test.ts` | Browsers other than the one the suite ran in |
| WCAG 2.2 AA on every route, both themes, phone and desk widths | `tests/e2e/guards/a11y.spec.ts` | axe only, no screen reader |
| Russian | `tests/e2e/guards/russian.spec.ts` (raise, open, pass on, help, thank in Russian), and the words guard `apps/web/tests/guards/words.test.ts` (every key in both languages) | The screens after the first five steps, in Russian, in a browser |
| Safari's engine | the browser suites with `AHAND_PW_ENGINE=webkit` (README, "Browser suites") | A real iPhone |

## Not shown by anything in this repository

- A real wallet's atomic batch of setup and thank (EIP-5792). The app sends the two calls one after the other.
- A real phone, a camera reading a printed code, a messenger's preview robot. They need a person's hands.
- A professional audit of Core. What outside reviews read and found instead: [reviews](reviews.md).
