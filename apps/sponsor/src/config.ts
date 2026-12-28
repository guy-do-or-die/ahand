import { usdcGasOf } from "@ahand/abi";
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { viemChain } from "./chain.ts";
import { farcasterLogin, privyLogin } from "./login.ts";
import type { SponsorConfig } from "./sponsor.ts";
import { commandOf } from "./store.ts";

/**
 * The sponsor server's settings: from a deployment's public configuration (sponsor.json beside the
 * bundle, written by apps/web/deploy.ts) and from the environment,
 *
 *   SPONSOR_KEY       the key of the server's own account, 32 bytes of hex. It holds a few dollars of
 *                     ether and nothing else: what it holds is the most that can ever be lost.
 *   SPONSOR_DAY_ETH   the most a day may cost, in ether; DAY_ETH when there is none.
 *   SPONSOR_RAISES    "off": thanks are paid and new Hands are not, the way to close the server with
 *                     nobody left who cannot thank for a Hand aHand paid for.
 *   SPONSOR_REDIS_REST_URL, SPONSOR_REDIS_REST_TOKEN   the store of the day's bounds (store.ts).
 *
 * Without the key or the store nothing is paid, and the app says nothing of it.
 */
export interface SponsorSettings {
  chainId: number;
  rpcUrls: string[];
  core: Address;
  privyAppId: string;
  /** The site's domain, for which a Farcaster mini app's Quick Auth tokens are made: with it, ether is put on an address inside a Farcaster phone app (sponsor.ts `topUp`). */
  miniAppDomain?: string;
}

/** About two dollars at 1 576 dollars an ether (2026-12-26): some two hundred and fifty free raises, or two hundred first Hands with their thanks, at the most each may cost. */
export const DAY_ETH = 0.00135;
/** A day larger than this is a slip of the hand, and nothing is paid. */
const MOST_DAY_ETH = 0.05;

export function checkSettings(value: unknown): SponsorSettings {
  const s = value as SponsorSettings;
  if (!s || !Number.isSafeInteger(s.chainId)) throw new Error("sponsor: a chain id is needed");
  if (!Array.isArray(s.rpcUrls) || s.rpcUrls.length === 0 || !s.rpcUrls.every((url) => typeof url === "string" && /^https?:\/\//.test(url))) throw new Error("sponsor: an RPC is needed");
  if (typeof s.core !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(s.core)) throw new Error("sponsor: Core is needed");
  if (typeof s.privyAppId !== "string" || !/^[a-z0-9]+$/.test(s.privyAppId)) throw new Error("sponsor: Privy's app is needed");
  if (!usdcGasOf(s.chainId)) throw new Error(`sponsor: no EntryPoint is known on chain ${s.chainId}`);
  if (s.miniAppDomain !== undefined && (typeof s.miniAppDomain !== "string" || !/^[a-z0-9.-]+(:[0-9]+)?$/.test(s.miniAppDomain))) throw new Error("sponsor: the mini app's domain is not a host name");
  return s;
}

function keyOf(value: string | undefined): Hex | undefined {
  const key = value?.trim().replace(/^0x/, "").toLowerCase();
  return key && /^[0-9a-f]{64}$/.test(key) ? `0x${key}` : undefined;
}

export function configOf(settings: SponsorSettings, env: Record<string, string | undefined>, log?: (line: string) => void): SponsorConfig {
  const { entryPoint, account: implementation } = usdcGasOf(settings.chainId)!;
  const { chainId, rpcUrls, core } = settings;
  const key = keyOf(env.SPONSOR_KEY);
  const store = commandOf(env);
  const day = env.SPONSOR_DAY_ETH?.trim() ? Number(env.SPONSOR_DAY_ETH) : DAY_ETH;
  const dayGood = Number.isFinite(day) && day > 0 && day <= MOST_DAY_ETH;
  if (env.SPONSOR_KEY && !key) log?.("sponsor: SPONSOR_KEY is not 32 bytes of hex");
  if (!dayGood) log?.(`sponsor: SPONSOR_DAY_ETH is not between 0 and ${MOST_DAY_ETH}`);
  return {
    core,
    entryPoint,
    whoAsks: privyLogin(settings.privyAppId),
    ...(settings.miniAppDomain ? { whoFarcaster: farcasterLogin(settings.miniAppDomain) } : {}),
    dayGwei: dayGood ? Math.floor(day * 1e9) : 0,
    ...(env.SPONSOR_RAISES?.trim().toLowerCase() === "off" ? { raisesGwei: 0 } : {}),
    ...(key && store && dayGood ? { paying: { chain: viemChain({ chainId, rpcUrls, core, entryPoint, implementation }, privateKeyToAccount(key)), store, secret: key } } : {}),
    ...(log ? { log } : {}),
  };
}
