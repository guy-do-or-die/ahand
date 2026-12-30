# Deploy

How Core gets its address, and how anyone checks that the code at that address is the Core this clone builds. How it was put on Base Sepolia, step by step: [public test deployment](public-test-deployment.md#putting-core-on-the-network).

## One address from the code

`contracts/script/Deploy.s.sol` deploys `new AHandCore{salt: SALT}()` through the deterministic deployer `0x4e59b44847b379578588920cA78FbF26c0B4956C`, with `SALT = keccak256("aHand.core/1")`. Core's constructor takes no arguments, so the address follows from the initcode alone and is the same on every chain that has that deployer:

```sh
cast keccak "aHand.core/1"
# 0x4f0ff848a233427c84043ed87224bdfcb9f141e864d27833ac5d1344e3a3347d
cast compute-address 0x4e59b44847b379578588920cA78FbF26c0B4956C --salt <salt> --init-code-hash <initcode hash>
```

Code found at that address can only have come from that initcode. So "this is the Core built from commit X" is proven by one derivation, not by trusting a list the same site serves.

On the local chain (31337) only, the same script also deploys the test tokens, the test account factory and the forwarder. AHandTip goes out over Core on the local chain always, and anywhere else with `DEPLOY_TIP=true`: through the same deployer, salt `keccak256("aHand/AHandTip")`, Core's address its one constructor argument, and no owner; the record's `tip` names it. Without the flag it deploys Core alone (`contracts/test/Deploy.t.sol`). Running it again keeps what is there.

## The deployment file

`contracts/deployments/<chainId>.json` records one deployment: the address, the salt, the initcode hash, the block, the commit and the compiler settings. Its fields are in [`contracts/deployments/README.md`](../contracts/deployments/README.md). `@ahand/abi` exposes the files as `DEPLOYMENTS`. A stand writes `31337-slot<N>.json`, which git ignores.

The forge test `DeploymentRecordTest` checks every committed file offline on each run of the gate: its `initcodeHash` is the hash of the Core this tree builds, and its `core` is `create2(factory, salt, initcodeHash)`. Against the chain (it also recomputes `tip` from this tree's AHandTip over that Core):

```sh
bash contracts/script/check-deployment.sh contracts/deployments/84532.json https://sepolia.base.org
```

It compares `initcodeHash` with the AHandCore in `contracts/out`, so run `forge build` in `contracts/` first. Without that build, or with one made from another `src/AHandCore.sol` than the tree's, it stops with a FAIL instead of saying "holds": a record it has not compared with this tree is not called sound.

A file whose `core` is the zero address is a placeholder: a chain prepared for, where Core is not deployed yet, as `contracts/deployments/8453.json` was before [Genesis on Base](#genesis-on-base). Every value in it but `chainId` is zero, empty or null. Nothing reads it as a deployment: `parseDeployment` refuses it, the generation of `@ahand/abi` leaves the chain out of `DEPLOYMENTS`, `check-deployment.sh` stops on it, and `Deploy.s.sol` writes the real record over it without `DEPLOY_OVERWRITE`. A placeholder filled in halfway is refused everywhere: fill in every field or none.

## Replaced Cores

A Core that a later deployment replaced stays on the chain. `contracts/deployments/<chainId>-history.json` lists them, oldest first, each with the transaction that created it, its deployer and the commit it was built from, up to the Core of the record; its fields are in [`contracts/deployments/history.md`](../contracts/deployments/history.md). Base Sepolia has eight. `script/deploy.sh` adds the record it writes over to the history, and the docs test holds that a current page names a replaced Core only as earlier. Against the chain:

```sh
bash contracts/script/check-history.sh contracts/deployments/84532-history.json https://sepolia.base.org
```

The check workflow's `chain` job runs both checks on every push, through Base Sepolia's public RPC.

## Published source

Core's source is published for its address on Base and on Base Sepolia, built with the settings of `contracts/deployments/8453.json` and `84532.json` ([public test deployment](public-test-deployment.md#putting-core-on-the-network), step 4):

| Explorer | On Base | On Base Sepolia |
|---|---|---|
| Sourcify | <https://repo.sourcify.dev/8453/0x313469E9EC48AaEAE9470496841c50446E28dB49> | <https://repo.sourcify.dev/84532/0x313469E9EC48AaEAE9470496841c50446E28dB49> |
| Blockscout (reads Sourcify) | <https://base.blockscout.com/address/0x313469E9EC48AaEAE9470496841c50446E28dB49?tab=contract> | <https://base-sepolia.blockscout.com/address/0x313469E9EC48AaEAE9470496841c50446E28dB49?tab=contract> |
| BaseScan | <https://basescan.org/address/0x313469E9EC48AaEAE9470496841c50446E28dB49#code> | <https://sepolia.basescan.org/address/0x313469E9EC48AaEAE9470496841c50446E28dB49#code> |

Sourcify answers without a browser; `exact_match` means the creation code and the code on chain match, the metadata hash too, so the published files are the very ones compiled:

```sh
curl -s https://sourcify.dev/server/v2/contract/84532/0x313469E9EC48AaEAE9470496841c50446E28dB49 | jq -r .match
# exact_match
```

The earlier Core it replaced on Base Sepolia, `0xA04fBac5B6e3DB6f4a2e077A79452C8C460eb9A7`, has its source on Sourcify too, as an `exact_match`.

A Write Contract tab on an explorer is one of the three ways out without this site ([`contracts/exit/README.md`](../contracts/exit/README.md)); `/without-us` links to it.

## Rebuilding the initcode hash

```sh
cd contracts && "${FOUNDRY_BIN:-$HOME/.foundry/bin}/forge" build && "${FOUNDRY_BIN:-$HOME/.foundry/bin}/cast" keccak "$(jq -r .bytecode.object out/AHandCore.sol/AHandCore.json)"
```

This is the line `/core` prints. The hash does not depend on the folder the clone sits in: `contracts/foundry.toml` turns Foundry's auto-detected remappings off and names three relative ones, because an absolute path would end up in Core's metadata and so in the initcode. The settings the hash depends on are in `foundry.toml` (solc 0.8.39, 200 optimizer runs, `evm_version` prague) and OpenZeppelin 5.6.1 under `contracts/lib`.

## Checking a chain in one command

```sh
bun tools/ahand.ts core-check --rpc https://sepolia.base.org
STAND_SLOT=3 bun tools/ahand.ts core-check --rpc http://127.0.0.1:18575
```

It rebuilds the initcode hash from `contracts/out` (it checks that `out` was built from `AHandCore.sol` as it is now), derives the CREATE2 address, compares it with the deployment file, and reads the code, `eip712Domain()` and `MAX_EXPIRY_PERIOD` on chain. The file is `--deployment FILE`, else the stand's `31337-slot<N>.json` with `STAND_SLOT=N`, else `contracts/deployments/<chainId>.json`, else the chain's only stand file.

## The app's own build

The build writes `build.json` beside the built app: the sha256 of every file and the command that recomputes them from inside the folder (`tools/manifest.ts`). `/core` reads it and labels it "served by this site". A manifest ties a deployment, the commit, the compiler settings and an app folder's hash together:

```sh
bun tools/ahand.ts manifest 84532 --app apps/web/dist
```

The build is reproducible, and the check workflow's job `site` proves it on every push: it runs the public build Vercel runs (`bun apps/web/deploy.ts build`), checks every file against `build.json` and the folder's hash against build.json's own command, then copies the same commit into another folder (`git archive`), installs and builds there, and requires the very same files. So anyone can rebuild a commit and compare the result with the `build.json` the site serves:

```sh
bun install --frozen-lockfile && bun apps/web/deploy.ts build
diff <(jq -S '{hash, files}' apps/web/dist/build.json) <(curl -s https://<the site>/build.json | jq -S '{hash, files}')
```

`index.html` names the commit it was built from ([counts](count.md)). Git says which it is; in a folder without `.git` give it as `VERCEL_GIT_COMMIT_SHA`, forty characters, or that one file differs.

## Genesis on Base

Core went to Base (chain 8453) the way it went to Base Sepolia, by the steps below: the same initcode through the same deterministic deployer, so to the same address, `0x313469E9EC48AaEAE9470496841c50446E28dB49`. The deployment needs no admin key, no constructor argument and no fund list, and leaves the deployer with no rights: once Core is there, losing that key changes nothing. Anyone may send the deployment; whoever does, the code at the address is the same.

`contracts/deployments/8453.json` stood ready as a placeholder (above), and the deploy wrote the real record over it.

### Before

1. **ETH on the deploying account.** Core's deployment took 2 481 752 gas on a fork of Base Sepolia (a 12 187-byte transaction). At a Base gas price of 0.006 gwei that is about 0.000015 ETH, plus Base's L1 data fee, about 0.0000002 ETH on Base at the day's blob fee (2026-12-06); the dry run (step 6) prints forge's estimate at the day's fees. Keep 0.001 ETH on the account for margin. The account signs from a cast keystore (`cast wallet import <name> --interactive`) or a hardware wallet, never `--private-key`.
2. **A BaseScan key**: an Etherscan API key (one key works for every Etherscan chain), only for the source's verification after the deployment. Sourcify needs none.
3. **A clean commit.** `git status --porcelain -- contracts/src contracts/foundry.toml` prints nothing, and `contracts/lib` holds OpenZeppelin 5.6.1.
4. **The initcode and the address, computed before anything is sent.** Build, then compare with the record of Base Sepolia, which is the same Core:

   ```sh
   cd contracts && "${FOUNDRY_BIN:-$HOME/.foundry/bin}/forge" build
   "${FOUNDRY_BIN:-$HOME/.foundry/bin}/cast" keccak "$(jq -r .bytecode.object out/AHandCore.sol/AHandCore.json)"
   # equals initcodeHash of deployments/84532.json
   "${FOUNDRY_BIN:-$HOME/.foundry/bin}/cast" compute-address 0x4e59b44847b379578588920cA78FbF26c0B4956C --salt "$(jq -r .salt deployments/84532.json)" --init-code-hash "$(jq -r .initcodeHash deployments/84532.json)"
   # Computed Address: 0x313469E9EC48AaEAE9470496841c50446E28dB49
   ```

5. **The chain.** The deterministic deployer has code on Base, and Core's address has none yet (if it has, someone already deployed this very Core, and the script only records it):

   ```sh
   "${FOUNDRY_BIN:-$HOME/.foundry/bin}/cast" code 0x4e59b44847b379578588920cA78FbF26c0B4956C --rpc-url https://mainnet.base.org
   "${FOUNDRY_BIN:-$HOME/.foundry/bin}/cast" code 0x313469E9EC48AaEAE9470496841c50446E28dB49 --rpc-url https://mainnet.base.org
   ```

6. **A dry run**, which needs no key, sends nothing and prints the record it would write: `DEPLOY_TIP=true "${FOUNDRY_BIN:-$HOME/.foundry/bin}/forge" script script/Deploy.s.sol --rpc-url https://mainnet.base.org --sender <the account's address>`.

### The deployment

```sh
cd contracts && DEPLOY_TIP=true bash script/deploy.sh https://mainnet.base.org --account <name>
```

`DEPLOY_TIP=true` puts AHandTip over Core in the same run: the site's configuration for Base names both. It ends with `deployment deployments/8453.json holds on chain 8453`. If the broadcast or the check fails, or it is interrupted, it puts the placeholder back, so no record of a Core that is not there is left. Send nothing else from the account until it has ended: forge stops when the account's nonce moves under it.

After a stop half way run the same command again: it sends only what is missing. Never with `--resume`, which sends the rest but writes no record. A second run finds Core already there and writes `deployBlock` 0, which would make log scans start at genesis: put the block the first run printed there, and run `script/check-deployment.sh` on the file once more.

### After

1. Publish the source on Sourcify and BaseScan, as for Base Sepolia, with `--chain 8453`, and check that Sourcify answers `exact_match` (`https://sourcify.dev/server/v2/contract/8453/<core>`); Blockscout (`base.blockscout.com`) reads Sourcify.
2. `bun install --frozen-lockfile`, then `bun run --cwd packages/abi generate`: `DEPLOYMENTS` gets 8453, and `NETWORKS[8453].deployment` and `coreOf(8453)` answer with it. The tests hold the record to this tree from then on (`DeploymentRecordTest` in `contracts/test/Deploy.t.sol`, `packages/abi/src/deployment.test.ts`). The records are inside the site's scripts, so also run `bun apps/web/deploy.ts write`: the hash of `exit.html`'s script moves in both `vercel.json` (`apps/web`, `apps/test-site`), and without it the host refuses the build.
3. Commit the record, `packages/abi/src/generated.ts` and both `vercel.json` together, then check it from a clean clone: `bun tools/ahand.ts core-check --rpc https://mainnet.base.org`.
4. Switch the site. The site's configuration for Base names the chain, its RPC, Circle's USDC, Core and the explorer; `apps/web/deploy.ts` builds the configuration and the record of the network `PUBLIC_NETWORK` names, one word. Set it to `"base"` (in this tree it already is), run `bun apps/web/deploy.ts write` (the configuration is inside `exit.html`, so its hash in `vercel.json` moves), commit, and once the host has built it compare the served `/build.json` with a build of the same commit (above). Then run a round on the live site: raise, answer, thank. The test site stays on Base Sepolia ([two sites](public-test-deployment.md#two-sites-from-one-commit)).

## Advisories in dependencies

`bun audit` on 2026-12-03 reports 40 advisories (4 critical, 23 high, 12 moderate, 1 low) in twelve packages. One is reachable, and only in the CLI: a hostile proof bundle can make `verify --bundle` run out of memory (`zod`, first row). None is reachable in the site, `exit.html`, the copy people keep (`ahand.html`) or the view server's function. Reachability was judged by reading the imports, the public build (the app as `bun apps/web/deploy.ts build` makes it, with Privy) and the view server's bundled function, and for `zod` by a run. No exploit was tried for the others.

The rows name only the copies inside an advisory's range. `bun audit` also lists copies outside it: vite 8.3.8, esbuild 0.28.2, ws 7.5.14, zod 4.6.7, path-to-regexp 6.3.0.

| Package (versions) | Advisories | Pulled in by | Reachable in what ships | What lifts it |
|---|---|---|---|---|
| `zod` (3.25.76, 3.22.4) | high: memory exhaustion while validating oversized constrained collections | `packages/sdk` (`proof.ts`); abitype inside viem; `@coinbase/cdp-sdk` and WalletConnect's `@reown/appkit-wallet`, through Privy and wagmi's connectors | **In the CLI, as a crash.** The SDK validates one thing with zod: a proof bundle, read by `bun tools/ahand.ts verify --bundle FILE`. Its `logs` and `pending` are capped arrays, but zod 3 still checks every item past the cap and keeps an issue for each: a 1.2 MB file of 400 000 empty logs took 1.2 GB of memory and 26 s. So a bundle someone sends can stop that `verify`. It reads nothing, sends nothing and holds no key. The site and the view server carry the SDK's schema but never read a bundle, they only write one. In the public build zod comes only with the SDK: abitype's zod helpers, Coinbase's SDK and WalletConnect's wallet schemas are not in it | the SDK on zod ≥ 4.6.6, or a check of the arrays' lengths before the schema |
| `tar` (7.5.23) | 20 (19 high, 1 moderate): links and paths that escape the extraction folder, PAX headers read wrongly, memory and CPU spent on small archives | `@vercel/nft` → `@mapbox/node-pre-gyp`, a dev dependency of `apps/web` | No. `apps/web/deploy.ts` and its tests use nft at build time to list the view function's files, as Vercel does. nft loads only node-pre-gyp's version helpers. tar is required only by node-pre-gyp's install and package commands, which nothing runs, and no archive is unpacked anywhere | a node-pre-gyp that allows tar 8 (it asks for `^7.4.0`), through an nft release |
| `vitest` (1.6.1) | critical: while the Vitest UI server listens, any file can be read and run | `packages/sdk` tests | No. The UI server listens only under `vitest --ui`, which nothing here runs, and `@vitest/ui` is not installed | vitest ≥ 3.2.6 |
| `tinypool` (0.8.4) | 2 critical: prototype pollution to code execution through worker and `run()` options | vitest | No. Test runner only, and its options are vitest's own, never input | the vitest bump |
| `cross-spawn` (7.0.6) | critical: command injection on Windows when spawning batch files | vitest → execa | No. Test runner only, on Windows only, and the commands are vitest's own | a lockfile refresh within execa's `^7.0.3` (7.1.x), or the vitest bump |
| `vite` (5.4.21) | 8 (1 high, 6 moderate, 1 low): launch-editor on Windows, `server.fs` bypasses, `.map` traversal in optimized deps, custom middleware | vitest and its `vite-node` | No. The 5.x copy only transforms the SDK's test files and serves nothing. The app builds with vite 8.3.8, outside every range (≤ 6.4.3), and its dev server (`bun run stand up --dev`) listens on `127.0.0.1` | the vitest bump |
| `esbuild` (0.21.5) | moderate: any website can send requests to esbuild's dev server and read the answers | vite 5 | No. esbuild's own `serve` is never started: vite 5 uses it to transform test files | the vitest bump |
| `ws` (8.21.0, 8.21.3) | high: memory exhaustion through unbounded automatic pong replies | viem 2.58.4 (exact pin) through `isows`; happy-dom in the app's unit tests; Privy's Solana WebSocket channel | No. viem loads `isows` only in its WebSocket transport, and every client here uses `http`: the app's chain and bundler clients (`apps/web/src/chain/clients.ts`, `apps/web/src/wallet/userop.ts`), `exit.html`, the view server (`apps/view/src/preview.ts`), the stand and the CLI. The public build holds only ws's browser stub, which throws if anything calls it, and the app talks to relays through the browser's own `WebSocket` (`packages/deliver`). The view server's function holds no ws. happy-dom's copy runs only in unit tests | a viem that pins ws ≥ 8.23.0. A lockfile refresh lifts happy-dom's and Solana's (`^8.21.0`, `^8.21.3`) |
| `path-to-regexp` (6.1.0) | high: backtracking regular expressions | `@vercel/routing-utils` (exact pin) | No. Only `apps/web/tests/vercel.test.ts` calls it, on the routes of this repository's own `vercel.json`. The host applies `vercel.json` with its own code | a routing-utils release without the 6.1.0 pin |
| `glob` (13.0.7) | moderate: `ignore` patterns lack the brace-expansion limit | `@vercel/nft` | No. Build time only, on patterns nft builds from the code it traces: this repository's and its packages' | an nft on glob ≥ 14.0.6 |
| `minimatch` (10.2.6) | 2 moderate: denial of service through globparts amplification, and `escape()` output that matches more or less than its input | glob 13, through `@vercel/nft` | No. The same: build time only, on nft's patterns, never on input | an nft whose glob takes minimatch ≥ 11.0.8 |
| `fflate` (0.7.3) | moderate: `unzipSync` loops on a malformed ZIP64 archive | satori (exact pin) and its `opentype.js`, in the view server | No. Both call only `inflateSync`, never `unzipSync`, and only on the view server's own fonts (`apps/view/src/fonts`), never on anything a request brings | a satori release that leaves its pin 0.7.3 for ≥ 0.7.5 |

A lockfile refresh (`bun audit fix`) was not run: it moves the lockfile every branch shares, and a bump belongs in a commit of its own with the whole gate. Until the bumps land: **never run the vitest UI** (`vitest --ui`), and run no dev server (Vite, esbuild) on an address other than `127.0.0.1`. Serve only the built folder and the view server's function, never `node_modules`. Check a bundle someone else sent only where running out of memory does no harm (`zod`, above).
