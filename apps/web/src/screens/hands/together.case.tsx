import "fake-indexeddb/auto";

import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { aHandCoreAbi } from "@ahand/abi";
import { publicKeyOf } from "@ahand/deliver";
import { describeHand, domain, encodeLive, keyOfSeed, packAttachments, toAddress, type Hand } from "@ahand/sdk";
import { plugin } from "bun";
import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeFunctionData, encodeFunctionResult, multicall3Abi, type Address, type Hex } from "viem";
import { privateKeyToAddress } from "viem/accounts";

import type { ListedHand } from "../../lists";

/**
 * /hands over a list of this file's own and a node of its own that knows the same Hands: the page
 * is the real one, and so is the check of each Hand's words against Core. Run by together.test.ts.
 */

const NOW = 2_000_000;
const RAISER = `0x${"0a".repeat(20)}` as const;
const FORWARDER = `0x${"0f".repeat(20)}` as const;
const hands = new Map<bigint, Hand>();
/** The contract calls of each request of the node, in order. */
const asked: string[][] = [];

const node = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: async (request) => {
    const { id, method, params } = (await request.json()) as { id: number; method: string; params: [{ to: string; data: Hex }] };
    if (method === "eth_getBlockByNumber") return Response.json({ jsonrpc: "2.0", id, result: { number: "0x64", hash: `0x${"64".padStart(64, "0")}`, timestamp: `0x${NOW.toString(16)}`, transactions: [] } });
    const core = (data: Hex): Hex => {
      const { functionName, args } = decodeFunctionData({ abi: aHandCoreAbi, data }) as { functionName: string; args: [bigint] };
      asked.at(-1)!.push(`${functionName} ${args[0]}`);
      const hand = hands.get(args[0])!;
      return encodeFunctionResult({ abi: aHandCoreAbi, functionName: "hands", result: [hand.raiser, NOW + 86_400, NOW - 7_200, 0, hand.token, hand.payoutGasK, hand.minClaimBps, 0n, hand.rootKey, hand.dataHash] });
    };
    asked.push([]);
    const { to, data } = params[0];
    if (to.toLowerCase() !== FORWARDER) return Response.json({ jsonrpc: "2.0", id, result: core(data) });
    const [calls] = decodeFunctionData({ abi: multicall3Abi, data }).args as unknown as [{ callData: Hex }[]];
    return Response.json({ jsonrpc: "2.0", id, result: encodeFunctionResult({ abi: multicall3Abi, functionName: "aggregate3", result: calls.map((call) => ({ success: true, returnData: core(call.callData) })) }) });
  },
});

const example = JSON.parse(readFileSync(join(import.meta.dir, "../../config/config.example.json"), "utf8"));
const CORE = example.cores.canonical as Address;
const settings = { ...example, forwarder: FORWARDER, chain: { ...example.chain, rpcUrls: [`http://127.0.0.1:${node.port}`], pollMs: 1_000_000 }, lists: [{ kind: "bitsocial", node: "http://127.0.0.1:18399", community: "12D3KooWDNkZGgLXvSchEYKzGXtvQHLtahm6g5gdnvPYX5bo1SEw" }] };
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${JSON.stringify(settings)};`, loader: "js" }));
  },
});

const listed: ListedHand[] = [];
const lists = await import("../../lists");
mock.module("../../lists", () => ({ ...lists, listingOf: () => ({ kind: "bitsocial", name: "List", elsewhere: { name: "List", at: "list", url: "https://list.test" }, hands: async () => listed }) }));

beforeAll(async () => {
  // Requests go out as the runtime sends them, with no preflight of the window's own.
  const { fetch, Request, Response, Headers, AbortController, AbortSignal } = globalThis;
  GlobalRegistrator.register({ url: "http://127.0.0.1:18300/hands" });
  Object.assign(globalThis, { fetch, Request, Response, Headers, AbortController, AbortSignal });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { i18n } = await import("@lingui/core");
  const { compileCatalogue } = await import("../../i18n/catalogue");
  const [{ default: common }, { default: words }, { default: my }] = await Promise.all([import("../../i18n/common/en"), import("./en"), import("../my/en")]);
  i18n.load("en", compileCatalogue({ ...common, ...words, ...my }));
  i18n.activate("en");
});
afterAll(async () => {
  void node.stop(true);
  await GlobalRegistrator.unregister();
});

/** An open public Hand that the node knows and the list names. */
async function put(handId: bigint): Promise<void> {
  const secret = (of: number) => `0x${(Number(handId) * 16 + of).toString(16).padStart(64, "0")}` as Hex;
  const described = describeHand({ mode: "public", title: `Who knows number ${handId}?`, content: "Any word helps.", inbox: publicKeyOf(secret(1)), reply: privateKeyToAddress(secret(2)) });
  const seed = `0x${handId.toString(16).padStart(32, "0")}` as Hex;
  const hand: Hand = { handId, raiser: RAISER, token: example.tokens[0].address, rootKey: privateKeyToAddress(keyOfSeed(seed)), payoutGasK: 250, minClaimBps: 7_000, dataHash: described.dataHash };
  const options = { canonicalCore: CORE, siteChain: example.chain.id as number };
  const link = await encodeLive({ domain: domain(options.siteChain, CORE), hand, signedShakes: [], seed, attachments: described.linkPart }, { ...options, publicPart: described.publicPart && packAttachments(described.publicPart) });
  const address = toAddress({ site: example.site, link, shape: described.shape, publicPart: described.publicPart }, options).slice(example.site.length);
  hands.set(handId, hand);
  listed.push({ hand: { chainId: options.siteChain, core: CORE, handId: String(handId) }, address: address.slice(0, address.indexOf("#")), link: address, comments: 0 });
}

test("every Hand of the list is on the page, and Core was asked of them once for all", async () => {
  for (const id of [1n, 2n, 3n, 4n, 5n]) await put(id);
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { default: Hands } = await import("./index");
  const box = document.createElement("div");
  const root = createRoot(box);
  await act(async () => root.render(<Hands />));
  const titles = () => [...box.querySelectorAll('[data-testid="hands-item"] .ah-hand-row__title')].map((one) => one.textContent);
  for (let n = 0; n < 100 && titles().length === 0; n++) await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(titles()).toEqual([1, 2, 3, 4, 5].map((id) => `Who knows number ${id}?`));
  expect(asked).toEqual([["hands 1", "hands 2", "hands 3", "hands 4", "hands 5"]]);
  await act(async () => root.unmount());
});
