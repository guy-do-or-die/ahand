import { createServer, type IncomingMessage, type Server } from "node:http";

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  createPublicClient,
  decodeFunctionData,
  encodeErrorResult,
  encodeFunctionResult,
  http,
  numberToHex,
  parseAbi,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAddress } from "viem/accounts";

import { aHandCoreAbi } from "@ahand/abi";
import { metaOf } from "@ahand/card";
import {
  carryFor,
  describeHand,
  domain,
  encodeLive,
  keyOfSeed,
  makeShortRecords,
  newSeed,
  openAddress,
  packAttachments,
  shake,
  toAddress,
  toText,
  type DescribeMode,
  type Hand,
} from "@ahand/sdk";

import { notShownKey, tokensOf, type ViewConfig } from "../src/config.ts";
import { factsOf, inkOf, readerFor } from "../src/preview.ts";

/**
 * The reader as it runs, with the client it makes for itself over VIEW_RPC (no client handed in),
 * against a scripted JSON-RPC node on 127.0.0.1. The node answers `hands(id)`, `thanks(id)` and the
 * latest block, and can be told to answer `hands(id)` with a CCIP-Read revert (`OffchainLookup`)
 * that names a second local server, or never to answer at all. What is checked is what the server
 * sends over the wire: how many HTTP requests, which calls, and whether anything ever reaches the
 * URL a contract names.
 */

const CORE: Address = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251";
const DOLLAR: Address = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const BLOCK_TIME = 1_797_724_800;

const OFFCHAIN_LOOKUP = parseAbi(["error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData)"]);

type Mode = "hand" | "lookup" | "silent";

/** What `hands(id)` answers: raiser, expiry, openedAt, closedAt, token, payoutGasK, minClaimBps, reward, rootKey, dataHash. */
type HandsRow = readonly [Address, number, number, number, Address, number, number, bigint, Address, Hex];
/** What `thanks(id)` answers: giveHash, dataHash, giver, claimBps, shakesCount. */
type ThanksRow = readonly [Hex, Hex, Address, number, number];

interface Rpc {
  url: string;
  mode: Mode;
  /** How long it thinks before each answer. */
  delayMs: number;
  /** Hands the node answers with terms of their own; any other number gets the same open Hand. */
  hands: Map<bigint, HandsRow>;
  thanks: Map<bigint, ThanksRow>;
  /** Each HTTP request: the JSON-RPC methods it carried (a batch carries several). */
  requests: string[][];
  close(): Promise<void>;
}

function body(req: IncomingMessage): Promise<string> {
  return new Promise((done, fail) => {
    let text = "";
    req.on("data", (chunk) => (text += chunk));
    req.on("end", () => done(text));
    req.on("error", fail);
  });
}

function listen(server: Server): Promise<number> {
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done((server.address() as { port: number }).port)));
}

function closed(server: Server): Promise<void> {
  return new Promise((done) => {
    server.close(() => done());
    server.closeAllConnections();
  });
}

/** A web server that only counts the requests it gets: the URL an OffchainLookup names. */
async function gateway() {
  const hits: string[] = [];
  const server = createServer((req, res) => {
    hits.push(req.url ?? "");
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ data: "0x" }));
  });
  const port = await listen(server);
  return { url: `http://127.0.0.1:${port}`, hits, close: () => closed(server) };
}

