/**
 * Nostr for the mod (READER.md §7.3): it listens for NIP-17 gift wraps to N on the configured
 * relays, and sends only one kind of message, the reveal, to the asker's R.
 *
 * The listener is its own and small, not `@ahand/deliver`'s, for two reasons: stage S0 counts a
 * wrap's raw size before anything else, and a guarded give carries `fields` and `salt`, which an
 * envelope reader that drops unknown fields would lose. Every check of `unwrapEnvelope` is kept:
 * wrap id and signature, seal signature, seal author = rumor author, rumor kind, id and `p` tag.
 *
 * Wraps are counted by id once, whichever relay brought them first.
 */
import { decrypt, encrypt, getConversationKey } from "nostr-tools/nip44";
import { createRumor, createSeal, createWrap } from "nostr-tools/nip59";
import { finalizeEvent, generateSecretKey, getEventHash, getPublicKey, verifyEvent, type NostrEvent } from "nostr-tools/pure";
import { bytesToHex, hexToBytes } from "nostr-tools/utils";
import { nostrTransport, verifiedWrap, type RelayAnswer } from "@ahand/deliver";
import type { Hex } from "viem";

import { errorCode, log } from "./log.ts";

export const GIFT_WRAP_KIND = 1059;
const SEAL_KIND = 13;
const RUMOR_KIND = 14;
/** NIP-59 back-dates wraps by up to two days. */
const BACKDATE = 2 * 24 * 60 * 60;
/** Larger frames are dropped before parsing: S0 allows 24 KiB, this only keeps a relay from making us parse megabytes. */
const MAX_FRAME = 64 * 1024;
/**
 * How many wrap ids the listener remembers to take each wrap once: the oldest is forgotten past
 * this, so a flood of wraps to N cannot grow the set without end. A forgotten wrap a relay sends
 * again is taken again, and the Hand drops it as a duplicate of its give link.
 */
export const REMEMBER_WRAPS = 100_000;

/** A wrap as it arrived: its id, its size in characters, and the raw event. */
export interface Arrived {
  id: string;
  size: number;
  wrap: NostrEvent;
}

/** A wrap opened with N: who sealed it, the rumor's id and time, and its content parsed as JSON. */
export interface OpenedWrap {
  from: Hex;
  rumorId: string;
  at: number;
  content: unknown;
}

function openLayer(event: { content: string; pubkey: string }, sk: Uint8Array): unknown {
  return JSON.parse(decrypt(event.content, getConversationKey(sk, event.pubkey)));
}

/** Opens a gift wrap to N, with every NIP-17 check, and returns the rumor's content parsed; throws a coded error. */
export function openWrap(wrap: NostrEvent, nSecret: string): OpenedWrap {
  const fail = (code: string): never => {
    throw Object.assign(new Error(code), { code });
  };
  const checked = verifiedWrap(wrap);
  if (!checked) fail("WRAP_SIG");
  const sk = hexToBytes(nSecret);
  let seal: NostrEvent;
  try {
    seal = openLayer(checked!, sk) as NostrEvent;
  } catch {
    return fail("WRAP_DECRYPT");
  }
  if (!seal || seal.kind !== SEAL_KIND) fail("NOT_SEAL");
  if (!verifyEvent({ ...seal })) fail("SEAL_SIG");
  let rumor: NostrEvent;
  try {
    rumor = openLayer(seal, sk) as NostrEvent;
  } catch {
    return fail("SEAL_DECRYPT");
  }
  if (!rumor || rumor.pubkey !== seal.pubkey) fail("RUMOR_AUTHOR");
  if (rumor.kind !== RUMOR_KIND || typeof rumor.content !== "string" || !Array.isArray(rumor.tags)) fail("RUMOR_KIND");
  if (getEventHash(rumor) !== rumor.id) fail("RUMOR_ID");
  const me = getPublicKey(sk);
  if (!rumor.tags.some((t) => Array.isArray(t) && t[0] === "p" && t[1] === me)) fail("RUMOR_TO");
  let content: unknown;
  try {
    content = JSON.parse(rumor.content);
  } catch {
    return fail("RUMOR_JSON");
  }
  return { from: `0x${rumor.pubkey}`, rumorId: rumor.id, at: rumor.created_at, content };
}

/** Seals `content` from `secret` to the x-only key `to` as NIP-17 (14 → 13 → 1059). */
export function sealTo(to: Hex, content: unknown, secret: string): { wrap: NostrEvent; id: string } {
  const recipient = to.replace(/^0x/, "").toLowerCase();
  const sk = hexToBytes(secret);
  const rumor = createRumor({ kind: RUMOR_KIND, content: JSON.stringify(content), tags: [["p", recipient]] }, sk);
  return { wrap: createWrap(createSeal(rumor, sk, recipient), recipient), id: rumor.id };
}

/* ------------------------------------------------ payloads over HTTP (NIP-44) */

export type { NostrEvent };

/** A fresh x-only key pair: the secret as 64 hex digits (no prefix) and the public key 0x-prefixed. */
export function newNostrKey(): { secret: string; pub: Hex } {
  const sk = generateSecretKey();
  return { secret: bytesToHex(sk), pub: `0x${getPublicKey(sk)}` };
}

