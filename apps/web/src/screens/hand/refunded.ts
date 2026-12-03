import { CORE_ABI } from "@ahand/sdk";
import { decodeEventLog, isAddressEqual, type Address, type Hex } from "viem";

/**
 * What a landed refund did with the reward, read from its own transaction's logs: Core sent it to
 * the raiser ("paid", a `Paid` for this Hand), or kept it for the raiser to withdraw ("pending", a
 * `Pending`: the token refused the transfer, or it ran out of the payout's gas). "none" when
 * neither is there (a Hand with no reward).
 */
export function refundOutcome(logs: readonly { address: Address; topics: readonly Hex[]; data: Hex }[], core: Address, handId: bigint): "paid" | "pending" | "none" {
  for (const log of logs) {
    if (!isAddressEqual(log.address, core) || log.topics.length === 0) continue;
    let decoded: { eventName: string; args: unknown };
    try {
      decoded = decodeEventLog({ abi: CORE_ABI, topics: log.topics as [Hex, ...Hex[]], data: log.data });
    } catch {
      continue;
    }
    if ((decoded.args as { handId?: bigint }).handId !== handId) continue;
    if (decoded.eventName === "Paid") return "paid";
    if (decoded.eventName === "Pending") return "pending";
  }
  return "none";
}
