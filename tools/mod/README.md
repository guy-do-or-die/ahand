# `tools/mod`: the demo scripts of a Hand with a mod

Scripts for the demo of a guarded Hand ([docs/guard.md](../../docs/guard.md)), run against the
local stand with the mod in operator mode, an anvil fork of Ethereum Sepolia (the Hands' chain; Base Sepolia works the same), or
(for the reverts and the scenario) the public test networks. None of them is a test the gate runs;
each prints what happened and exits non-zero when something did not happen as the demo says.

| Script | What it shows |
|---|---|
| `scenario.ts` | The people of a demo Hand answer it: a Give per person on the Hand's live link, the words and hidden-fact fields sealed to the mod's inbox key N, a `Held` receipt per answer |
| `hands/aigerim.json` | The main demo: a neighbour from Abai 12 in Almaty, with Aigerim herself, a confident impostor, a retelling from the web, a cousin with a wrong number and an old neighbour with a lead but no facts |
| `hands/lima.json` | The second Hand, data only: a classmate from Lima, with the classmate, an impostor and a friend of a friend |
| `flood.ts` | 200 junk answers from fresh throwaway keys, five kinds, each dropped by a cheap stage before any hidden fact is compared; the public counters before and after. Local relays only |
| `asker-cannot-open.ts` | The raiser's own key against the answers sealed to the mod: `invalid MAC` on every one; `--self-test` adds the control, the right key opening the same wrap |
| `attack.ts` | Six reverts sent as real transactions with a fixed gas limit (status 0 on the explorer), each decoded: `BadPick`, `BelowFloor`, `BelowReward`, `TooEarly`, and two `EACUnauthorizedAccountRoles` on ENS |
| `fork.ts` | A guarded Hand on a local fork of the Hands' chain and a helper's give link, to rehearse `attack.ts` without the mod |

Every person, number and address in `hands/` is invented.

## The demo, in order

`bun infra/stand/mod.ts up --slot N` brings up a stand with the mod in operator mode; it gives
`MOD` (the mod's URL), `RELAY` (the stand's relay), `RPC` (the stand's chain) and the stand's
Core. Raise the Hand with the data file's facts; `raise` prints the Hand's id and its live link:

```bash
bun tools/guard.ts raise --slot N --question "Looking for Aigerim, my neighbour at Abai Avenue 12 in Almaty, born 1998." --fact pet_name=Baitik,Байтик,Baytik --fact "apartment_number=47,кв. 47,flat 47" --public has_contact
bun tools/mod/scenario.ts --data aigerim --link "$LIVE" --rpc "$RPC" --relay "$RELAY" --mod "$MOD" --core "$CORE"
bun tools/mod/flood.ts --relay "$RELAY" --mod "$MOD" --chain 31337 --core "$CORE" --hand "$HAND"
bun tools/mod/asker-cannot-open.ts --relay "$RELAY" --mod "$MOD" --chain 31337 --hand "$HAND"
```

What the raiser should then see: five answers and two hundred junk ones received, the junk
dropped, and cards reading one passed, three did not pass, one cannot be checked. Until the raiser's
page `/g/` is merged, `tools/guard.ts pick` opens the cards and signs the Pick, and
`tools/guard.ts reveal` checks the paid words; they open only after the Pick has paid.

The reverts, on a fork (no gas spent) or on the test networks (each sending key needs gas):

```bash
anvil --fork-url https://ethereum-sepolia-rpc.publicnode.com --port 48545
bun tools/mod/fork.ts --rpc http://127.0.0.1:48545 --factory 0x5FFEE85dc7CC8FbeAa4CE7B2a40f51AF1778A1d9
bun tools/mod/attack.ts --rpc http://127.0.0.1:48545 --guard "$G" --hand "$HAND" --give "$GIVE"
bun tools/mod/attack.ts --ens-rpc https://sepolia.gateway.tenderly.co --ens-hand "$HAND" --only jid-set-address,asker-hand-name
```

`fork.ts` needs the guard factory deployed on the fork first
(`contracts/script/DeployGuard.s.sol`, as its header says); it prints the `attack.ts` line to run.

## Keys

On the stand and on forks the scripts use anvil's public test keys: account 1 is the raiser, 2 is
J_id, 3 is a helper. On a public test network a sending key comes from a JSON file named by
`ASKER_KEY_FILE`, `JID_KEY_FILE` or `HELPER_KEY_FILE`, holding `{ "privateKey": "0x…" }`. A key is
never a flag and never printed. The people in `scenario.ts` sign with fresh keys made for the run
and need no gas.

## Never on public relays

`flood.ts` refuses a relay that is not on this machine. Junk belongs on the stand's relay or a
fork's, not on relays other people use.
