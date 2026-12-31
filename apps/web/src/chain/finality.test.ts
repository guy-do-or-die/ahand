import "fake-indexeddb/auto";

import { describe, expect, test } from "bun:test";
import { CORE_ABI } from "@ahand/sdk";
import { encodeAbiParameters, encodeEventTopics, keccak256, stringToBytes, TransactionNotFoundError, TransactionReceiptNotFoundError, type Address, type Hex, type PublicClient } from "viem";
import { foundry } from "viem/chains";

import { configureDb, get, put, type HandRecord } from "../store/db";
import { resumeRaise, unfinished, type RaiseContext } from "../screens/raise/flow";
import { PROBE_REREAD, raisedProbe } from "../wallet/effects";
import { resume, walletOver } from "../wallet/send";
import { testChain, type TxIn } from "../wallet/testchain";
import { opFateOf } from "../wallet/userop";
import { BLIND_SECONDS, DROP_BLOCKS, DROP_SECONDS, DroppedError, fateOf, follow, lagBlocks, LetGoError, type Progress } from "./finality";

/**
 * Ported from an early review's scratch test: a raise whose hash
 * never gets a receipt. At 74b7af7 and de1d968 `follow()` looked for that one receipt for ever,
 * never asked the account's nonce or the pool, and /raise stayed on "still on its way" with no
 * form, on every visit. Now the account's nonce and the raise's own `Raised` log decide.
 */

const CORE: Address = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251";
const RAISER: Address = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const HASH: Hex = "0x161f7a8163430dd3a20d52ea21294bdfa65dceb29b8fabc8b152275646886059";
const ROOT_KEY: Address = "0x00000000000000000000000000000000000000ab";
const DATA_HASH = keccak256(stringToBytes("dropped"));

let run = 0;
function freshDb() {
  configureDb({ name: `finality-${process.pid}-${++run}` });
}

function record(extra: Partial<HandRecord> = {}): HandRecord {
  return {
    intent: `i-${run}`,
    raiser: RAISER.toLowerCase(),
    chainId: 31337,
    core: CORE.toLowerCase(),
    book: `0x${"11".repeat(8)}`,
    n: 0,
    mode: "unlisted",
    title: "dropped",
    status: "sent",
    txHash: HASH,
    from: RAISER,
    nonce: 1,
    fromBlock: 900,
    rootKey: ROOT_KEY,
    dataHash: DATA_HASH,
    ...extra,
  };
}

