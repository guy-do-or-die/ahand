/**
 * Before a `phala deploy`: whether the mod would start and serve with this compose. Reads only.
 *
 *   bun packages/judge/scripts/preflight.ts [packages/judge/compose.yml]
 *
 * Checks the compose's literals against the chains: Core and the guard factory have code on Base
 * Sepolia, the factory is over that Core and USDC, J_id (from ~/.config/ahand-demo/mod-id.json,
 * address only) has gas on both chains, and ENS says what the mod checks at start (ENS_CHECK=strict
 * stops the start on any mismatch, and the CVM would restart in a loop).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createPublicClient, formatEther, http, parseAbi, type Address } from "viem";
import { baseSepolia, sepolia } from "viem/chains";

import { Ens } from "../src/ens.ts";

const file = process.argv[2] ?? join(import.meta.dirname, "../compose.yml");
const compose = readFileSync(file, "utf8");
const literal = (key: string) => new RegExp(`^\\s+${key}: "?([^"\\n]+)"?$`, "m").exec(compose)?.[1];
const core = literal("CORE") as Address;
const factory = literal("GUARD_FACTORY") as Address;
const usdc = literal("USDC") as Address;
const baseRpc = literal("BASE_RPC")!;
const ensRpc = literal("ENS_RPC")!;
const jid = JSON.parse(readFileSync(join(process.env.HOME!, ".config/ahand-demo/mod-id.json"), "utf8")).address as Address;

const base = createPublicClient({ chain: baseSepolia, transport: http(baseRpc) });
const l1 = createPublicClient({ chain: sepolia, transport: http(ensRpc) });
const checks: [string, boolean, string?][] = [];

const [coreCode, factoryCode] = await Promise.all([base.getCode({ address: core }), base.getCode({ address: factory })]);
checks.push(["Core has code on Base Sepolia", !!coreCode && coreCode !== "0x", core]);
checks.push(["guard factory has code on Base Sepolia", !!factoryCode && factoryCode !== "0x", factory]);
if (factoryCode && factoryCode !== "0x") {
  const abi = parseAbi(["function CORE() view returns (address)", "function USDC() view returns (address)"]);
  const [fc, fu] = await Promise.all([
    base.readContract({ address: factory, abi, functionName: "CORE" }),
    base.readContract({ address: factory, abi, functionName: "USDC" }),
  ]);
  checks.push(["factory is over the compose's Core and USDC", fc.toLowerCase() === core.toLowerCase() && fu.toLowerCase() === usdc.toLowerCase()]);
}
const [gasBase, gasL1] = await Promise.all([base.getBalance({ address: jid }), l1.getBalance({ address: jid })]);
checks.push(["J_id has gas on Base Sepolia (≥ 0.002)", gasBase >= 2_000_000_000_000_000n, `${formatEther(gasBase)} ETH`]);
checks.push(["J_id has gas on Ethereum Sepolia (≥ 0.01)", gasL1 >= 10_000_000_000_000_000n, `${formatEther(gasL1)} ETH`]);

const ens = new Ens({ rpc: ensRpc }, { address: jid } as never);
const e = await ens.checkAgainstCompose({ chainId: 84532, core, factory, usdc, jid });
checks.push([`ENS: ahand.eth addr(Base Sepolia) = Core`, e.core]);
checks.push([`ENS: ahand.eth ahand.token = USDC`, e.usdc]);
checks.push([`ENS: ${ens.judgeName} ahand.guards = factory`, e.factory]);
checks.push([`ENS: ${ens.judgeName} addr(60) = J_id`, e.jid, jid]);
const spawner = await ens.text(ens.judgeName, "ahand.spawner").catch(() => null);
checks.push([`ENS: ${ens.judgeName} ahand.spawner set (names per Hand; optional)`, !!spawner, spawner ?? "none"]);

for (const [name, ok, note] of checks) console.log(`${ok ? "ok  " : "FAIL"} ${name}${note ? `  (${note})` : ""}`);
const required = checks.filter(([name]) => !name.includes("optional"));
process.exit(required.every(([, ok]) => ok) ? 0 : 1);
