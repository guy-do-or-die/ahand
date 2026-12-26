/**
 * The services the public site stands on, each asked as the app asks it: the site itself, the
 * chain's RPCs, the relays, the bundler and the paymaster of gas in USDC, and Privy. The site gets
 * one pass of a few requests, each asked at most twice: its host takes frequent asking for an attack.
 */
import { aHandCoreAbi, usdcGasOf, usdcOf } from "@ahand/abi";
import { newBlobSigner, newChatKey, sealBlob, storeBlobs } from "@ahand/deliver";
import { CIRCLE_PAYMASTER_ABI, findBlockAt, readCirclePrice } from "@ahand/sdk";
import { getAbiItem, isAddressEqual, type Address, type PublicClient } from "viem";

import { inlineScriptHashes } from "../../apps/web/csp.ts";
import type { AppConfig } from "../../apps/web/src/config/schema.ts";
import { PATIENCE, checked, need, type Found, type Patience } from "./found.ts";
import { HEAD_AGE } from "./marks.ts";

const sha256 = (bytes: ArrayBuffer | Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
const host = (url: string) => new URL(url).host;
const RAISED = getAbiItem({ abi: aHandCoreAbi, name: "Raised" });

/* ------------------------------------------------------------------ site */

/** The site's host turned the watcher away: that says nothing about the site. */
class TurnedAway extends Error {}

/** What main says the site should be. */
export interface Expected {
  /** The commit at the head of main. */
  commit: string;
  /** apps/web/vercel.json at a commit, when this clone has it: the one record of exit.html's script the host does not write. */
  vercelJson(commit: string): string | undefined;
}

/** The last build whose two big files were fetched and held to their hashes, and when. */
export interface Kept {
  hash: string;
  at: number;
}
const KEPT_FOR = 24 * 3_600;

interface ServedBuild {
  hash: string;
  commit: string | null;
  dirty: boolean | null;
  files: { path: string; sha256: string }[];
  copy?: { file: string; sha256: string };
}

export async function lookAtSite(
  config: AppConfig,
  expected: Expected,
  options: { /** A Hand to ask a card for; 0 while there is none, absent when that could not be read. */ hand?: number; kept?: Kept; now: number; patience?: Patience },
): Promise<{ found: Found[]; kept?: Kept }> {
  const patience = { ...(options.patience ?? PATIENCE), tries: 2 };
  let away: string | undefined;
  const get = async (path: string) => {
    if (away) throw new TurnedAway(away);
    const response = await fetch(`${config.site}${path}`, { signal: AbortSignal.timeout(patience.timeoutMs), headers: { "user-agent": "ahand-watch" }, redirect: "manual" });
    const asked = response.headers.get("x-vercel-mitigated");
    if (asked || response.status === 429) {
      away = `the host answered ${response.status}${asked ? ` (${asked})` : ""}`;
      throw new TurnedAway(away);
    }
    return response;
  };
  const ok = async (path: string) => {
    const response = await get(path);
    need(response.status === 200, `${path} answers ${response.status}`);
    return response;
  };
  const found: Found[] = [];
  const add = async (check: string, what: string, look: () => Promise<string>) => void found.push(await checked(check, what, look, patience));

  let build: ServedBuild | undefined;
  await add("site-commit", "the site serves the commit at the head of main", async () => {
    build = (await (await ok("/build.json")).json()) as ServedBuild;
    need(build.commit === expected.commit && build.dirty === false, `it serves ${String(build.commit).slice(0, 8)}${build.dirty ? " with changes" : ""}, main is at ${expected.commit.slice(0, 8)}`);
    return build.commit.slice(0, 8);
  });

  let kept = options.kept;
  await add("site-files", "the first page, exit.html and ahand.html are there and are the recorded ones", async () => {
    need(build, "there is no build.json to hold them to");
    const { hash, files, copy, commit } = build;
    const recorded = (path: string) => files.find((file) => file.path === path)?.sha256;
    const fetched = async (path: string, name: string) => {
      const bytes = new Uint8Array(await (await ok(path)).arrayBuffer());
      need(recorded(name) && sha256(bytes) === recorded(name), `${name} is not the file build.json records`);
      return bytes;
    };
    await fetched("/", "index.html");
    if (kept && kept.hash === hash && kept.at > options.now - KEPT_FOR) return "the first page; the other two were held to their hashes within the day";
    const exit = new TextDecoder().decode(await fetched("/exit.html", "exit.html"));
    const policy = commit ? expected.vercelJson(commit) : undefined;
    if (policy !== undefined) {
      const scripts = inlineScriptHashes(exit);
      need(scripts.length > 0 && scripts.every((script) => policy.includes(script)), "exit.html's script is not the one the repository records");
    }
    need(copy && copy.sha256 === recorded(copy.file), "build.json names no copy to keep");
    await fetched(`/${copy.file}`, copy.file);
    kept = { hash, at: options.now };
    return `all three${policy === undefined ? "; this clone does not have the served commit, so exit.html was held to build.json only" : ", and exit.html's script is the repository's"}`;
  });

  if (config.previews !== false && options.hand !== 0) {
    const what = "a Hand's address has a preview of its own and its card is drawn";
    if (options.hand === undefined) found.push({ check: "site-card", what, holds: undefined, detail: "Core's newest Hand could not be read" });
    else {
      await add("site-card", what, async () => {
        const image = /<meta property="og:image" content="([^"]+)"/.exec(await (await ok(`/${options.hand}`)).text())?.[1];
        need(image, "the Hand's page names no picture");
        const url = new URL(image.replaceAll("&amp;", "&"));
        need(new RegExp(`/${options.hand}\\.png$`).test(url.pathname), "the Hand's page names the general card, not its own");
        const bytes = new Uint8Array(await (await ok(url.pathname + url.search)).arrayBuffer());
        const view = new DataView(bytes.buffer);
        need(bytes.length > 24 && view.getUint32(0) === 0x89504e47 && view.getUint32(16) === 1200 && view.getUint32(20) === 630, "the card is not a picture of 1200 by 630");
        return `${bytes.length} bytes`;
      });
    }
  }

  if (config.notify) {
    await add("site-notify", "the notify server is ready", async () => {
      const response = await get("/api/notify/ready");
      const { key, why } = (await response.json().catch(() => ({}))) as { key?: unknown; why?: unknown };
      need(response.status === 200 && /^(0x)?[0-9a-f]{64}$/.test(String(key)), `it answers ${response.status}: ${why ?? "no key"}`);
      return "it has its key";
    });
  }

  // Thanks alone: raises may have filled their part of the day, or be closed on purpose.
  if (config.sponsor) {
    await add("site-sponsor", "aHand can pay for a thanks", async () => {
      const response = await get("/api/sponsor");
      const { thank } = (await response.json().catch(() => ({}))) as { thank?: unknown };
      need(response.status === 200 && thank === true, `it answers ${response.status}: its day is full, its account is empty, or its key or store is missing`);
      return "it pays for thanks";
    });
  }

  const seen: Found = { check: "site-seen", what: "the site's host lets the watcher look", holds: !away, ...(away ? { detail: away } : {}) };
  return { found: [seen, ...found.map((each) => (away && each.holds === false ? { ...each, holds: undefined } : each))], ...(kept ? { kept } : {}) };
}

