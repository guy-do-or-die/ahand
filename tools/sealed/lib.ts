/**
 * What the sealed reader's demo scripts share: flags, keys, the verifier's public answers, raw
 * relay reads, DNS names for ENSv2 and the decoding of a revert.
 *
 * Keys: on the stand and on anvil forks the scripts use anvil's public test keys. On a public test
 * network a key comes from a JSON file whose path is in an environment variable and which holds
 * `{ "privateKey": "0x…" }` (the shape of the demo key files); a key is never a flag, never printed.
 */
import { readFileSync } from "node:fs";

import { ANVIL_KEYS } from "@ahand/sdk/testing";
import {
  BaseError,
  ContractFunctionRevertedError,
  decodeErrorResult,
  recoverMessageAddress,
  toHex,
  type Abi,
  type Hex,
} from "viem";

import type { InfoBody, Signed } from "../../packages/judge/src/api.ts";

/* -------------------------------------------------------------------- flags */

export type Flags = Record<string, string | true>;

/** `--name value` and bare `--name`; positional words are refused, so a typo cannot pass silently. */
export function flagsOf(argv: string[], known: readonly string[]): Flags {
  const out: Flags = {};
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i]!;
    if (!word.startsWith("--")) throw new Error(`unexpected argument: ${word}`);
    const name = word.slice(2);
    if (!known.includes(name)) throw new Error(`unknown flag --${name} (known: ${known.map((k) => `--${k}`).join(" ")})`);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) out[name] = true;
    else {
      out[name] = next;
      i++;
    }
  }
  return out;
}

export function text(flags: Flags, name: string, fallback?: string): string {
  const v = flags[name];
  if (typeof v === "string") return v;
  if (fallback !== undefined) return fallback;
  throw new Error(`--${name} is required`);
}

export function optional(flags: Flags, name: string): string | undefined {
  const v = flags[name];
  return typeof v === "string" ? v : undefined;
}

/* --------------------------------------------------------------------- hosts */

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

/** Whether a URL points at this machine: the stand's relay, an anvil fork, a local verifier. */
export function isLocal(url: string): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Junk goes to the stand's relay or a fork's, never to a public relay. */
export function requireLocal(url: string, what: string): void {
  if (!isLocal(url)) throw new Error(`${what} must be on this machine (127.0.0.1, localhost or [::1]): refusing ${url}`);
}

/* ---------------------------------------------------------------------- keys */

/**
 * A private key: from the JSON file named by `env` when it is set, else anvil's public test key
 * `anvilIndex` (only when `local` says the chain is the stand or a fork).
 */
export function keyFrom(env: string, anvilIndex: number, local: boolean): Hex {
  const path = process.env[env];
  if (path) {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { privateKey?: string };
    if (!parsed.privateKey || !/^0x[0-9a-fA-F]{64}$/.test(parsed.privateKey)) throw new Error(`${env}: the file has no privateKey`);
    return parsed.privateKey as Hex;
  }
  if (!local) throw new Error(`${env} must name a key file on a public network`);
  const key = ANVIL_KEYS[anvilIndex];
  if (!key) throw new Error(`no anvil test key ${anvilIndex}`);
  return key;
}

/* ------------------------------------------------------------ the verifier */

/** GET a path of the verifier; a 200 is a Signed body. */
export async function getSigned<T>(base: string, path: string): Promise<Signed<T>> {
  const res = await fetch(new URL(path, base));
  if (!res.ok) throw new Error(`GET ${path}: ${res.status}`);
  return (await res.json()) as Signed<T>;
}

/** POST a JSON body to the verifier; a 200 is a Signed body. */
export async function postSigned<T>(base: string, path: string, body?: unknown): Promise<Signed<T>> {
  const res = await fetch(new URL(path, base), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`POST ${path}: ${res.status} ${await res.text()}`);
  return (await res.json()) as Signed<T>;
}

