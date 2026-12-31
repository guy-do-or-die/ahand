import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Hex, PublicClient } from "viem";

import { startChain, type Chain } from "../../../../packages/sdk/tests/helpers/anvil";
import { chainConfigOf } from "../config/chains";
import { WATCH_TIMING, publicClientOf, watchClientOf } from "./clients";
import { BlockWatcher, latestTip, staleAfterPolls, type Tip } from "./watcher";
const HAND_PORT_BASE = process.env.HAND_TEST_PORT_BASE ? Number(process.env.HAND_TEST_PORT_BASE) : undefined;

/**
 * The one clock: a block watcher with a scripted reader (no tip before the first block, stale
 * after polls with no news, offline on a failed poll), then the real thing on anvil started 40
 * days ahead of this machine, following a jump made with evm_increaseTime within two blocks (the
 * comparison with the machine's clock is the wallet smoke's: chain/ never reads it).
 * Port 16110 is this file's (app-wallet's range 16100–16149); HAND_TEST_PORT_BASE=B moves it to B.
 */

const tip = (number: number, timestamp = 1000 + number): Tip => ({ number: BigInt(number), timestamp, hash: `0x${number.toString(16).padStart(64, "0")}` as Hex });
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("BlockWatcher with a scripted chain", () => {
  test("nothing before the first block; then the tip; stale after quiet polls; offline on failure", async () => {
    const answers: (Tip | Error)[] = [new Error("down"), tip(1), tip(1), tip(1), tip(2), new Error("down"), tip(3)];
    let at = 0;
    const watcher = new BlockWatcher(
      async () => {
        const next = answers[Math.min(at++, answers.length - 1)]!;
        if (next instanceof Error) throw next;
        return next;
      },
      { intervalMs: 1_000_000, staleAfter: 2 },
    );
    const seen: string[] = [];
    const stop = watcher.subscribe(() => {
      const s = watcher.status();
      seen.push(`${s.tip?.number ?? "-"}${s.stale ? " stale" : ""}${s.offline ? " offline" : ""}`);
    });
    await settle();
    expect(watcher.status().tip).toBeUndefined();
    expect(watcher.status().offline).toBe(true);
    for (let i = 0; i < 6; i++) await watcher.refresh();
    stop();
    expect(seen).toEqual(["- offline", "1", "1 stale", "2", "2 offline", "3"]);
  });

  test("the status object stays the same while nothing changes", async () => {
    const watcher = new BlockWatcher(async () => tip(7), { intervalMs: 1_000_000, staleAfter: 100 });
    const stop = watcher.subscribe(() => undefined);
    await settle();
    const first = watcher.status();
    await watcher.refresh();
    expect(watcher.status()).toBe(first);
    stop();
  });

  test("nextTip resolves at a later block", async () => {
    let n = 1;
    const watcher = new BlockWatcher(async () => tip(n), { intervalMs: 1_000_000 });
    const stop = watcher.subscribe(() => undefined);
    await settle();
    const later = watcher.nextTip();
    n = 2;
    await watcher.refresh();
    expect((await later).number).toBe(2n);
    stop();
  });

  test("a read that never answers marks the chain offline after readTimeoutMs, and the next poll still runs (hang mode)", async () => {
    let hang = true;
    const watcher = new BlockWatcher(
      async () => {
        if (hang) return new Promise<Tip>(() => undefined); // an RPC that accepts the request and never answers
        return tip(5);
      },
      { intervalMs: 1_000_000, staleAfter: 100, readTimeoutMs: 20 },
    );
    const stop = watcher.subscribe(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(watcher.status().offline).toBe(true);
    hang = false;
    await watcher.refresh();
    expect(watcher.status()).toMatchObject({ offline: false, stale: false });
    expect(watcher.status().tip?.number).toBe(5n);
    stop();
  });

  test("polls that fail count toward stale too: no new block for staleAfter polls is stale, reachable or not", async () => {
    let down = false;
    const watcher = new BlockWatcher(
      async () => {
        if (down) throw new Error("down");
        return tip(4);
      },
      { intervalMs: 1_000_000, staleAfter: 3 },
    );
    const stop = watcher.subscribe(() => undefined);
    await settle();
    expect(watcher.status()).toMatchObject({ offline: false, stale: false });
    down = true;
    await watcher.refresh();
    expect(watcher.status()).toMatchObject({ offline: true, stale: false });
    await watcher.refresh();
    await watcher.refresh();
    expect(watcher.status()).toMatchObject({ offline: true, stale: true });
    expect(watcher.status().tip?.number).toBe(4n); // the last block read is kept, for "read at block n"
    stop();
  });

  test("the watcher's client gives a read 4 s and one retry; a server that never answers is given up on after two tries", async () => {
    expect(WATCH_TIMING).toEqual({ timeout: 4_000, retryCount: 1 });
    let asked = 0;
    const server = Bun.serve({
      port: 0,
      fetch: () => {
        asked += 1;
        return new Promise<Response>(() => undefined); // accepts the request, never answers
      },
    });
    try {
      const config = chainConfigOf({ id: 31337, rpcUrls: [`http://127.0.0.1:${server.port}`], local: true });
      expect(watchClientOf(config).transport).toMatchObject({ timeout: 4_000, retryCount: 1 });
      const quick = publicClientOf(config, { timeout: 150, retryCount: 1 });
      await expect(quick.getBlockNumber({ cacheTime: 0 })).rejects.toThrow();
      expect(asked).toBe(2);
    } finally {
      server.stop(true);
    }
  });

  /** A page a test hides and shows, a watcher over it that polls every 10 ms, and how often it asked. */
  function hideable(shown = "visible") {
    const heard = new Set<() => void>();
    const page = { visibilityState: shown, addEventListener: (_: string, run: () => void) => void heard.add(run), removeEventListener: (_: string, run: () => void) => void heard.delete(run) };
    const seen = { asked: 0, down: false };
    const watcher = new BlockWatcher(
      async () => {
        seen.asked += 1;
        if (seen.down) throw new Error("down");
        return tip(seen.asked);
      },
      { intervalMs: 10, page },
    );
    const turn = (to: "hidden" | "visible") => {
      page.visibilityState = to;
      for (const run of [...heard]) run();
    };
    return { watcher, seen, turn, heard };
  }
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  test("a hidden page asks nothing, and a shown one asks at once", async () => {
    const { watcher, seen, turn, heard } = hideable();
    const stop = watcher.subscribe(() => undefined);
    await wait(60);
    expect(seen.asked).toBeGreaterThan(2);
    turn("hidden");
    await settle();
    const then = seen.asked;
    await wait(60);
    expect(seen.asked).toBe(then);
    turn("visible");
    expect(seen.asked).toBe(then + 1);
    await wait(60);
    expect(seen.asked).toBeGreaterThan(then + 2);
    stop();
    expect(heard.size).toBe(0);
  });

  test("a hidden page goes on asking while someone waits for a block, and stops when it has come", async () => {
    const { watcher, seen, turn } = hideable();
    const stop = watcher.subscribe(() => undefined);
    await settle();
    turn("hidden");
    await wait(30);
    const then = seen.asked;
    // Five blocks on: several polls, each made in the hidden page.
    expect((await watcher.nextTip(BigInt(then + 5))).number).toBe(BigInt(then + 5));
    await wait(40);
    expect(seen.asked).toBe(then + 5);
    stop();
  });

  test("a hidden page asks nothing for one in no hurry, who gets the block of its next look", async () => {
    const { watcher, seen, turn } = hideable();
    const stop = watcher.subscribe(() => undefined);
    await settle();
    // Both kinds of start: a wait begun while the page is shown, and one begun in the hidden page.
    const early = watcher.nextTip(1_000n, true);
    turn("hidden");
    await wait(30);
    const then = seen.asked;
    const idle = watcher.nextTip(undefined, true);
    await wait(40);
    expect(seen.asked).toBe(then);
    seen.asked = 1_000;
    turn("visible");
    expect((await idle).number).toBe(1_001n);
    expect((await early).number).toBe(1_001n);
    stop();
  });

  test("a page opened in a hidden tab asks until it has a first block, and then no more", async () => {
    const { watcher, seen } = hideable("hidden");
    seen.down = true;
    const stop = watcher.subscribe(() => undefined);
    await wait(40);
    expect(seen.asked).toBeGreaterThan(1);
    seen.down = false;
    await wait(40);
    expect(watcher.status()).toMatchObject({ offline: false, tip: { number: BigInt(seen.asked) } });
    const then = seen.asked;
    await wait(40);
    expect(seen.asked).toBe(then);
    stop();
  });

  test("stale counts polls, at least five and ten seconds' worth", () => {
    expect(staleAfterPolls(1000)).toBe(10);
    expect(staleAfterPolls(200)).toBe(50);
    expect(staleAfterPolls(5000)).toBe(5);
  });
});

describe("BlockWatcher on anvil (block time 1 s, 40 days ahead)", () => {
  let chain: Chain;
  let client: PublicClient;
  beforeAll(async () => {
    chain = await startChain({ port: HAND_PORT_BASE === undefined ? 16110 : HAND_PORT_BASE, blockTime: 1, slotsInAnEpoch: 1 });
    client = chain.client;
  }, 60_000);
  afterAll(async () => {
    await chain?.stop();
  });

  test("follows a jump made with evm_increaseTime within two blocks", async () => {
    const watcher = new BlockWatcher(latestTip(client), { intervalMs: 250 });
    const stop = watcher.subscribe(() => undefined);
    const before = await watcher.nextTip(0n);
    const jump = 10 * 86_400;
    await client.request({ method: "evm_increaseTime" as never, params: [jump] as never });
    const twoLater = await watcher.nextTip(before.number + 2n);
    stop();
    expect(twoLater.timestamp - before.timestamp).toBeGreaterThanOrEqual(jump);
    expect(twoLater.timestamp - before.timestamp).toBeLessThan(jump + 10);
  }, 20_000);

  test("marks the tip stale when blocks stop, and fresh when they come back", async () => {
    const watcher = new BlockWatcher(latestTip(client), { intervalMs: 100, staleAfter: 5 });
    const stop = watcher.subscribe(() => undefined);
    await watcher.nextTip(0n);
    await client.request({ method: "evm_setIntervalMining" as never, params: [0] as never });
    const stale = new Promise<void>((resolve) => {
      const off = watcher.subscribe(() => {
        if (watcher.status().stale) {
          off();
          resolve();
        }
      });
    });
    await stale;
    expect(watcher.status().stale).toBe(true);
    await client.request({ method: "evm_setIntervalMining" as never, params: [1] as never });
    const tipThen = watcher.status().tip!.number;
    await watcher.nextTip(tipThen + 1n);
    expect(watcher.status().stale).toBe(false);
    stop();
  }, 20_000);
});
