import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { aHandCoreAbi } from "@ahand/abi";
import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { encodeFunctionResult, zeroHash } from "viem";

/**
 * The app's own block watcher in a tab that is hidden: `watcherOf` listens to the real `document`.
 * The node is this file's own server, a new block for each question, and counts what it is asked.
 * Run by hidden-tab.test.ts.
 */

const NOW = 2_000_000;
const POLL_MS = 100;
const A = `0x${"0a".repeat(20)}` as const;
const asked = { blocks: 0, reads: 0 };
/** How many more reads the node turns away, as a node over its limit does. */
let refusals = 0;

const node = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: async (request) => {
    const { id, method } = (await request.json()) as { id: number; method: string };
    if (method === "eth_getBlockByNumber") {
      const number = `0x${(100 + ++asked.blocks).toString(16)}`;
      return Response.json({ jsonrpc: "2.0", id, result: { number, hash: `0x${number.slice(2).padStart(64, "0")}`, timestamp: `0x${NOW.toString(16)}`, transactions: [] } });
    }
    asked.reads++;
    if (refusals > 0) return refusals--, new Response("too many requests", { status: 429 });
    return Response.json({ jsonrpc: "2.0", id, result: encodeFunctionResult({ abi: aHandCoreAbi, functionName: "hands", result: [A, NOW + 86_400, NOW - 7_200, 0, A, 250, 7_000, 0n, A, zeroHash] }) });
  },
});

const { config } = await import("../config");
mock.module("../config", () => ({ config: { ...config, forwarder: null, chain: { ...config.chain, rpcUrls: [`http://127.0.0.1:${node.port}`], pollMs: POLL_MS } } }));

let seen = "hidden";
const turn = (to: "hidden" | "visible") => {
  seen = to;
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeAll(() => {
  // Requests go out as the runtime sends them, with no preflight of the window's own.
  const { fetch, Request, Response, Headers, AbortController, AbortSignal } = globalThis;
  GlobalRegistrator.register({ url: "http://127.0.0.1:18303/" });
  Object.assign(globalThis, { fetch, Request, Response, Headers, AbortController, AbortSignal });
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => seen });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(async () => {
  void node.stop(true);
  await GlobalRegistrator.unregister();
});

/** Draws Hand 1 and keeps what the hook says of it. */
async function row() {
  const { useHand } = await import("./hooks");
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const said: { state?: string } = {};
  function Row() {
    said.state = useHand(A, 1n).data?.state;
    return null;
  }
  const wait = (ms: number) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Row />));
  return { said, wait, until: async (done: () => boolean) => { for (let n = 0; n < 200 && !done(); n++) await wait(50); }, close: () => act(async () => root.unmount()) };
}

test("a tab opened in the background whose first read the node turned away asks again, and once it has read the Hand asks no more", async () => {
  // One read is four tries within about a second: the first read fails whole.
  refusals = 8;
  const page = await row();
  await page.until(() => page.said.state !== undefined);
  expect(page.said.state).toBe("open");
  expect(refusals).toBe(0);
  // The tries still on their way come home first.
  await page.wait(1_500);
  const then = { ...asked };
  await page.wait(POLL_MS * 6);
  expect(asked).toEqual(then);
  await page.close();
});

test("the tab hidden asks nothing, and shown again it asks at once", async () => {
  seen = "visible";
  const page = await row();
  await page.until(() => page.said.state !== undefined);
  const start = asked.blocks;
  await page.wait(POLL_MS * 6);
  expect(asked.blocks).toBeGreaterThan(start + 2);
  turn("hidden");
  await page.wait(POLL_MS);
  const then = { ...asked };
  await page.wait(POLL_MS * 6);
  expect(asked).toEqual(then);
  turn("visible");
  await page.wait(POLL_MS / 2);
  expect(asked.blocks).toBe(then.blocks + 1);
  expect(asked.reads).toBe(then.reads + 1);
  await page.close();
});