/* ----------------------------------------------------------------- chain */

/** How many of Core's newest Hands a window of logs is held to. */
const LATEST_HANDS = 10;
/** Nodes drop old blocks, so a Hand raised longer ago than this holds no node to its logs. */
const LOGS_KEPT_FOR = 14 * 86_400;

/** The window that ends with the raise of Core's newest Hand, and every Hand raised in it, by Core's own state; none when there is no recent Hand. */
async function newestRaises(client: PublicClient, core: Address, now: number, window: number): Promise<{ toBlock: bigint; ids: number[] } | undefined> {
  const of = { address: core, abi: aHandCoreAbi } as const;
  const count = Number(await client.readContract({ ...of, functionName: "handsCount" }));
  const openedAt = async (id: number) => (await client.readContract({ ...of, functionName: "hands", args: [BigInt(id)] }))[2];
  if (count === 0) return undefined;
  const last = await openedAt(count);
  if (last < now - LOGS_KEPT_FOR) return undefined;
  const { timestamp, number } = await client.getBlock({ blockTag: "latest" });
  const toBlock = last >= Number(timestamp) ? number : (await findBlockAt(client, last + 1)) - 1n;
  const from = toBlock >= BigInt(window) ? Number((await client.getBlock({ blockNumber: toBlock - BigInt(window) + 1n })).timestamp) : 0;
  const ids = [count];
  // Those raised in the very second the window begins may be outside it.
  for (let id = count - 1; id > 0 && ids.length < LATEST_HANDS && (await openedAt(id)) > from; id--) ids.push(id);
  return { toBlock, ids };
}

