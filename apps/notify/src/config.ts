import { publicKeyOf, type Hex } from "@ahand/deliver";
import type { Address } from "viem";

import { chainThanks } from "./chain.ts";
import { NOTIFY_HOSTS } from "./farcaster.ts";
import type { NotifyConfig } from "./notify.ts";
import { saidIn, type ListPlace } from "./said.ts";

/**
 * The notify server's settings, from a deployment's public configuration (notify.json beside the
 * bundle, written by apps/web/deploy.ts) and the environment: NOTIFY_KEY, the server's own secret
 * key, 32 bytes of hex, the one secret it has.
 */
export interface NotifySettings {
  relays: string[];
  chainId: number;
  rpc: string;
  cores: Address[];
  hosts?: string[];
  /** The open lists whose comments are told of. */
  lists?: ListPlace[];
}

export function checkSettings(value: unknown): NotifySettings {
  const s = value as NotifySettings;
  if (!s || !Array.isArray(s.relays) || !s.relays.every((r) => typeof r === "string" && /^wss?:\/\//.test(r))) throw new Error("notify: relays must be ws(s) URLs");
  if (!Number.isSafeInteger(s.chainId) || typeof s.rpc !== "string" || !/^https?:\/\//.test(s.rpc)) throw new Error("notify: a chain id and an RPC are needed");
  if (!Array.isArray(s.cores) || s.cores.length === 0 || !s.cores.every((c) => /^0x[0-9a-fA-F]{40}$/.test(c))) throw new Error("notify: the trusted Cores are needed");
  if (s.hosts !== undefined && (!Array.isArray(s.hosts) || !s.hosts.every((h) => typeof h === "string" && /^[a-z0-9.-]+$/.test(h)))) throw new Error("notify: hosts must be host names");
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
    key: keyOf(env.NOTIFY_KEY, log),
    readThanks: chainThanks(settings.rpc, settings.chainId, settings.cores),
    ...(settings.lists?.length ? { readSaid: saidIn(settings.lists, settings.rpc, settings.chainId, settings.cores) } : {}),
    ...(log ? { log } : {}),
  };
}