async function scriptedNode(lookupUrl: string): Promise<Rpc> {
  const rpc: Rpc = { url: "", mode: "hand", delayMs: 0, hands: new Map(), thanks: new Map(), requests: [], close: async () => undefined };
  const answer = (call: { id: number; method: string; params: unknown[] }) => {
    if (call.method === "eth_getBlockByNumber") {
      return {
        id: call.id,
        jsonrpc: "2.0",
        result: { number: numberToHex(12), timestamp: numberToHex(BLOCK_TIME), hash: `0x${"ab".repeat(32)}`, parentHash: zeroHash, transactions: [] },
      };
    }
    if (call.method === "eth_call") {
      const { data } = call.params[0] as { to: Address; data: Hex };
      let functionName: string | undefined;
      let id: bigint | undefined;
      try {
        const decoded = decodeFunctionData({ abi: aHandCoreAbi, data });
        functionName = decoded.functionName;
        id = (decoded.args as readonly unknown[] | undefined)?.[0] as bigint | undefined;
      } catch {
        // not one of Core's (the careless client's callback below): refused like any unscripted call
      }
      if (functionName === "hands" && rpc.mode === "lookup") {
        const revert = encodeErrorResult({
          abi: OFFCHAIN_LOOKUP,
          errorName: "OffchainLookup",
          args: [CORE, [`${lookupUrl}/{sender}/{data}.json`], "0x01", "0x12345678", "0x"],
        });
        return { id: call.id, jsonrpc: "2.0", error: { code: 3, message: "execution reverted", data: revert } };
      }
      if (functionName === "hands") {
        // raiser, expiry, openedAt, closedAt, token, payoutGasK, minClaimBps, reward, rootKey, dataHash
        const result = encodeFunctionResult({
          abi: aHandCoreAbi,
          functionName: "hands",
          result: (id !== undefined ? rpc.hands.get(id) : undefined) ?? ["0x0000000000000000000000000000000000000001", BLOCK_TIME + 86_400, BLOCK_TIME - 60, 0, DOLLAR, 250, 7_000, 40_000_000n, "0x0000000000000000000000000000000000000002", zeroHash],
        });
        return { id: call.id, jsonrpc: "2.0", result };
      }
      if (functionName === "thanks") {
        const result = encodeFunctionResult({
          abi: aHandCoreAbi,
          functionName: "thanks",
          result: (id !== undefined ? rpc.thanks.get(id) : undefined) ?? [zeroHash, zeroHash, zeroAddress, 0, 0],
        });
        return { id: call.id, jsonrpc: "2.0", result };
      }
    }
    return { id: call.id, jsonrpc: "2.0", error: { code: -32601, message: `not scripted: ${call.method}` } };
  };
  const server = createServer(async (req, res) => {
    const parsed = JSON.parse(await body(req)) as { id: number; method: string; params: unknown[] } | { id: number; method: string; params: unknown[] }[];
    const calls = Array.isArray(parsed) ? parsed : [parsed];
    rpc.requests.push(calls.map((call) => call.method));
    if (rpc.mode === "silent") return; // never answers; the request stays open until the reader gives up
    if (rpc.delayMs > 0) await Bun.sleep(rpc.delayMs);
    const answers = calls.map(answer);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(Array.isArray(parsed) ? answers : answers[0]));
  });
  const port = await listen(server);
  rpc.url = `http://127.0.0.1:${port}`;
  rpc.close = () => closed(server);
  return rpc;
}

let node: Rpc;
let lookup: Awaited<ReturnType<typeof gateway>>;
let config: ViewConfig;

beforeAll(async () => {
  lookup = await gateway();
  node = await scriptedNode(lookup.url);
  config = {
    port: 0,
    dist: "/",
    rpc: node.url,
    chainId: 31337,
    trusted: [CORE],
    canonical: CORE,
    site: "http://view.test",
    relays: [],
    tokens: tokensOf(`${DOLLAR}:6:USDC:$`),
  };
});

afterAll(async () => {
  await node?.close();
  await lookup?.close();
});

