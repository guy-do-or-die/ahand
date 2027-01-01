import "fake-indexeddb/auto";

import { afterEach, describe, expect, test } from "bun:test";
import type { Address, Hex } from "viem";

import { STORE_WAIT_MS } from "../../store/answered";
import { all, configureDb, lockedIntents } from "../../store/db";
import type { Intent, SendResult } from "../../wallet";
import { raise, resumeRaise, unfinished, type Draft, type Ports, type RaiseContext } from "./flow";

/**
 * The raise flow's answers when the send does not simply land, with
 * a stub chain for the reads and a stub sender. What is under test is what the device keeps and
 * which sentence the screen gets, never "Nothing was sent" when that is not known. (The fix round
 * wrote this as flow.test.ts; the build's own flow.test.ts, a batching wallet on anvil, kept that name.)
 */

const CORE: Address = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251";
const TOKEN: Address = "0x5FbDB2315678afecb367f032d93F642f64180aa3";
const RAISER: Address = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const OTHER: Address = "0x90F79bf6EB2c4f870365E785982E1f101E93b906";
const SIG = `0x${"11".repeat(32)}${"22".repeat(32)}1b` as Hex;

const client = new Proxy(
  {},
  {
    get: (_t, method: string) => async (args: { functionName?: string }) => {
      if (method === "readContract") return args.functionName === "allowance" ? 0n : 1_000_000_000n;
      if (method === "getBalance") return 10n ** 18n;
      if (method === "getBlock") return { number: 100n, timestamp: 1_800_000_000n };
      throw new Error(`unexpected ${method}`);
    },
  },
);

const ctx = { client, chainId: 31337, core: CORE, token: TOKEN, maxExpiryPeriod: 180 * 86_400, site: "http://127.0.0.1", options: {} } as unknown as RaiseContext;
const draft = (extra: Partial<Draft> = {}): Draft => ({ title: "A ladder for Sunday", content: "", reward: 20_000_000n, days: 30, mode: "unlisted", minClaimBps: 7000, payoutGasK: 250, ...extra });

let run = 0;
function ports(send: Ports["send"], extra: Partial<Ports> = {}): Ports {
  configureDb({ name: `raise-flow-${process.pid}-${++run}` });
  return {
    raiser: RAISER,
    account: async () => RAISER,
    // A signer whose two answers differ: the seed is made fresh and locked on the device.
    signKeys: (() => {
      let n = 0;
      const say = async () => ({ ok: true as const, signature: (n++ % 2 ? SIG.replace("11", "33") : SIG) as Hex, kind: "key" as const, wrapped: false });
      return { text: say, typed: say };
    })(),
    send,
    onStep: () => undefined,
    onSent: () => undefined,
    ...extra,
  };
}

const asked = (of: number, step: number): Intent => ({ kind: "tx", chainId: 31337, step, of, from: RAISER, nonce: 7 + step, fromBlock: 100, action: step === of - 1 ? "raise" : "approve" });

describe("the raise's answer is lost", () => {
  test("the record is kept with its nonce, the problem is 'unknown' and pending, the locked copy stays", async () => {
    const p = ports(async (_calls, options) => {
      await options.onIntent(asked(2, 0));
      await options.onIntent({ ...asked(2, 0), hash: `0x${"aa".repeat(32)}` });
      await options.between(1, 2);
      await options.onIntent(asked(2, 1));
      return { ok: false, reason: "unknown", step: 1, sent: [`0x${"aa".repeat(32)}`], intent: asked(2, 1), message: "HTTP request failed." } as SendResult;
    });
    const out = await raise(draft(), ctx, p);
    expect(out).toMatchObject({ ok: false, problem: { id: "raise.error.unknown", pending: true } });
    const [record] = await all("hands");
    expect(record).toMatchObject({ status: "asked", nonce: 8, from: RAISER, fromBlock: 100 });
    expect(record!.rootKey).toBeDefined();
    expect(record!.dataHash).toBeDefined();
    expect(await lockedIntents()).toEqual([record!.intent]);
    expect((await unfinished(ctx))?.intent).toBe(record!.intent);
  });
});

describe("the permission step landed and the raise did not", () => {
  test("says so, never 'Nothing was sent'", async () => {
    const p = ports(async (_calls, options) => {
      await options.onIntent({ ...asked(2, 0), hash: `0x${"bb".repeat(32)}` });
      return { ok: false, reason: "rejected", step: 1, sent: [`0x${"bb".repeat(32)}`] } as SendResult;
    });
    const out = await raise(draft(), ctx, p);
    expect(out).toMatchObject({ ok: false, problem: { id: "raise.error.allowSent", code: "REJECTED" } });
    expect(await all("hands")).toEqual([]);
  });
});

