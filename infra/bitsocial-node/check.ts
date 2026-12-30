/**
 * Does this link open a live public Hand whose words are these? The one question the community's node
 * asks of a post. It reads Core and, for a short link, the app's relays, with the SDK the app itself
 * reads them with; every state is judged by the chain's clock, never this machine's.
 */
import { createPublicClient, decodeEventLog, fallback, http, isAddressEqual, namehash, type Address, type PublicClient } from "viem";

import { fetchBlob } from "@ahand/deliver";

import type { DownRead } from "./talk.ts";
import { CORE_ABI, LinkError, downInLogs, addressFromRest, chainNow, openAddress, openKeyIn, openPartOf, openReader, readDescriptionOf, readHand, restInOpenRecord, viewOf, handPostContent, type Hand, type HandState } from "@ahand/sdk";

export interface CheckConfig {
  /** The aHand site whose addresses are accepted, without a slash at the end. */
  site: string;
  /** Another address whose links are accepted: aHand's own domain, while a branch's preview of it stands on this network. */
  also?: string;
  /** RPC addresses of the chain, asked in order until one answers. */
  rpcs: readonly string[];
  chainId: number;
  /** The one Core whose Hands are accepted. */
  core: Address;
  /** The relays the app keeps its short links on. */
  relays: readonly string[];
  /** The tokens whose amounts are dollars: a post may name such a reward. */
  tokens?: readonly { address: Address; decimals: number }[];
  /** AHandSignals, whose `Down` a 👎's why is proven by; none: no why is taken. */
  signals?: Address;
}

export type Checked =
  | { ok: true; key: string; handId: string; expiry: number; block: string; raiser: Address; address: string }
  | { ok: false; reason: string; detail?: string };

export interface CoreEvent {
  handId: string;
  event: string;
  expiry?: number;
}

export interface HandNow {
  state: HandState;
  expiry: number;
  block: string;
}

/** What the node asks of the chain. */
export interface Hands {
  check(post: { link?: string; title?: string; content?: string }): Promise<Checked>;
  /** The Hand's own address without the site (`/12?d=…`), from a post's link: whoever has it can check the Hand's words with Core. */
  addressOf(link: string): Promise<string>;
  latest(): Promise<{ number: bigint; timestamp: number }>;
  now(handId: string): Promise<HandNow>;
  events(from: bigint, to: bigint): Promise<CoreEvent[]>;
  /** The `Down` Signals emitted at `log` of transaction `tx`, from its receipt; undefined for anything else. */
  down(tx: string, log: number): Promise<DownRead | undefined>;
}

const withoutSite = (address: string) => new URL(address).pathname + new URL(address).search;

class Refused extends Error {
  readonly reason: string;
  constructor(reason: string, message: string) {
    super(message);
    this.reason = reason;
  }
}