describe("the reader's own client", () => {
  it("reads hands(id) and the latest block in one HTTP request, and calls nothing else", async () => {
    node.mode = "hand";
    node.requests.length = 0;
    const preview = await readerFor(config, undefined, { ttlMs: 0 }).preview("/7", "");
    expect(preview).toMatchObject({ kind: "hand", handId: 7n, state: "open", block: 12n, reward: { amount: 40_000_000n, token: { symbol: "USDC", dollar: true } } });
    expect(node.requests).toHaveLength(1);
    expect(node.requests[0]!.toSorted()).toEqual(["eth_call", "eth_getBlockByNumber"]);
  });

  it("has CCIP-Read off: an OffchainLookup revert sends nothing to the URL it names, and the answer is the generic card", async () => {
    node.mode = "lookup";
    lookup.hits.length = 0;
    const preview = await readerFor(config, undefined, { ttlMs: 0 }).preview("/7", "");
    // A revert of hands() is a reading that failed, not an answer about the Hand: transient.
    expect(preview).toEqual({ kind: "generic", transient: true });
    expect(lookup.hits).toEqual([]);

    // The same revert does reach the gateway through a client with CCIP-Read left on (viem's
    // default): the check above can tell the difference.
    const careless = createPublicClient({ transport: http(node.url, { retryCount: 0 }) });
    await careless.readContract({ address: CORE, abi: aHandCoreAbi, functionName: "hands", args: [7n] }).catch(() => undefined);
    expect(lookup.hits.length).toBeGreaterThan(0);
    expect(lookup.hits[0]).toStartWith(`/${CORE.toLowerCase()}/`);
  });

  it("gives up on a node that never answers at its deadline, with the generic card", async () => {
    node.mode = "silent";
    const started = performance.now();
    const preview = await readerFor(config, undefined, { ttlMs: 0, deadlineMs: 200 }).preview("/7", "");
    const took = performance.now() - started;
    expect(preview).toEqual({ kind: "generic", transient: true });
    expect(took).toBeGreaterThanOrEqual(150);
    expect(took).toBeLessThan(2_000);
    node.mode = "hand";
  });

  it("passes a node that takes the call and never answers, and reads the next one before the deadline, a closed Hand's thanks too", async () => {
    const silent = await scriptedNode(lookup.url);
    silent.mode = "silent";
    node.mode = "hand";
    node.hands.set(9n, ["0x0000000000000000000000000000000000000001", BLOCK_TIME + 86_400, BLOCK_TIME - 60, BLOCK_TIME - 30, DOLLAR, 250, 7_000, 40_000_000n, "0x0000000000000000000000000000000000000002", zeroHash]);
    node.thanks.set(9n, [`0x${"33".repeat(32)}`, zeroHash, zeroAddress, 0, 2]);
    // Three nodes, as the public configuration names.
    const reader = readerFor({ ...config, rpc: silent.url, rpcs: [silent.url, node.url, node.url] }, undefined, { ttlMs: 0, deadlineMs: 1_500 });
    try {
      expect(await reader.preview("/7", "")).toMatchObject({ kind: "hand", handId: 7n, state: "open", reward: { amount: 40_000_000n } });
      expect(await reader.preview("/9", "")).toMatchObject({ kind: "hand", handId: 9n, state: "thanked", passes: 2 });
    } finally {
      node.hands.delete(9n);
      node.thanks.delete(9n);
      await silent.close();
    }
  });

  it("waits for a node that is well but slow until the deadline: when all of them are, the card still has its words", async () => {
    const slow = await scriptedNode(lookup.url);
    slow.delayMs = 2_000;
    try {
      const reader = readerFor({ ...config, rpc: slow.url, rpcs: [slow.url, slow.url, slow.url] }, undefined, { ttlMs: 0, deadlineMs: 3_000 });
      expect(await reader.preview("/7", "")).toMatchObject({ kind: "hand", handId: 7n, state: "open", reward: { amount: 40_000_000n } });
      // Each node asked is asked once for the Hand and once for the block, in one request or, on a busy machine, in two.
      const asked = slow.requests.flat();
      expect(asked.filter((method) => method === "eth_call").length).toBeGreaterThan(1);
      expect(asked.filter((method) => method === "eth_getBlockByNumber").length).toBeLessThanOrEqual(3);
      expect(asked.filter((method) => method === "eth_call").length).toBeLessThanOrEqual(3);
    } finally {
      await slow.close();
    }
  });

  it("reads only the path and d: a parameter the SDK would refuse cannot blank the address it rides on", async () => {
    node.mode = "hand";
    const reader = readerFor(config, undefined, { ttlMs: 60_000 });
    // A backslash, white space or a control character anywhere in an address makes the SDK refuse
    // it whole; the reader never hands it the parameters that are not `d`.
    expect(await reader.preview("/7", "x=\\")).toMatchObject({ kind: "hand", handId: 7n });
    expect(await reader.preview("/7", "")).toMatchObject({ kind: "hand", handId: 7n });
    expect(await reader.preview("/8", "x=%20&y= \t")).toMatchObject({ kind: "hand", handId: 8n });
    // In `d` itself it is refused, as the SDK refuses it: an answer about that address only.
    expect(await reader.preview("/9", "d=AQ\\")).toEqual({ kind: "generic" });
  });

  it("with no canonical Core configured, assumes none: an address must name its Core", async () => {
    node.mode = "hand";
    const { canonical: _, ...none } = config;
    const reader = readerFor(none, undefined, { ttlMs: 0 });
    node.requests.length = 0;
    expect(await reader.preview("/7", "")).toEqual({ kind: "generic" });
    expect(node.requests).toEqual([]);
    expect(await reader.preview(`/${CORE.toLowerCase()}/7`, "")).toMatchObject({ kind: "hand", core: CORE, handId: 7n });
    // With it configured, the same Core is named by leaving its address out, and only so.
    const canonical = readerFor(config, undefined, { ttlMs: 0 });
    expect(await canonical.preview("/7", "")).toMatchObject({ kind: "hand", core: CORE });
    expect(await canonical.preview(`/${CORE.toLowerCase()}/7`, "")).toEqual({ kind: "generic" });
  });

  it("remembers at most `entries` addresses, the least recently used forgotten first", async () => {
    node.mode = "hand";
    const reader = readerFor(config, undefined, { ttlMs: 60_000, entries: 2 });
    const one = reader.preview("/1", "");
    const two = reader.preview("/2", "");
    expect(reader.preview("/1", "")).toBe(one);
    reader.preview("/3", ""); // forgets /2, the least recently used
    expect(reader.preview("/1", "")).toBe(one);
    expect(reader.preview("/2", "")).not.toBe(two);
    await Promise.all([one, two]);
  });
});