describe("the wallet failed before the raise", () => {
  const SAID = "WALLET -32603 · Internal JSON-RPC error.";
  const fails = (result: object) => ports(async () => ({ ok: false, step: 0, sent: [], said: SAID, ...result }) as unknown as SendResult);

  test("the permission step's lost answer keeps the wallet's code and message", async () => {
    const out = await raise(draft(), ctx, fails({ reason: "unknown", intent: asked(2, 0), message: "An internal error was received." }));
    expect(out).toEqual({ ok: false, problem: { id: "raise.error.allowUnknown", code: SAID } });
  });

  test("so do a refusal, an account that can't send, and any other error", async () => {
    expect(await raise(draft(), ctx, fails({ reason: "rejected" }))).toEqual({ ok: false, problem: { id: "common.error.refused", code: SAID } });
    expect(await raise(draft(), ctx, fails({ reason: "cannot-send" }))).toEqual({ ok: false, problem: { id: "raise.error.cannotSend", code: SAID } });
    expect(await raise(draft(), ctx, fails({ reason: "error", message: "Request failed." }))).toEqual({ ok: false, problem: { id: "common.error.unknown", code: SAID } });
  });

  test("and a keys confirmation that was refused or failed", async () => {
    // An account this file has not asked yet: one already unlocked is not asked again.
    const FRESH: Address = "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65";
    for (const [reason, id] of [
      ["rejected", "common.error.refused"],
      ["failed", "common.error.unknown"],
    ] as const) {
      const p = ports(async () => Promise.reject(new Error("must not send")), { raiser: FRESH, account: async () => FRESH, signKeys: { text: async () => ({ ok: false, reason, said: SAID }), typed: async () => ({ ok: false, reason, said: SAID }) } });
      expect(await raise(draft(), ctx, p)).toEqual({ ok: false, problem: { id, code: SAID } });
    }
  });
});

describe("the account changes in the middle", () => {
  test("before the first send: stopped, both accounts named, nothing sent", async () => {
    let sends = 0;
    const p = ports(
      async () => {
        sends++;
        throw new Error("must not send");
      },
      { account: async () => OTHER },
    );
    const out = await raise(draft(), ctx, p);
    expect(sends).toBe(0);
    expect(out).toMatchObject({ ok: false, problem: { id: "raise.error.accountChanged", values: { was: "0x7099…79C8", now: "0x90F7…b906" } } });
  });

  test("after the permission step: stopped before the raise, and it says the permission went from the first", async () => {
    let now: Address = RAISER;
    const p = ports(
      async (_calls, options) => {
        await options.onIntent({ ...asked(2, 0), hash: `0x${"cc".repeat(32)}` });
        now = OTHER;
        const go = await options.between(1, 2);
        return (go ? { ok: true } : { ok: false, reason: "stopped", step: 1, sent: [`0x${"cc".repeat(32)}`] }) as SendResult;
      },
      { account: async () => now },
    );
    const out = await raise(draft(), ctx, p);
    expect(out).toMatchObject({ ok: false, problem: { id: "raise.error.accountChangedAllow" } });
  });
});

describe("a public Hand whose address would be too long", () => {
  test("is refused before anything is kept or sent", async () => {
    let sends = 0;
    const p = ports(async () => {
      sends++;
      throw new Error("must not send");
    });
    const out = await raise(draft({ mode: "public", content: "x".repeat(12_000) }), ctx, p);
    // Merged with the build's caps (link.ts weigh): the details' own cap refuses it first, before the
    // SDK's limit of d is reached, and says nothing was sent.
    expect(out).toMatchObject({ ok: false, problem: { id: "raise.details.tooLong", nothingSent: true } });
    expect(sends).toBe(0);
    expect(await all("hands")).toEqual([]);
  });
});