describe("a raise whose hash never lands", () => {
  test("the nonce has moved on and no Raised is found: dropped, and /raise is free again", async () => {
    freshDb();
    const stored = record();
    await put("hands", stored);

    const calls: Record<string, number> = {};
    const client = new Proxy(
      {},
      {
        get: (_t, m: string) => async (args: { hash?: Hex }) => {
          calls[m] = (calls[m] ?? 0) + 1;
          if (m === "getTransactionReceipt") throw new TransactionReceiptNotFoundError({ hash: args.hash! });
          if (m === "getTransaction") throw new TransactionNotFoundError({ hash: args.hash! });
          if (m === "getTransactionCount") return 99; // the account's nonce is long past the raise's
          if (m === "getBlockNumber") return 1000n + BigInt(ticks);
          if (m === "getBlock") return { number: 1000n + BigInt(ticks), timestamp: 1_800_000_000n + 20n * BigInt(ticks), hash: HASH };
          if (m === "getLogs") return [];
          throw new Error("unexpected " + m);
        },
      },
    );
    const stop = new AbortController();
    let ticks = 0;
    const env = {
      client,
      chainId: 31337,
      signal: stop.signal,
      tick: async () => {
        if (++ticks >= 500) stop.abort(new Error("gave up after 500 ticks"));
      },
    };
    const ctx = { client, chainId: 31337, core: CORE, token: CORE, maxExpiryPeriod: 0, site: "http://x", options: {} } as unknown as RaiseContext;

    // 1. /raise opens: the sent record is unfinished.
    expect((await unfinished(ctx))?.intent).toBe(stored.intent);
    // 2. Following it ends by itself: the nonce is asked, the Raised log looked for.
    const out = await resumeRaise(stored, ctx, (intent, options) => resume(env as never, intent, options));
    expect(ticks).toBeLessThan(500);
    expect(calls.getTransactionCount ?? 0).toBeGreaterThan(0);
    expect(calls.getLogs ?? 0).toBeGreaterThan(0);
    expect(out).toEqual({ ok: false, problem: { id: "raise.error.dropped" } });
    // 3. The device knows: the record is dropped, and the next /raise opens on the form.
    expect((await get("hands", stored.intent))?.status).toBe("dropped");
    expect(await unfinished(ctx)).toBeUndefined();
  });

  test("its nonce still free, long after the wait: never dropped, the record and its locked copy stay, and /raise keeps looking", async () => {
    freshDb();
    const stored = record();
    await put("hands", stored);
    let ticks = 0;
    const unseen: boolean[] = [];
    const client = new Proxy(
      {},
      {
        get: (_t, m: string) => async (args: { hash?: Hex }) => {
          if (m === "getTransactionReceipt") throw new TransactionReceiptNotFoundError({ hash: args.hash! });
          if (m === "getTransaction") throw new TransactionNotFoundError({ hash: args.hash! });
          if (m === "getTransactionCount") return 1; // nothing at the raise's nonce, in a block or in the pool
          if (m === "getBlockNumber") return 1000n + BigInt(ticks);
          if (m === "getBlock") return { number: 1000n + BigInt(ticks), timestamp: 1_800_000_000n + 20n * BigInt(ticks), hash: HASH };
          if (m === "getLogs") return [];
          throw new Error("unexpected " + m);
        },
      },
    );
    const stop = new AbortController();
    const env = {
      client,
      chainId: 31337,
      signal: stop.signal,
      tick: async () => {
        if (++ticks >= 60) stop.abort(new Error("the screen was left"));
      },
    };
    const ctx = { client, chainId: 31337, core: CORE, token: CORE, maxExpiryPeriod: 0, site: "http://x", options: {} } as unknown as RaiseContext;
    const out = await resumeRaise(stored, ctx, (intent, options) => resume(env as never, intent, { ...options, onProgress: (p) => void unseen.push(p.unseen === true) }));
    expect(ticks).toBe(60);
    expect(unseen.filter(Boolean)).toHaveLength(1);
    expect(out).toMatchObject({ ok: false, problem: { id: "raise.error.lostSight", pending: true } });
    expect((await get("hands", stored.intent))?.status).toBe("sent");
    expect((await unfinished(ctx))?.intent).toBe(stored.intent);
  });

  test("replaced by a speed-up: the page knows only the first hash; the Raised of the replacement lands it", async () => {
    freshDb();
    const chain = testChain({ automine: false });
    const raised = (tx: TxIn) => ({
      logs: [
        {
          address: CORE,
          topics: encodeEventTopics({ abi: CORE_ABI, eventName: "Raised", args: { handId: 7n, raiser: tx.from, token: CORE } }) as Hex[],
          data: encodeAbiParameters(
            [{ type: "uint256" }, { type: "uint40" }, { type: "address" }, { type: "uint16" }, { type: "uint16" }, { type: "bytes32" }],
            [50_000_000n, 1_900_000_000, ROOT_KEY, 250, 7000, DATA_HASH],
          ),
        },
      ],
    });
    chain.effect = raised;
    // Nonce 0 is some earlier transaction; the raise goes at nonce 1.
    chain.broadcast({ from: RAISER, to: CORE, data: "0x" });
    chain.effect = () => ({});
    chain.mine();
    chain.effect = raised;
    const fromBlock = chain.tip();
    const first = chain.broadcast({ from: RAISER, to: CORE, data: "0x01" });
    const second = chain.replace(first);
    chain.mine();

    const probe = raisedProbe(CORE, { rootKey: ROOT_KEY, dataHash: DATA_HASH });
    let ticks = 0;
    const stop = new AbortController();
    const result = await follow(chain.client, first, {
      tick: async () => {
        chain.mine();
        if (++ticks > 30) stop.abort(new Error("followed for ever"));
      },
      signal: stop.signal,
      until: "in-block",
      sent: { from: RAISER, nonce: 1, fromBlock },
      probe,
    });
    expect(result.receipt.transactionHash).toBe(second);
    expect(ticks).toBeLessThan(30);
  });

  test("follow() on a hash nobody sees: never DroppedError while its nonce is free; unseen once the wait has run; DroppedError once another transaction takes the nonce", async () => {
    const chain = testChain({ automine: false, blockSeconds: 15 });
    const fromBlock = chain.tip();
    const hash = chain.broadcast({ from: RAISER, to: CORE, data: "0x02" });
    chain.drop(hash);
    let ticks = 0;
    const seen: Progress[] = [];
    let other = false;
    const thrown = await follow(chain.client, hash, {
      tick: async () => {
        chain.mine();
        ticks++;
        // Long after the wait: the account sends something else at the same nonce.
        if (ticks === 60) {
          chain.broadcast({ from: RAISER, to: CORE, data: "0x03" });
          other = true;
        }
      },
      onProgress: (p) => void seen.push(p),
      sent: { from: RAISER, nonce: 0, fromBlock },
      probe: raisedProbe(CORE, { rootKey: ROOT_KEY, dataHash: DATA_HASH }),
    }).catch((error: unknown) => error);
    expect(other).toBe(true);
    expect(thrown).toBeInstanceOf(DroppedError);
    // Said once, and only after both the blocks and the chain's time: 10 blocks and 150 s.
    const unseen = seen.findIndex((p) => p.unseen);
    expect(seen.filter((p) => p.unseen)).toHaveLength(1);
    expect(unseen).toBeGreaterThan(0);
    expect(ticks).toBeGreaterThanOrEqual(Math.max(DROP_BLOCKS, DROP_SECONDS / 15));

    // Without the account's nonce (an older record), only the signal ends it.
    const stop = new AbortController();
    const stopped = await follow(chain.client, hash, {
      tick: async () => {
        chain.mine();
        if (++ticks > 80) stop.abort(new Error("stopped by the screen"));
      },
      signal: stop.signal,
    }).catch((error: unknown) => error);
    expect((stopped as Error).message).toBe("stopped by the screen");
  });

  test("the person stops waiting for a hash: one more look ends it, and a replacement that look finds is followed on", async () => {
    const wait = async (lands: boolean) => {
      const chain = testChain({ automine: false, blockSeconds: 15 });
      const fromBlock = chain.tip();
      const hash = chain.broadcast({ from: RAISER, to: CORE, data: "0x02" });
      chain.drop(hash);
      let gone = false;
      let landed: Hex | undefined;
      let ticks = 0;
      const result = await follow(chain.client, hash, {
        tick: async () => {
          chain.mine();
          if (gone && !landed) throw new Error("waited on after the last look");
          if (++ticks !== 30) return;
          // The wallet's replacement lands in the very moment the person stops waiting.
          if (lands) (landed = chain.broadcast({ from: RAISER, to: CORE, data: "0x05" })), chain.mine();
          gone = true;
        },
        letGo: () => gone,
        until: "in-block",
        sent: { from: RAISER, nonce: 0, fromBlock },
        probe: async () => landed,
      }).catch((error: unknown) => error);
      return { result, landed };
    };
    expect((await wait(false)).result).toBeInstanceOf(LetGoError);
    const found = await wait(true);
    expect((found.result as { receipt: { transactionHash: Hex } }).receipt.transactionHash).toBe(found.landed!);
  });

  test("a slow wallet: the hash comes back long after the nonce was read, the page's node does not see it for a while, and it lands: never dropped", async () => {
    // Base's pace: a block every two seconds.
    const chain = testChain({ automine: false, blockSeconds: 2 });
    // The nonce and the block are read before the wallet is asked...
    const fromBlock = chain.tip();
    // ...and the person spends forty blocks in the wallet's window. The wallet sends through its own node.
    for (let i = 0; i < 40; i++) chain.mine();
    const hash = chain.broadcast({ from: RAISER, to: CORE, data: "0x04" });
    const held = { hash, tx: { from: RAISER, to: CORE, data: "0x04" as Hex } };
    chain.drop(hash);
    let ticks = 0;
    let landedHash: Hex | undefined;
    const seen: Progress[] = [];
    const stop = new AbortController();
    const result = await follow(chain.client, hash, {
      tick: async () => {
        chain.mine();
        ticks++;
        // Thirty blocks and a minute later the page's node sees it at last, and it lands.
        if (ticks === 30) landedHash = chain.broadcast(held.tx);
        if (ticks > 200) stop.abort(new Error("followed for ever"));
      },
      signal: stop.signal,
      until: "in-block",
      onProgress: (p) => void seen.push(p),
      sent: { from: RAISER, nonce: 0, fromBlock },
      probe: async () => (landedHash && (await chain.client.getTransactionReceipt({ hash: landedHash }).catch(() => undefined)) ? landedHash : undefined),
    }).catch((error: unknown) => error);
    expect(result).not.toBeInstanceOf(Error);
    expect((result as { receipt: { transactionHash: Hex } }).receipt.transactionHash).toBe(landedHash!);
    // A minute is less than the wait in the chain's time: not even "unseen" was said.
    expect(seen.some((p) => p.unseen)).toBe(false);
  });
});