describe("a short link's card (/<card key>, /<open key>)", () => {
  const card = makeShortRecords("/7#BBBB", "card");
  const CARD = `/${toText(card.cardKey!)}`;
  const open = makeShortRecords("/7#CCCC", "open");
  const OPEN = `/${toText(open.openKey!)}`;
  /** A relay that holds `texts` (in that order) and gives the first that its reader accepts. */
  const relayOf = (texts: string[], asked: string[][] = []): NonNullable<Parameters<typeof readerFor>[2]>["fetchOpen"] => async (relays, _reader, _ms, accept) => {
    asked.push([...relays]);
    return texts.find(accept);
  };

  it("reads the card's record from the relays once, and cards the Hand it names under its own path", async () => {
    node.mode = "hand";
    const asked: string[][] = [];
    const reader = readerFor({ ...config, relays: ["wss://relay.test"] }, undefined, { ttlMs: 0, fetchOpen: relayOf([card.records[1]!.text], asked) });
    const preview = await reader.preview(CARD, "");
    expect(preview).toMatchObject({ kind: "hand", handId: 7n, path: CARD, state: "open" });
    expect(preview.kind === "hand" && preview.d).toBeUndefined();
    await reader.preview(CARD, "l=ru");
    expect(asked).toEqual([["wss://relay.test"]]);
  });

  it("cards an open short link's Hand from what stood before # in its record", async () => {
    node.mode = "hand";
    const reader = readerFor({ ...config, relays: ["wss://relay.test"] }, undefined, { ttlMs: 0, fetchOpen: relayOf([open.records[0]!.text]) });
    expect(await reader.preview(OPEN, "")).toMatchObject({ kind: "hand", handId: 7n, path: OPEN, state: "open" });
  });

  it("draws a short link's card on ink when the address it stands for asks for it: the short link itself takes no query", async () => {
    node.mode = "hand";
    for (const form of ["card", "open"] as const) {
      const made = makeShortRecords("/7?th=d#BBBB", form);
      const path = `/${toText((form === "card" ? made.cardKey : made.openKey)!)}`;
      const reader = readerFor({ ...config, relays: ["wss://relay.test"] }, undefined, { ttlMs: 0, fetchOpen: relayOf([made.records[form === "card" ? 1 : 0]!.text]) });
      const preview = await reader.preview(path, "");
      expect(preview).toMatchObject({ kind: "hand", handId: 7n, path, ink: true });
      expect(inkOf(preview, false)).toBe(true);
    }
    // Paper unless asked: by the stored address, or by the page's own.
    const paper = await readerFor({ ...config, relays: ["wss://relay.test"] }, undefined, { ttlMs: 0, fetchOpen: relayOf([card.records[1]!.text]) }).preview(CARD, "");
    expect(paper.kind === "hand" && paper.ink).toBeUndefined();
    expect(inkOf(paper, false)).toBe(false);
    expect(inkOf(paper, true)).toBe(true);
  });

  it("takes no record that does not hash to the path: another Hand under the same key is junk", async () => {
    node.mode = "hand";
    const salt = card.records[1]!.text.slice(0, 22);
    const reader = readerFor({ ...config, relays: ["wss://relay.test"] }, undefined, { ttlMs: 0, fetchOpen: relayOf([`${salt}/8`, open.records[0]!.text]) });
    expect(await reader.preview(CARD, "")).toEqual({ kind: "generic", transient: true });
  });

  it("is the generic card, kept by nobody, when no relay gives the record", async () => {
    const reader = readerFor({ ...config, relays: ["wss://relay.test"] }, undefined, { ttlMs: 0, fetchOpen: async () => undefined });
    expect(await reader.preview(CARD, "")).toEqual({ kind: "generic", transient: true });
    expect(await reader.preview(OPEN, "")).toEqual({ kind: "generic", transient: true });
  });

  it("never cards what a record names unless it is a Hand's address", async () => {
    for (const rest of ["/raise#x", "/7?x=1 y#z"]) {
      let made: ReturnType<typeof makeShortRecords>;
      try {
        made = makeShortRecords(rest, "card");
      } catch {
        continue;
      }
      const reader = readerFor({ ...config, relays: ["wss://relay.test"] }, undefined, { ttlMs: 0, fetchOpen: relayOf([made.records[1]!.text]) });
      expect(await reader.preview(`/${toText(made.cardKey!)}`, "")).toEqual({ kind: "generic", transient: true });
    }
  });

  it("reads nothing without relays", async () => {
    let asked = false;
    const reader = readerFor(config, undefined, { ttlMs: 0, fetchOpen: async () => ((asked = true), card.records[1]!.text) });
    expect(await reader.preview(CARD, "")).toEqual({ kind: "generic", transient: true });
    expect(asked).toBe(false);
  });
});

