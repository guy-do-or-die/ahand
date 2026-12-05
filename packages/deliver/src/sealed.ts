/**
 * A payload sealed from one key to another with NIP-44 v2, without NIP-17's layers: for a body
 * that travels over HTTP rather than a relay (a guarded Hand's cards, from the verifier's inbox key
 * N to the asker's key R). Both sides compute the same conversation key, so either opens what the
 * other sealed; any third key gets `invalid MAC`.
 */
import { decrypt, encrypt, getConversationKey } from "nostr-tools/nip44";
import { bare, secretBytes, type Hex } from "./envelope.ts";

/** Seals `text` with `secret` for the x-only key `to`. */
export function sealTo(text: string, secret: Hex | string, to: Hex | string): string {
  return encrypt(text, getConversationKey(secretBytes(secret), bare(to, "to")));
}

/** Opens what `from` sealed for `secret`'s key; throws when it was sealed for another key or changed. */
export function openSealed(sealed: string, secret: Hex | string, from: Hex | string): string {
  return decrypt(sealed, getConversationKey(secretBytes(secret), bare(from, "from")));
}
