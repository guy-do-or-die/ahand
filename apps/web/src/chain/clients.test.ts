import { afterEach, describe, expect, test } from "bun:test";

import { logWindowOf, LOG_WINDOW } from "@ahand/sdk";

import { base, baseSepolia, mainnet } from "viem/chains";

import { chainConfigOf } from "../config/chains";
import { pollMsOf } from "../config/schema";
import { chainOf, publicClientOf, WATCH_TIMING, watchClientOf } from "./clients";
import { BlockWatcher, latestTip } from "./watcher";

/**
 * The viem chain a wallet is handed (wallet_addEthereumChain) is viem's own description of the
 * configured id: its explorer goes with it as blockExplorerUrls, a test network is marked a testnet,
 * and only the RPC URLs are the configuration's.
 */
describe("chainOf", () => {
  test("Base Sepolia is viem's, with the configuration's RPC and Base's real pace", () => {
    const chain = chainOf({ id: 84532, rpcUrls: ["https://rpc.example"] });
    expect(chain.name).toBe(baseSepolia.name);
    expect(chain.blockExplorers?.default.url).toBe("https://sepolia.basescan.org");
    expect(chain.testnet).toBe(true);
    expect(chain.sourceId).toBe(11_155_111);
    expect(chain.contracts?.multicall3?.address).toBe(baseSepolia.contracts.multicall3.address);
    expect(chain.formatters).toBe(baseSepolia.formatters);
    expect(chain.rpcUrls).toEqual({ default: { http: ["https://rpc.example"] } });
    expect(chain.blockTime).toBe(200);
  });

  test("Ethereum, Sepolia and Base are viem's too; the stand's anvil is a test network with no explorer", () => {
    expect(chainOf({ id: 1, rpcUrls: ["https://rpc.example"] }).name).toBe(mainnet.name);
    expect(chainOf({ id: 11_155_111, rpcUrls: ["https://rpc.example"] }).testnet).toBe(true);
    expect(chainOf({ id: 8453, rpcUrls: ["https://rpc.example"] }).testnet).toBeUndefined();
    const local = chainOf({ id: 31337, rpcUrls: ["http://127.0.0.1:8545"] });
    expect(local.testnet).toBe(true);
    expect(local.blockExplorers).toBeUndefined();
    expect(local.rpcUrls).toEqual({ default: { http: ["http://127.0.0.1:8545"] } });
  });

  test("an id aHand does not know is refused", () => {
    expect(() => chainOf({ id: 10, rpcUrls: ["https://rpc.example"] })).toThrow(/chain 10 is not one aHand knows/);
  });
});

/**
 * Base makes a block every 200 ms (blocks 61 429 229 and 61 441 608, 2 476 s apart, on 2026-11-21),
 * and its public RPC takes `eth_getLogs` over at most 200 blocks. The chain's pace goes to viem's
 * `blockTime` (the SDK's findBlockAt guesses with it); how often the app asks is `pollMs`; the log
 * window the client starts at is `logWindow`.
 */
describe("pace, polling and the log window", () => {
  const sepolia = chainConfigOf({ id: 84532, rpcUrls: ["https://sepolia.base.org"], pollMs: 2_000, logWindow: 200, local: false });

  test("viem itself says 200 ms for Base and Base Sepolia, so the app takes their pace as it is", () => {
    expect(base.blockTime).toBe(200);
    expect(baseSepolia.blockTime).toBe(200);
  });

  test("the block time is the chain's pace; polling is pollMs, else the block time but at least a second", () => {
    expect(chainOf(sepolia).blockTime).toBe(200);
    expect(pollMsOf(sepolia)).toBe(2_000);
    expect(publicClientOf(sepolia).pollingInterval).toBe(2_000);
    const { pollMs: _, ...unset } = sepolia;
    expect(pollMsOf(unset)).toBe(1_000);
    expect(pollMsOf({ blockTimeMs: 2_000 })).toBe(2_000);
    expect(publicClientOf(chainConfigOf({ id: 31337, rpcUrls: ["http://127.0.0.1:8545"], local: true })).pollingInterval).toBe(1_000);
  });

  test("a configured logWindow is where the client's log reads start; without one they start at 2 000", () => {
    expect(logWindowOf(publicClientOf(sepolia))).toBe(200);
    const { logWindow: _, ...unset } = sepolia;
    expect(logWindowOf(publicClientOf(unset))).toBe(LOG_WINDOW);
  });
});

/**
 * Several nodes stand behind one chain, and the first of them is a free public one. Whatever it
 * does with a request, the page asks it once, goes on to the next and remembers.
 */
