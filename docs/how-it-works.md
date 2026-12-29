# How it works: one Hand, from raise to thanks

One Hand on a local stand, step by step, with the commands that do each step without the app. The app does the same on its screens. The token is the stand's `MockUSD` ("test dollars", 6 decimals); on Base it is USDC. Every "now" is the chain's clock.

```sh
bun run stand up --slot 2                  # a whole aHand on this computer (README, "The local stand")
export RPC=http://127.0.0.1:18565          # slot 2's chain
```

## 1. Raise

The raiser writes a title and details, chooses a reward of 40, and keeps the [defaults](defaults.md): the giver keeps at least 70%, the Hand is open for 7 days, each payout may use 250 thousand gas.

- The words become a list of statements whose hash goes on chain as `dataHash`. The words themselves never go on chain (`packages/sdk/src/describe.ts`).
- The link's first key, the root key, comes from one signature of the raiser's account over a fixed message, with the raiser's own Hand number on this device (`packages/sdk/src/keys.ts`, [links](links.md#the-root-key)).
- `raise(token, 40000000, expiry, rootKey, 250, 7000, dataHash)` locks the 40 in Core. The expiry is the chain's latest block time plus 7 days.

The app does this on `/raise`. A test does it with `bun tests/e2e/lib/craft.ts raise --slot 2 --reward 40 --min-claim 7000 --gas-k 250 --title …`, through the same SDK. It prints JSON, and `… | jq -r .address > link.txt` keeps the link for step 3.

## 2. Share

The raiser sends the address. Unlisted is the default: the title stands before `#`, so a messenger can show it, and the details, a salt and the raiser's inbox key travel after `#`, which no server receives ([links](links.md#three-modes-and-who-sees-what)).

## 3. Two passes

Someone opens the link and passes it on, keeping 10% for an address of theirs. The next person passes it on and keeps 5%. Each pass is a Shake, signed in the page by the link's key: no account, no transaction, nothing on chain.

```sh
bun tools/ahand.ts shake - --rpc $RPC --margin-bps 1000 --payee <first address>  < link.txt  > link2.txt
bun tools/ahand.ts shake - --rpc $RPC --margin-bps 500  --payee <second address> < link2.txt > link3.txt
bun tools/ahand.ts inspect - --rpc $RPC < link3.txt
```

A link goes in on standard input, so it stays out of shell history. After the two Shakes `inspect` reads the route 100% → 90% → 85%, "the giver gets 85% of the reward", and "passes left: 53 more, by the worst gas of one thank".

## 4. The answer

Someone who knows a room presses "Me" under "Who could help?". The page builds a Give for the share the route left, 85%. The link's last key signs it, and so does the giver's own account. Before the page calls it an answer, it asks Core's `checkGive`, which costs nothing. The answer travels sealed to the raiser's inbox over Nostr relays ([delivery](delivery.md)), or, when none can be reached, back along the route as a link. That link holds no secret. On the stand `bun tests/e2e/lib/craft.ts give "$(cat link3.txt)" --slot 2` makes an answer without the page, and its address is the `address` it prints.

## 5. Thanks

The raiser opens the answer, sees what will be sent to whom, and thanks. Without the site:

```sh
bun tools/ahand.ts thank-calldata "<the answer's address>" --rpc $RPC --out thank.hex
CORE=<Core's address> bash contracts/exit/ahand.sh thank thank.hex -- --gas-limit <the worst gas it printed> --account <the raiser>
```

`thank-calldata` asks `checkGive`, lists every payout, and prints the worst gas the thank can need: send it with that much, so every payee gets its whole payout gas.

| Who | Share | Paid |
|---|---|---|
| the first to pass it on | 10% | 4 |
| the second | 5% | 2 |
| the giver | 85% | 34 |
| together | | 40, the whole reward |

The balances move by exactly these amounts. The Hand is closed, and `thanks(handId).giveHash` is the hash `checkGive` answered. The events, in Core's order: `Thanked`, `Shaken`, `Paid`, `Shaken`, `Paid`, `Given`, `Paid` ([core](core.md#events)).

## 6. Proof

```sh
bun tools/ahand.ts verify --rpc $RPC --core <Core's address> <handId> --save hand.proof.json
bun tools/ahand.ts verify --bundle hand.proof.json
bun tools/ahand.ts verify --bundle hand.proof.json --rpc $RPC
```

The first line runs the passport's checks against the chain. Every one is ok except the description, which is not checkable there: the words travel only in links. The passport page `/<chain>/<handId>/proof` shows the same checks. The saved bundle checks its signatures and arithmetic with no network. Amounts need the chain, because only the chain can say that the events in the file happened: the bundle's events and views read "recorded" until `--rpc` re-reads them, and any difference fails.

## If nobody is thanked

From the expiry second on, by the chain's clock, anyone may call `refund` and the whole reward goes back to the raiser. Nothing else can take money out of a Hand.
