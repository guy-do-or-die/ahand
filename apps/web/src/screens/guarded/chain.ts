import { aHandGuardAbi, readThank } from "@ahand/sdk";
import { zeroAddress, zeroHash, type Address, type Hex, type PublicClient } from "viem";

/**
 * What the page reads from the guard clone that raised the Hand (IAHandGuard): its owner, who alone
 * may pick, and the terms set once at the raise, whose `modKey` is the K every mod body must
 * be signed by.
 */

export interface GuardTerms {
  guard: Address;
  owner: Address;
  modKey: Address;
  /** Seconds. */
  deadline: number;
  modThanks: boolean;
  ruleHash: Hex;
}

/** The guard's terms of the Hand, or undefined when the raiser is no guard or its terms are empty (not a guarded Hand). */
export async function readGuard(client: PublicClient, guard: Address, handId: bigint): Promise<GuardTerms | undefined> {
  try {
    const [owner, terms] = await Promise.all([
      client.readContract({ address: guard, abi: aHandGuardAbi, functionName: "owner" }),
      client.readContract({ address: guard, abi: aHandGuardAbi, functionName: "terms", args: [handId] }),
    ]);
    if (terms.modKey === zeroAddress) return undefined;
    return { guard, owner, modKey: terms.modKey, deadline: Number(terms.deadline), modThanks: terms.modThanks, ruleHash: terms.ruleHash };
  } catch (error) {
    // A raiser without these functions (a person, not a guard) reverts or returns nothing.
    if (isNoGuard(error)) return undefined;
    throw error;
  }
}

function isNoGuard(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /ContractFunctionZeroData|returned no data|reverted|execution reverted/i.test(text);
}

/** The Give Core paid for the Hand, or undefined while none was. */
export async function readPaid(client: PublicClient, core: Address, handId: bigint): Promise<Hex | undefined> {
  const { giveHash } = await readThank(client, core, handId);
  return giveHash === zeroHash ? undefined : giveHash;
}
