import { CORE_ABI, publicWhyKeys, SIGNALS_ABI, textCommitOf, whyHandOf, whyKeysOf, type WhyKeys } from "@ahand/sdk";
import { plugin } from "bun";
import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, encodeFunctionResult, getAddress, numberToHex, pad, zeroAddress, zeroHash, type Address, type Hex } from "viem";

/**
 * Whose 👎 words a Hand's page finds: of a Hand that was not thanked too, and with no relay asked
 * where Signals says no 👎 was put. The nodes are two servers on this machine that answer from the
 * Downs below, the relays' records are given here, and all that reads them is the app's own. Run by
 * whys-of-hand.test.ts in a process of its own, for its configuration.
 */

const at = (tail: string): Address => getAddress(pad(`0x${tail}`, { size: 20 }));
const [RAISER, HELPER, OTHER, SIGNALS] = [at("a1"), at("d1"), at("d2"), at("51")];
const HEIGHT = 40;
const SALT: Hex = `0x${"5a".repeat(32)}`;
const DATA: Hex = `0x${"11".repeat(32)}`;

interface Put {
  tx: Hex;
  hand: bigint;
  role: "raiser" | "giver";
  from: Address;
  to: Address;
  block: number;
  textHash: Hex;
}
/** The Downs on the chain, and the giver whose answer Hand 7 was thanked for. */
let downs: Put[] = [];
let thanked: Address | undefined;
/** Whether the first node answers `downs(handId)`, and whether it keeps the chain's past state. */
let answers = true;
let keeps = true;
/** How many blocks the second node is behind. */
let behind = 0;
/** What each read asked a node for, by the function's name or the method's. */
let asked: string[] = [];
/** The records the relays hold, and how often they were asked. */
let records: string[] = [];
let relayed = 0;

/** Each 👎 in a transaction of its own, in every test: the app keeps the receipts it read. */
let sent = 0;
const newTx = (): Hex => numberToHex(0x1000 + sent++, { size: 32 });
const logOf = (down: Put) => ({
  address: SIGNALS,
  topics: encodeEventTopics({ abi: SIGNALS_ABI, eventName: "Down", args: { handId: down.hand, from: down.from, to: down.to } }),
  data: encodeAbiParameters([{ type: "uint8" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "bool" }, { type: "uint256" }, { type: "bytes32" }], [down.role === "raiser" ? 0 : 1, 50_000n, 50_000n, 5_000_000n, false, 1n, down.textHash]),
  blockNumber: numberToHex(down.block),
  blockHash: zeroHash,
  transactionHash: down.tx,
  transactionIndex: "0x0",
  logIndex: "0x2",
  removed: false,
});

function call(node: 1 | 2, data: Hex, block: number): object {
  const read = { hands: () => decodeFunctionData({ abi: CORE_ABI, data }), signals: () => decodeFunctionData({ abi: SIGNALS_ABI, data }) };
  let name: string;
  let args: readonly unknown[];
  try {
    ({ functionName: name, args = [] } = read.signals() as { functionName: string; args?: readonly unknown[] });
  } catch {
    ({ functionName: name, args = [] } = read.hands() as { functionName: string; args?: readonly unknown[] });
  }
  asked.push(name);
  if (name === "downs") {
    if (!answers) return { error: { code: -32000, message: "header not found" } };
    const ofHand = downs.filter((down) => down.hand === args[0] && down.block <= block);
    return { result: encodeFunctionResult({ abi: SIGNALS_ABI, functionName: "downs", result: [50_000n * BigInt(ofHand.filter((down) => down.role === "raiser").length), ofHand.some((down) => down.role === "giver")] }) };
  }
  if (name === "downed") {
    if (node === 1 && !keeps) return { error: { code: -32000, message: "missing trie node" } };
    return { result: numberToHex(50_000 * downs.filter((down) => down.to === args[0] && down.block <= block).length, { size: 32 }) };
  }
  if (name === "thanks") return { result: encodeFunctionResult({ abi: CORE_ABI, functionName: "thanks", result: thanked ? [DATA, DATA, thanked, 10_000, 0] as never : [zeroHash, zeroHash, zeroAddress, 0, 0] as never }) };
  if (name === "hands") {
    const { outputs } = (CORE_ABI as readonly { type: string; name?: string; outputs?: readonly { type: string }[] }[]).find((item) => item.type === "function" && item.name === "hands")!;
    return { result: encodeAbiParameters(outputs as never, outputs!.map(({ type }, n) => (n === 0 ? RAISER : type === "address" ? OTHER : type === "bytes32" ? DATA : /^uint(\d+)$/.test(type) && Number(type.slice(4)) <= 48 ? 1 : 1n)) as never) };
  }
  throw new Error(`nobody answers ${name}`);
}

function answer(node: 1 | 2, method: string, params: readonly unknown[]): object {
  const height = HEIGHT - (node === 2 ? behind : 0);
  if (method === "eth_blockNumber") return { result: numberToHex(height) };
  if (method === "eth_call") return call(node, (params[0] as { data: Hex }).data, params[1] === "latest" ? height : Number(params[1]));
  asked.push(method);
  if (method === "eth_getBlockByNumber") return { result: { number: params[0], timestamp: numberToHex(1_000 + Number(params[0])), transactions: [] } };
  if (method === "eth_getLogs") {
    const { fromBlock, toBlock } = params[0] as { fromBlock: Hex; toBlock: Hex };
    return { result: downs.filter((down) => down.block >= Number(fromBlock) && down.block <= Number(toBlock)).map(logOf) };
  }
  if (method === "eth_getTransactionReceipt") {
    const down = downs.find((one) => one.tx === params[0]);
    return { result: down ? { transactionHash: params[0], blockNumber: numberToHex(down.block), blockHash: zeroHash, status: "0x1", logs: [logOf(down)], type: "0x2", transactionIndex: "0x0", gasUsed: "0x1", cumulativeGasUsed: "0x1", effectiveGasPrice: "0x1", contractAddress: null } : null };
  }
  throw new Error(`nobody answers ${method}`);
}

