import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { aHandCoreAbi } from "@ahand/abi";
import { afterAll, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { decodeFunctionData, encodeFunctionResult, zeroHash, type Hex } from "viem";

/**
 * The app's own block watcher in a tab that is hidden: `watcherOf` listens to the real `document`.
 * The node is this file's own server, a new block for each question, and counts what it is asked.
 * Run by hidden-tab.test.ts.
 */

const NOW = 2_000_000;
const POLL_MS = 100;
const A = `0x${"0a".repeat(20)}` as const;
const asked = { blocks: 0, reads: 0 };
/** What the node says: the chain's time, when Hand 1 was closed, whether it was thanked, and what Core holds for its raiser. */
const OPEN = { now: NOW, closedAt: 0, thanked: false, held: 0n };
const says = { ...OPEN };
/** How many more reads the node turns away, as a node over its limit does. */
let refusals = 0;

const node = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: async (request) => {
    const { id, method, params } = (await request.json()) as { id: number; method: string; params: [{ data: Hex }] };
    if (method === "eth_getBlockByNumber") {
      const number = `0x${(100 + ++asked.blocks).toString(16)}`;
      return Response.json({ jsonrpc: "2.0", id, result: { number, hash: `0x${number.slice(2).padStart(64, "0")}`, timestamp: `0x${says.now.toString(16)}`, transactions: [] } });
    }
    asked.reads++;
    if (refusals > 0) return refusals--, new Response("too many requests", { status: 429 });
    const { functionName } = decodeFunctionData({ abi: aHandCoreAbi, data: params[0].data });
    const result =
      functionName === "hands"
        ? encodeFunctionResult({ abi: aHandCoreAbi, functionName, result: [A, NOW + 86_400, NOW - 7_200, says.closedAt, A, 250, 7_000, 5n, A, zeroHash] })
        : functionName === "pending"
          ? encodeFunctionResult({ abi: aHandCoreAbi, functionName, result: says.held })
          : encodeFunctionResult({ abi: aHandCoreAbi, functionName: "thanks", result: says.thanked ? [`0x${"11".repeat(32)}`, zeroHash, A, 1, 7_000] : [zeroHash, zeroHash, A, 0, 0] });
    return Response.json({ jsonrpc: "2.0", id, result });
  },
});

const { config } = await import("../config");
mock.module("../config", () => ({ config: { ...config, forwarder: null, chain: { ...config.chain, rpcUrls: [`http://127.0.0.1:${node.port}`], pollMs: POLL_MS } } }));

let seen = "hidden";
const turn = (to: "hidden" | "visible") => {
  seen = to;
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeAll(async () => {
  // Requests go out as the runtime sends them, with no preflight of the window's own.
  const { fetch, Request, Response, Headers, AbortController, AbortSignal } = globalThis;
  GlobalRegistrator.register({ url: "http://127.0.0.1:18303/" });
  Object.assign(globalThis, { fetch, Request, Response, Headers, AbortController, AbortSignal });
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => seen });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { i18n } = await import("@lingui/core");
  const { compileCatalogue } = await import("../i18n/catalogue");
  i18n.load("en", compileCatalogue({ ...(await import("../i18n/common/en")).default, ...(await import("../screens/my/en")).default }));
  i18n.activate("en");
});
beforeEach(() => void Object.assign(says, OPEN));
afterAll(async () => {
  void node.stop(true);
  await GlobalRegistrator.unregister();
});

/** Draws Hand 1 and keeps what the hook says of it, and the line a list has for it. */
async function row() {
  const { StateLine } = await import("../screens/my/List");
  const { useHand } = await import("./hooks");
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const said: { state?: string } = {};
  const at = { chainId: config.chain.id, core: A };
  function Row() {
    const { data } = useHand(A, 1n);
    said.state = data?.state;
    return data ? <StateLine state={data.state} hand={data.coreHand} at={at} /> : null;
  }
  const wait = (ms: number) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
  const box = document.createElement("div");
  const root = createRoot(box);
  await act(async () => root.render(<Row />));
  return { said, line: () => box.textContent ?? "", wait, until: async (done: () => boolean) => { for (let n = 0; n < 200 && !done(); n++) await wait(50); }, close: () => act(async () => root.unmount()) };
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

const [LONG_S, BACK] = [600, "The reward went back on"];
test.each([
  ["thanked, by a node one block ahead of the one asked before", { thanked: true }, "thanked", "Thanked on"],
  ["open, for the block that closed it is no longer the chain's", { closedAt: 0 }, "open", "Less than a day left"],
  ["sent back to a raiser the token refused, and the reward waits in Core", { held: 5n }, "refunded", "This hand is closed."],
])("a Hand read a moment after its closing in a tab then hidden for ten minutes is read once more, and that is what stands: it is %s", async (_name, truth, state, line) => {
  seen = "visible";
  Object.assign(says, { closedAt: NOW - 1 });
  const page = await row();
  await page.until(() => page.line().includes(BACK));
  expect([page.said.state, page.line()]).toEqual(["refunded", expect.stringContaining(BACK)]);
  turn("hidden");
  await page.wait(POLL_MS * 2);
  Object.assign(says, { now: NOW + LONG_S }, truth);
  turn("visible");
  for (let n = 0; n < 20 && !page.line().includes(line); n++) await page.wait(50);
  expect([page.said.state, page.line()]).toEqual([state, expect.stringContaining(line)]);
  await page.close();
});

test("a Hand sent back, read once more past its first minutes, is asked about no more, and neither is what Core holds for its raiser", async () => {
  seen = "visible";
  Object.assign(says, { closedAt: NOW - 1 });
  const page = await row();
  await page.until(() => page.line().includes(BACK));
  says.now = NOW + LONG_S;
  await page.wait(POLL_MS * 6);
  const then = { ...asked };
  await page.wait(POLL_MS * 6);
  expect(asked.blocks).toBeGreaterThan(then.blocks + 2);
  expect(asked.reads).toBe(then.reads);
  expect(page.line()).toContain(BACK);
  await page.close();
});
