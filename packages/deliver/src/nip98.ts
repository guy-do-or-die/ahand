/**
 * A NIP-98 HTTP auth header (`Authorization: Nostr <base64 event>`, kind 27235, tags `u` and
 * `method`), signed by a chat key: how a key proves it is asking, as a guarded Hand's asker asks the
 * mod for the cards sealed to R. The event's time is this machine's, as NIP-98 means it.
 */
import { getToken } from "nostr-tools/nip98";
import { finalizeEvent } from "nostr-tools/pure";
import { secretBytes, type Hex } from "./envelope.ts";

export function httpAuth(url: string, method: string, secret: Hex | string): Promise<string> {
  const sk = secretBytes(secret);
  return getToken(url, method, (event) => finalizeEvent(event, sk), true);
}
