import { plugin } from "bun";
import { afterAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getAddress, numberToHex, pad } from "viem";

/**
 * The 👎 put on an account, looked for where the network's first node takes a request and says
 * nothing, or says it late. The nodes are two servers on this machine and all that reads them is
 * the app's own. Run by first-silent.test.ts in a process of its own, for its configuration.
 */

const zero = `0x${"0".repeat(64)}`;
/** How long the first node thinks; it never answers while this is undefined. */
let late: number | undefined;
/** Whether the second node keeps the chain's past state. */
let keeps = true;
const answers = (method: string, past: boolean) => {
  if (method === "eth_blockNumber") return { result: numberToHex(9) };
  if (method === "eth_getBlockByNumber") return { result: { number: numberToHex(9), timestamp: numberToHex(1_000), transactions: [] } };
  // No 👎 on anyone.
  return past ? { result: zero } : { error: { code: -32000, message: "missing trie node" } };
};
const node = (answer: (method: string) => Promise<object>) =>
  Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 60,
    async fetch(request) {
      const { id, method } = (await request.json()) as { id: number; method: string };
      return Response.json({ jsonrpc: "2.0", id, ...(await answer(method)) });
    },
  });
const first = node(async (method) => (late === undefined ? new Promise<never>(() => undefined) : Bun.sleep(late).then(() => answers(method, true))));
const second = node(async (method) => answers(method, keeps));
afterAll(() => {
  void first.stop(true);
  void second.stop(true);
});

plugin({
  name: "ahand-config",
  setup(build) {
    const example = JSON.parse(readFileSync(join(import.meta.dir, "../../config/config.example.json"), "utf8"));
    const chain = { ...example.chain, rpcUrls: [first, second].map((one) => `http://127.0.0.1:${one.port}`) };
    build.module("virtual:ahand-config", () => ({ contents: `export default ${JSON.stringify({ ...example, chain, signals: { address: getAddress(pad("0x51", { size: 20 })), measure: example.tokens[0].address } })};`, loader: "js" }));
  },
});

const { config } = await import("../../config");
const { clientOf } = await import("../../chain");
const { downsOn } = await import("./why");
const ACCOUNT = getAddress(pad("0xa1", { size: 20 }));

/** The 👎 on the account as a page that already reads the chain finds them, or "late" when that takes longer than `ms`. */
async function look(ms: number): Promise<unknown> {
  await clientOf(config.chain.id).getBlock();
  return Promise.race([downsOn(ACCOUNT), Bun.sleep(ms).then(() => "late")]);
}

test("the next node is asked once the first was silent for a short while, and first the next time", async () => {
  expect(await look(7_000)).toEqual([]);
  expect(await look(1_000)).toEqual([]);
}, 60_000);

test("a node that is only slow is waited for where no other keeps the past", async () => {
  late = 4_500;
  keeps = false;
  expect(await look(25_000)).toEqual([]);
}, 60_000);

test("a node waited for so once is not waited for so again when it falls silent", async () => {
  late = undefined;
  keeps = true;
  expect(await look(7_000)).toEqual([]);
}, 60_000);
