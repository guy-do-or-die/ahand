import type { CoreHand } from "@ahand/sdk";
import type { Address } from "viem";

import { usePending } from "../../chain";

/** A closing older than this, in seconds, at the block of the read is known to every node: a read that finds nothing held is the last one. */
const KNOWN_AFTER = 60;

export type RefundedHand = Pick<CoreHand, "token" | "raiser" | "closedAt" | "reward">;

/**
 * What Core holds for the raiser of a Hand whose reward was sent back, in its token: nothing where
 * the reward reached them, and something where the token refused their address, or where other money
 * waits for them. Undefined until it is read, and for any other Hand. Nothing comes to wait for a
 * Hand after its closing, so once nothing was found the read is not made again on every block.
 */
export function useRefundHeld(chainId: number | undefined, core: Address | undefined, hand: Partial<RefundedHand> | undefined, state: string | undefined): bigint | undefined {
  const sentBack = state === "refunded" && (hand?.reward ?? 0n) > 0n;
  return usePending(sentBack ? core : undefined, hand?.token, hand?.raiser, chainId, (held, at) => held === 0n && at.timestamp - (hand?.closedAt ?? 0) > KNOWN_AFTER).data;
}
