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