const nodes = ([1, 2] as const).map((node) =>
  Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const { id, method, params } = (await request.json()) as { id: number; method: string; params: unknown[] };
      return Response.json({ jsonrpc: "2.0", id, ...answer(node, method, params) });
    },
  }),
);
afterAll(() => nodes.forEach((node) => void node.stop(true)));

plugin({
  name: "ahand-config",
  setup(build) {
    const example = JSON.parse(readFileSync(join(import.meta.dir, "../../config/config.example.json"), "utf8"));
    const chain = { ...example.chain, rpcUrls: nodes.map((one) => `http://127.0.0.1:${one.port}`) };
    build.module("virtual:ahand-config", () => ({ contents: `export default ${JSON.stringify({ ...example, chain, signals: { address: SIGNALS, measure: example.tokens[0].address } })};`, loader: "js" }));
  },
});
const deliver = await import("@ahand/deliver");
mock.module("@ahand/deliver", () => ({
  ...deliver,
  fetchBlobs: async (_relays: unknown, _reader: unknown, { accept, onAnswer }: { accept: (text: string) => boolean; onAnswer?: () => void }) => {
    relayed += 1;
    onAnswer?.();
    return records.filter(accept).map((text) => ({ text, event: {} }));
  },
  tendBlobs: async () => undefined,
}));

const { config } = await import("../../config");
const { encodeWhy } = await import("@ahand/sdk");
const { readWhys } = await import("./why");

const HAND = { chainId: config.chain.id, core: config.cores.canonical as Address, handId: 7n };
const PUBLIC = publicWhyKeys(DATA, HAND);
const LINK = whyKeysOf("link", SALT, HAND);

/** Puts a 👎 with words on a side of the Hand, and its record on the relays. */
function put(words: string, on: { role?: "raiser" | "giver"; from?: Address; to?: Address; block?: number; keys?: WhyKeys } = {}) {
  const { role = "raiser", from = HELPER, to = RAISER, block = 20, keys = PUBLIC } = on;
  const down: Put = { tx: newTx(), hand: 7n, role, from, to, block, textHash: textCommitOf(words, keys.commit) };
  downs.push(down);
  const record = { v: 1 as const, hand: whyHandOf(HAND), kind: "down" as const, text: words, tx: down.tx, log: 2 };
  records.push(encodeWhy(record));
  return record;
}
const said = async (keys: WhyKeys = PUBLIC, listed: Parameters<typeof readWhys>[2] = []) => (await readWhys(HAND, keys, listed)).map((why) => why.record.text);

beforeEach(() => {
  downs = [];
  records = [];
  asked = [];
  relayed = 0;
  thanked = undefined;
  [answers, keeps, behind] = [true, true, 0];
});

test("a Hand that ran out with nobody thanked: the helper's words on its raiser are found, on a public Hand and by the link of an unlisted one", async () => {
  put("Replied, then let it run out.");
  expect(await said()).toEqual(["Replied, then let it run out."]);
  downs = [];
  records = [];
  put("Never thanked anyone.", { keys: LINK });
  expect(await said(LINK)).toEqual(["Never thanked anyone."]);
});

test("a thanked Hand: the words on its raiser and those on the giver it thanked, and none of another Hand", async () => {
  thanked = HELPER;
  put("Thanked another.", { from: OTHER });
  put("Took it and left.", { role: "giver", from: RAISER, to: HELPER, block: 25 });
  downs.push({ tx: newTx(), hand: 8n, role: "raiser", from: OTHER, to: RAISER, block: 30, textHash: textCommitOf("Elsewhere.") });
  expect(await said()).toEqual(["Thanked another.", "Took it and left."]);
});

test("a Hand with no 👎: no relay is asked, and nothing of the past", async () => {
  // One on the same raiser, of another Hand.
  downs.push({ tx: newTx(), hand: 8n, role: "raiser", from: OTHER, to: RAISER, block: 30, textHash: textCommitOf("Elsewhere.") });
  expect(await said()).toEqual([]);
  expect(relayed).toBe(0);
  expect(asked).toEqual(["downs"]);
  // One put after that look is found by the next.
  put("Replied, then let it run out.");
  expect(await said()).toEqual(["Replied, then let it run out."]);
});

test("whether there is any could not be read: the words are looked for all the same", async () => {
  put("Replied, then let it run out.");
  answers = false;
  expect(await said()).toEqual(["Replied, then let it run out."]);
});

test("a list names a 👎 that Signals does not say yet: it is proven by its receipt", async () => {
  // Put a block after the one the node reads at.
  const record = put("A moment ago.", { block: HEIGHT + 1 });
  records = [];
  expect(await said(PUBLIC, [record])).toEqual(["A moment ago."]);
  // A place that is nobody's 👎 is nobody's words.
  expect(await said(PUBLIC, [{ ...record, log: 3 }])).toEqual([]);
});

test("Signals says a 👎 that the node of the past has not seen: its words are proven by its receipt", async () => {
  keeps = false;
  behind = 5;
  put("Earlier.", { from: OTHER });
  put("A moment ago.", { block: HEIGHT - 1 });
  expect(await said()).toEqual(["Earlier.", "A moment ago."]);
});
