/**
 * A name per Hand (step С3, READER.md §5.2, §6.2): once a rule is accepted, J_id asks the
 * HandSpawner on Sepolia for `h<chain>-<core8>-<id>.<the verifier's name>` (the spawner's `labelOf`), its records frozen on a resolver of its
 * own, living until the Hand's expiry. The spawner builds the label and caps the expiry.
 *
 * The spawner's address comes from `ahand.spawner` on the verifier's name (or the configuration in a
 * rehearsal). Without one, nothing is spawned and the Hand's status is read through the verifier's name
 * (line 6 yellow, "waiting for the name").
 */
import { createWalletClient, http, parseAbi, zeroHash, type Address, type Hex, type LocalAccount } from "viem";
import { sepolia } from "viem/chains";

import type { Ens } from "./ens.ts";
import type { Judge, ServedHand } from "./main.ts";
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
    private readonly jid: LocalAccount,
    configured?: Address,
  ) {
    this.address = configured;
  }

  async spawner(): Promise<Address | undefined> {
    if (this.address) return this.address;
    const value = await this.ens.text(this.ens.judgeName, KEY.spawner).catch(() => null);
    if (value && /^0x[0-9a-fA-F]{40}$/.test(value)) this.address = value as Address;
    return this.address;
  }

  /**
   * The Hand's name (`<label>.<verifier's name>`, the label as the spawner writes it), and whether it
   * stands: the judge registry still points the label at the resolver the spawner last made for it.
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
    return { name: `${label}.${this.ens.judgeName}`, stands: resolver !== ZERO && current.toLowerCase() === resolver.toLowerCase() };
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
        account: this.jid,
        address: at,
        abi: SPAWNER_ABI,
        functionName: "spawn",
        args: [args.handId, BigInt(args.expiry), args.k, args.n, args.guard, args.ruleHash, args.compose],
      });
      const wallet = createWalletClient({ chain: sepolia, account: this.jid, transport: http(this.ens.config.rpc) });
      const tx = await wallet.writeContract(request);
      log("I_SPAWN", { hand: args.handId, tx });
      return { name, tx };
    } catch (error) {
      log("W_SPAWN", { hand: args.handId, kind: errorCode(error) });
      return { name };
    }
  }
}

/**
 * Makes sure Hand `h` has its name: spawns it when it does not stand (first time, or after the
 * owner cleared a squatted label). Records the name and the transaction for the Hand's status.
 */
export async function ensureName(judge: Judge, h: ServedHand): Promise<void> {
  if (!judge.spawner || h.erased) return;
  const platform = await judge.tee.info().catch(() => ({}) as { compose_hash?: Hex });
  const r = await judge.spawner.spawn({
    handId: h.handId,
    expiry: h.expiry,
    k: judge.keys.k.address,
    n: judge.keys.n,
    guard: h.guard,
    ruleHash: h.terms.ruleHash,
    compose: platform.compose_hash ?? zeroHash,
  });
  if (r.name) h.ens = { name: r.name, ...(r.tx ? { spawnTx: r.tx } : h.ens?.spawnTx ? { spawnTx: h.ens.spawnTx } : {}) };
}
