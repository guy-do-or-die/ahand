/**
 * What the watcher looks at: a public site's own configuration (apps/web/deploy.ts `SITES` and
 * `siteConfig`), the deployment records of its chain, and the marks.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { parseDeployment } from "@ahand/abi";
import { setLogWindow } from "@ahand/sdk";
import { createPublicClient, http, isAddressEqual, zeroAddress, type Address, type Hex, type PublicClient } from "viem";

import { PUBLIC_NETWORKS, REPO_ROOT, SITES, siteConfig, type SiteName } from "../../apps/web/deploy.ts";
import { knownChain } from "../../apps/web/src/config/chains.ts";
import { parseConfig } from "../../apps/web/src/config/load.ts";
import type { AppConfig, TokenConfig } from "../../apps/web/src/config/schema.ts";
import { need } from "./found.ts";
import { MARKS, TIP_CODE, type Marks } from "./marks.ts";

/** Signals' settings: what its owner decides. */
export interface SignalsFacts {
  owner: Address;
  pendingOwner: Address;
  measure: Address;
  meta: Address;
  /** The listed donees' accounts, sorted. */
  donees: Address[];
}

/** What the money checks read and what they expect. */
export interface MoneySpec {
  chain: number;
  core: Address;
  tip: Address | null;
  tokens: readonly TokenConfig[];
  /** Multicall3, or the stand's stand-in: many reads of one block in one call. */
  multicall: Address;
  /** Every contract whose code is recorded, with keccak256 of it. */
  code: readonly { name: string; address: Address; hash: Hex }[];
  signals: { address: Address; expected: SignalsFacts } | null;
}

export interface Settings {
  config: AppConfig;
  marks: Marks;
  money: MoneySpec;
  nodes: { url: string; client: PublicClient }[];
}

/** A client of one node, which asks again when the node is busy. */
export function clientOf(url: string, chainId: number, logWindow?: number): PublicClient {
  const client = createPublicClient({ chain: knownChain(chainId)!, transport: http(url, { retryCount: 2, retryDelay: 1_000, timeout: 15_000 }) }) as PublicClient;
  if (logWindow !== undefined) setLogWindow(client, logWindow);
  return client;
}

const json = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const lower = (addresses: readonly Address[]) => addresses.map((address) => address.toLowerCase() as Address).sort();

/** The app's own RPCs and then the marks' nodes, each asked for no more logs at once than it gives. */
export function nodesOf({ chain }: AppConfig, marks: Marks): Settings["nodes"] {
  const urls = [...new Set([...chain.rpcUrls, ...Object.keys(marks.nodes)])];
  return urls.map((url) => ({ url, client: clientOf(url, chain.id, marks.nodes[url] ?? chain.logWindow) }));
}

/** The settings of a public site: the site itself, or the test site. */
export function siteSettings(name: SiteName = "main"): Settings {
  return settingsOf(siteConfig(name), recordsOf(name));
}

/** The settings of a configuration and its records. */
export function settingsOf(raw: unknown, records: { core: unknown; signals?: unknown }, marks?: Marks): Settings {
  const config = parseConfig(raw);
  const { id } = config.chain;
  const own = marks ?? MARKS[id];
  need(own, `infra/watch/marks.ts has no marks for chain ${id}`);
  need(config.cores.canonical && config.forwarder, "the configuration names no canonical Core or no Multicall3");
  const core = config.cores.canonical;
  const record = parseDeployment(records.core);
  need(isAddressEqual(record.core, core), "the deployment record names another Core than the configuration");

  const code: MoneySpec["code"][number][] = [{ name: "Core", address: core, hash: record.runtimeHash }];
  if (config.tip) code.push({ name: "Tip", address: config.tip, hash: TIP_CODE });

  let signals: MoneySpec["signals"] = null;
  if (records.signals) {
    const s = records.signals as Record<"core" | "signals" | "owner" | "measure" | "meta", Address> & Record<"signalsRuntimeHash" | "metaRuntimeHash", Hex>;
    need(isAddressEqual(s.core, core), "the Signals record is over another Core");
    const expected = { owner: s.owner, pendingOwner: zeroAddress as Address, measure: s.measure, meta: s.meta, ...own.signals, donees: lower((config.funds ?? []).map((fund) => fund.address)) };
    signals = { address: s.signals, expected };
    code.push({ name: "Signals", address: s.signals, hash: s.signalsRuntimeHash }, { name: "Signals' metadata", address: s.meta, hash: s.metaRuntimeHash });
  }
  if (config.signals) need(signals && isAddressEqual(signals.address, config.signals.address), "the configuration names a Signals the records do not");

  return {
    config,
    marks: own,
    money: { chain: id, core, tip: config.tip, tokens: config.tokens, multicall: config.forwarder, code, signals },
    nodes: nodesOf(config, own),
  };
}

function recordsOf(name: SiteName) {
  const core = join(REPO_ROOT, "contracts/deployments", PUBLIC_NETWORKS[SITES[name].network].deployment);
  const signals = core.replace(/\.json$/, "-signals.json");
  return { core: json(core), ...(existsSync(signals) ? { signals: json(signals) } : {}) };
}
