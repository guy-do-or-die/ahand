import { readThank } from "@ahand/sdk";
import { parseAbi, zeroAddress, zeroHash, type Address, type Hex, type PublicClient } from "viem";

/**
 * What the page reads from the guard clone that raised the Hand (IAHandGuard): its owner, who alone
 * may pick, and the terms set once at the raise, whose `verifier` is the K every verifier body must
 * be signed by. The few functions are written here until the SDK's guard ABI lands.
 */
export const GUARD_ABI = parseAbi([
  "function owner() view returns (address)",
  "function terms(uint256 handId) view returns ((address verifier, uint40 deadline, bool autoAward, bytes32 ruleHash))",
]);

export interface GuardTerms {
  guard: Address;
  owner: Address;
  verifier: Address;
  /** Seconds. */
  deadline: number;
  autoAward: boolean;
  ruleHash: Hex;
}

/** The guard's terms of the Hand, or undefined when the raiser is no guard or its terms are empty (not a guarded Hand). */
export async function readGuard(client: PublicClient, guard: Address, handId: bigint): Promise<GuardTerms | undefined> {
  try {
    const [owner, terms] = await Promise.all([
      client.readContract({ address: guard, abi: GUARD_ABI, functionName: "owner" }),
      client.readContract({ address: guard, abi: GUARD_ABI, functionName: "terms", args: [handId] }),
    ]);
    if (terms.verifier === zeroAddress) return undefined;
    return { guard, owner, verifier: terms.verifier, deadline: Number(terms.deadline), autoAward: terms.autoAward, ruleHash: terms.ruleHash };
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