/**
 * RPCs the app keeps as a spare for plain reads, whose logs are not asked. Base's public node
 * answers the chain and the head but refuses eth_getLogs, even over one block, with "request limit
 * reached" (since 2026-12-23, from every network tried). The app asks it last, after two that
 * serve logs.
 */
export const READS_ONLY: readonly string[] = ["mainnet.base.org"];

/**
 * Each RPC of the app's configuration: the right chain, a fresh head, and over the window the app
 * asks for every raise Core's state names; for one of `readsOnly` the chain and the head alone.
 */
export function lookAtRpcs(
  config: AppConfig,
  clients: readonly { url: string; client: PublicClient }[],
  options: { now: number; patience?: Patience; readsOnly?: readonly string[] },
): Promise<Found[]> {
  const readsOnly = options.readsOnly ?? READS_ONLY;
  const window = config.chain.logWindow ?? 2_000;
  return Promise.all(
    config.chain.rpcUrls.map((url) =>
      checked(
        `rpc:${host(url)}`,
        readsOnly.includes(host(url)) ? "the app's spare RPC answers for the right chain and is up to date" : "the app's RPC answers for the right chain, is up to date and serves logs",
        async () => {
          const { client } = clients.find((node) => node.url === url)!;
          const id = await client.getChainId();
          need(id === config.chain.id, `it is chain ${id}`);
          const head = await client.getBlock({ blockTag: "latest" });
          const age = options.now - Number(head.timestamp);
          need(age <= HEAD_AGE, `its newest block is ${age} s old`);
          if (readsOnly.includes(host(url))) return `block ${head.number}, for plain reads: its logs are not asked`;
          const core = config.cores.canonical!;
          const raises = await newestRaises(client, core, options.now, window);
          const toBlock = raises?.toBlock ?? head.number;
          const fromBlock = toBlock >= BigInt(window) ? toBlock - BigInt(window) + 1n : 0n;
          const logs = await client.getLogs({ address: core, event: RAISED, fromBlock, toBlock, strict: true });
          const missing = raises?.ids.filter((id) => !logs.some((log) => Number(log.args.handId) === id)) ?? [];
          need(missing.length === 0, `it leaves out ${missing.length} of ${raises?.ids.length} raises in ${window} blocks of logs`);
          return `block ${head.number}, logs over ${window} blocks${raises ? ` with Hand ${raises.ids[0]}'s raise` : ", and no recent Hand to hold them to"}`;
        },
        options.patience,
      ),
    ),
  );
}

/* ---------------------------------------------------------------- relays */

/** How long a relay is asked to keep the watcher's event, in seconds. */
const EVENT_LIFETIME = 3_600;

/**
 * Each relay takes one throwaway event and serves it back on a new connection. It has the shape of
 * every message delivery sends (kind 1059, random keys, encrypted), is addressed to nobody, and
 * names an hour after which the relay may drop it.
 */