describe("too little to pay the cost with", () => {
  test("no ETH at all: with the reward in place only the ETH is named, without it the reward is named too", async () => {
    const holding = (usdc: bigint, eth: bigint) =>
      ({ ...ctx, client: { readContract: async (args: { functionName?: string }) => (args.functionName === "allowance" ? 0n : usdc), getBalance: async () => eth } }) as unknown as RaiseContext;
    const never = () => ports(() => Promise.reject(new Error("nothing may be sent")));
    expect(await raise(draft(), holding(30_000_000n, 0n), never())).toEqual({ ok: false, problem: { id: "raise.error.noEth" } });
    expect(await raise(draft(), holding(10_000_000n, 0n), never())).toEqual({ ok: false, problem: { id: "raise.error.short", amount: 20_000_000n } });
    expect(await raise(draft(), holding(10_000_000n, 10n ** 18n), never())).toEqual({ ok: false, problem: { id: "raise.error.short", amount: 20_000_000n } });
  });

  test("gas in USDC: a balance that holds the reward and not its gas goes on when there is ETH, and is refused when there is none or the reward itself is not there", async () => {
    const holding = (usdc: bigint, eth: bigint) =>
      ({
        ...ctx,
        client: new Proxy(ctx.client, {
          get: (target, key) => (key === "getBalance" ? async () => eth : key === "readContract" ? async (args: { functionName?: string }) => (args.functionName === "allowance" ? 0n : usdc) : Reflect.get(target, key)),
        }),
      }) as RaiseContext;
    let sends = 0;
    const paying = () => ports(async () => (sends++, { ok: false, reason: "rejected", step: 0, sent: [] }) as SendResult, { usdcGas: { gasUsdc: 5_000n } });
    const short = { ok: false, problem: { id: "raise.error.shortUsdc", amount: 20_000_000n, gas: 5_000n } };
    expect(await raise(draft(), holding(20_004_000n, 0n), paying())).toMatchObject(short);
    expect(await raise(draft(), holding(19_999_999n, 10n ** 18n), paying())).toMatchObject(short);
    expect(sends).toBe(0);
    // A Hand with no reward needs the cost alone, and the sentence names nothing else.
    expect(await raise(draft({ reward: 0n }), holding(0n, 0n), paying())).toEqual({ ok: false, problem: { id: "common.error.shortGas", gas: 5_000n } });
    expect(sends).toBe(0);
    // Where aHand pays, such a Hand is sent with nothing held; a Hand with a reward never is.
    expect(await raise(draft({ reward: 0n }), holding(0n, 0n), { ...paying(), free: true })).toMatchObject({ ok: false, problem: { id: "common.error.refused" } });
    expect(sends).toBe(1);
    expect(await raise(draft(), holding(20_004_000n, 0n), { ...paying(), free: true })).toMatchObject(short);
    sends = 0;
    expect(await raise(draft(), holding(20_004_000n, 10n ** 18n), paying())).toMatchObject({ ok: false, problem: { id: "common.error.refused" } });
    expect(sends).toBe(1);
  });

  test("too little ETH says how much more, and nothing is kept; a refusal that is not Core's is never 'you need more'", async () => {
    const short = await raise(draft(), ctx, ports(async () => ({ ok: false, reason: "short-eth", step: 0, sent: [], need: 90_000_000_000_000n, have: 20_000_000_000_000n }) as SendResult));
    expect(short).toEqual({ ok: false, problem: { id: "common.error.shortEth", eth: 70_000_000_000_000n } });
    expect(await all("hands")).toEqual([]);
    const other = await raise(draft(), ctx, ports(async () => ({ ok: false, reason: "failed-check", step: 1, sent: [], message: "execution reverted: paused" }) as SendResult));
    expect(other).toMatchObject({ ok: false, problem: { id: "common.error.unknown", code: "execution reverted: paused" } });
  });
});

const OP_HASH = `0x${"0e".repeat(32)}` as Hex;
const kept: Intent = { kind: "userop", chainId: 31337, of: 1, from: RAISER, fromBlock: 100, opHash: OP_HASH, opNonce: 4, bundler: "https://bundler.example/rpc", entryPoint: "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108", action: "raise" };

/** A send that keeps the signed operation's intent, as wallet/send.ts does before the bundler is asked, then ends with `result`. */
const afterHandOver = (result: SendResult, then?: (options: Parameters<Ports["send"]>[1]) => Promise<void>): Ports["send"] =>
  async (_calls, options) => {
    await options.onIntent(kept);
    await then?.(options);
    return result;
  };

