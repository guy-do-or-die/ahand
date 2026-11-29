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

On the local chain (31337) only, the same script also deploys the test tokens, the test account factory and the forwarder. Anywhere else it deploys Core alone (`contracts/test/Deploy.t.sol`). Running it again keeps what is there.

## The deployment file

`contracts/deployments/<chainId>.json` records one deployment: the address, the salt, the initcode hash, the block, the commit and the compiler settings. Its fields are in [`contracts/deployments/README.md`](../contracts/deployments/README.md). `@ahand/abi` exposes the files as `DEPLOYMENTS`. A stand writes `31337-slot<N>.json`, which git ignores.

The forge test `DeploymentRecordTest` checks every committed file offline on each run of the gate: its `initcodeHash` is the hash of the Core this tree builds, and its `core` is `create2(factory, salt, initcodeHash)`. Against the chain:

```sh
bash contracts/script/check-deployment.sh contracts/deployments/84532.json https://sepolia.base.org
```

It compares `initcodeHash` with the AHandCore in `contracts/out`, so run `forge build` in `contracts/` first. Without that build, or with one made from another `src/AHandCore.sol` than the tree's, it stops with a FAIL instead of saying "holds": a record it has not compared with this tree is not called sound.

A file whose `core` is the zero address is a placeholder: a chain prepared for, where Core is not deployed yet (`contracts/deployments/8453.json`, see [Genesis on Base](#genesis-on-base)). Every value in it but `chainId` is zero, empty or null. Nothing reads it as a deployment: `parseDeployment` refuses it, the generation of `@ahand/abi` leaves the chain out of `DEPLOYMENTS`, `check-deployment.sh` stops on it, and `Deploy.s.sol` writes the real record over it without `DEPLOY_OVERWRITE`. A placeholder filled in halfway is refused everywhere: fill in every field or none.

## Replaced Cores

A Core that a later deployment replaced stays on the chain. `contracts/deployments/<chainId>-history.json` lists them, oldest first, each with the transaction that created it, its deployer and the commit it was built from, up to the Core of the record; its fields are in [`contracts/deployments/history.md`](../contracts/deployments/history.md). Base Sepolia has five. `script/deploy.sh` adds the record it writes over to the history, and the docs test holds that a current page names a replaced Core only as earlier. Against the chain:

```sh
bash contracts/script/check-history.sh contracts/deployments/84532-history.json https://sepolia.base.org
```

The check workflow's `chain` job runs both checks on every push, through Base Sepolia's public RPC.

## Published source

Core's source is published for its address on Base Sepolia, built with the settings of `contracts/deployments/84532.json`:

| Explorer | Core's page | What it says |
|---|---|---|
| Sourcify | <https://repo.sourcify.dev/84532/0x0f0555972388151D2C187f636A0855b6eE9B9685> | `exact_match` for the creation code and for the code on chain: the metadata hash matches too, so the published files are the very ones compiled |
| Blockscout | <https://base-sepolia.blockscout.com/address/0x0f0555972388151D2C187f636A0855b6eE9B9685?tab=contract> | verified, read from Sourcify; Read and Write Contract tabs |
| BaseScan | <https://sepolia.basescan.org/address/0x0f0555972388151D2C187f636A0855b6eE9B9685#code> | verified; Read and Write Contract tabs |

Sourcify answers without a browser:

```sh
curl -s https://sourcify.dev/server/v2/contract/84532/0x0f0555972388151D2C187f636A0855b6eE9B9685 | jq -r .match
# exact_match
```

A Write Contract tab on an explorer is one of the three ways out without this site ([`contracts/exit/README.md`](../contracts/exit/README.md)); `/without-us` links to it.

## Rebuilding the initcode hash

```sh
cd contracts && "${FOUNDRY_BIN:-$HOME/.foundry/bin}/forge" build && "${FOUNDRY_BIN:-$HOME/.foundry/bin}/cast" keccak "$(jq -r .bytecode.object out/AHandCore.sol/AHandCore.json)"
```

This is the line `/core` prints. The hash does not depend on the folder the clone sits in: `contracts/foundry.toml` turns Foundry's auto-detected remappings off and names two relative ones, because an absolute path would end up in Core's metadata and so in the initcode. The settings the hash depends on are in `foundry.toml` (solc 0.8.35, 200 optimizer runs, `evm_version` prague) and OpenZeppelin 5.6.1 under `contracts/lib`.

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

## Genesis on Base

Core goes to Base (chain 8453) the way it went to Base Sepolia: the same initcode through the same deterministic deployer, so to the same address, `0x0f0555972388151D2C187f636A0855b6eE9B9685`. The deployment needs no admin key, no constructor argument and no fund list, and leaves the deployer with no rights: once Core is there, losing that key changes nothing. Anyone may send the deployment; whoever does, the code at the address is the same.

`contracts/deployments/8453.json` stands ready as a placeholder (above); the deploy writes the real record over it.

### Before

1. **ETH on the deploying account.** Core's deployment took 2 423 827 gas on Base Sepolia. At a Base gas price of 0.006 gwei that is about 0.000015 ETH, plus Base's L1 data fee for 11 774 bytes of initcode; the dry run (step 6) prints forge's estimate at the day's fees (0.000039 ETH at a 0.011 gwei maximum). Keep 0.001 ETH on the account for margin. The account signs from a cast keystore (`cast wallet import <name> --interactive`) or a hardware wallet, never `--private-key`.
2. **A BaseScan key**: an Etherscan API key (one key works for every Etherscan chain), only for the source's verification after the deployment. Sourcify needs none.
3. **A clean commit.** `git status --porcelain -- contracts/src contracts/foundry.toml` prints nothing, and `contracts/lib` holds OpenZeppelin 5.6.1.
4. **The initcode and the address, computed before anything is sent.** Build, then compare with the record of Base Sepolia, which is the same Core:

   ```sh
   cd contracts && "${FOUNDRY_BIN:-$HOME/.foundry/bin}/forge" build
   "${FOUNDRY_BIN:-$HOME/.foundry/bin}/cast" keccak "$(jq -r .bytecode.object out/AHandCore.sol/AHandCore.json)"
   # equals initcodeHash of deployments/84532.json
   "${FOUNDRY_BIN:-$HOME/.foundry/bin}/cast" compute-address 0x4e59b44847b379578588920cA78FbF26c0B4956C --salt "$(jq -r .salt deployments/84532.json)" --init-code-hash "$(jq -r .initcodeHash deployments/84532.json)"
   # Computed Address: 0x0f0555972388151D2C187f636A0855b6eE9B9685
   ```

5. **The chain.** The deterministic deployer has code on Base, and Core's address has none yet (if it has, someone already deployed this very Core, and the script only records it):

   ```sh
   "${FOUNDRY_BIN:-$HOME/.foundry/bin}/cast" code 0x4e59b44847b379578588920cA78FbF26c0B4956C --rpc-url https://mainnet.base.org
   "${FOUNDRY_BIN:-$HOME/.foundry/bin}/cast" code 0x0f0555972388151D2C187f636A0855b6eE9B9685 --rpc-url https://mainnet.base.org
   ```

6. **A dry run**, which needs no key, sends nothing and prints the record it would write: `"${FOUNDRY_BIN:-$HOME/.foundry/bin}/forge" script script/Deploy.s.sol --rpc-url https://mainnet.base.org --sender <the account's address>`.

### The deployment

```sh
cd contracts && bash script/deploy.sh https://mainnet.base.org --account <name>
```

It ends with `deployment deployments/8453.json holds on chain 8453`. If the broadcast or the check fails, it puts the placeholder back, so no record of a Core that is not there is left.

### After

1. Publish the source on Sourcify and BaseScan, as for Base Sepolia, with `--chain 8453`, and check that Sourcify answers `exact_match` (`https://sourcify.dev/server/v2/contract/8453/<core>`); Blockscout (`base.blockscout.com`) reads Sourcify.
2. `bun run --cwd packages/abi generate`: `DEPLOYMENTS` gets 8453, and `NETWORKS[8453].deployment` (`packages/abi/src/networks.ts`) is set to it. Extend `DeploymentRecordTest` (`contracts/test/Deploy.t.sol`), which reads `84532.json` only, to read `8453.json` too, so the gate holds both records to this tree.
3. Commit the record, then check it from a clean clone: `bun tools/ahand.ts core-check --rpc https://mainnet.base.org`.
4. Switch the site. The site's configuration for Base names the chain, its RPC, Circle's USDC, Core and the explorer; `apps/web/deploy.ts` builds the configuration named by `PUBLIC_CONFIG` with the record named by `PUBLIC_DEPLOYMENT`. Point both at Base, run `bun apps/web/deploy.ts write` (the configuration is inside `exit.html`, so its hash in `vercel.json` moves), commit, and once the host has built it compare the served `/build.json` with a build of the same commit (above). Then run a round on the live site: raise, answer, thank.
