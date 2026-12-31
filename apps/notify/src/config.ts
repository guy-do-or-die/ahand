import { publicKeyOf, type Hex } from "@ahand/deliver";
import type { Address } from "viem";

import { chainPaid, type TipPlace } from "./chain.ts";
import { NOTIFY_HOSTS } from "./farcaster.ts";
import { PUSH_HOSTS } from "./push.ts";
import type { NotifyConfig } from "./notify.ts";
import { saidIn, type ListPlace } from "./said.ts";

/**
 * The notify server's settings, from a deployment's public configuration (notify.json beside the
 * bundle, written by apps/web/deploy.ts) and the environment: NOTIFY_KEY, the server's own secret
 * key, 32 bytes of hex, the one secret it has: its VAPID key for Web Push is drawn from it (push.ts).
 */
export interface NotifySettings {
  relays: string[];
  chainId: number;
  /** The chain's JSON-RPC addresses, asked in this order. */
  rpcs: string[];
  cores: Address[];
  /** The site's AHandTip, where one stands: its tips are told of. */
  tip?: TipPlace;
  hosts?: string[];
  /** The push services a subscription may name (push.ts); `*.` for any host under a name. */
  pushHosts?: string[];
  /** The open lists whose comments are told of. */
  lists?: ListPlace[];
}

export function checkSettings(value: unknown): NotifySettings {
  const s = value as NotifySettings;
  if (!s || !Array.isArray(s.relays) || !s.relays.every((r) => typeof r === "string" && /^wss?:\/\//.test(r))) throw new Error("notify: relays must be ws(s) URLs");
  if (!Number.isSafeInteger(s.chainId) || !Array.isArray(s.rpcs) || s.rpcs.length === 0 || !s.rpcs.every((r) => typeof r === "string" && /^https?:\/\//.test(r))) throw new Error("notify: a chain id and an RPC are needed");
  if (!Array.isArray(s.cores) || s.cores.length === 0 || !s.cores.every((c) => /^0x[0-9a-fA-F]{40}$/.test(c))) throw new Error("notify: the trusted Cores are needed");
  if (s.tip !== undefined && ![s.tip?.address, s.tip?.core].every((a) => /^0x[0-9a-fA-F]{40}$/.test(String(a)))) throw new Error("notify: a tip contract needs its address and its Core");
  if (s.hosts !== undefined && (!Array.isArray(s.hosts) || !s.hosts.every((h) => typeof h === "string" && /^[a-z0-9.-]+$/.test(h)))) throw new Error("notify: hosts must be host names");
  if (s.pushHosts !== undefined && (!Array.isArray(s.pushHosts) || !s.pushHosts.every((h) => typeof h === "string" && /^(?:\*\.)?[a-z0-9.-]+$/.test(h)))) throw new Error("notify: push hosts must be host names");
  if (s.lists !== undefined && (!Array.isArray(s.lists) || !s.lists.every((l) => typeof l?.node === "string" && /^https?:\/\/[^/]+$/.test(l.node) && typeof l.community === "string"))) throw new Error("notify: a list needs its node's origin and its community");
  return s;
}

/** The server's key, or undefined where none is set. One that is no key is said in the log, not thrown: the webhook still answers. */
function keyOf(value: string | undefined, log?: (line: string) => void): Hex | undefined {
  if (!value) return undefined;
  const key = `0x${value.trim().replace(/^0x/, "").toLowerCase()}` as Hex;
  try {
    publicKeyOf(key);
    return key;
  } catch {
    log?.("notify: NOTIFY_KEY is not 32 bytes of hex");
    return undefined;
  }
}

export function configOf(settings: NotifySettings, env: Record<string, string | undefined>, log?: (line: string) => void): NotifyConfig {
  return {
    relays: settings.relays,
    hosts: settings.hosts ?? [...NOTIFY_HOSTS],
    pushHosts: settings.pushHosts ?? [...PUSH_HOSTS],
    key: keyOf(env.NOTIFY_KEY, log),
    readPaid: chainPaid(settings.rpcs, settings.chainId, settings.cores, settings.tip),
    ...(settings.lists?.length ? { readSaid: saidIn(settings.lists, settings.rpcs, settings.chainId, settings.cores) } : {}),
    ...(log ? { log } : {}),
  };
}
