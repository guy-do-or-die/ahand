# Deployments

`script/Deploy.s.sol` writes one JSON file here per deployment, only when run with `--broadcast`:
`<chainId>.json` by default, or the path in `DEPLOY_OUT` (local deploys use names like
`31337-<name>.json`). Off the local chain it never writes over an existing file unless
`DEPLOY_OVERWRITE=true`. Foundry may write only in this folder (`fs_permissions` in `foundry.toml`).
Files of the local chain, `31337*.json`, are ignored by git and not committed.

## `8453.json`: Base

Base records the Core this tree builds, the same `initcodeHash` `0xfb38…c8ea` and so the same address as on
Base Sepolia, `0x313469E9EC48AaEAE9470496841c50446E28dB49`, with AHandTip over it. `8453-signals.json` is
AHandSignals over it, `0xAD7481D2Cc46db9e85eD1f1a4a2377387bA3D1D0`, this tree's source too; its donees are
Protocol Guild and GiveDirectly through Endaoment, and the app's configuration names it.

## `84532.json`: Base Sepolia

The Core this tree builds: `initcodeHash` `0xfb38…c8ea`, so `core`
`0x313469E9EC48AaEAE9470496841c50446E28dB49`, pinned in `DeploymentRecordTest`,
`script/check-deployment.sh` and `packages/abi/plugins/deployments.ts`. `tip` is AHandTip over it,
deployed with it (`DEPLOY_TIP=true`).

`84532-signals.json` is AHandSignals over this Core, `0x9579cE82634019DA4CfF4C7Ea9574c16f36503cB`, built from
this tree's source. It lists no donee, and the app's configuration does not name it.

The earlier Core it replaced, the same code built by solc 0.8.35, is the last entry of
`84532-history.json` ([history](history.md)), with its record and its Tip in that record.

## `8453.json`: Base

A file whose `core` is the zero address is a placeholder: Core is not on that chain yet
([deploy](../../docs/deploy.md#the-deployment-file)). The deploy to Base writes the real record over it,
with the same `core` and `tip` as on Base Sepolia.

## Ethereum Sepolia: no file

Core is not there. `DeploymentRecordTest` holds the Core this tree builds to the same pin for that
chain (11155111), so a file for it, once there is one, must name the same `core`.

## The fields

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
| `tip` | optional. `AHandTip` over this Core: always on 31337; elsewhere when `DEPLOY_TIP=true` deployed it (or found it at its address), else absent or `null`. It sits at `create2(factory, keccak256("aHand/AHandTip"), AHandTip's creation code followed by the Core's address)`, which `script/check-deployment.sh` recomputes |
| `commit`, `dirty` | from `DEPLOY_COMMIT` and `DEPLOY_DIRTY` (`script/deploy.sh` sets both from git); `null` when not given |
| `solc`, `optimizerRuns`, `evmVersion`, `oz` | the build settings; `script/check-deployment.sh` compares them with `foundry.toml` and the OpenZeppelin package |

Check a file against its chain: `bash script/check-deployment.sh <file> <rpc-url>`, e.g.
`bash script/check-deployment.sh deployments/84532.json https://sepolia.base.org`.

## `<chainId>-signals.json`: AHandSignals

`script/DeploySignals.s.sol` (run by `script/deploy-signals.sh`) deploys AHandSignalsMeta and then
AHandSignals beside the Core recorded for the chain, and writes this file. It is on Base
(`8453-signals.json`) and on Base Sepolia (`84532-signals.json`); another build, owner or measure gives another address.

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
only the addresses a payment can never reach, and Core, which would keep it for good. A donee that can hand a donation back makes 👍
cheap or free, so the owner lists only plain accounts of known recipients, or a recipient's own
wallet that many people have confirmed, never a Uniswap pool, the PoolManager or a router, nor
the measure, where a payment reaches nobody ([limits](../../docs/limits.md#24-the-donees-are-the-owners-word)).
