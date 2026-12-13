/**
 * Asking a notify server (apps/notify) to tell someone when a gift wrap reaches a key: the request
 * both sides build and check, so the page and the server cannot drift apart.
 *
 * A watch names the key it is for, where the notification goes (`to`, by the way it travels: a
 * Farcaster client's URL and token, which the client gives the page), the language, and whether the key is a Hand's inbox
 * (its raiser) or a Give's chat key (its giver). A giver's watch may also name the Give itself,
 * so a thanks for it can be told too. It is signed by that very key, as a NIP-98 HTTP auth event
 * (kind 27235: the URL, the method and the SHA-256 of the watch as sent), so only whoever reads
 * a key can have its messages told, and the signature is good for one URL for five minutes.
 */
import { finalizeEvent, getPublicKey, verifyEvent, type NostrEvent } from "nostr-tools/pure";
import { bytesToHex } from "nostr-tools/utils";

import { bare, secretBytes, type Hex } from "./envelope.ts";

export const HTTP_AUTH_KIND = 27235;
/** How far a request's signing time may be from the server's clock, seconds. */
export const HTTP_AUTH_WINDOW = 300;

export type NotifyRole = "raiser" | "giver";

/** The Give a giver waits to be thanked for: what Core logs in `Given` beside `Thanked`. */
export interface ThanksWatch {
  chainId: number;
  core: string;
  handId: string;
  signer: string;
  dataHash: string;
}

/**
 * Where a notification goes, by the way it travels. Today one way: a Farcaster client's URL and
 * token for one person. The field `via` names it, so another way (a browser's Web Push
 * subscription, a UnifiedPush endpoint) is one more kind here, not another request.
 */
export type NotifyTo = { via: "farcaster"; url: string; token: string };

export interface Watch {
  v: 1;
  /** The watched key's public half, 64 hex characters. */
  key: string;
  to: NotifyTo;
  lang: string;
  role: NotifyRole;
  thanks?: ThanksWatch;
  /** The person took this back: the server drops what it keeps for this key and token, and the Give's where `thanks` names one. */
  stop?: true;
}

export interface WatchRequest {
  /** The watch as JSON text: the signature covers these very bytes. */
  watch: string;
  auth: NostrEvent;
}

function sha256Hex(textValue: string): Promise<string> {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(textValue)).then((digest) => bytesToHex(new Uint8Array(digest)));
}

/** A watch signed by its key's secret, for the server's watch URL (`url`, the whole address it is posted to). */
export async function signedWatch(url: string, secret: Hex, watch: Omit<Watch, "v" | "key">, now = Math.floor(Date.now() / 1000)): Promise<WatchRequest> {
  const sk = secretBytes(secret);
  const text = JSON.stringify({ v: 1, key: getPublicKey(sk), ...watch });
  const auth = finalizeEvent(
    {
      kind: HTTP_AUTH_KIND,
      created_at: now,
      tags: [
        ["u", url],
        ["method", "POST"],
        ["payload", await sha256Hex(text)],
      ],
      content: "",
    },
    sk,
  );
  return { watch: text, auth };
}

const HEX64 = /^[0-9a-f]{64}$/;
const tagOf = (event: NostrEvent, name: string) => event.tags.find((tag) => tag[0] === name)?.[1];

/**
 * The watch in a request, once its signature is the watched key's for this URL, within the window
 * of `now`; otherwise why not, as a short reason.
 */
export async function checkWatch(body: unknown, url: string, now = Math.floor(Date.now() / 1000)): Promise<{ ok: true; watch: Watch } | { ok: false; why: string }> {
  if (!body || typeof body !== "object") return { ok: false, why: "not a watch request" };
  const { watch: text, auth } = body as Record<string, unknown>;
  if (typeof text !== "string" || text.length > 2048 || !auth || typeof auth !== "object") return { ok: false, why: "not a watch request" };
  let watch: Watch;
  try {
    watch = JSON.parse(text) as Watch;
  } catch {
    return { ok: false, why: "the watch is not JSON" };
  }
  const shape = watchProblem(watch);
  if (shape) return { ok: false, why: shape };
  const event = auth as NostrEvent;
  if (event.kind !== HTTP_AUTH_KIND || typeof event.pubkey !== "string" || event.pubkey !== watch.key) return { ok: false, why: "not signed by the watched key" };
  if (!Array.isArray(event.tags) || !Number.isSafeInteger(event.created_at) || Math.abs(event.created_at - now) > HTTP_AUTH_WINDOW) return { ok: false, why: "signed too long ago, or ahead of the server's clock" };
  if (tagOf(event, "u") !== url || tagOf(event, "method") !== "POST") return { ok: false, why: "signed for another address" };
  if (tagOf(event, "payload") !== (await sha256Hex(text))) return { ok: false, why: "signed for another watch" };
  if (!verifyEvent(event)) return { ok: false, why: "the signature is invalid" };
  return { ok: true, watch };
}

function watchProblem(watch: Watch): string | undefined {
  if (!watch || typeof watch !== "object" || watch.v !== 1) return "an unknown watch version";
  if (typeof watch.key !== "string" || !HEX64.test(watch.key)) return "the key is not 32 bytes of hex";
  if (!watch.to || typeof watch.to !== "object") return "no notification details";
  if (watch.to.via !== "farcaster") return "an unknown way to be told";
  if (typeof watch.to.url !== "string" || typeof watch.to.token !== "string") return "no notification details";
  if (typeof watch.lang !== "string" || watch.lang.length > 16) return "no language";
  if (watch.role !== "raiser" && watch.role !== "giver") return "an unknown role";
  if (watch.stop !== undefined && watch.stop !== true) return "neither a watch nor its end";
  if (watch.thanks !== undefined) {
    if (watch.role !== "giver") return "only a giver waits for a thanks";
    const t = watch.thanks;
    if (!t || !Number.isSafeInteger(t.chainId) || t.chainId <= 0) return "the thanks names no chain";
    if (typeof t.core !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(t.core) || typeof t.signer !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(t.signer)) return "the thanks names no Core or signer";
    if (typeof t.handId !== "string" || !/^[0-9]{1,78}$/.test(t.handId)) return "the thanks names no Hand";
    if (typeof t.dataHash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(t.dataHash)) return "the thanks names no dataHash";
  }
  return undefined;
}

/** The material a watch on a thanks is filed and sealed under: the Give as Core logs it, in one spelling. */
export function thanksMaterial(t: ThanksWatch): string {
  return [t.chainId, t.core.toLowerCase(), BigInt(t.handId).toString(), t.signer.toLowerCase(), t.dataHash.toLowerCase()].join(":");
}

/** The key's public half as a watch names it: 64 lowercase hex characters, without 0x. */
export function watchKeyOf(key: string): string {
  return bare(key, "key");
}
