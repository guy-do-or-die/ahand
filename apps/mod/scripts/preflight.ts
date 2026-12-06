/**
 * Before a `phala deploy`: whether the mod would start and serve with this compose. Reads only.
 *
 *   bun apps/mod/scripts/preflight.ts [apps/mod/compose.yml]
 *
 * Checks the compose's literals against its one chain, Base Sepolia: every RPC answers as CHAIN_ID
 * and knows the safe head (the mod reveals a paid answer only once the thank is in it), Core and
 * the guard factory have code, the factory is over that Core and USDC, J_id (the address in
 * ~/.config/ahand-demo/mod-id.json, or in JID_FILE) has gas there, and MAINNET_RPC answers as
 * Ethereum mainnet (a rule that names a person by ENS name reads it).
 *
 * The compose says `ENS: "off"`: the mod names no Hand, so nothing here reads ENS, and the factory
 * must have no name reader. A factory this tree builds has none; the one deployed before it has an
 * empty slot for one, `NAMES()` the zero address. Over a factory with a reader every award would
 * revert.
 *
 * A compose with `ENS: on` (Hand names on the Hands' own chain) is checked as the mod checks it at
 * start: ENS must say the compose's Core, USDC, factory and J_id (ENS_CHECK=strict stops the start
 * on any mismatch, and the CVM would restart in a loop) and name the spawner, which must be the one
 * the factory's name reader reads. A canary then reads the latest live spawned Hand through the
 * guard's gate: keyOf must be its K.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createPublicClient, formatEther, http, parseAbi, zeroAddress, type Address } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";

import { ModChain } from "../src/chain.ts";
import { Ens } from "../src/ens.ts";
import { SPAWNER_ABI, Spawner } from "../src/spawn.ts";

/** One line of the preflight: what was checked, whether it holds, and a note. */
export type Check = [name: string, ok: boolean, note?: string];

/** J_id's least balance: an award or a relayed Pick on Base Sepolia costs a small part of it. */
export const MIN_GAS_WEI = 2_000_000_000_000_000n;

/** A literal of the compose's `environment`, without its quotes. */
export function literal(compose: string, key: string): string | undefined {
  return new RegExp(`^\\s+${key}: "?([^"\\n]+)"?$`, "m").exec(compose)?.[1];
}

const list = (value: string | undefined) => (value ?? "").split(",").map((s) => s.trim()).filter(Boolean);

