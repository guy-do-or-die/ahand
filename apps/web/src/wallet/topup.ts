import type { Address } from "viem";

import { clientOf } from "../chain/hooks";
import { config } from "../config";
import { inMiniApp, inWebClient, miniApp } from "../miniapp";
import { whoByClient, whoNow } from "./who";

/**
 * Inside a Farcaster phone app the person sends with the client's own wallet, which takes no
 * paymaster (miniapps.farcaster.xyz, wallets: "No paymaster support yet") and signs no operation of
 * the sponsor's. So where aHand pays for a Hand with no reward, it puts a little ether on the
 * person's address first (apps/sponsor `ahand_topUp`, docs/sponsor.md): the person's Quick Auth token
 * says which Farcaster account asks, the server brings the address to what such a Hand and its thanks
 * cost there, at most once a day, and the page waits until the address holds it before the wallet is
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

/** Whether the address holds `need` by now, asked again until it does or `ARRIVE_MS` is over. */
async function arrived(address: Address, need: bigint): Promise<boolean> {
  const client = clientOf(config.chain.id);
  for (let waited = 0; waited <= ARRIVE_MS; waited += LOOK_MS) {
    const has = await client.getBalance({ address }).catch(() => undefined);
    if (has !== undefined && has >= need) return true;
    await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
  }
  return false;
}

/**
 * Asks the sponsor to bring the address that is in to what a Hand with no reward and its thanks cost,
 * and waits until it holds that. True once it does (also when it held enough already); false when the
 * server turned it down, or the ether did not come in time: then the person pays as anywhere else.
 */
export async function topUp(): Promise<boolean> {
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
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ahand_topUp", params: [address] }),
      }),
      ASK_MS,
    );
    // Turned down, or perhaps sent (a 502): either way the person pays as anywhere else, and nothing is asked again.
    if (!answer.ok) return false;
    const body = (await answer.json()) as { result?: { need?: unknown } };
    const need = typeof body.result?.need === "string" && /^0x[0-9a-f]+$/i.test(body.result.need) ? BigInt(body.result.need) : undefined;
    return need !== undefined && (await arrived(address, need));
  } catch {
    return false;
  }
}
