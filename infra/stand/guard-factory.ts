/**
 * The stand's guarded Hands: the guard factory beside the slot's Core and the stand mod's J_id,
 * both known before the site is built, so the stand's configuration pins them (`guard.pinned`)
 * as a public build pins its mod's.
 *
 * The factory has no Hand name reader: names are off, as on the public build, and the mod's award
 * checks no name. It is deployed by contracts/script/DeployGuard.s.sol (CREATE2: the same Core and
 * token give the same address, and a second run finds it), `--unlocked` from anvil's account 0.
 *
 * J_id is the stand mod's gas key. It is public and fixed, as anvil's own accounts are: a stand's
 * chain is local and its money is test money, and the configuration must name J_id before the mod
 * starts. infra/stand/mod.ts starts every stand mod with it. Never a key for any other chain.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { createPublicClient, createWalletClient, http, isAddressEqual, keccak256, stringToHex, zeroAddress, type Address, type Hex } from "viem";
import { privateKeyToAddress } from "viem/accounts";

import { aHandGuardFactoryAbi } from "../../packages/sdk/src/abi-guard.ts";
import { forge } from "./foundry.ts";
import { REPO_ROOT } from "./ports.ts";

/** The stand mod's J_id key: public, the same on every slot, for a local chain only. */
export const STAND_JID_KEY: Hex = keccak256(stringToHex("aHand stand: the mod's J_id, a public test key for chain 31337 only"));
/** The stand mod's J_id, the address `guard.pinned.jId` names. */
export const STAND_JID: Address = privateKeyToAddress(STAND_JID_KEY);

/** HAND_NAMES for DeployGuard.s.sol on chain 31337: the zero address deploys a factory with no name reader. */
export const NO_NAMES = zeroAddress;

/**
 * Deploys (or finds) the guard factory over `core` and the stand's test dollars `usd`, with no
 * name reader, and returns it once the chain says so: code at the address, and its CORE, USDC and
 * NAMES the ones asked for. The record DeployGuard writes (contracts/deployments/31337-guard.json)
 * is shared by every slot of this tree, so the chain, not the file, is what is believed.
 */
export async function deployStandGuard(rpc: string, core: Address, usd: Address): Promise<Address> {
  const client = createPublicClient({ transport: http(rpc) });
  const chainId = await client.getChainId();
  if (chainId !== 31337) throw new Error(`the stand deploys its guard factory only on chain 31337; this RPC is chain ${chainId}`);
  const [sender] = await createWalletClient({ transport: http(rpc) }).getAddresses();
  if (!sender) throw new Error("the stand's chain has no unlocked account 0");
  // DeployGuard.s.sol reads deployments/<chainId>.json even when GUARD_CORE is set (vm.envOr's
  // default is evaluated first); on the stand that file (ignored by git) may not exist.
  const placeholder = join(REPO_ROOT, "contracts/deployments", `${chainId}.json`);
  if (!existsSync(placeholder)) writeFileSync(placeholder, JSON.stringify({ core }));
  const result = await forge(["script", "script/DeployGuard.s.sol", "--rpc-url", rpc, "--unlocked", "--sender", sender, "--broadcast"], {
    env: { GUARD_CORE: core, GUARD_USDC: usd, HAND_NAMES: NO_NAMES },
  });
  if (result.code !== 0) throw new Error(`DeployGuard.s.sol failed:\n${result.stdout.slice(-2000)}\n${result.stderr.slice(-2000)}`);
  const record = JSON.parse(readFileSync(join(REPO_ROOT, "contracts/deployments", `${chainId}-guard.json`), "utf8")) as { factory: Address };
  const factory = record.factory;
  const code = await client.getCode({ address: factory });
  if (!code || code === "0x") throw new Error(`no guard factory code at ${factory} after DeployGuard`);
  const read = (functionName: "CORE" | "USDC" | "NAMES") => client.readContract({ address: factory, abi: aHandGuardFactoryAbi, functionName }) as Promise<Address>;
  const [onCore, onUsd, names] = await Promise.all([read("CORE"), read("USDC"), read("NAMES")]);
  if (!isAddressEqual(onCore, core) || !isAddressEqual(onUsd, usd)) throw new Error(`the guard factory ${factory} stands over another Core or token`);
  if (!isAddressEqual(names, NO_NAMES)) throw new Error(`the guard factory ${factory} has a name reader ${names}; the stand's has none`);
  return factory;
}