describe("one endpoint, several nodes at different blocks", () => {
  const LANDED = 2_000;
  type Read = "receipt" | "nonce" | "nonceAt" | "block" | "number" | "transaction" | "logs";
  /** The raise took nonce 5 in block 2000 (`mined`), or another transaction did; each read is answered by a node at `at(read)`. */
  function nodes(at: (read: Read) => number, mined = true): PublicClient {
    const receipt = { status: "success", transactionHash: HASH, blockNumber: BigInt(LANDED), blockHash: HASH, logs: [] };
    const client = {
      chain: { blockTime: 200 },
      getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
        if (mined && at("receipt") >= LANDED) return receipt;
        throw new TransactionReceiptNotFoundError({ hash });
      },
      getTransactionCount: async ({ blockNumber }: { blockNumber?: bigint }) => {
        const node = at(blockNumber === undefined ? "nonce" : "nonceAt");
        if (blockNumber !== undefined && blockNumber > BigInt(node)) throw new Error("header not found");
        return Number(blockNumber ?? node) >= LANDED ? 6 : 5;
      },
      // Base's pace: five blocks a second.
      getBlock: async () => ({ number: BigInt(at("block")), timestamp: 1_800_000_000n + BigInt(at("block")) / 5n }),
      getBlockNumber: async () => BigInt(at("number")),
      getTransaction: async ({ hash }: { hash: Hex }) => {
        if (mined && at("transaction") >= LANDED) return { hash };
        throw new TransactionNotFoundError({ hash });
      },
      getLogs: async ({ fromBlock, toBlock }: { fromBlock: bigint; toBlock: bigint }) =>
        mined && at("logs") >= LANDED && fromBlock <= BigInt(LANDED) && toBlock >= BigInt(LANDED) ? [{ transactionHash: HASH, blockNumber: BigInt(LANDED), logIndex: 0, args: { raiser: RAISER, rootKey: ROOT_KEY, dataHash: DATA_HASH } }] : [],
    };
    return client as unknown as PublicClient;
  }
  const sent = { from: RAISER, nonce: 5, fromBlock: 1_000 };
  const since = { block: 1_000, at: 1_800_000_200 };
  const probe = () => raisedProbe(CORE, { rootKey: ROOT_KEY, dataHash: DATA_HASH });
  /** Twenty seconds of Base. */
  const DEEP = 100;

  test("the nonce read from a node that has the raise's block, all else from one a block behind: never dropped", async () => {
    const client = nodes((read) => (read === "nonce" ? LANDED : LANDED - 1));
    expect(await fateOf(client, { ...sent, hash: HASH }, probe(), since)).toEqual({ state: "waiting" });
  });

  test("the hash is not known and only the block the raise is looked for up to is behind: never dropped, and landed on the next look", async () => {
    const looking = probe();
    const behindBy = (blocks: number) => nodes((read) => (read === "number" ? LANDED - 1 : LANDED - 1 + blocks));
    expect(await fateOf(behindBy(1), sent, looking, since)).toEqual({ state: "waiting" });
    // Far behind, the look itself fails, and whoever follows the send looks again.
    expect(await fateOf(behindBy(DEEP + 1), sent, looking, since).catch((error: Error) => error.message)).toBe("the node is at block 1999, behind 2000");
    expect((await fateOf(nodes(() => LANDED + 1), sent, looking, since)).state).toBe("landed");
  });

  test("a send from days ago is looked for through every block since before anything lets go of it, its nonce free or used", async () => {
    const old = { ...sent, fromBlock: 0 };
    const free = { ...nodes(() => LANDED), getTransactionCount: async () => 5 } as unknown as PublicClient;
    expect((await fateOf(free, old, probe(), since)).state).toBe("landed");
    expect((await fateOf(nodes(() => LANDED), old, probe(), since)).state).toBe("landed");
    expect(await fateOf({ ...free, getLogs: async () => [] } as unknown as PublicClient, old, probe(), since)).toEqual({ state: "unseen" });
  });

  test("found on the chain and its receipt not here yet: waiting, and told as found, so nobody lets go of it", async () => {
    const client = nodes((read) => (read === "receipt" ? LANDED - 1 : LANDED + 1));
    expect(await fateOf(client, sent, probe(), since)).toEqual({ state: "waiting" });
  });

  test("a node that refuses the logs or the past state for good holds nobody for good, and lets nobody go at the first refusal", async () => {
    const long = LANDED + BLIND_SECONDS * 5;
    const refuse = async () => {
      throw new Error("missing trie node");
    };
    const noLogs = (tip: number) => ({ ...nodes(() => tip, false), getLogs: refuse }) as unknown as PublicClient;
    expect(await fateOf(noLogs(LANDED), sent, probe(), since).catch((error: Error) => error.message)).toBe("missing trie node");
    expect(await fateOf(noLogs(long), sent, probe(), since)).toEqual({ state: "unseen" });
    const noPast = (tip: number) => {
      const client = nodes(() => tip, false);
      return { ...client, getTransactionCount: async (at: { blockNumber?: bigint }) => (at.blockNumber === undefined ? 6 : refuse()) } as unknown as PublicClient;
    };
    expect(await fateOf(noPast(LANDED + 2 * DEEP), sent, probe(), since)).toEqual({ state: "waiting" });
    expect(await fateOf(noPast(long), sent, probe(), since)).toEqual({ state: "unseen" });
  });

  test("another transaction took the nonce: dropped once it stands that many blocks deep, and not before", async () => {
    expect(await fateOf(nodes(() => LANDED + DEEP - 1, false), { ...sent, hash: HASH }, probe(), since)).toEqual({ state: "waiting" });
    expect(await fateOf(nodes(() => LANDED + DEEP, false), { ...sent, hash: HASH }, probe(), since)).toEqual({ state: "dropped" });
  });

  test("how deep is twenty seconds of the chain's own blocks, ten blocks at the least, and a probe reads as many again", () => {
    const deepAt = (blockTime?: number) => lagBlocks({ chain: { blockTime } } as unknown as PublicClient);
    expect([deepAt(200), deepAt(1_000), deepAt(12_000), deepAt()]).toEqual([DEEP, 20, DROP_BLOCKS, DROP_BLOCKS]);
    expect(PROBE_REREAD).toBeGreaterThanOrEqual(BigInt(DEEP));
  });

  test("the logs and receipts come from a node many blocks behind: never dropped, and what it answered with nothing is read again", async () => {
    const looking = probe();
    // The raise is ninety blocks deep, and the node that is asked for it stands a block short of it.
    const behind = nodes((read) => (read === "logs" || read === "receipt" ? LANDED - 1 : LANDED + 90));
    expect(await fateOf(behind, sent, looking, since)).toEqual({ state: "waiting" });
    expect((await fateOf(nodes(() => LANDED + DEEP), sent, looking, since)).state).toBe("landed");
  });

  test("an operation whose gas is paid in USDC, looked for on a node behind: never dropped before another stands that deep at its nonce", async () => {
    const fate = async (at: (read: Read) => number, mined = true) => {
      const client = nodes(at, mined);
      const logs = async (from: number, to: number) => ((await client.getLogs({ fromBlock: BigInt(from), toBlock: BigInt(to) } as never)) as unknown[]).length > 0;
      const ports = {
        receipt: async () => undefined,
        known: async () => true,
        opNonce: async (block?: bigint) => (block! >= BigInt(LANDED) ? 4n : 3n),
        ran: async (_hash: Hex, from: number, to: number) => ((await logs(from, to)) ? { success: true, txHash: HASH } : undefined),
      };
      return (await opFateOf(client, ports, { opHash: HASH, opNonce: 3, fromBlock: 1_000, from: RAISER }, probe(), since)).state;
    };
    const behind = (blocks: number) => (read: Read) => (read === "logs" || read === "receipt" ? LANDED - 1 : LANDED - 1 + blocks);
    expect(await fate(behind(1))).toBe("waiting");
    expect(await fate(behind(DEEP))).toBe("waiting");
    expect(await fate(() => LANDED + DEEP)).toBe("landed");
    expect(await fate(() => LANDED + DEEP, false)).toBe("dropped");
  });
});

