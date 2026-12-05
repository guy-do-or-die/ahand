/**
 * A name per Hand (step С3, READER.md §5.2, §6.2): once a rule is accepted, J_id asks the
 * AHandSpawner on Sepolia for `h<chain>-<core8>-<id>.<the mod's name>` (the spawner's `labelOf`), its records frozen on a resolver of its
 * own, living until the Hand's expiry. The spawner builds the label and caps the expiry.
 *
 * The spawner's address comes from `ahand.spawner` on the mod's name (or the configuration in a
 * rehearsal). Without one, nothing is spawned and the Hand's status is read through the mod's name
 * (line 6 yellow, "waiting for the name").
 */
import { parseAbi, zeroHash, type Address, type Hex } from "viem";

import type { ModChain } from "./chain.ts";
import type { Ens } from "./ens.ts";
import type { Mod, ServedHand } from "./main.ts";
import { KEY } from "./ens.ts";
import { errorCode, log } from "./log.ts";

export const SPAWNER_ABI = parseAbi([
  "function spawn(uint256 handId, uint64 expiry, address k, bytes32 n, address guard, bytes32 ruleHash, bytes32 compose) returns (address resolver)",
  "function resolverOf(uint256 handId) view returns (address)",
  "function labelOf(uint256 handId) view returns (string)",
  "function REGISTRY() view returns (address)",
]);

const REGISTRY_ABI = parseAbi(["function getResolver(string label) view returns (address)"]);
const ZERO = "0x0000000000000000000000000000000000000000";

export interface SpawnArgs {
  handId: bigint;
  expiry: number;
  k: Address;
  n: Hex;
  guard: Address;
  ruleHash: Hex;
  compose: Hex;
}

export class Spawner {
  private address?: Address;

  constructor(
    private readonly ens: Ens,
    private readonly chain: ModChain,
    configured?: Address,
  ) {
    this.address = configured;
  }

  async spawner(): Promise<Address | undefined> {
    if (this.address) return this.address;
    const value = await this.ens.text(this.ens.modName, KEY.spawner).catch(() => null);
    if (value && /^0x[0-9a-fA-F]{40}$/.test(value)) this.address = value as Address;
    return this.address;
  }

  /**
   * The Hand's name (`<label>.<mod's name>`, the label as the spawner writes it), and whether it
   * stands: the mod registry still points the label at the resolver the spawner last made for it.
   */
  async nameOf(handId: bigint): Promise<{ name: string; stands: boolean } | undefined> {
    const at = await this.spawner();
    if (!at) return undefined;
    const c = this.ens.client;
    const [label, resolver, registry] = await Promise.all([
      c.readContract({ address: at, abi: SPAWNER_ABI, functionName: "labelOf", args: [handId] }),
      c.readContract({ address: at, abi: SPAWNER_ABI, functionName: "resolverOf", args: [handId] }),
      c.readContract({ address: at, abi: SPAWNER_ABI, functionName: "REGISTRY" }),
    ]);
    const current = await c.readContract({ address: registry, abi: REGISTRY_ABI, functionName: "getResolver", args: [label] });
    return { name: `${label}.${this.ens.modName}`, stands: resolver !== ZERO && current.toLowerCase() === resolver.toLowerCase() };
  }

  /**
   * Spawns the Hand's name unless it already stands. A name the owner cleared (a squatted label
   * unregistered or pointed elsewhere) is spawned again. Returns the name and the transaction, if any.
   */
  async spawn(args: SpawnArgs): Promise<{ name?: string; tx?: Hex }> {
    const at = await this.spawner();
    if (!at) return {};
    let name: string | undefined;
    try {
      const now = await this.nameOf(args.handId);
      name = now?.name;
      if (now?.stands) return { name };
      const { request } = await this.ens.client.simulateContract({
        account: this.chain.jid,
        address: at,
        abi: SPAWNER_ABI,
        functionName: "spawn",
        args: [args.handId, BigInt(args.expiry), args.k, args.n, args.guard, args.ruleHash, args.compose],
      });
      const tx = await this.chain.wallet.writeContract(request);
      log("I_SPAWN", { hand: args.handId, tx });
      return { name, tx };
    } catch (error) {
      log("W_SPAWN", { hand: args.handId, kind: errorCode(error) });
      return { name };
    }
  }
}

/**
 * Makes sure Hand `h` has its name, and says whether it stands: spawns it when it does not (first
 * time, after a failed try, or after the owner cleared a squatted label), waits for the transaction,
 * and reads it back. Concurrent calls share one try. The guard will award only to a Hand whose name
 * names this K, so `award` calls this first.
 */
export function ensureName(mod: Mod, h: ServedHand): Promise<boolean> {
  if (!mod.spawner || h.erased) return Promise.resolve(false);
  h.naming ??= nameOnce(mod, h).finally(() => (h.naming = undefined));
  return h.naming;
}

async function nameOnce(mod: Mod, h: ServedHand): Promise<boolean> {
  const spawner = mod.spawner!;
  const platform = await mod.tee.info().catch(() => ({}) as { compose_hash?: Hex });
  const r = await spawner.spawn({
    handId: h.handId,
    expiry: h.expiry,
    k: mod.keys.k.address,
    n: mod.keys.n,
    guard: h.guard,
    ruleHash: h.terms.ruleHash,
    compose: platform.compose_hash ?? zeroHash,
  });
  if (r.name) h.ens = { name: r.name, ...(r.tx ? { spawnTx: r.tx } : h.ens?.spawnTx ? { spawnTx: h.ens.spawnTx } : {}) };
  if (r.tx) {
    const ok = await mod.chain.wait(r.tx).catch(() => false);
    if (!ok) log("W_SPAWN", { hand: h.handId, tx: r.tx });
  }
  const now = await spawner.nameOf(h.handId).catch(() => undefined);
  h.nameStands = !!now?.stands;
  h.nameTries = h.nameStands ? 0 : h.nameTries + 1;
  return h.nameStands;
}

/**
 * Whether this tick should try a Hand's name: every tick while it has never stood, backing off
 * (1, 2, 4 … 16 ticks) after failed tries; about once a minute once it stands, to catch a cleared squat.
 */
export function nameDue(h: ServedHand, tick: number): boolean {
  if (h.nameStands) return tick % 15 === 0;
  return tick % Math.min(16, 2 ** Math.min(h.nameTries, 4)) === 0;
}