/** NIP-44 v2 of the JSON text of `value`, from `secret` to the x-only key `to` (rules, cards, precheck). */
export function sealPayload(secret: string, to: Hex, value: unknown): string {
  return encrypt(JSON.stringify(value), getConversationKey(hexToBytes(secret.replace(/^0x/, "")), to.replace(/^0x/, "").toLowerCase()));
}

/** Opens a NIP-44 v2 payload sent between `secret` and `from`, parsed as JSON; throws on a wrong key (invalid MAC). */
export function openPayload<T>(secret: string, from: Hex, payload: string): T {
  return JSON.parse(decrypt(payload, getConversationKey(hexToBytes(secret.replace(/^0x/, "")), from.replace(/^0x/, "").toLowerCase()))) as T;
}

/**
 * A NIP-98 `Authorization` header value (`Nostr <base64 event>`, kind 27235, tags u and method),
 * as `nostr-tools/nip98` `getToken` writes it: how R asks for its cards.
 */
export function httpAuth(secret: string, url: string, method = "GET"): string {
  const event = finalizeEvent(
    { kind: 27235, created_at: Math.floor(Date.now() / 1000), tags: [["u", url], ["method", method]], content: "" },
    hexToBytes(secret.replace(/^0x/, "")),
  );
  return `Nostr ${Buffer.from(JSON.stringify(event)).toString("base64")}`;
}

/* -------------------------------------------------------------- listening */

export interface Listener {
  stop(): void;
  /** Relays that finished their stored events (EOSE) on the current connection. */
  ready(): string[];
  /** Wrap ids remembered now (at most `remember`). */
  remembered(): number;
}

/**
 * Listens on every relay for kind 1059 tagged to N since `since` (seconds) minus the NIP-59
 * back-dating, reconnecting with growing pauses. NIP-42: a relay that challenges gets an AUTH
 * signed by N (it already knows we read N). Each wrap id reaches `onWrap` once while it is among
 * the last `remember` ids.
 */
export function listen(relays: readonly string[], nSecret: string, since: number, onWrap: (a: Arrived) => void, remember = REMEMBER_WRAPS): Listener {
  const sk = hexToBytes(nSecret);
  const n = getPublicKey(sk);
  const seen = new Set<string>();
  const ready = new Set<string>();
  let stopped = false;
  const sockets = new Map<string, WebSocket>();

  const connect = (url: string, attempt: number) => {
    if (stopped) return;
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      return retry(url, attempt);
    }
    sockets.set(url, ws);
    const sub = `n${Math.floor(Math.random() * 1e9)}`;
    const req = () => ws.send(JSON.stringify(["REQ", sub, { kinds: [GIFT_WRAP_KIND], "#p": [n], since: Math.max(0, since - BACKDATE) }]));
    ws.onopen = () => {
      attempt = 0;
      req();
    };
    ws.onmessage = (msg) => {
      const data = typeof msg.data === "string" ? msg.data : "";
      if (data.length > MAX_FRAME + 1024) return;
      let frame: unknown;
      try {
        frame = JSON.parse(data);
      } catch {
        return;
      }
      if (!Array.isArray(frame)) return;
      if (frame[0] === "EVENT" && frame[1] === sub && frame[2] && typeof frame[2] === "object") {
        const ev = frame[2] as NostrEvent;
        if (typeof ev.id !== "string" || seen.has(ev.id)) return;
        seen.add(ev.id);
        if (seen.size > remember) seen.delete(seen.values().next().value!);
        onWrap({ id: ev.id, size: data.length, wrap: ev });
      } else if (frame[0] === "EOSE" && frame[1] === sub) {
        ready.add(url);
        log("I_RELAY", { state: "READ" });
      } else if (frame[0] === "AUTH" && typeof frame[1] === "string" && frame[1].length <= 256) {
        const auth = finalizeEvent(
          { kind: 22242, created_at: Math.floor(Date.now() / 1000), tags: [["relay", url], ["challenge", frame[1]]], content: "" },
          sk,
        );
        ws.send(JSON.stringify(["AUTH", auth]));
        req();
      }
    };
    ws.onclose = () => {
      ready.delete(url);
      sockets.delete(url);
      retry(url, attempt + 1);
    };
    ws.onerror = () => {
      log("W_RELAY", { attempt });
    };
  };
  const retry = (url: string, attempt: number) => {
    if (stopped) return;
    const pause = Math.min(30_000, 500 * 2 ** Math.min(attempt, 6));
    setTimeout(() => connect(url, attempt), pause);
  };
  for (const url of relays) connect(url, 0);
  return {
    stop() {
      stopped = true;
      for (const ws of sockets.values()) {
        try {
          ws.close();
        } catch {
          /* closing anyway */
        }
      }
    },
    ready: () => [...ready],
    remembered: () => seen.size,
  };
}

/** Publishes a wrap on every relay; returns each relay's answer. */
export async function publish(relays: readonly string[], wrap: NostrEvent): Promise<RelayAnswer[]> {
  try {
    return await nostrTransport([...relays]).publish(wrap);
  } catch (error) {
    log("W_REVEAL", { kind: errorCode(error) });
    return [];
  }
}
