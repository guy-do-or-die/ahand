import type { Address } from "viem";

import { chainThanks } from "./chain.ts";
import { NOTIFY_HOSTS } from "./farcaster.ts";
import type { NotifyConfig } from "./notify.ts";
import { storeFromEnv } from "./store.ts";

/**
 * The notify server's settings, from a deployment's public configuration (notify.json beside the
 * bundle, written by apps/web/deploy.ts) and the environment (the store's REST URL and token,
 * secrets the host keeps: UPSTASH_REDIS_REST_URL / _TOKEN, or KV_REST_API_URL / _TOKEN as
 * Vercel's Upstash integration names them).
 */
export interface NotifySettings {
  relays: string[];
  chainId: number;
  rpc: string;
  cores: Address[];
  hosts?: string[];
}

export function checkSettings(value: unknown): NotifySettings {
  const s = value as NotifySettings;
  if (!s || !Array.isArray(s.relays) || !s.relays.every((r) => typeof r === "string" && /^wss?:\/\//.test(r))) throw new Error("notify: relays must be ws(s) URLs");
  if (!Number.isSafeInteger(s.chainId) || typeof s.rpc !== "string" || !/^https?:\/\//.test(s.rpc)) throw new Error("notify: a chain id and an RPC are needed");
  if (!Array.isArray(s.cores) || s.cores.length === 0 || !s.cores.every((c) => /^0x[0-9a-fA-F]{40}$/.test(c))) throw new Error("notify: the trusted Cores are needed");
  if (s.hosts !== undefined && (!Array.isArray(s.hosts) || !s.hosts.every((h) => typeof h === "string" && /^[a-z0-9.-]+$/.test(h)))) throw new Error("notify: hosts must be host names");
  return s;
}

export function configOf(settings: NotifySettings, env: Record<string, string | undefined>, log?: (line: string) => void): NotifyConfig {
  return {
    relays: settings.relays,
    cores: settings.cores,
    hosts: settings.hosts ?? [...NOTIFY_HOSTS],
    store: storeFromEnv(env),
    readThanks: chainThanks(settings.rpc, settings.chainId, settings.cores),
    ...(log ? { log } : {}),
  };
}
