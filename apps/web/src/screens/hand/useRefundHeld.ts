import type { CoreHand } from "@ahand/sdk";
import { useEffect, useState } from "react";
import type { Address } from "viem";

import { useNow, usePending } from "../../chain";

/** A closing older than this, in seconds, is known to every node: a read that finds nothing held is the last one. */
const KNOWN_AFTER = 60;

export type RefundedHand = Pick<CoreHand, "token" | "raiser" | "closedAt" | "reward">;

/**
 * What Core holds for the raiser of a Hand whose reward was sent back, in its token: nothing where
 * the reward reached them, and something where the token refused their address, or where other money
 * waits for them. Undefined until it is read, and for any other Hand. Nothing comes to wait for a
 * Hand after its closing, so once nothing was found the read is not made again on every block.
 */
export function useRefundHeld(chainId: number | undefined, core: Address | undefined, hand: Partial<RefundedHand> | undefined, state: string | undefined): bigint | undefined {
  const now = useNow(chainId);
  const [nothing, setNothing] = useState<string>();
  const key = core && hand?.raiser && hand.token && state === "refunded" && (hand.reward ?? 0n) > 0n ? `${chainId}:${core}:${hand.token}:${hand.raiser}:${hand.closedAt}` : undefined;
  const settled = key !== undefined && nothing === key;
  const held = usePending(key === undefined || settled ? undefined : core, hand?.token, hand?.raiser, chainId).data;
  const final = held === 0n && now !== undefined && now.timestamp - (hand?.closedAt ?? 0) > KNOWN_AFTER;
  useEffect(() => {
    if (final) setNothing(key);
  }, [final, key]);
  return settled ? 0n : held;
}
