/**
 * Before a `phala deploy`: whether the mod would start and serve with this compose. Reads only.
 *
 *   bun packages/mod/scripts/preflight.ts [packages/mod/compose.yml]
 *
 * Checks the compose's literals against its one chain: the RPCs answer as CHAIN_ID, Core and the
 * guard factory have code, the factory is over that Core and USDC, J_id (from
 * ~/.config/ahand-demo/mod-id.json, address only) has gas, and ENS says what the mod checks at start
 * (ENS_CHECK=strict stops the start on any mismatch, and the CVM would restart in a loop) and names
 * the spawner (no Hand name, no award), which must be the one the factory's name reader reads.
 * A canary then reads the latest live spawned Hand through the guard's gate: keyOf must be its K.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { formatEther, parseAbi, type Address } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";

import { ModChain } from "../src/chain.ts";
import { Ens } from "../src/ens.ts";
import { SPAWNER_ABI, Spawner } from "../src/spawn.ts";

const file = process.argv[2] ?? join(import.meta.dirname, "../compose.yml");
const compose = readFileSync(file, "utf8");
const literal = (key: string) => new RegExp(`^\\s+${key}: "?([^"\\n]+)"?$`, "m").exec(compose)?.[1];
const chainId = Number(literal("CHAIN_ID"));
const rpcs = literal("RPCS")!.split(",");
const core = literal("CORE") as Address;
const factory = literal("GUARD_FACTORY") as Address;
const usdc = literal("USDC") as Address;
const ensOn = literal("ENS") === "on";
const jid = JSON.parse(readFileSync(join(process.env.HOME!, ".config/ahand-demo/mod-id.json"), "utf8")).address as Address;

// Reads only: the account below never signs anything.
const chain = new ModChain({ chainId, rpcs, core, factory, usdc }, privateKeyToAccount(generatePrivateKey()));
const c = chain.client;
const checks: [string, boolean, string?][] = [];

checks.push([`the RPCs answer as chain ${chainId}`, (await c.getChainId()) === chainId]);
const [coreCode, factoryCode] = await Promise.all([c.getCode({ address: core }), c.getCode({ address: factory })]);
checks.push(["Core has code", !!coreCode && coreCode !== "0x", core]);
checks.push(["guard factory has code", !!factoryCode && factoryCode !== "0x", factory]);
if (factoryCode && factoryCode !== "0x") {
  const abi = parseAbi(["function CORE() view returns (address)", "function USDC() view returns (address)"]);
  const [fc, fu] = await Promise.all([
    c.readContract({ address: factory, abi, functionName: "CORE" }),
    c.readContract({ address: factory, abi, functionName: "USDC" }),
  ]);
  checks.push(["factory is over the compose's Core and USDC", fc.toLowerCase() === core.toLowerCase() && fu.toLowerCase() === usdc.toLowerCase()]);
}
// Award, Pick relays, the Hand names and ahand.instance all go from J_id on this one chain.
const gas = await c.getBalance({ address: jid });
checks.push(["J_id has gas (≥ 0.02 ETH)", gas >= 20_000_000_000_000_000n, `${formatEther(gas)} ETH`]);

if (ensOn) {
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
  if (s?.same) checks.push(await canary(s.ours!));
}

/**
 * The canary: the latest spawned Hand still alive must read, through the guard's own gate, the K
 * it was spawned for. Anything else (the UniversalResolver upgraded or reset, the parent expired)
 * means every award on chain would revert NameGone now.
 */
async function canary(spawner: Address): Promise<[string, boolean, string?]> {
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

for (const [name, ok, note] of checks) console.log(`${ok ? "ok  " : "FAIL"} ${name}${note ? `  (${note})` : ""}`);
process.exit(checks.every(([, ok]) => ok) ? 0 : 1);