export function handsOf(config: CheckConfig): Hands {
  const client = createPublicClient({ transport: fallback(config.rpcs.map((url) => http(url, { timeout: 5_000, retryCount: 1 }))), ccipRead: false }) as PublicClient;
  const options = { canonicalCore: config.core, siteChain: config.chainId };

  /** An open short link (`<site>/<open key>`, nothing after `#`): the address it stands for, or undefined when the link is not one. */
  async function longOf(before: string, fragment: string | undefined): Promise<string | undefined> {
    const key = openKeyIn(new URL(before).pathname);
    if (!key) return undefined;
    if (fragment !== undefined) throw new Refused("not-short", "an open short link carries nothing after #");
    const accept = (text: string) => restInOpenRecord(key, text) !== undefined;
    const text = await fetchBlob(config.relays, openReader(key), { timeoutMs: 8_000, accept });
    const rest = text === undefined ? undefined : restInOpenRecord(key, text);
    if (rest === undefined) throw new Refused("short-not-found", "no relay gave this short link's record");
    return addressFromRest(config.site, openPartOf(rest), { withLink: false });
  }

  async function check(post: { link?: string; title?: string; content?: string }): Promise<Checked> {
    const { link } = post;
    if (!link) return { ok: false, reason: "no-link" };
    if (![config.site, config.also].some((site) => site && link.startsWith(`${site}/`))) return { ok: false, reason: "not-ahand", detail: `the link is not an address on ${config.site}` };
    const hash = link.indexOf("#");
    let reading: Promise<[Awaited<ReturnType<typeof readHand>>, { number: bigint; timestamp: number }]> | undefined;
    const getHand = async ({ chainId, core, handId }: { chainId?: number; core?: Address; handId?: bigint }): Promise<Hand> => {
      if (chainId !== config.chainId || !core || handId === undefined || !isAddressEqual(core, config.core)) throw new Refused("untrusted", "not this chain's aHand Core");
      reading ??= Promise.all([readHand(client, core, handId), chainNow(client)]);
      const [{ coreHand, hand }] = await reading;
      if (coreHand.openedAt === 0) throw new Refused("no-such-hand", "Core has no Hand with this number");
      return hand;
    };
    try {
      const short = await longOf(hash < 0 ? link : link.slice(0, hash), hash < 0 ? undefined : link.slice(hash + 1));
      const open = short ?? (hash < 0 ? link : link.slice(0, hash));
      const { seen, hand, publicPart } = await viewOf(open, getHand, options);
      if (seen.shape === "bare") return { ok: false, reason: "hidden", detail: "a bare address says nothing of its Hand" };
      if (seen.shape === "numbered" || !publicPart || !hand) return { ok: false, reason: "no-description", detail: "the address carries no d" };
      // The part after `#`, when the post carries a long address whole, must be this Hand's link too.
      if (hash >= 0) await openAddress(link, getHand, options);
      const read = readDescriptionOf(hand, publicPart);
      // An unlisted Hand's `d` opens as "lost": its details stay behind the link.
      if (read.status !== "attached" || read.title === undefined || read.inbox === undefined) return { ok: false, reason: "not-public", detail: `d opens as ${read.status}` };
      const [{ coreHand, stateAt }, now] = await reading!;
      const state = stateAt(now.timestamp);
      if (state !== "open") return { ok: false, reason: `hand-${state}`, detail: `Core says ${state} at block ${now.number}` };
      if (post.title !== read.title) return { ok: false, reason: "title-mismatch" };
      const [details, said] = [read.content ?? "", post.content ?? ""];
      const decimals = config.tokens?.find(({ address }) => isAddressEqual(address, coreHand.token))?.decimals;
      if (said !== details && said !== handPostContent(details, { reward: coreHand.reward, decimals, expiry: coreHand.expiry })) return { ok: false, reason: "content-mismatch" };
      return { ok: true, key: `${seen.chainId}/${seen.core!.toLowerCase()}/${seen.handId}`, handId: String(seen.handId), expiry: coreHand.expiry, block: String(now.number), raiser: coreHand.raiser, address: withoutSite(open) };
    } catch (error) {
      if (error instanceof Refused) return { ok: false, reason: error.reason, detail: error.message };
      if (error instanceof LinkError) return { ok: false, reason: `link-${error.code}`, detail: error.message };
      return { ok: false, reason: "chain-unreachable" };
    }
  }

  return {
    check,
    async addressOf(link) {
      const [before = "", fragment] = link.split("#");
      return withoutSite((await longOf(before, fragment)) ?? before);
    },
    latest: () => chainNow(client),
    async now(handId) {
      const [{ coreHand, stateAt }, now] = await Promise.all([readHand(client, config.core, BigInt(handId)), chainNow(client)]);
      return { state: stateAt(now.timestamp), expiry: coreHand.expiry, block: String(now.number) };
    },
    async events(fromBlock, toBlock) {
      const found: CoreEvent[] = [];
      for (const log of await client.getLogs({ address: config.core, fromBlock, toBlock })) {
        try {
          const { eventName, args } = decodeEventLog({ abi: CORE_ABI, data: log.data, topics: log.topics }) as { eventName: string; args?: Record<string, unknown> };
          if (typeof args?.handId === "bigint") found.push({ handId: String(args.handId), event: eventName, ...(eventName === "Extended" ? { expiry: Number(args.expiry) } : {}) });
        } catch {
          // An event the ABI does not know names no Hand.
        }
      }
      return found;
    },
    async down(tx, log) {
      if (!config.signals || !/^0x[0-9a-f]{64}$/.test(tx)) return undefined;
      const receipt = await client.getTransactionReceipt({ hash: tx as `0x${string}` }).catch(() => undefined);
      if (!receipt || receipt.status !== "success") return undefined;
      return downInLogs(receipt.logs, config.signals, log);
    },
  };
}

/**
 * Reads `.bso` names as Seedit does: the record `bitsocial` of the name on the name contract on
 * Ethereum. pkc-js asks it whether a community's own name points at the community's key.
 */
export function bsoResolver(rpc: string) {
  const eth = createPublicClient({ transport: http(rpc, { timeout: 10_000, retryCount: 2 }) }) as PublicClient;
  const abi = [{ name: "text", type: "function", stateMutability: "view", inputs: [{ name: "node", type: "bytes32" }, { name: "key", type: "string" }], outputs: [{ name: "", type: "string" }] }] as const;
  return {
    key: "ahand-bso",
    provider: rpc,
    canResolve: ({ name }: { name: string }) => typeof name === "string" && name.toLowerCase().endsWith(".bso"),
    normalize: ({ name }: { name: string }) => name.trim().toLowerCase(),
    async resolve({ name }: { name: string }) {
      const value = await eth.readContract({ address: "0x85085e9074542F7608D6B54F1151448f0f54b011", abi, functionName: "text", args: [namehash(name), "bitsocial"] });
      return value ? { publicKey: value } : undefined;
    },
  };
}