/** A signed body, parsed only if it recovers to `k`. */
export async function opened<T>(signed: Signed<T>, k: Hex): Promise<T> {
  const signer = await recoverMessageAddress({ message: signed.body, signature: signed.sig });
  if (signer.toLowerCase() !== k.toLowerCase()) throw new Error(`body signed by ${signer}, not by ${k}`);
  return JSON.parse(signed.body) as T;
}

/**
 * /v1/info, checked only against itself (its body names K and K signed it). Trust in K comes from
 * the chain (`terms(id).verifier`) and the quote, not from this call.
 */
export async function infoOf(base: string): Promise<InfoBody> {
  const signed = await getSigned<InfoBody>(base, "/v1/info");
  const body = JSON.parse(signed.body) as InfoBody;
  return opened(signed, body.k);
}

/* ------------------------------------------------------------------ relays */

export interface RawEvent {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
  sig: string;
}

/** Every stored event matching `filter` on one relay, until its EOSE (or `timeoutMs`). */
export function readRelay(relay: string, filter: Record<string, unknown>, timeoutMs = 5_000): Promise<RawEvent[]> {
  return new Promise((resolve, reject) => {
    const events: RawEvent[] = [];
    const ws = new WebSocket(relay);
    const sub = `sealed-${Math.random().toString(36).slice(2, 10)}`;
    const timer = setTimeout(() => {
      ws.close();
      resolve(events);
    }, timeoutMs);
    ws.onopen = () => ws.send(JSON.stringify(["REQ", sub, filter]));
    ws.onerror = () => {
      clearTimeout(timer);
      reject(new Error(`relay ${relay}: connection failed`));
    };
    ws.onmessage = (m) => {
      const msg = JSON.parse(String(m.data)) as unknown[];
      if (msg[0] === "EVENT" && msg[1] === sub) events.push(msg[2] as RawEvent);
      if (msg[0] === "EOSE" && msg[1] === sub) {
        clearTimeout(timer);
        ws.send(JSON.stringify(["CLOSE", sub]));
        ws.close();
        resolve(events);
      }
    };
  });
}

/** A 32-byte x-only key as a relay's `#p` filter writes it: 64 hex digits, no prefix. */
export function bare(key: string): string {
  return key.replace(/^0x/, "").toLowerCase();
}

/* ------------------------------------------------------------------- ENSv2 */

/** A name in DNS wire format, as ENSv2's PermissionedResolver takes it (`setText(bytes,…)`). */
export function dnsName(name: string): Hex {
  const parts = name.split(".").filter(Boolean);
  const bytes: number[] = [];
  for (const label of parts) {
    const encoded = new TextEncoder().encode(label);
    if (encoded.length > 255) throw new Error(`label too long: ${label}`);
    bytes.push(encoded.length, ...encoded);
  }
  bytes.push(0);
  return toHex(new Uint8Array(bytes));
}

/* ----------------------------------------------------------------- reverts */

/** The custom error a call reverted with, decoded by `abi`, as `Name(arg, …)`; else the message. */
export function revertOf(error: unknown, abi: Abi): string {
  if (error instanceof BaseError) {
    const reverted = error.walk((e) => e instanceof ContractFunctionRevertedError);
    if (reverted instanceof ContractFunctionRevertedError && reverted.data) {
      return `${reverted.data.errorName}(${(reverted.data.args ?? []).map(String).join(", ")})`;
    }
    const raw = error.walk((e) => typeof (e as { data?: unknown }).data === "string") as { data?: Hex } | null;
    if (raw?.data) {
      try {
        const decoded = decodeErrorResult({ abi, data: raw.data });
        return `${decoded.errorName}(${(decoded.args ?? []).map(String).join(", ")})`;
      } catch {
        return `unknown revert ${raw.data.slice(0, 10)}`;
      }
    }
    return error.shortMessage;
  }
  return error instanceof Error ? error.message : String(error);
}

/** One line of a script's report: a label padded to a column, then what happened. */
export function line(label: string, value: string): void {
  console.log(`${label.padEnd(44)} ${value}`);
}