describe("a Hand the site does not show (VIEW_NOT_SHOWN)", () => {
  it("is the generic card by its number, with d and by its short links, an answer kept like any other, and the chain is never asked; the next number is carded as before", async () => {
    node.mode = "hand";
    node.requests.length = 0;
    const listing: ViewConfig = { ...config, relays: ["wss://relay.test"], notShown: [notShownKey(31337, CORE, 7n)] };
    const card = makeShortRecords("/7?d=AAAA#BBBB", "card");
    const open = makeShortRecords("/7?d=AAAA#CCCC", "open");
    const texts = [card.records[1]!.text, open.records[0]!.text];
    const asked: string[] = [];
    const fetchOpen = async (_relays: readonly string[], _reader: unknown, _ms: number, accept: (text: string) => boolean) => {
      const text = texts.find(accept);
      if (text) asked.push(text);
      return text;
    };
    const reader = readerFor(listing, undefined, { ttlMs: 0, fetchOpen });
    expect(await reader.preview("/7", "")).toEqual({ kind: "generic" });
    expect(await reader.preview("/7", "d=AAAA")).toEqual({ kind: "generic" });
    expect(await reader.preview(`/${toText(card.cardKey!)}`, "")).toEqual({ kind: "generic" });
    expect(await reader.preview(`/${toText(open.openKey!)}`, "")).toEqual({ kind: "generic" });
    expect(asked).toEqual(texts);
    expect(node.requests).toEqual([]);
    expect(await reader.preview("/8", "")).toMatchObject({ kind: "hand", handId: 8n, state: "open" });
    expect(node.requests).toHaveLength(1);
  });
});

