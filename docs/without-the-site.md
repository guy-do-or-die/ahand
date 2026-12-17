# Without the site

Core has no owner and no switch, so every Hand's money can be moved by calling Core directly. Three ways need nothing from this site: `exit.html`, the shell script `ahand.sh`, and a block explorer's contract form. They cover the three money actions:

- **thank**: the raiser pays a route, before the expiry;
- **refund**: from the expiry on, anyone, and the reward goes back to the raiser;
- **withdraw**: the money waiting for a payee, all of it or a part, to that payee, which anyone may send, or elsewhere, which only the payee may.

The app's `/without-us` shows the three ways for this site's network and Core. `bun infra/stand/drill.ts` turns the stand's servers off in turn and moves money these ways ([runbook](runbook.md)).

## 1. `exit.html`

One self-contained file in every build (`apps/web/exit/`, built into `dist/exit.html`). Save it from `/without-us`, which names it `ahand-exit.html`. Type any RPC address. The file checks that Core answers there with its signing domain (`aHand`, `core`), reads a Hand by its number or by its link (the whole address or the part after `#`; a short link is refused with the reason, since its address is kept on Nostr relays the page never asks), judges its state by the latest block's time, and offers refund, withdraw and thank from the giver's answer. After a refund or a thank it reads the receipt: a payout the token did not take is named with its amount and payee, and the waiting card is filled in for it. Each action works three ways: a wallet's button, one `cast` line, or the explorer's fields. For a giver's account that has no code yet it offers two steps: the setup through the forwarder, then the thank. What is sent is what stands in the fields at the press: a changed field takes away what was read from it, and the button with it, until it is read again. A sent withdraw names the address it went to, whatever the field says by then. Only an empty "Send to" is the payee; a wrong address, the zero address, aHand's own contracts and the token's own are refused there and nothing can be sent. English and Russian.

Opened from disk, a browser wallet extension cannot see the page, so its buttons cannot send. The page says so, and prints the command that serves its folder to this computer only:

```sh
cd <folder with exit.html> && python3 -m http.server 8000 --bind 127.0.0.1
```

## 2. `ahand.sh`

Bash and Foundry's `cast` (`contracts/exit/ahand.sh`). It needs `RPC` and `CORE`, and `FOUNDRY_BIN` if Foundry is not in `~/.foundry/bin`. Everything after `--` goes to `cast send` unchanged: prefer `--account <name>` or `--ledger` to `--private-key`, which shows in `ps` and in shell history.

```sh
bash contracts/exit/ahand.sh status <handId>
bash contracts/exit/ahand.sh refund <handId> -- --account <any account>
bash contracts/exit/ahand.sh pending <token> <payee>
bash contracts/exit/ahand.sh withdraw <token> <payee> [to] [amount] -- --account <any account, or the payee for another "to">
bash contracts/exit/ahand.sh extend <handId> +30d -- --account <the raiser>
bash contracts/exit/ahand.sh fund <handId> 5 -- --account <the raiser>
bash contracts/exit/ahand.sh thank thank.hex -- --gas-limit <the worst gas> --account <the raiser>
```

`CORE` is pinned: it must be the CREATE2 address this repository's Core builds to ([deploy](deploy.md)), and any other is refused unless `AHAND_UNPINNED_CORE=1`. Before sending, the script checks that Core is there and answers with its signing domain, and that the Hand's state allows the call by the latest block's time. If Core still refuses, it names Core's error in plain words and exits 1.

The thank's calldata comes from the giver's answer:

```sh
bun tools/ahand.ts thank-calldata "<the answer's address>" --rpc $RPC --out thank.hex
```

It asks Core's `checkGive`, prints what will be sent to whom and the worst gas (pass it as `--gas-limit`, so every payee gets its whole payout gas), and the ready `ahand.sh` line. For an answer from an account that has no code yet it prints first the setup call through the forwarder, then the thank.

`bash contracts/exit/selftest.sh` proves refund, pending, withdraw both ways, extend, fund and thank on a fresh local chain.

## 3. A block explorer

Open Core's address on the chain's explorer, tab Contract. Read Contract needs nothing: `hands(handId)`, `thanks(handId)`, `pending(token, payee)`. Write Contract needs a connected account, and Core's source verified on that explorer ([public test deployment](public-test-deployment.md#putting-core-on-the-network), step 4).

| Action | Fields |
|---|---|
| `refund` | `handId` |
| `withdraw` | `token`, `payee`, `to`: the payee itself (anyone may send) or elsewhere (only the payee); `amount`: all of `pending` or a part. More than waits when the call runs takes all that waits |
| `thank` | `handId`, `signedShakes`, `signedGive`, `dataHash` (zero for nothing). Decode them from the calldata with the line below |

```sh
cast decode-calldata "thank(uint256,((address,address,uint16,uint16,bytes32),bytes)[],((address,address,uint16,bytes32,bytes32),bytes,bytes),bytes32)" $(cat thank.hex)
```

Compare `expiry` with the time of the chain's latest block, not your clock. Before a thank, Read Contract → `checkGive` with the same values must answer a hash. The guide field by field, with the meaning of every refusal, is [`contracts/exit/README.md`](../contracts/exit/README.md).