describe("a node that does not answer", () => {
  type Answer = { result: unknown } | { error: { code: number; message: string; data?: string } } | { status: number } | "silent";
  const servers: { stop(force: boolean): unknown }[] = [];
  afterEach(() => {
    for (const server of servers.splice(0)) void server.stop(true);
  });

  /** A node that says `answer` to every method, and the methods it was asked. */
  function node(answer: (method: string) => Answer | Promise<Answer>) {
    const asked: string[] = [];
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      idleTimeout: 60,
      fetch: async (request) => {
        const { id, method } = (await request.json()) as { id: number; method: string };
        asked.push(method);
        const said = await answer(method);
        if (said === "silent") return new Promise<Response>(() => undefined);
        return "status" in said ? new Response("no", { status: said.status }) : Response.json({ jsonrpc: "2.0", id, ...said });
      },
    });
    servers.push(server);
    return { url: `http://127.0.0.1:${server.port}`, asked };
  }
  const BLOCK = { number: "0x7", hash: `0x${"11".repeat(32)}`, timestamp: "0x1", transactions: [] };
  const healthy = () => node((method) => ({ result: method === "eth_getBlockByNumber" ? BLOCK : method === "eth_getLogs" ? [] : "0x7" }));
  const chainOver = (...nodes: { url: string }[]) => chainConfigOf({ id: 8453, rpcUrls: nodes.map(({ url }) => url), local: false });
  const LOGS = { method: "eth_getLogs", params: [{}] } as never;

  test("the block watcher has the second node's block before it would say the network is away, and what it learnt spares the page's other reads the same wait", async () => {
    const [silent, second] = [node(() => "silent"), healthy()];
    const chain = chainOver(silent, second);
    const watcher = new BlockWatcher(latestTip(watchClientOf(chain)), { intervalMs: 60_000 });
    await watcher.refresh();
    expect(watcher.status()).toMatchObject({ offline: false, tip: { number: 7n } });
    const client = publicClientOf(chain);
    expect([await client.getGasPrice(), await client.getBlockNumber({ cacheTime: 0 })]).toEqual([7n, 7n]);
    expect(await client.request(LOGS)).toEqual([] as never);
    expect(silent.asked).toHaveLength(1);
  }, 20_000);

  test("a node that turns requests away is asked once too, and is asked again once the others fail", async () => {
    let up = true;
    const first = node(() => (up ? { status: 429 } : { result: "0x1" }));
    const second = node(() => (up ? { result: "0x2" } : { status: 503 }));
    const client = publicClientOf(chainOver(first, second));
    expect([await client.getGasPrice(), await client.getGasPrice()]).toEqual([2n, 2n]);
    expect(first.asked).toHaveLength(1);
    up = false;
    expect(await client.getGasPrice()).toBe(1n);
  });

  test("on a network where every node is slow, the page still has its answer, from the node it turned away from first", async () => {
    const slow = () => node(async () => (await Bun.sleep(WATCH_TIMING.timeout + 500), { result: "0x7" }));
    const [first, second, third] = [slow(), slow(), slow()];
    const client = publicClientOf(chainOver(first, second, third));
    expect(await client.getGasPrice()).toBe(7n);
    // The third was not asked, so the answer came before the second one's turn was over.
    expect([first, second, third].map(({ asked }) => asked.length)).toEqual([1, 1, 0]);
  }, 60_000);

  test("what the chain refused is an answer: no other node is asked, and the node stays first", async () => {
    const first = node((method) => (method === "eth_call" ? { error: { code: 3, message: "execution reverted", data: "0x" } } : { result: "0x1" }));
    const second = healthy();
    const client = publicClientOf(chainOver(first, second));
    await expect(client.call({ to: `0x${"22".repeat(20)}` })).rejects.toThrow(/revert/);
    expect(await client.getGasPrice()).toBe(1n);
    expect(second.asked).toEqual([]);
  });

  test("logs have longer than the other reads, and a node that gives none stays first for the rest", async () => {
    const first = node((method) => (method === "eth_getLogs" ? { status: 429 } : { result: "0x1" }));
    const slow = node(async () => (await Bun.sleep(400), { result: [] }));
    const client = publicClientOf(chainOver(first, slow), { timeout: 100, retryCount: 0 });
    expect(await client.request(LOGS)).toEqual([] as never);
    expect(await client.request(LOGS)).toEqual([] as never);
    expect(first.asked).toEqual(["eth_getLogs"]);
    expect(await client.getGasPrice()).toBe(1n);
  });
});
