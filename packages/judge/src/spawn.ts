/**
 * A name per Hand (step С3, READER.md §5.2, §6.2): once a rule is accepted, J_id asks the
 * HandSpawner on Sepolia for `h84532-<id>.judge.ahand.eth`, its records frozen on a resolver of its
 * own, living until the Hand's expiry. The spawner builds the label and caps the expiry.
 *
 * The spawner's address comes from `ahand.spawner` on judge.ahand.eth (or the configuration in a
 * rehearsal). Without one, nothing is spawned and the Hand's status is read through judge.ahand.eth
 * (line 6 yellow, "waiting for the name").
 */
import { createWalletClient, http, parseAbi, type Address, type Hex, type LocalAccount } from "viem";
import { sepolia } from "viem/chains";

import type { Ens } from "./ens.ts";
import { KEY } from "./ens.ts";
import { errorCode, log } from "./log.ts";

export const SPAWNER_ABI = parseAbi([
  "function spawn(uint256 handId, uint64 expiry, address k, bytes32 n, address guard, bytes32 ruleHash, bytes32 compose) returns (address resolver)",
  "function resolverOf(uint256 handId) view returns (address)",
]);

export interface SpawnArgs {
  handId: bigint;
  expiry: number;
  k: Address;
  n: Hex;
  guard: Address;
  ruleHash: Hex;
  compose: Hex;
}

export function handLabel(chainId: number, handId: bigint): string {
  return `h${chainId}-${handId}`;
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

  /** Spawns the Hand's name; returns the transaction hash, or undefined when there is no spawner or it failed. */
  async spawn(args: SpawnArgs): Promise<Hex | undefined> {
    const at = await this.spawner();
    if (!at) return undefined;
    try {
      const existing = await this.ens.client.readContract({ address: at, abi: SPAWNER_ABI, functionName: "resolverOf", args: [args.handId] });
      if (existing !== "0x0000000000000000000000000000000000000000") return undefined;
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
      return tx;
    } catch (error) {
      log("W_SPAWN", { hand: args.handId, kind: errorCode(error) });
      return undefined;
    }
  }
}
