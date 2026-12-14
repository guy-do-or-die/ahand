import { describe, expect, test } from "bun:test";
import { RpcRequestError, zeroAddress, type Address, type Hex, type PublicClient } from "viem";

import { SIGNAL } from "@ahand/sdk";

import { donatedProbe, mintedProbe, PROBE_REREAD, refundedProbe } from "./effects";

/**
 * The send-fate probes on Base Sepolia's public RPC, which refuses `eth_getLogs` over more than
 * 200 blocks (HTTP 413, -32614 "eth_getLogs is limited to a 200 range", 2026-11-21). The probes
 * read in windows of 2 000 and failed for any send more than 200 blocks (40 s) old, so a speed-up,
 * a cancel or a lost wallet answer was never settled. Now their windows shrink until the node
 * takes them.
 */

const CORE: Address = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251";
const FROM: Address = "0x830bc5551e429DDbc4E9Ac78436f8Bf13Eca8434";
const REFUND: Hex = `0x${"ab".repeat(32)}`;
const SENT_AT = 61_440_000n;
const TIP = SENT_AT + 1_000n;
const LANDED = SENT_AT + 700n;

/** A node like Base Sepolia's public one, as viem's client hands its answers on. */
function baseLike(refuse: (span: bigint, from: bigint) => Error | undefined, landed: bigint | null = LANDED) {
  const windows: [bigint, bigint][] = [];
  const client = new Proxy(
    {},
    {
      get: (_t, method: string) => async (args: { fromBlock: bigint; toBlock: bigint }) => {
        if (method === "getBlockNumber") return TIP;
        if (method !== "getLogs") throw new Error(`unexpected ${method}`);
        windows.push([args.fromBlock, args.toBlock]);
        const refusal = refuse(args.toBlock - args.fromBlock + 1n, args.fromBlock);
        if (refusal) throw refusal;
        return landed !== null && args.fromBlock <= landed && landed <= args.toBlock ? [{ transactionHash: REFUND, args: { handId: 2n } }] : [];
      },
    },
  ) as unknown as PublicClient;
  return { client, windows };
}

const limited = () => new RpcRequestError({ body: { method: "eth_getLogs" }, error: { code: -32614, message: "eth_getLogs is limited to a 200 range" }, url: "https://sepolia.base.org" });

describe("send-fate probes on a node that limits log ranges", () => {
  test("a refund 700 blocks after the send is found: the 2 000-block window shrinks to the node's 200", async () => {
    const { client, windows } = baseLike((span) => (span > 200n ? limited() : undefined));
    expect(await refundedProbe(CORE, 2n)(client, { fromBlock: SENT_AT, from: FROM })).toBe(REFUND);
    expect(windows[0]).toEqual([SENT_AT, TIP]);
    const taken = windows.slice(1);
    for (const [from, to] of taken) expect(to - from + 1n).toBeLessThanOrEqual(200n);
    expect(taken[0]![0]).toBe(SENT_AT);
    // It stops at the window that holds the refund: the blocks after it are not read.
    expect(taken.at(-1)![0]).toBeLessThanOrEqual(LANDED);
    expect(taken.at(-1)![1]).toBeGreaterThanOrEqual(LANDED);
    expect(taken.at(-1)![1]).toBeLessThan(TIP);

    // The client keeps the size it learnt: the next probe is never refused.
    windows.length = 0;
    await refundedProbe(CORE, 2n)(client, { fromBlock: SENT_AT, from: FROM });
    expect(windows.every(([from, to]) => to - from + 1n <= 200n)).toBe(true);
  });

  test("any other failure of the node is the probe's failure, unchanged", async () => {
    const broken = new RpcRequestError({ body: { method: "eth_getLogs" }, error: { code: -32000, message: "header not found" }, url: "https://sepolia.base.org" });
    const { client, windows } = baseLike(() => broken);
    expect(await refundedProbe(CORE, 2n)(client, { fromBlock: SENT_AT, from: FROM }).catch((e: unknown) => e)).toBe(broken);
    expect(windows).toHaveLength(1);
  });

  test("a probe asked again goes on from where it stopped, less the blocks that could still be replaced", async () => {
    const busy = new RpcRequestError({ body: { method: "eth_getLogs" }, error: { code: -32016, message: "over rate limit" }, url: "https://sepolia.base.org" });
    let failAt: bigint | undefined = SENT_AT + 600n;
    const { client, windows } = baseLike((span, from) => (span > 200n ? limited() : from === failAt ? busy : undefined), null);
    const probe = refundedProbe(CORE, 2n);
    // The node fails partway (a rate limit on the fourth window): the probe fails, as before.
    expect(await probe(client, { fromBlock: SENT_AT, from: FROM }).catch((e: unknown) => e)).toBe(busy);
    failAt = undefined;
    windows.length = 0;
    expect(await probe(client, { fromBlock: SENT_AT, from: FROM })).toBeUndefined();
    // The second read starts where the first stopped, less PROBE_REREAD, and reads to the tip.
    expect(windows[0]![0]).toBe(SENT_AT + 600n - PROBE_REREAD);
    expect(windows.at(-1)![1]).toBe(TIP);
    // A third, with nothing new on the chain, reads only the last blocks again.
    windows.length = 0;
    await probe(client, { fromBlock: SENT_AT, from: FROM });
    expect(windows).toEqual([[TIP - PROBE_REREAD + 1n, TIP]]);
    // Another send (another block) starts from its own block.
    windows.length = 0;
    await probe(client, { fromBlock: SENT_AT + 900n, from: FROM });
    expect(windows[0]![0]).toBe(SENT_AT + 900n);
  });
});

