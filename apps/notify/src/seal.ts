/**
 * What the store holds is sealed by what it is about. A watch on a Nostr key is filed under a
 * hash of that key and encrypted with a key derived from it; a watch on a thanks, under a hash of
 * the Give it waits for (chain, Core, Hand, signer, the answer's dataHash) and encrypted the same
 * way. So the store alone says neither which keys or Hands are watched nor where a notification
 * would go: whoever reads it needs the key or the Give first. The server learns both only when a
 * call names them, and forgets them when it answers.
 *
 * The index is SHA-256 over a domain-separated string; the cipher is AES-256-GCM with a key from
 * HKDF-SHA-256 over the same material under another label, a fresh 12-byte IV each time, all in
 * Web Crypto (Node.js, Bun and browsers alike). Sealed text is base64url of IV ‖ ciphertext.
 */

const text = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

/** The store's key for a watch on `material`: hex SHA-256, never the material itself. */
export async function indexOf(scope: "key" | "thanks", material: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", text.encode(`ahand-notify/index/${scope}/v1\n${material}`));
  return Buffer.from(digest).toString("hex");
}

async function aesKeyOf(material: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", text.encode(material), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: text.encode("ahand-notify"), info: text.encode("seal/v1") },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function seal(material: string, plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKeyOf(material), text.encode(plain)));
  const out = new Uint8Array(iv.length + sealed.length);
  out.set(iv);
  out.set(sealed, iv.length);
  return b64url(out);
}

/** The plain text, or undefined when `sealed` was not sealed by this material (or was altered). */
export async function unseal(material: string, sealed: string): Promise<string | undefined> {
  try {
    const bytes = new Uint8Array(Buffer.from(sealed, "base64url"));
    if (bytes.length < 12 + 16) return undefined;
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) }, await aesKeyOf(material), bytes.slice(12));
    return new TextDecoder().decode(plain);
  } catch {
    return undefined;
  }
}
