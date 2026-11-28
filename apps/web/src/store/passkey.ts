import { passkeyIsFor, passkeySaltOf, passkeyUserOf, type KeysMessage } from "@ahand/sdk";
import { bytesToHex, hexToBytes, type Hex } from "viem";

/**
 * A passkey of this site as the source of an account's own secret (@ahand/sdk
 * `masterOfOwnSecret`), for an account whose keys confirmation gives no master.
 *
 * The secret is the passkey's PRF output (WebAuthn's `prf` extension) for `passkeySaltOf` the
 * account: 32 bytes, the same every time this passkey is asked with that input, on every device
 * the passkey reaches, and something only this site's origin can ask for. The passkey's signature
 * is never used: it differs every time.
 *
 * Making one: `create` with the PRF input; an authenticator that gives no PRF output at creation
 * but says PRF is on is asked once more (`get`). One that does not do PRF at all has made a passkey
 * nothing here can use: the outcome says so ("no-prf"), and the browser is told the credential is
 * unknown (`signalUnknownCredential`, where it exists) so its manager may drop it.
 *
 * The user handle is the account's 16 bytes (`passkeyUserOf`) and 16 random ones: a second passkey
 * for the same account never replaces the first in a credential manager, and an answer tells
 * whether the passkey was made for this account ("other-account" otherwise).
 */

export type PasskeyProblem = "rejected" | "no-prf" | "unsupported" | "other-account" | "failed";
export type PasskeyOutcome = { ok: true; id: Hex; secret: Hex } | { ok: false; reason: PasskeyProblem; message?: string };

export interface PasskeyPort {
  /** Makes a passkey for the account, named `label` in the credential manager, and asks its secret. */
  make(signed: KeysMessage, label: string): Promise<PasskeyOutcome>;
  /** Asks a passkey for the account's secret: the one with `id`, or any of this site's the person picks. */
  ask(signed: KeysMessage, id?: Hex): Promise<PasskeyOutcome>;
}

/** Whether this browser offers passkeys at all (an in-app browser often does not). */
export function passkeysHere(): boolean {
  return typeof window !== "undefined" && typeof window.PublicKeyCredential === "function" && typeof navigator.credentials?.create === "function";
}

const buffer = (hex: Hex): ArrayBuffer => new Uint8Array(hexToBytes(hex)).buffer;
const hexOf = (bytes: ArrayBuffer | ArrayBufferView): Hex => bytesToHex(bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
const base64url = (bytes: ArrayBuffer): string => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

interface PrfResults {
  enabled?: boolean;
  results?: { first?: ArrayBuffer | ArrayBufferView };
}

function prfOf(credential: PublicKeyCredential): PrfResults | undefined {
  return (credential.getClientExtensionResults() as { prf?: PrfResults }).prf;
}

function failure(error: unknown): PasskeyOutcome {
  const name = error instanceof Error ? error.name : "";
  // NotAllowedError: the person closed the prompt, or it timed out; the browser does not say which.
  if (name === "NotAllowedError" || name === "AbortError") return { ok: false, reason: "rejected" };
  if (name === "NotSupportedError" || name === "SecurityError") return { ok: false, reason: "unsupported", message: error instanceof Error ? error.message : undefined };
  return { ok: false, reason: "failed", message: error instanceof Error ? error.message.split("\n")[0] : String(error) };
}

async function ask(signed: KeysMessage, id?: Hex): Promise<PasskeyOutcome> {
  if (!passkeysHere()) return { ok: false, reason: "unsupported" };
  let got: PublicKeyCredential;
  try {
    got = (await navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        userVerification: "required",
        ...(id ? { allowCredentials: [{ type: "public-key", id: buffer(id) }] } : {}),
        extensions: { prf: { eval: { first: buffer(passkeySaltOf(signed)) } } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential;
  } catch (error) {
    return failure(error);
  }
  const handle = (got.response as AuthenticatorAssertionResponse).userHandle;
  if (!handle || !passkeyIsFor(hexOf(handle), signed)) return { ok: false, reason: "other-account" };
  const first = prfOf(got)?.results?.first;
  if (!first) return { ok: false, reason: "no-prf" };
  return { ok: true, id: hexOf(got.rawId), secret: hexOf(first) };
}

async function make(signed: KeysMessage, label: string): Promise<PasskeyOutcome> {
  if (!passkeysHere()) return { ok: false, reason: "unsupported" };
  const user = new Uint8Array(32);
  user.set(hexToBytes(passkeyUserOf(signed)), 0);
  user.set(crypto.getRandomValues(new Uint8Array(16)), 16);
  let made: PublicKeyCredential;
  try {
    made = (await navigator.credentials.create({
      publicKey: {
        rp: { name: "aHand" },
        user: { id: user, name: label, displayName: label },
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 },
        ],
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        extensions: { prf: { eval: { first: buffer(passkeySaltOf(signed)) } } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential;
  } catch (error) {
    return failure(error);
  }
  const id = hexOf(made.rawId);
  const prf = prfOf(made);
  const first = prf?.results?.first;
  if (first) return { ok: true, id, secret: hexOf(first) };
  if (prf?.enabled === true) {
    const asked = await ask(signed, id);
    if (asked.ok || asked.reason !== "no-prf") return asked;
  }
  // A passkey nothing here can use: its manager may drop it.
  const signal = (PublicKeyCredential as unknown as { signalUnknownCredential?: (options: { rpId: string; credentialId: string }) => Promise<void> }).signalUnknownCredential;
  await signal?.({ rpId: location.hostname, credentialId: base64url(made.rawId) }).catch(() => undefined);
  return { ok: false, reason: "no-prf" };
}

/** This browser's passkeys. */
export const browserPasskeys: PasskeyPort = { make, ask };