describe("the probes of a donation's steps", () => {
  const SIGNALS: Address = "0x5160000000000000000000000000000000000001";
  const OTHER: Address = "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65";
  const TX = (n: number): Hex => `0x${n.toString(16).padStart(64, "0")}`;
  /** A node with these logs, whose Signals records somebody as having asked from `askedAt` on, and the 🙌 as minted from `givenAt` on. */
  const withLogs = (logs: { blockNumber: bigint; transactionHash: Hex; args: Record<string, unknown> }[], askedAt = 0n, givenAt = 0n) => {
    const asked: { args?: Record<string, unknown> }[] = [];
    const client = {
      getBlockNumber: async () => TIP,
      getLogs: async (question: { args?: Record<string, unknown>; fromBlock: bigint; toBlock: bigint }) => {
        asked.push(question);
        return logs.filter((log) => log.blockNumber >= question.fromBlock && log.blockNumber <= question.toBlock);
      },
      readContract: async ({ functionName, args, blockNumber }: { functionName: string; args: unknown[]; blockNumber: bigint }) => {
        expect([functionName, args]).toEqual(["minted", [7n]]);
        return [blockNumber >= askedAt ? FROM : zeroAddress, blockNumber >= givenAt];
      },
    } as unknown as PublicClient;
    return { client, asked };
  };

  test("a donation of the hand's other side is not taken for this account's own", async () => {
    const theirs = { blockNumber: SENT_AT + 1n, transactionHash: TX(1), args: { handId: 7n, payer: OTHER } };
    const own = { blockNumber: SENT_AT + 2n, transactionHash: TX(2), args: { handId: 7n, payer: FROM } };
    expect(await donatedProbe(SIGNALS, 7n, FROM)(withLogs([theirs]).client, { fromBlock: SENT_AT, from: FROM })).toBeUndefined();
    const both = withLogs([theirs, own]);
    expect(await donatedProbe(SIGNALS, 7n, FROM)(both.client, { fromBlock: SENT_AT, from: FROM })).toBe(TX(2));
    expect(both.asked[0]!.args).toEqual({ handId: 7n });
  });

  test("a mint by this account is this hand's only when Signals has somebody recorded at its block", async () => {
    const give = { blockNumber: SENT_AT + 3n, transactionHash: TX(3), args: { id: SIGNAL.give } };
    const thank = { blockNumber: SENT_AT + 3n, transactionHash: TX(3), args: { id: SIGNAL.thank } };
    const found = withLogs([give, thank], SENT_AT + 3n);
    expect(await mintedProbe(SIGNALS, 7n)(found.client, { fromBlock: SENT_AT, from: FROM })).toBe(TX(3));
    expect(found.asked[0]!.args).toEqual({ operator: FROM, from: zeroAddress });
    // Another hand's thank minted by the same account meanwhile: nobody is recorded on this one.
    expect(await mintedProbe(SIGNALS, 7n)(withLogs([thank], SENT_AT + 9n).client, { fromBlock: SENT_AT, from: FROM })).toBeUndefined();
    expect(await mintedProbe(SIGNALS, 7n)(withLogs([give]).client, { fromBlock: SENT_AT, from: FROM })).toBeUndefined();
  });

  test("a helper's own 🙌 is this hand's only when Signals has it minted here at its block, whoever is recorded as having asked", async () => {
    const give = { blockNumber: SENT_AT + 3n, transactionHash: TX(3), args: { id: SIGNAL.give } };
    const thank = { blockNumber: SENT_AT + 3n, transactionHash: TX(4), args: { id: SIGNAL.thank } };
    const never = TIP + 1n;
    expect(await mintedProbe(SIGNALS, 7n, "give")(withLogs([thank, give], never, SENT_AT + 3n).client, { fromBlock: SENT_AT, from: FROM })).toBe(TX(3));
    expect(await mintedProbe(SIGNALS, 7n, "give")(withLogs([give], 0n, SENT_AT + 9n).client, { fromBlock: SENT_AT, from: FROM })).toBeUndefined();
    expect(await mintedProbe(SIGNALS, 7n, "give")(withLogs([thank]).client, { fromBlock: SENT_AT, from: FROM })).toBeUndefined();
  });
});