export async function preflight(compose: string, jid: Address): Promise<Check[]> {
  const chainId = Number(literal(compose, "CHAIN_ID"));
  const rpcs = list(literal(compose, "RPCS"));
  const core = literal(compose, "CORE") as Address;
  const factory = literal(compose, "GUARD_FACTORY") as Address;
  const usdc = literal(compose, "USDC") as Address;
  const mainnet = list(literal(compose, "MAINNET_RPC"));
  const ensOn = literal(compose, "ENS") === "on";
  const checks: Check[] = [];

  // Each RPC by itself: behind the mod's fallback a dead second one would show only when the first fails.
  for (const url of rpcs) {
    const one = createPublicClient({ transport: http(url, { retryCount: 1 }) });
    const [id, safe] = await Promise.all([one.getChainId().catch(() => undefined), one.getBlock({ blockTag: "safe" }).catch(() => undefined)]);
    checks.push([`${url} answers as chain ${chainId}`, id === chainId, id === undefined ? "no answer" : undefined]);
    checks.push([`${url} knows the safe head`, !!safe, safe ? `block ${safe.number}` : "no safe block"]);
  }
  checks.push(["two RPCs or more", rpcs.length >= 2, `${rpcs.length}`]);

  // Reads only: the account below never signs anything.
  const chain = new ModChain({ chainId, rpcs, core, factory, usdc }, privateKeyToAccount(generatePrivateKey()));
  const c = chain.client;
  const [coreCode, factoryCode] = await Promise.all([c.getCode({ address: core }), c.getCode({ address: factory })]);
  const hasFactory = !!factoryCode && factoryCode !== "0x";
  checks.push(["Core has code", !!coreCode && coreCode !== "0x", core]);
  checks.push(["guard factory has code", hasFactory, factory]);
  if (hasFactory) {
    const abi = parseAbi(["function core() view returns (address)", "function measure() view returns (address)"]);
    const [fc, fu] = await Promise.all([
      c.readContract({ address: factory, abi, functionName: "core" }),
      c.readContract({ address: factory, abi, functionName: "measure" }),
    ]);
    checks.push(["factory is over the compose's Core and USDC", fc.toLowerCase() === core.toLowerCase() && fu.toLowerCase() === usdc.toLowerCase()]);
  }
  // Awards and relayed Picks go from J_id on this one chain.
  const gas = await c.getBalance({ address: jid });
  checks.push([`J_id has gas (≥ ${formatEther(MIN_GAS_WEI)} ETH)`, gas >= MIN_GAS_WEI, `${jid}: ${formatEther(gas)} ETH`]);

  checks.push(["MAINNET_RPC is in the compose (a rule that names a person reads it)", mainnet.length > 0]);
  for (const url of mainnet) {
    const id = await createPublicClient({ transport: http(url, { retryCount: 1 }) }).getChainId().catch(() => undefined);
    checks.push([`${url} answers as Ethereum mainnet`, id === 1, id === undefined ? "no answer" : `chain ${id}`]);
  }

  if (!ensOn) {
    // Names off: the mod names no Hand, so the guard must check none.
    if (hasFactory) {
      const reader = await chain.names().catch(() => undefined);
      checks.push(["names off: the factory has no name reader", reader === undefined || reader === zeroAddress, reader ?? "no NAMES()"]);
    }
    return checks;
  }

  const ens = new Ens(chain);
  const e = await ens.checkAgainstCompose({ chainId, core, factory, usdc, jid });
  checks.push([`ENS: ahand.eth addr(coin type of ${chainId}) = Core`, e.core]);
  checks.push([`ENS: ahand.eth ahand.token = eip155:${chainId}:USDC`, e.usdc]);
  checks.push([`ENS: ${ens.modName} ahand.guards = eip155:${chainId}:factory`, e.factory]);
  checks.push([`ENS: ${ens.modName} addr(60) = J_id`, e.jid, jid]);
  const spawner = new Spawner(ens, chain);
  const s = await spawner.check().catch(() => undefined);
  checks.push([`ENS: ${ens.modName} ahand.spawner set (the guard awards only through a Hand's name)`, !!s?.ours, s?.ours ?? "none"]);
  // The mod refuses to start on a mismatch: names spawned elsewhere are never read by the guard.
  checks.push(["factory.NAMES().SPAWNER() = ahand.spawner", !!s?.same, s?.reader ?? "no SPAWNER on the reader"]);
  if (s?.same) checks.push(await canary(chain, s.ours!));
  return checks;
}

/**
 * The canary: the latest spawned Hand still alive must read, through the guard's own gate, the K
 * it was spawned for. Anything else (the UniversalResolver upgraded or reset, the parent expired)
 * means every award on chain would revert NameGone now.
 */
async function canary(chain: ModChain, spawner: Address): Promise<Check> {
  const c = chain.client;
  const name = "canary: the latest live spawned Hand's keyOf = its K";
  const head = await c.getBlockNumber();
  const now = Number((await c.getBlock({ blockTag: "latest" })).timestamp);
  const event = SPAWNER_ABI.find((item) => item.type === "event" && item.name === "Spawned")!;
  // Back a month of blocks, 10 000 at a time, newest first: the first live one found is the latest.
  for (let to = head; to > 0n && head - to < 216_000n; to -= 10_000n) {
    const from = to > 9_999n ? to - 9_999n : 0n;
    const logs = await c.getLogs({ address: spawner, event, fromBlock: from, toBlock: to }).catch(() => undefined);
    if (!logs) return [name, false, `logs ${from}..${to} unreadable`];
    const live = logs.filter((l) => Number(l.args.expiry) > now).at(-1);
    if (!live) continue;
    const key = await chain.keyOf(live.args.handId!);
    return [name, key.toLowerCase() === live.args.k!.toLowerCase(), `Hand ${live.args.handId}: keyOf ${key}, K ${live.args.k}`];
  }
  return [name, true, "no live spawned Hand yet, skipped"];
}

if (import.meta.main) {
  const file = process.argv[2] ?? join(import.meta.dirname, "../compose.yml");
  const jidFile = process.env.JID_FILE ?? join(process.env.HOME!, ".config/ahand-demo/mod-id.json");
  const jid = JSON.parse(readFileSync(jidFile, "utf8")).address as Address;
  const checks = await preflight(readFileSync(file, "utf8"), jid);
  for (const [name, ok, note] of checks) console.log(`${ok ? "ok  " : "FAIL"} ${name}${note ? `  (${note})` : ""}`);
  process.exit(checks.every(([, ok]) => ok) ? 0 : 1);
}
