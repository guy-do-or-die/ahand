import "fake-indexeddb/auto";

import { newChatKey, type ChatKey } from "@ahand/deliver";
import { CORE_ABI, describeHand, domain, encodeLive, keyOfSeed, newSeed, packAttachments, toAddress, type Description, type Hand } from "@ahand/sdk";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { plugin } from "bun";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ComponentType } from "react";
import { decodeFunctionData, encodeAbiParameters, encodeFunctionResult, zeroAddress, zeroHash, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";

/**
 * A whole screen drawn in a page of its own, over a node played here: it keeps the Hands a test
 * makes and says yes to every answer Core is asked about, so the screen, the SDK, the device's
 * store and the outbox are the real ones. A test file that imports this runs in a process of its
 * own (the configuration is read once in a process).
 */

const CORE: Address = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251";
const NOW = 1_800_000_000;
/** The played chain's clock: a test moves it, and every read of the latest block is a block later. */
export const chain = { now: NOW, block: 100 };
const RAISER: Address = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
/** A token the build does not list, with six decimals too. */
export const UNLISTED: Address = "0x00000000000000000000000000000000000070c3";

export interface Stood {
  hand: Hand;
  reward: bigint;
  expiry: number;
  closedAt: number;
  /** The Give Core keeps for the thank, once there is one. */
  thanked?: Hex;
  inbox: ChatKey;
  address: string;
  title: string;
}
const hands = new Map<bigint, Stood>();
/** Whether the node drops this read of Core: a test puts its own here. */
export const broken = { drops: (_functionName: string): boolean => false, /** Whether the node asked for a thank stands a block behind and has none yet. */ behind: (): boolean => false };

function answer(method: string, params: unknown[]): unknown {
  if (method === "eth_chainId") return "0x7a69";
  if (method === "eth_blockNumber") return `0x${chain.block.toString(16)}`;
  if (method === "eth_getCode") return "0x";
  if (method === "eth_getBlockByNumber") return { number: `0x${(++chain.block).toString(16)}`, timestamp: `0x${chain.now.toString(16)}`, hash: zeroHash, parentHash: zeroHash, transactions: [], uncles: [], gasLimit: "0x1c9c380", gasUsed: "0x0", baseFeePerGas: "0x1" };
  if (method !== "eth_call") throw new Error(`the played node has no ${method}`);
  const call = params[0] as { to: Address; data: Hex };
  if (call.to.toLowerCase() === UNLISTED) return encodeAbiParameters([{ type: "uint8" }], [6]);
  const { functionName, args } = decodeFunctionData({ abi: CORE_ABI, data: call.data });
  if (broken.drops(functionName)) throw new Error(`${functionName} is not answered now`);
  if (functionName === "checkGive") return zeroHash;
  const stood = hands.get((args as readonly bigint[])[0]!)!;
  const { hand } = stood;
  if (functionName === "hands") return encodeFunctionResult({ abi: CORE_ABI, functionName, result: [hand.raiser, stood.expiry, NOW - 1_000, stood.closedAt, hand.token, hand.payoutGasK, hand.minClaimBps, stood.reward, hand.rootKey, hand.dataHash] });
  if (functionName === "thanks") return encodeFunctionResult({ abi: CORE_ABI, functionName, result: [broken.behind() ? zeroHash : (stood.thanked ?? zeroHash), zeroHash, zeroAddress, 0, 0] });
  throw new Error(`the played node has no ${functionName}`);
}

const node = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    const { id, method, params } = (await request.json()) as { id: number; method: string; params: unknown[] };
    try {
      return Response.json({ jsonrpc: "2.0", id, result: answer(method, params) });
    } catch (error) {
      return Response.json({ jsonrpc: "2.0", id, error: { code: 3, message: (error as Error).message } });
    }
  },
});

const { startRelay } = (await import(`${import.meta.dir}/../../../infra/relay/relay.ts`)) as { startRelay(options: { port: number; log?: (line: string) => void }): { url: string; stop(): Promise<void> } };
/** The stand's own relay, in this process. */
export const relay = startRelay({ port: 0, log: () => undefined });