describe("a user operation the bundler turned down before taking it", () => {
  test("short of USDC: said as such, and the record and the locked copy go, so /raise does not open on it again", async () => {
    const sent: unknown[] = [];
    const out = await raise(draft(), ctx, ports(afterHandOver({ ok: false, reason: "short-gas", step: 0, sent: [], gas: 59_000n }), { onSent: (record) => void sent.push(record) }));
    expect(sent).toHaveLength(1);
    expect(out).toEqual({ ok: false, problem: { id: "raise.error.shortUsdc", amount: 20_000_000n, gas: 59_000n } });
    const free = await raise(draft({ reward: 0n }), ctx, ports(afterHandOver({ ok: false, reason: "short-gas", step: 0, sent: [], gas: 59_000n })));
    expect(free).toEqual({ ok: false, problem: { id: "common.error.shortGas", gas: 59_000n } });
    expect(await all("hands")).toEqual([]);
    expect(await lockedIntents()).toEqual([]);
    expect(await unfinished(ctx)).toBeUndefined();
  });

  test("the person's no and any other error end the same way: nothing kept, nothing pending", async () => {
    const no = await raise(draft(), ctx, ports(afterHandOver({ ok: false, reason: "rejected", step: 0, sent: [] })));
    expect(no).toEqual({ ok: false, problem: { id: "common.error.refused" } });
    expect(await all("hands")).toEqual([]);
    const error = await raise(draft(), ctx, ports(afterHandOver({ ok: false, reason: "error", step: 0, sent: [], message: "the bundler: aa21 didn't pay prefund" })));
    expect(error).toMatchObject({ ok: false, problem: { id: "common.error.unknown", code: "the bundler: aa21 didn't pay prefund" } });
    expect(error).not.toMatchObject({ problem: { pending: true } });
    expect(await all("hands")).toEqual([]);
    expect(await lockedIntents()).toEqual([]);
  });

  test("an answer that may have come after the bundler took it is still looked for by the operation's hash", async () => {
    const out = await raise(draft(), ctx, ports(afterHandOver({ ok: false, reason: "unknown", step: 0, sent: [], intent: kept, message: "fetch failed" } as SendResult)));
    expect(out).toMatchObject({ ok: false, problem: { id: "raise.error.unknown", pending: true } });
    const [record] = await all("hands");
    expect(record).toMatchObject({ status: "sent", userOp: { opHash: OP_HASH, opNonce: 4 }, from: RAISER, fromBlock: 100 });
    expect(await lockedIntents()).toEqual([record!.intent]);
    expect((await unfinished(ctx))?.intent).toBe(record!.intent);
  });

  test("then the ETH way: the record follows the transaction, not the operation, and a no to the wallet keeps nothing", async () => {
    const no = await raise(
      draft(),
      ctx,
      ports(afterHandOver({ ok: false, reason: "rejected", step: 0, sent: [] }, async (options) => void (await options.onIntent(asked(1, 0))))),
    );
    expect(no).toEqual({ ok: false, problem: { id: "common.error.refused" } });
    expect(await all("hands")).toEqual([]);

    const lost = await raise(
      draft(),
      ctx,
      ports(afterHandOver({ ok: false, reason: "unknown", step: 0, sent: [], intent: asked(1, 0), message: "HTTP request failed." } as SendResult, async (options) => void (await options.onIntent(asked(1, 0))))),
    );
    expect(lost).toMatchObject({ ok: false, problem: { id: "raise.error.unknown", pending: true } });
    const [record] = await all("hands");
    expect(record).toMatchObject({ status: "asked", nonce: 7, from: RAISER });
    expect(record!.userOp).toBeUndefined();
  });
});

describe("the raise ends and the device's store says nothing any more", () => {
  const { transaction } = IDBDatabase.prototype;
  const silence = () => {
    const nothing = () => ({});
    IDBDatabase.prototype.transaction = () => ({ objectStore: () => ({ put: nothing, get: nothing, getAll: nothing, delete: nothing }) }) as unknown as IDBTransaction;
  };
  afterEach(() => void (IDBDatabase.prototype.transaction = transaction));
  const hash = `0x${"dd".repeat(32)}` as Hex;
  const ends = {
    reverted: { ok: false, reason: "reverted", step: 0, sent: [hash], hash } as unknown as SendResult,
    dropped: { ok: false, reason: "dropped", step: 0, sent: [], intent: { ...asked(1, 0), hash } } as unknown as SendResult,
  };
  /** One wait for the store, and no more. */
  const soon = <T>(work: Promise<T>) => Promise.race([work, Bun.sleep(STORE_WAIT_MS + 1_500).then(() => "still waiting" as const)]);

  test.each(["reverted", "dropped"] as const)("%s: said after one wait, in the tab that raised it and in one that followed it", async (how) => {
    const left = ports(async (_calls, options) => {
      await options.onIntent({ ...asked(1, 0), hash });
      silence();
      return ends[how];
    });
    expect(await soon(raise(draft({ reward: 0n }), ctx, left))).toEqual({ ok: false, problem: { id: `raise.error.${how}` } });

    IDBDatabase.prototype.transaction = transaction;
    await raise(draft({ reward: 0n }), ctx, ports(async (_calls, options) => (await options.onIntent({ ...asked(1, 0), hash }), { ok: false, reason: "stopped", step: 0, sent: [], intent: asked(1, 0) }) as unknown as SendResult));
    const record = (await unfinished(ctx))!;
    silence();
    expect(await soon(resumeRaise(record, ctx, async () => ends[how]))).toEqual({ ok: false, problem: { id: `raise.error.${how}` } });
  }, 30_000);
});