describe("a raise that went as a batch its wallet no longer knows", () => {
  test("is found by its own Raised, from the account, the nonce and the block its record kept", async () => {
    freshDb();
    const { txHash: _none, ...rest } = record({ batchId: "0x01", nonce: 0 });
    const chain = testChain();
    const stored = { ...rest, fromBlock: chain.tip() };
    await put("hands", stored);
    chain.effect = (tx) => ({
      logs: [
        {
          address: CORE,
          topics: encodeEventTopics({ abi: CORE_ABI, eventName: "Raised", args: { handId: 7n, raiser: tx.from, token: CORE } }) as Hex[],
          data: encodeAbiParameters(
            [{ type: "uint256" }, { type: "uint40" }, { type: "address" }, { type: "uint16" }, { type: "uint16" }, { type: "bytes32" }],
            [50_000_000n, 1_900_000_000, ROOT_KEY, 250, 7000, DATA_HASH],
          ),
        },
      ],
    });
    chain.broadcast({ from: RAISER, to: CORE, data: "0x01" });
    const forgetful = async ({ method, params }: { method: string; params?: unknown }) => {
      if (method === "wallet_getCallsStatus") throw Object.assign(new Error("Unknown bundle id."), { code: 5730 });
      return chain.request({ method, params });
    };
    const wallet = walletOver({ request: forgetful } as never, RAISER, foundry, 10);
    const stop = new AbortController();
    let ticks = 0;
    const env = { client: chain.client, chainId: 31337, signal: stop.signal, tick: async () => (++ticks > 50 ? stop.abort(new Error("still looking")) : chain.mine()) };
    const ctx = { client: chain.client, chainId: 31337, core: CORE, token: CORE, maxExpiryPeriod: 0, site: "http://x", options: {} } as unknown as RaiseContext;
    const out = await resumeRaise(stored, ctx, (intent, options) => resume(env, intent, { ...options, wallet }), RAISER);
    expect(out).toMatchObject({ ok: true, up: { record: { status: "up", handId: "7" } } });
  });

  test("with no wallet in to ask, and its nonce gone to something else: the wallet is asked for, and the raise is not called dropped", async () => {
    freshDb();
    const { txHash: _none, ...rest } = record({ batchId: "0x01", nonce: 0 });
    const chain = testChain({ blockSeconds: 15 });
    const stored = { ...rest, fromBlock: chain.tip() };
    await put("hands", stored);
    chain.broadcast({ from: RAISER, to: CORE, data: "0x" });
    const env = { client: chain.client, chainId: 31337, tick: async () => chain.mine() };
    const ctx = { client: chain.client, chainId: 31337, core: CORE, token: CORE, maxExpiryPeriod: 0, site: "http://x", options: {} } as unknown as RaiseContext;
    const out = await resumeRaise(stored, ctx, (intent, options) => resume(env, intent, options), RAISER);
    expect(out).toMatchObject({ ok: false, problem: { id: "raise.error.connectToLook", pending: true } });
    expect(await get("hands", stored.intent)).toMatchObject({ status: "sent" });
  });
});

