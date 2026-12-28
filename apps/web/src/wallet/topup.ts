import type { Address } from "viem";

import { clientOf } from "../chain/hooks";
import { config } from "../config";
import { inMiniApp, inWebClient, miniApp } from "../miniapp";
import { whoByClient, whoNow } from "./who";

/**
 * Inside a Farcaster phone app the person sends with the client's own wallet, which takes no
 * paymaster (miniapps.farcaster.xyz, wallets: "No paymaster support yet") and signs no operation of
 * the sponsor's. So where aHand pays for a Hand with no reward, it sends the cost of the one action
 * to the person's address first (apps/sponsor `ahand_topUp`, docs/sponsor.md): the person's Quick
 * Auth token says which Farcaster account asks, the server sends what a raise or a thanks costs
 * there, each at most once a day, and the page waits until the address holds it before the wallet is
 * asked. Everything after is the person's own send, as anywhere else.
 */

/** How long the client has for its token, and the server for its answer. */
const TOKEN_MS = 15_000;
const ASK_MS = 30_000;
/** How long the address is watched for the ether, and how often. */
const ARRIVE_MS = 30_000;
const LOOK_MS = 500;

/** Whether the account that is in sends through a Farcaster phone app's own wallet, where ether is put on the address instead of paying for the send. */
export function topUpAccount(): boolean {
  return config.sponsor === true && inMiniApp() && !inWebClient() && whoByClient() && whoNow() !== undefined;
}

function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("too long")), ms))]);
}

/** How long one look at the balance may take. */
const ONE_LOOK_MS = 5_000;

/** Whether the address holds `atLeast` by now, asked again until it does or `ARRIVE_MS` is over by a timer of its own, however slow a node is. */
async function arrived(address: Address, atLeast: bigint): Promise<boolean> {
  const client = clientOf(config.chain.id);
  let over = false;
  const timer = setTimeout(() => (over = true), ARRIVE_MS);
  try {
    while (!over) {
      const has = await within(client.getBalance({ address }), ONE_LOOK_MS).catch(() => undefined);
      if (has !== undefined && has >= atLeast) return true;
      await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
    }
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Asks the sponsor to send the cost of `what` to the address that is in, and waits until it is there.
 * True once it is; false when the server turned it down, or the ether did not come in time.
 */
export async function topUp(what: "raise" | "thank"): Promise<boolean> {
  const address = whoNow();
  if (!topUpAccount() || !address) return false;
  try {
    const sdk = await miniApp();
    if (!sdk) return false;
    const { token } = await within(sdk.quickAuth.getToken(), TOKEN_MS);
    const answer = await within(
      fetch("/api/sponsor", {
        method: "POST",
        credentials: "omit",
        cache: "no-store",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ahand_topUp", params: [address, what] }),
      }),
      ASK_MS,
    );
    // Turned down, or perhaps sent (a 502): either way the person pays as anywhere else, and nothing is asked again.
    if (!answer.ok) return false;
    const body = (await answer.json()) as { result?: { atLeast?: unknown } };
    const atLeast = typeof body.result?.atLeast === "string" && /^0x[0-9a-f]+$/i.test(body.result.atLeast) ? BigInt(body.result.atLeast) : undefined;
    return atLeast !== undefined && (await arrived(address, atLeast));
  } catch {
    return false;
  }
}