const example = JSON.parse(readFileSync(join(import.meta.dir, "../src/config/config.example.json"), "utf8"));
example.relays = [relay.url];
example.chain.rpcUrls = [`http://127.0.0.1:${node.port}`];
plugin({
  name: "ahand-config (a screen's stand)",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${JSON.stringify(example)};`, loader: "js" }));
  },
});

/** The page: the browser's own things from happy-dom, the network from the process. */
export async function openPage(path: string): Promise<void> {
  const { fetch, WebSocket, Request, Response, Headers, AbortController, AbortSignal, performance } = globalThis;
  GlobalRegistrator.register({ url: `http://127.0.0.1:18300${path}` });
  Object.assign(globalThis, { fetch, WebSocket, Request, Response, Headers, AbortController, AbortSignal });
  Object.defineProperty(globalThis, "performance", { value: performance, configurable: true });
  const { configureDb } = await import("../src/store/db");
  configureDb({ name: `ahand-screen-${process.pid}` });
  // The English words, read as the app's own loader does with the bundler's glob (i18n/lang-en.ts).
  const { i18n } = await import("@lingui/core");
  const { compileCatalogue, mergeCatalogue } = await import("../src/i18n/catalogue");
  const screens: Record<string, { default: Record<string, string> }> = {};
  for (const file of new Bun.Glob("screens/*/en.ts").scanSync(join(import.meta.dir, "../src"))) screens[`../${file}`] = await import(`../src/${file}`);
  i18n.load("en", compileCatalogue(mergeCatalogue("en", (await import("../src/i18n/common/en")).default, screens)));
  i18n.activate("en");
}

export async function closePage(): Promise<void> {
  await leave();
  await GlobalRegistrator.unregister();
  await node.stop(true);
  await relay.stop();
}

/** A Hand of the played Core, with the address a stranger opens it by. */
export async function raiseHand(handId: bigint, words: Pick<Description, "mode" | "title" | "content">, terms: { reward?: bigint; token?: Address } = {}): Promise<Stood> {
  const seed = newSeed();
  const inbox = newChatKey();
  const described = describeHand({ ...words, inbox: inbox.pub, reply: privateKeyToAddress(generatePrivateKey()) });
  const hand: Hand = { handId, raiser: RAISER, token: terms.token ?? example.tokens[0].address, rootKey: privateKeyToAddress(keyOfSeed(seed)), payoutGasK: 250, minClaimBps: 7_000, dataHash: described.dataHash };
  const publicPart = described.publicPart && packAttachments(described.publicPart);
  const { LINK_OPTIONS: options } = await import("../src/chain/paths");
  const link = await encodeLive({ domain: domain(31337, CORE), hand, signedShakes: [], seed, ...(described.linkPart ? { attachments: described.linkPart } : {}) }, { ...options, ...(publicPart ? { publicPart } : {}) });
  const address = toAddress({ site: example.site, link, shape: described.shape, ...(described.publicPart ? { publicPart: described.publicPart } : {}) }, options);
  const stood: Stood = { hand, reward: terms.reward ?? 25_000_000n, expiry: NOW + 7 * 86_400, closedAt: 0, inbox, address, title: words.title };
  hands.set(handId, stood);
  return stood;
}

/** What the person does on a screen, and what they read there. */
export interface Drawn {
  text: () => string;
  find: (testId: string) => HTMLElement | null;
  /** Presses a button, a chip or a radio; a held one is pressed as a switch does it, twice. */
  press: (what: string, times?: number) => Promise<void>;
  type: (selector: string, value: string) => Promise<void>;
  /** Waits until `holds`, or says what the screen showed instead. */
  until: (holds: () => unknown, what: string, ms?: number) => Promise<void>;
  leave: () => Promise<void>;
}

/** Takes the screen drawn now away. */
let leave = async (): Promise<void> => undefined;

/** Draws a screen in the page's place, instead of the one that stood there. */
export async function draw(Screen: ComponentType<never>): Promise<Drawn> {
  const { createRoot } = await import("react-dom/client");
  const { createElement } = await import("react");
  await leave();
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  root.render(createElement(Screen as ComponentType));
  leave = async () => {
    leave = async () => undefined;
    root.unmount();
    box.remove();
    await Bun.sleep(50);
  };
  const text = () => box.textContent ?? "";
  const find = (testId: string) => box.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  const until = async (holds: () => unknown, what: string, ms = 6_000) => {
    const end = performance.now() + ms;
    while (!holds()) {
      if (performance.now() > end) throw new Error(`${what} never came; the screen says: ${text()}`);
      await Bun.sleep(25);
    }
  };
  return {
    text,
    find,
    until,
    async press(what, times = 1) {
      const target = () => [...box.querySelectorAll<HTMLButtonElement>("button, [role=radio]")].find((each) => !each.disabled && (each.dataset.testid === what || each.textContent === what));
      await until(target, `"${what}" to press`);
      for (let n = 0; n < times; n++) {
        target()!.click();
        await Bun.sleep(25);
      }
    },
    async type(selector, value) {
      const field = box.querySelector<HTMLTextAreaElement>(selector)!;
      const own = field as unknown as Record<string, { onChange: (event: unknown) => void }>;
      field.value = value;
      own[Object.keys(own).find((key) => key.startsWith("__reactProps$"))!]!.onChange({ target: field, currentTarget: field });
      await Bun.sleep(25);
    },
    leave,
  };
}