describe("a late look still tells every state in order", () => {
  test("a block already final at the first look after landing reports safe, then final", async () => {
    const blockHash = `0x${"11".repeat(32)}` as Hex;
    const receipt = { transactionHash: HASH, blockNumber: 5n, blockHash, status: "success", logs: [] };
    // The chain's safe and finalized tags are already past the block: one look jumps from In a block to Final.
    const client = {
      getTransactionReceipt: async () => receipt,
      getBlock: async (args: { blockNumber?: bigint; blockTag?: string }) =>
        args.blockNumber !== undefined ? { hash: blockHash, number: args.blockNumber } : { number: 10n },
    } as unknown as Parameters<typeof follow>[0];
    const reached: string[] = [];
    const result = await follow(client, HASH, {
      tick: async () => {},
      onProgress: (p) => {
        if (reached.at(-1) !== p.reached) reached.push(p.reached);
      },
    });
    expect(result.reached).toBe("final");
    expect(reached).toEqual(["sent", "in-block", "safe", "final"]);
  });
});

/** Safe and final are minutes behind on Base: once in a block, the wait says so, and a screen may ask at its idle pace. */
describe("the pace after an action is in a block", () => {
  test("the tick is told the action has landed, from the first look after its receipt until final", async () => {
    const told: (boolean | undefined)[] = [];
    let looks = 0;
    const client = {
      getTransactionReceipt: async () => {
        if (++looks < 3) throw new TransactionReceiptNotFoundError({ hash: HASH });
        return { transactionHash: HASH, blockNumber: 7n, blockHash: HASH, status: "success" };
      },
      getBlock: async ({ blockTag }: { blockTag?: string }) => ({ number: blockTag === undefined || told.length > 4 ? 7n : 1n, hash: HASH }),
    };
    const { reached } = await follow(client as never, HASH, {
      tick: async (landed) => {
        told.push(landed);
      },
    });
    expect(reached).toBe("final");
    expect(told).toEqual([undefined, undefined, true, true, true]);
  });
});
