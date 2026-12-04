# Deployments

`script/Deploy.s.sol` writes one JSON file here per deployment, only when run with `--broadcast`:
`<chainId>.json` by default, or the path in `DEPLOY_OUT` (local deploys use names like
`31337-<name>.json`). Off the local chain it never writes over an existing file unless
`DEPLOY_OVERWRITE=true`. Foundry may write only in this folder (`fs_permissions` in `foundry.toml`).
Files of the local chain, `31337*.json`, are ignored by git and not committed.

## `84532.json`: Base Sepolia

aHand's Core is `0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251`, on Base Sepolia and on every chain
where it is deployed through the same deployer. The Core there was built from the same source as
this branch: its `initcodeHash` equals the hash of the AHandCore this tree builds, which the forge
test `DeploymentRecordTest` checks offline on every run of the gate, together with
`core = create2(factory, salt, initcodeHash)`. The recorded `commit` is on the history of the
`exp/line-contracts` branch, where that deployment was made; the source of Core is the same here.

The recorded `deployBlock` (66960607) is earlier than the block that created Core (66962455): the
field promises a block at or before the creation, and a log scan that starts earlier only reads more
blocks. The record is kept as it was written.

| Field | Meaning |
|---|---|
| `chainId` | the chain the file describes |
| `core` | AHandCore's address: `create2(factory, salt, initcodeHash)` |
| `factory` | the deterministic deployer, `0x4e59b44847b379578588920cA78FbF26c0B4956C` |
| `salt` | `keccak256("aHand.core/1")` |
| `initcodeHash` | `keccak256` of AHandCore's creation code; rebuild it from `commit` with the settings below |
| `runtimeHash` | `keccak256` of the code at `core`: information only (EIP-712 immutables make it differ per chain and address) |
| `deployBlock` | a block at or before the deployment: the next block when the run deployed Core; when Core was already there, the value an earlier run wrote to the same file, else `0` |
| `tokens` | on 31337: `[{address, symbol, decimals, kind}]`, kind `usd` (MockUSD) or `blacklist` (BlacklistToken); empty elsewhere |
| `forwarder` | on 31337: the test stand-in for Multicall3's `aggregate3`, through which a smart account not deployed yet is set up without the raiser's own account making that call; `null` elsewhere |
| `accountFactory` | on 31337: `KeyAccountFactory`, accounts not deployed yet; `null` elsewhere |
| `tip` | optional. On 31337: `AHandTip` over this Core. Elsewhere absent or `null` until Tip is deployed there |
| `commit`, `dirty` | from `DEPLOY_COMMIT` and `DEPLOY_DIRTY` (`script/deploy.sh` sets both from git); `null` when not given |
| `solc`, `optimizerRuns`, `evmVersion`, `oz` | the build settings; `script/check-deployment.sh` compares them with `foundry.toml` and the OpenZeppelin package |

Check a file against its chain: `bash script/check-deployment.sh <file> <rpc-url>`, e.g.
`bash script/check-deployment.sh deployments/84532.json https://sepolia.base.org`.

## `<chainId>-signals.json`: AHandSignals

`script/DeploySignals.s.sol` (run by `script/deploy-signals.sh`) deploys AHandSignalsMeta and then
AHandSignals beside the Core recorded for the chain, and writes this file. AHandSignals is not
finished: it is deployed on a test network only, and each later build sits at another address.

| Field | What it holds |
|---|---|
| `chainId` | the chain |
| `core` | the Core that Signals reads, set for good at its deployment |
| `owner` | the first owner of Signals: the sender of the deployment, or `SIGNALS_OWNER` |
| `measure` | the first measure, the token donations are measured in: Circle's USDC on Base, Base Sepolia, Ethereum and Ethereum Sepolia, `SIGNALS_MEASURE` on another chain |
| `swapRouter`, `poolManager` | Uniswap's SwapRouter02 (v3) and PoolManager (v4) that Signals swaps a Hand's token through, set for good at its deployment: the chain's own on Base, Base Sepolia, Ethereum and Ethereum Sepolia, `SIGNALS_SWAP_ROUTER` and `SIGNALS_POOL_MANAGER` on another chain |
| `factory` | the deterministic deployer both contracts were deployed through |
| `meta`, `metaSalt`, `metaInitcodeHash`, `metaRuntimeHash` | the first metadata contract: `meta` = create2(factory, metaSalt, metaInitcodeHash) |
| `signals`, `signalsSalt`, `signalsInitcodeHash`, `signalsRuntimeHash` | AHandSignals: `signals` = create2(factory, signalsSalt, signalsInitcodeHash), where the initcode is the creation code followed by the six constructor arguments `core`, `owner`, `measure`, `swapRouter`, `poolManager`, `meta` |
| `deployBlock` | a block at or before the creation of Signals |
| `commit`, `dirty` | the commit the two contracts were built from, and whether `src/` or `foundry.toml` differed from it |
| `solc`, `optimizerRuns`, `evmVersion`, `oz`, `v4Core` | the build settings, with the OpenZeppelin and Uniswap v4-core releases the contracts import |

`script/check-signals-deployment.sh <file> <rpc-url>` checks the file against the chain and this
tree. `owner`, `meta` and `measure` are what the constructor was given: the owner can hand
Signals over and name another metadata contract or measure, so the check only warns when the
chain says otherwise today.

The owner also lists the donees (`addDonee`), and Signals checks next to nothing: it refuses
only the addresses a payment can never reach. A donee that can hand a donation back makes 👍
cheap or free, so the owner lists only plain accounts of known recipients, or a recipient's own
wallet that many people have confirmed, and never a Uniswap pool or the PoolManager, a router,
Core or the measure ([limits](../../docs/limits.md#21-the-donees-are-the-owners-word)).