export function lookAtRelays(config: AppConfig, options: { patience?: Patience } = {}): Promise<Found[]> {
  const patience = { ...(options.patience ?? PATIENCE), tries: 2 };
  return Promise.all(
    config.relays.map((url) =>
      checked(
        `relay:${host(url)}`,
        "the relay stores an event and gives it back",
        async () => {
          const event = sealBlob({ sign: newBlobSigner(), rcpt: newChatKey().secret }, "watch", { lifetime: EVENT_LIFETIME });
          const started = performance.now();
          const { ok, answers } = await storeBlobs([url], [event], { timeoutMs: Math.min(10_000, patience.timeoutMs) });
          const answer = answers[0]![0];
          need(ok, answer?.ok ? "it took the event and did not give it back" : `it did not take the event: ${answer?.reason || "no reason given"}`);
          return `${Math.round(performance.now() - started)} ms`;
        },
        patience,
      ),
    ),
  );
}

/* ---------------------------------------------------------- gas and Privy */

/** The two who make gas in USDC work, when the configuration has it. */
export async function lookAtGas(config: AppConfig, client: PublicClient, options: { patience?: Patience } = {}): Promise<Found[]> {
  const gas = usdcGasOf(config.chain.id);
  const usdc = usdcOf(config.chain.id);
  if (!config.gas || !gas || !usdc) return [];
  const { bundler } = config.gas;
  const patience = options.patience ?? PATIENCE;
  const ask = async (method: string) => {
    const response = await fetch(bundler, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [] }),
      signal: AbortSignal.timeout(patience.timeoutMs),
    });
    const { result } = (await response.json()) as { result?: unknown };
    need(result !== undefined, `it answers ${response.status} and no result to ${method}`);
    return result;
  };
  return Promise.all([
    checked(
      "gas-bundler",
      "the bundler of gas in USDC answers for this chain",
      async () => {
        need(Number(await ask("eth_chainId")) === config.chain.id, "it is on another chain");
        const points = (await ask("eth_supportedEntryPoints")) as string[];
        need(points.some((point) => point.toLowerCase() === gas.entryPoint.toLowerCase()), "it no longer takes the app's EntryPoint");
        return host(bundler);
      },
      patience,
    ),
    checked(
      "gas-paymaster",
      "Circle's paymaster answers for this chain",
      async () => {
        const paymaster = { address: gas.paymaster, abi: CIRCLE_PAYMASTER_ABI } as const;
        const [token, paused, price] = await Promise.all([client.readContract({ ...paymaster, functionName: "token" }), client.readContract({ ...paymaster, functionName: "paused" }), readCirclePrice(client, gas.paymaster)]);
        need(isAddressEqual(token, usdc.address), "it takes another token");
        need(!paused, "it is paused");
        need(price.perEther > 0n, "it has no price");
        return `an ether is ${Number(price.perEther) / 10 ** usdc.decimals} USDC to it`;
      },
      patience,
    ),
  ]);
}

/** Where Privy's own window reads an app's settings. */
export const PRIVY = "https://auth.privy.io";

/** Privy gives the app's settings to the site, and lists every address the app expects to log in on. */
export async function lookAtPrivy(config: AppConfig, options: { patience?: Patience; privy?: string } = {}): Promise<Found[]> {
  if (!config.privy) return [];
  const { appId, origins = [] } = config.privy;
  const patience = options.patience ?? PATIENCE;
  return [
    await checked(
      "privy",
      "Privy gives the app's settings to the site and lists its addresses",
      async () => {
        const response = await fetch(`${options.privy ?? PRIVY}/api/v1/apps/${appId}`, { headers: { "privy-app-id": appId, origin: config.site }, signal: AbortSignal.timeout(patience.timeoutMs) });
        need(response.status === 200, `it answers ${response.status}`);
        need([config.site, "*"].includes(response.headers.get("access-control-allow-origin") ?? ""), "it does not let the site read the answer");
        const { id, allowed_domains: allowed } = (await response.json()) as { id?: string; allowed_domains?: string[] };
        need(id === appId && Array.isArray(allowed), "it answers with another app");
        const missing = origins.filter((origin) => !allowed.includes(origin));
        need(missing.length === 0, `it does not list ${missing.join(", ")}`);
        return `${origins.length} addresses listed`;
      },
      patience,
    ),
  ];
}

