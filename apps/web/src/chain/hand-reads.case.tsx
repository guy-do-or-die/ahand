import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { aHandCoreAbi } from "@ahand/abi";
import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { decodeFunctionData, encodeFunctionResult, multicall3Abi, zeroHash, type Hex } from "viem";

/**
 * What `useHand` asks of the node, block after block. The node is this file's own server: a Hand's
 * number says when it was closed, and every read is counted. Run by hand-reads.test.ts.
 */

const NOW = 2_000_000;
/** Hand number to `closedAt`. */
const CLOSED: Record<string, number> = { "1": 0, "2": NOW - 3_600, "3": NOW - 60 };
const A = `0x${"0a".repeat(20)}` as const;
let block = 100n;
/** The contract calls of each request of the node, in order. */
let asked: string[][] = [];

function core(data: Hex): Hex {
  const { functionName, args } = decodeFunctionData({ abi: aHandCoreAbi, data }) as { functionName: string; args: [bigint] };
  asked.at(-1)!.push(`${functionName} ${args[0]}`.toLowerCase());
  if (functionName === "hands") return encodeFunctionResult({ abi: aHandCoreAbi, functionName: "hands", result: [A, NOW + 86_400, NOW - 7_200, CLOSED[String(args[0])]!, A, 250, 7_000, 0n, A, zeroHash] });
  if (functionName === "pending") return encodeFunctionResult({ abi: aHandCoreAbi, functionName: "pending", result: 0n });
  return encodeFunctionResult({ abi: aHandCoreAbi, functionName: "thanks", result: [zeroHash, zeroHash, A, 0, 0] });
}

const node = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: async (request) => {
    const { id, method, params } = (await request.json()) as { id: number; method: string; params: [{ data: Hex }] };
    if (method === "eth_getBlockByNumber") return Response.json({ jsonrpc: "2.0", id, result: { number: `0x${block.toString(16)}`, hash: `0x${block.toString(16).padStart(64, "0")}`, timestamp: `0x${NOW.toString(16)}`, transactions: [] } });
    asked.push([]);
    const [calls] = decodeFunctionData({ abi: multicall3Abi, data: params[0].data }).args as unknown as [{ callData: Hex }[]];
    return Response.json({ jsonrpc: "2.0", id, result: encodeFunctionResult({ abi: multicall3Abi, functionName: "aggregate3", result: calls.map((call) => ({ success: true, returnData: core(call.callData) })) }) });
  },
});

const { config } = await import("../config");
const FORWARDER = `0x${"0f".repeat(20)}` as const;
mock.module("../config", () => ({ config: { ...config, forwarder: FORWARDER, chain: { ...config.chain, rpcUrls: [`http://127.0.0.1:${node.port}`], pollMs: 1_000_000 } } }));

beforeAll(() => {
  // Requests go out as the runtime sends them, with no preflight of the window's own.
  const { fetch, Request, Response, Headers, AbortController, AbortSignal } = globalThis;
  GlobalRegistrator.register({ url: "http://127.0.0.1:18303/" });
  Object.assign(globalThis, { fetch, Request, Response, Headers, AbortController, AbortSignal });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(async () => {
  void node.stop(true);
  await GlobalRegistrator.unregister();
});

/** Draws one row for each Hand, lets `blocks` more come, and says what the node was asked at each. */
async function rows(ids: bigint[], blocks: number, payee?: typeof A): Promise<{ first: string[][]; then: string[][][]; states: (string | undefined)[] }> {
  const { useHand, usePending, watcherOf } = await import("./hooks");
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const states: (string | undefined)[] = [];
  function Row({ id, at }: { id: bigint; at: number }) {
    states[at] = useHand(A, id).data?.state;
    usePending(A, A, at === 0 ? payee : undefined);
    return null;
  }
  const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 150)));
  const root = createRoot(document.createElement("div"));
  asked = [];
  await act(async () => root.render(ids.map((id, at) => <Row key={at} id={id} at={at} />)));
  await settle();
  const first = asked;
  const then: string[][][] = [];
  for (let n = 0; n < blocks; n++) {
    asked = [];
    block += 1n;
    await act(() => watcherOf().refresh());
    await settle();
    then.push(asked);
  }
  await act(async () => root.unmount());
  return { first, then, states };
}

test("a Hand closed long ago is read once; an open one and one closed a minute ago are read at every block", async () => {
  const old = await rows([2n], 2);
  expect(old.first).toEqual([["hands 2"], ["thanks 2"]]);
  expect(old.then).toEqual([[], []]);
  expect(old.states).toEqual(["refunded"]);
  expect((await rows([1n], 2)).then).toEqual([[["hands 1"]], [["hands 1"]]]);
  expect((await rows([3n], 1)).then).toEqual([[["hands 3"], ["thanks 3"]]]);
});

test("the Hands of one screen and what Core holds for a person are one request at each block, also one Hand read in several places", async () => {
  const { first, then, states } = await rows([1n, 1n, 1n], 1, A);
  expect(first).toHaveLength(1);
  expect(then).toEqual([[["hands 1", `pending ${A}`, "hands 1", "hands 1"]]]);
  expect(states).toEqual(["open", "open", "open"]);
});
