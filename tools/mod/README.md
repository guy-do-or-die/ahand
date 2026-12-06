# `tools/mod`: the demo scripts of a Hand with a mod

Scripts for the demo of a guarded Hand ([docs/guard.md](../../docs/guard.md)), run against the
local stand with the mod in operator mode, an anvil fork of Base Sepolia (the Hands' chain), or
(for the reverts and the scenario) the public test networks. None of them is a test the gate runs;
each prints what happened and exits non-zero when something did not happen as the demo says.

| Script | What it shows |
|---|---|
| `scenario.ts` | The people of a demo Hand answer it: a Give per person on the Hand's live link, the words and hidden-fact fields sealed to the mod's inbox key N, a `Held` receipt per answer |
| `hands/martina.json` | The main demo: a neighbour from Rua Augusta 12 in São Paulo, with Martina herself, a confident impostor, a retelling from the web, a cousin with a wrong number and an old neighbour with a lead but no facts |
| `hands/lima.json` | The second Hand, data only: a classmate from Lima, with the classmate, an impostor and a friend of a friend |
| `flood.ts` | 200 junk answers from fresh throwaway keys, five kinds, each dropped by a cheap stage before any hidden fact is compared; the public counters before and after. Local relays only |
| `asker-cannot-open.ts` | The raiser's own key against the answers sealed to the mod: `invalid MAC` on every one; `--self-test` adds the control, the right key opening the same wrap |
| `attack.ts` | Six reverts sent as real transactions with a fixed gas limit (status 0 on the explorer), each decoded: `InvalidThankSig`, `MinClaimTooLow`, `RewardTooLow`, `BeforeDeadline`, and two `EACUnauthorizedAccountRoles` on ENS |
| `fork.ts` | A guarded Hand on a local fork of the Hands' chain and a helper's give link, to rehearse `attack.ts` without the mod |

Every person, number and address in `hands/` is invented.

## The demo, in order

`bun infra/stand/mod.ts up --slot N` brings up a stand with the mod in operator mode; it gives
`MOD` (the mod's URL), `RELAY` (the stand's relay), `RPC` (the stand's chain) and the stand's
Core. Raise the Hand with the data file's facts; `raise` prints the Hand's id and its live link:

```bash
bun tools/guard.ts raise --slot N --question "Looking for Martina, my neighbour at Rua Augusta 12 in São Paulo, born 1998. We lost touch in 2015. Anyone who knows how to reach her, please write." \
  --check "Says how to reach Martina or someone close to her" --check "Agrees with what the request says about Rua Augusta 12 and the years" --contact \
  --fact "What was the dog called?|name|Bandit,Бандит,Bandyt" --fact "What was their flat number?|number|47,кв. 47,flat 47"
bun tools/mod/scenario.ts --data martina --link "$LIVE" --rpc "$RPC" --relay "$RELAY" --mod "$MOD" --core "$CORE"
bun tools/mod/flood.ts --relay "$RELAY" --mod "$MOD" --chain 31337 --core "$CORE" --hand "$HAND"
bun tools/mod/asker-cannot-open.ts --relay "$RELAY" --mod "$MOD" --chain 31337 --hand "$HAND"
```

What the raiser should then see: five answers and two hundred junk ones received, the junk
dropped, and cards reading one checked, three did not pass, one cannot be checked. The checked
card carries each check's result (met, not met or unclear), the contact and the hidden facts; on
the stand the stand-in model (`MODEL=stub`) meets every check unless the answer marks one "(no c2)". The raiser's page
`/g/` opens the cards, signs the Pick and checks the paid words; from the command line
`tools/guard.ts pick` and `tools/guard.ts reveal` do the same. The words open only after the Pick
has paid.

The reverts, on a fork (no gas spent) or on the test networks (each sending key needs gas):

```bash
anvil --fork-url https://sepolia.base.org --port 48545
bun tools/mod/fork.ts --rpc http://127.0.0.1:48545 --factory 0xCD7650Cf06d6E544ebCB75411236EC185E47cBe1
bun tools/mod/attack.ts --rpc http://127.0.0.1:48545 --guard "$G" --hand "$HAND" --give "$GIVE"
```

On a fork of Base Sepolia the guard factory is already there (`contracts/deployments/84532-guard.json`);
on another chain deploy it first (`contracts/script/DeployGuard.s.sol`, as `fork.ts`'s header says).
`fork.ts` prints the `attack.ts` line to run. The two ENS reverts (`jid-set-address`,
`asker-hand-name`, with `--ens-rpc` on Ethereum Sepolia) concern the names, which this build leaves
off.

## Keys

On the stand and on forks the scripts use anvil's public test keys: account 1 is the raiser, 2 is
J_id, 3 is a helper, and 4 is the mod's key of a Hand `fork.ts` raised. On a public test network a
key comes from a JSON file named by `ASKER_KEY_FILE`, `JID_KEY_FILE`, `HELPER_KEY_FILE` or
`MOD_KEY_FILE`, holding `{ "privateKey": "0x…" }`. A key is
never a flag and never printed. The people in `scenario.ts` sign with fresh keys made for the run
and need no gas.

## Never on public relays

`flood.ts` refuses a relay that is not on this machine. Junk belongs on the stand's relay or a
fork's, not on relays other people use.
