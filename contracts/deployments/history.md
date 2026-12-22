# Replaced contracts

`<chainId>-history.json` lists the contracts of a chain that a later deployment replaced, oldest
first. A replaced contract stays on the chain with its code: nothing can remove it. The file is how
anyone tells such an address from the current one, and where it came from.

The current contracts are in the records beside it (`<chainId>.json` for Core). Each entry is
replaced by the next one, and the last by the Core of the record: one line from the first Core of
the chain to the current one. Entries are only added, at the end: a field left `null` may later be
filled from the chain, nothing else in an entry changes.

No app, package or page names a replaced contract as one to use. A page may name one only as earlier
or replaced (the docs test holds this for the current pages); the numbered folders of `docs/`
describe the earlier Core and keep its addresses.

## `84532-history.json`: Base Sepolia

Eight Cores were replaced on Base Sepolia before the current one. The first four (July 2026) are the
earlier Core that the numbered folders of `docs/` describe, created with plain CREATE from one
account. The fifth (November 2026) is the first Core made through the deterministic deployer, from
the salt `aHand.core/1`; the next three came the same way, each from a later build. The
seventh, `0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251`, is the earlier Core built before the fixes that followed the AI reviews, replaced in
December 2026 by the Core after them. The eighth, `0xA04fBac5B6e3DB6f4a2e077A79452C8C460eb9A7`, is that earlier Core:
the same code as the current one, built by solc 0.8.35 where the current one is built by 0.8.39, so
only the metadata at its end differs, and with it the address. Each of the last four keeps its record
in its entry as it stood, the last two with the Tip that went with them.

Some sites still read a replaced Core: in November 2026, `https://ahand.in` was built from `main`
and read `0x840C2D884ad2d17c3756c4cc86C84E801A57E811`, and `https://exp-e2e.ahand.in` read
`0x65ac707E2AE7392583de5d6192C619F1D8862309`. These are earlier Cores and are not to be used.

The salt `aHand.core/1` names the first Core of Base mainnet. The testnet Cores above do not count:
their address changed because their code changed. A Core that replaces the mainnet one is deployed
from `aHand.core/2`, at another address, and the mainnet Core gets its entry in `8453-history.json`.

## Fields

| Field | Meaning |
|---|---|
| `format` | `1`: the fields below |
| `chainId` | the chain the file describes; the file's name starts with it |
| `replaced[].contract` | the contract's name in `src/` |
| `replaced[].address` | where it is |
| `replaced[].replacedBy` | the next entry's `address`, or for the last one the record's `core` |
| `replaced[].deployTx`, `deployBlock`, `deployer` | the transaction that created it, its block (the block of creation itself), and its sender; `null` until filled from the chain |
| `replaced[].commit` | the commit whose `contracts/src` it was built from |
| `replaced[].built` | how `commit` was checked: `initcode`, the commit's creation code is the transaction's input byte for byte, metadata included; `runtime`, the code at `address` equals the commit's runtime code except the metadata at its end, so no commit has exactly its sources; `null` when the record named no clean commit |
| `replaced[].runtimeHash` | `keccak256` of the code at `address` |
| `replaced[].record` | the deployment record of `<chainId>.json` as it stood before the replacement; `null` before records existed |

The four earliest Cores were built with an absolute folder among the remappings, which goes into the
metadata, so their commits are checked with the remappings of the one among them verified in full on
Blockscout (`0x840C2D884ad2d17c3756c4cc86C84E801A57E811`).

## Adding an entry

`script/deploy.sh` adds one itself (through `script/retire.sh`): when `DEPLOY_OVERWRITE=true` writes
a chain's own record, `<chainId>.json`, over one that names another Core, the old record becomes the
last entry, with `record` set and the fields a record does not hold (`deployTx`, `deployer`, the
exact block) left `null` until someone fills them from the chain. `built` is `initcode` when the old
record names a clean commit, else `null`. When the deployment fails, the old record is put back and
nothing is added. Records of the local chain and of forks keep no history.

Check a file against its chain: `bash script/check-history.sh deployments/84532-history.json
https://sepolia.base.org`. It stops at the first entry whose code is not there, whose line breaks, or
whose transaction (when the RPC still serves it) did not create it.