describe("how far a Hand travelled", () => {
  const RAISER: Address = "0x0000000000000000000000000000000000000001";
  const options = { canonicalCore: CORE, siteChain: 31337 };
  const relayOf = (texts: string[]): NonNullable<Parameters<typeof readerFor>[2]>["fetchOpen"] => async (_relays, _reader, _ms, accept) => texts.find(accept);

  /**
   * A Hand raised in `mode` whose terms the node answers, and its link passed on `passes` times
   * offline, signed by each link's own key as the app passes it: the address the last one holds.
   */
  async function raised(handId: bigint, mode: DescribeMode, passes: number, rootOf: (rootKey: Address) => Address = (key) => key) {
    const seed = newSeed();
    const described = describeHand({ mode, title: "Who can fix a 1978 Vespa in Lisbon?", content: "Two-stroke, stalls at idle." });
    const rootKey = privateKeyToAddress(keyOfSeed(seed));
    const hand: Hand = { handId, raiser: RAISER, token: DOLLAR, rootKey, payoutGasK: 250, minClaimBps: 7_000, dataHash: described.dataHash };
    node.hands.set(handId, [RAISER, BLOCK_TIME + 86_400, BLOCK_TIME - 60, 0, DOLLAR, 250, 7_000, 40_000_000n, rootOf(rootKey), described.dataHash]);
    const publicPart = described.publicPart ? packAttachments(described.publicPart) : undefined;
    const first = await encodeLive({ domain: domain(31337, CORE), hand, signedShakes: [], seed, attachments: described.linkPart }, { ...options, publicPart });
    let address = toAddress({ site: config.site, link: first, shape: described.shape, publicPart: described.publicPart }, options);
    for (let n = 0; n < passes; n++) {
      const opened = await openAddress(address, async () => hand, options);
      const carry = carryFor(opened, described.shape);
      const carried = carry.publicPart && packAttachments(carry.publicPart);
      const { link } = await shake(opened, { payee: `0x${String(n + 1).padStart(40, "7")}`, nextClaimBps: 10_000 - 1_000 * (n + 1) }, { ...options, publicPart: carried }, carry.linkPart);
      address = toAddress({ site: config.site, link, shape: described.shape, publicPart: carry.publicPart }, options);
    }
    return { rest: address.slice(config.site.length), path: `/${handId}` };
  }

  async function shortCard(rest: string, form: "open" | "card" = "open") {
    const made = makeShortRecords(rest, form);
    const path = `/${toText((form === "open" ? made.openKey : made.cardKey)!)}`;
    const reader = readerFor({ ...config, relays: ["wss://relay.test"] }, undefined, { ttlMs: 0, fetchOpen: relayOf([made.records[form === "open" ? 0 : 1]!.text]) });
    return reader.preview(path, "");
  }

  it("a thanked Hand says how many Shakes Core paid, from thanks(id), which the reader reads for a closed Hand anyway", async () => {
    node.mode = "hand";
    node.hands.set(21n, [RAISER, BLOCK_TIME + 86_400, BLOCK_TIME - 7_200, BLOCK_TIME - 3_600, DOLLAR, 250, 7_000, 40_000_000n, "0x0000000000000000000000000000000000000002", zeroHash]);
    node.thanks.set(21n, [`0x${"11".repeat(32)}`, zeroHash, "0x0000000000000000000000000000000000000003", 8_000, 3]);
    node.requests.length = 0;
    const preview = await readerFor(config, undefined, { ttlMs: 0 }).preview("/21", "");
    expect(preview).toMatchObject({ kind: "hand", handId: 21n, state: "thanked", passes: 3 });
    expect(node.requests.flat().filter((method) => method === "eth_call")).toHaveLength(2);
    const facts = factsOf(preview, "en");
    expect(facts).toMatchObject({ kind: "hand", passes: 3 });
    expect(metaOf(facts, "en").description).toBe(`Reward $40. Passed on 3 times. Thanked on ${"19 Dec".replace(" ", "\u00a0")}.`);
    expect(metaOf(facts, "ru").description).toContain("Передано дальше 3 раза.");

    // Thanked with no pass, and refunded: no count.
    node.thanks.set(22n, [`0x${"11".repeat(32)}`, zeroHash, "0x0000000000000000000000000000000000000003", 10_000, 0]);
    node.hands.set(22n, node.hands.get(21n)!);
    node.hands.set(23n, node.hands.get(21n)!);
    const none = await readerFor(config, undefined, { ttlMs: 0 }).preview("/22", "");
    expect(none).toMatchObject({ kind: "hand", state: "thanked" });
    expect(none.kind === "hand" && none.passes).toBeUndefined();
    const refunded = await readerFor(config, undefined, { ttlMs: 0 }).preview("/23", "");
    expect(refunded).toMatchObject({ kind: "hand", state: "refunded" });
    expect(refunded.kind === "hand" && refunded.passes).toBeUndefined();
  });

  it("an open public Hand's open short link: the passes on its route, each signature checked offline to the Hand's root key", async () => {
    node.mode = "hand";
    const { rest } = await raised(31n, "public", 3);
    node.requests.length = 0;
    const preview = await shortCard(rest);
    expect(preview).toMatchObject({ kind: "hand", handId: 31n, state: "open", passes: 3 });
    // The Hand already read is the one the route is checked against: no other call.
    expect(node.requests).toHaveLength(1);
    expect(factsOf(preview, "ru")).toMatchObject({ passes: 3 });
    // The first link, passed on by nobody: nothing to say.
    const first = await raised(32n, "public", 0);
    const quiet = await shortCard(first.rest);
    expect(quiet).toMatchObject({ kind: "hand", handId: 32n, state: "open" });
    expect(quiet.kind === "hand" && quiet.passes).toBeUndefined();
  });

  it("no count from a forged route, a seed of another Hand, an unlisted Hand, or a card key's record", async () => {
    node.mode = "hand";
    const noCount = async (rest: string, form: "open" | "card" = "open") => {
      const preview = await shortCard(rest, form);
      expect(preview).toMatchObject({ kind: "hand", state: "open" });
      expect(preview.kind === "hand" && preview.passes).toBeUndefined();
    };
    const { rest } = await raised(41n, "public", 2);
    // One character of the link after # changed: a signature or a payee no longer the signed one.
    const hash = rest.indexOf("#");
    for (const at of [hash + 40, hash + 90, rest.length - 20]) {
      const forged = `${rest.slice(0, at)}${rest[at] === "A" ? "B" : "A"}${rest.slice(at + 1)}`;
      await noCount(forged);
    }
    // A route that starts at another Hand's root key: Core keeps another key for this Hand.
    const other = await raised(42n, "public", 2, () => "0x0000000000000000000000000000000000000002");
    await noCount(other.rest);
    // Unlisted is unchanged: its open record is read for the open part only. A hidden Hand has none (a bare address is never stored open).
    const unlisted = await raised(43n, "unlisted", 2);
    await noCount(unlisted.rest);
    // A card key's record holds what stood before # alone.
    await noCount(rest, "card");
  });
});
