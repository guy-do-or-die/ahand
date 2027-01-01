import "fake-indexeddb/auto";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { openAddress, readDescription } from "@ahand/sdk";
import { createWalletClient, custom, erc20Abi, http, numberToHex, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";

import { ANVIL_KEYS, startChain, type Chain } from "../../../../../packages/sdk/tests/helpers/anvil";
import { STORE_WAIT_MS } from "../../store/answered";
import { all, bookOf, closeDb, configureDb, lockedIntents, openSeed } from "../../store/db";
import { DROP_BLOCKS } from "../../chain/finality";
import { resume, sendCalls, type SendEnv, type SignedInWallet } from "../../wallet/send";
import { raise, rebuild, resumeRaise, stopWaiting, unfinished, type Draft, type Ports, type RaiseContext, type RaiseRecord } from "./flow";

/**
 * The raise flow with a wallet that takes [approve, raise] as one EIP-5792 batch, on a real anvil,
 * through the real sending engine (wallet/send.ts) and the device store on fake-indexeddb.
 * The wallet is a test double: it signs with an anvil key, lands a batch's calls in one block, and
 * answers `wallet_getCallsStatus` as told (pending, landed, failed). Review round 1's finding:
 * a batch whose follow stopped before its hash was known lost its record and its locked seed.
 *
 * The chain's port comes from RAISE_TEST_PORT; left out, the system picks a free one.
 */

const USD = 1_000_000n;
const DAY = 86_400;
const PORT = process.env.RAISE_TEST_PORT ? Number(process.env.RAISE_TEST_PORT) : undefined;

let chain: Chain;
let client: PublicClient;
let usd: Address;
let ctx: RaiseContext;
let run = 0;

const rpc = (method: string, params: unknown[] = []) =>
  (client.request as (args: { method: string; params: unknown[] }) => Promise<unknown>)({ method, params });
const mine = () => rpc("evm_mine").then(() => undefined);

type Report = "pending" | "landed" | "failed";

interface Double {
  wallet: SignedInWallet;
  address: Address;
  /** The key's own signature of typed data: the keys confirmation of an account that repeats. */
  signText: (text: string) => Promise<Hex>;
  /** What `wallet_getCallsStatus` answers from now on. */
  report(as: Report): void;
  batches: () => number;
  statusAsks: () => number;
}

/** A batching wallet for `key`. `refuse` makes it answer the batch with the person's "no" (4001); `loses` makes it take the batch and send nothing; `mute` lands it and its answer never comes back. */
function batchingWallet(key: Hex, opts: { refuse?: boolean; loses?: boolean; mute?: boolean } = {}): Double {
  const account = privateKeyToAccount(key);
  const signer = createWalletClient({ account, chain: foundry, transport: http(chain.rpc) });
  const sent = new Map<string, Hex[]>();
  let reporting: Report = "pending";
  let statusAsks = 0;
  const request = async ({ method, params }: { method: string; params?: unknown }): Promise<unknown> => {
    const list = (params ?? []) as unknown[];
    switch (method) {
      case "eth_chainId":
        return numberToHex(foundry.id);
      case "eth_accounts":
      case "eth_requestAccounts":
        return [account.address];
      case "wallet_getCapabilities":
        return { [numberToHex(foundry.id)]: { atomic: { status: "supported" } } };
      case "wallet_sendCalls": {
        if (opts.refuse) throw Object.assign(new Error("User rejected the request."), { code: 4001 });
        const [{ calls }] = list as [{ calls: { to: Address; data: Hex }[] }];
        await rpc("evm_setAutomine", [false]);
        const hashes: Hex[] = [];
        try {
          for (const call of opts.loses ? [] : calls) hashes.push(await signer.sendTransaction({ to: call.to, data: call.data, gas: 3_000_000n }));
          await mine();
        } finally {
          await rpc("evm_setAutomine", [true]);
        }
        const id = `0x${(sent.size + 1).toString(16).padStart(64, "0")}`;
        sent.set(id, hashes);
        if (opts.mute) throw new Error("the connection to the wallet was lost");
        return { id };
      }
      case "wallet_getCallsStatus": {
        statusAsks++;
        const base = { version: "2.0.0", id: list[0], chainId: numberToHex(foundry.id), atomic: true };
        if (reporting === "pending") return { ...base, status: 100 };
        if (reporting === "failed") return { ...base, status: 400 };
        const hashes = sent.get(list[0] as string);
        if (!hashes) throw new Error("this wallet holds no such batch");
        const receipts = await Promise.all(hashes.map((hash) => client.getTransactionReceipt({ hash })));
        return {
          ...base,
          status: 200,
          receipts: receipts.map((r) => ({
            logs: [],
            status: "0x1",
            blockHash: r.blockHash,
            blockNumber: numberToHex(r.blockNumber),
            gasUsed: numberToHex(r.gasUsed),
            transactionHash: r.transactionHash,
          })),
        };
      }
      default:
        return rpc(method, list);
    }
  };
  return {
    wallet: createWalletClient({ account: account.address, chain: foundry, transport: custom({ request }) }) as SignedInWallet,
    address: account.address,
    signText: (message) => account.signMessage({ message }),
    report: (as) => {
      reporting = as;
    },
    batches: () => sent.size,
    statusAsks: () => statusAsks,
  };
}

const env = (signal?: AbortSignal, tick: () => Promise<void> = mine): SendEnv => ({ client, chainId: foundry.id, tick, ...(signal ? { signal } : {}) });

/** The ports of a raise by `double`; `repeats` false is an account whose confirmations differ (its seed is locked). */
function portsOf(double: Double, opts: { repeats: boolean; signal?: AbortSignal; tick?: () => Promise<void> }): Ports & { sent: RaiseRecord[] } {
  let n = 0;
  const sent: RaiseRecord[] = [];
  return {
    raiser: double.address,
    account: async () => double.address,
    // An account that repeats signs with its key (keys are made only from a key's signature that
    // recovers to the raiser); one that differs answers differently each time.
    signKeys: {
      text: async (text) => ({ ok: true, signature: opts.repeats ? await double.signText(text) : (`0x${(++n + 16 * ++run).toString(16).padStart(2, "0").repeat(65)}` as Hex) }),
      typed: () => Promise.reject(new Error("the first form is not asked of a device with no Hands from it")),
    },
    send: (calls, options) => sendCalls(env(opts.signal, opts.tick), double.wallet, calls, options),
    onStep: () => undefined,
    onSent: (record) => void sent.push(record),
    sent,
  };
}

const draft = (title: string, reward = 5n * USD): Draft => ({ title, content: "Sent as one batch.", reward, days: 7, mode: "unlisted", minClaimBps: 7000, payoutGasK: 250 });

const balance = (who: Address) => client.readContract({ address: usd, abi: erc20Abi, functionName: "balanceOf", args: [who] });
const handsCount = () =>
  client.readContract({ address: chain.core, abi: [{ type: "function", name: "handsCount", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] }], functionName: "handsCount" });

beforeAll(async () => {
  chain = await startChain({ ...(PORT ? { port: PORT } : {}), slotsInAnEpoch: 1 });
  client = chain.client;
  usd = chain.tokens.find((token) => token.kind === "usd")!.address;
  ctx = { client, chainId: foundry.id, core: chain.core, token: usd, maxExpiryPeriod: 180 * DAY, site: "http://127.0.0.1:24501", options: { canonicalCore: chain.core } };
}, 60_000);

afterAll(async () => {
  await chain?.stop();
});

beforeEach(async () => {
  // A fresh device for every case.
  configureDb({ name: `ahand-raise-flow-${run++}` });
  await rpc("evm_setAutomine", [true]);
});

/** A raise whose follow is stopped (the screen is left) while the wallet still calls the batch pending. */
async function stoppedBatch(key: Hex, repeats: boolean, title: string) {
  const double = batchingWallet(key);
  const left = new AbortController();
  // The first look finds the batch pending; then the screen is left.
  const tick = async () => {
    left.abort(new Error("the screen was left"));
  };
  const before = await balance(double.address);
  const count = await handsCount();
  const ports = portsOf(double, { repeats, signal: left.signal, tick });
  const outcome = await raise(draft(title), ctx, ports);
  return { double, ports, outcome, moved: before - (await balance(double.address)), count };
}

describe("a raise sent as one wallet batch, its follow stopped before the batch's hash is known", () => {
  test("the money is in the contract, and the device keeps the record and the locked seed", async () => {
    const { double, ports, outcome, moved, count } = await stoppedBatch(ANVIL_KEYS[1]!, false, "A batch, stopped");
    expect(double.batches()).toBe(1);
    expect(moved).toBe(5n * USD);
    expect(await handsCount()).toBe(count + 1n);

    expect(outcome).toMatchObject({ ok: false, problem: { id: "raise.error.lostSight", pending: true } });
    const kept = (await all("hands")) as RaiseRecord[];
    expect(kept.length).toBe(1);
    expect(kept[0]).toMatchObject({ status: "sent", batchId: `0x${"1".padStart(64, "0")}`, raiser: double.address.toLowerCase(), title: "A batch, stopped" });
    expect(kept[0]!.txHash).toBeUndefined();
    expect(ports.sent.length).toBe(1);
    // The locked copy of the seed is still there and still opens.
    expect(await lockedIntents()).toEqual([kept[0]!.intent]);
    expect(await openSeed(kept[0]!.intent)).toMatch(/^0x[0-9a-f]{32}$/);
  });

  test("after a reload it is found, resumed by its batch id through the wallet, and its link comes back from the locked copy", async () => {
    const { double, count } = await stoppedBatch(ANVIL_KEYS[2]!, false, "A batch, resumed");
    closeDb(); // the reload: the same device, a new tab

    const record = await unfinished(ctx);
    expect(record).toMatchObject({ status: "sent", title: "A batch, resumed" });
    if (!record) throw new Error("unreachable");

    // No account connected yet (the wallet has not come back after the reload, or is locked): the screen asks for it.
    const asks = double.statusAsks();
    expect(await resumeRaise(record, ctx, () => Promise.reject(new Error("must not look without the account")), undefined)).toEqual({
      ok: false,
      problem: { id: "raise.error.connectToLook", pending: true, connect: true },
    });
    // Another account cannot know this batch.
    expect(await resumeRaise(record, ctx, () => Promise.reject(new Error("must not look with another account")), privateKeyToAccount(ANVIL_KEYS[3]!).address)).toEqual({
      ok: false,
      problem: { id: "raise.error.otherAccount", pending: true, connect: true, code: double.address },
    });
    expect(double.statusAsks()).toBe(asks);

    // The right account: the wallet now knows the batch's hash.
    double.report("landed");
    const outcome = await resumeRaise(record, ctx, (intent, options) => resume(env(), intent, { ...options, wallet: double.wallet }), double.address);
    if (!outcome.ok) throw new Error(`not resumed: ${outcome.problem.id}`);
    expect(outcome.up.locked).toBe(true);
    expect(outcome.up.raised.reward).toBe(5n * USD);
    expect(outcome.up.raised.hand.raiser).toBe(double.address);
    expect(await handsCount()).toBe(count + 1n); // nothing was sent again
    expect(double.batches()).toBe(1);

    const written = outcome.up.written!;
    const opened = await openAddress(written.address, async () => outcome.up.raised.hand, ctx.options);
    expect(opened.hand.handId).toBe(outcome.up.raised.hand.handId);
    expect(readDescription(opened)).toMatchObject({ status: "attached", title: "A batch, resumed", content: "Sent as one batch." });

    const [kept] = (await all("hands")) as RaiseRecord[];
    expect(kept).toMatchObject({ status: "up", handId: outcome.up.raised.hand.handId.toString() });
    expect(kept!.txHash).toMatch(/^0x[0-9a-f]{64}$/);
    // Up and not yet saved: still found after another reload, with the same link.
    closeDb();
    const again = await unfinished(ctx);
    expect(again?.intent).toBe(kept!.intent);
    const reopened = await resumeRaise(again!, ctx, () => Promise.reject(new Error("an up hand needs no look")), undefined);
    expect(reopened.ok && reopened.up.written?.address).toBe(written.address);
  });

  test("an account that repeats: the record is kept and resumed the same way (its link is rebuilt later, not here)", async () => {
    const { double, outcome } = await stoppedBatch(ANVIL_KEYS[4]!, true, "A batch by a key");
    expect(outcome).toMatchObject({ ok: false, problem: { id: "raise.error.lostSight", pending: true } });
    expect(await lockedIntents()).toEqual([]);
    const record = await unfinished(ctx);
    expect(record).toMatchObject({ status: "sent", title: "A batch by a key" });
    double.report("landed");
    const resumed = await resumeRaise(record!, ctx, (intent, options) => resume(env(), intent, { ...options, wallet: double.wallet }), double.address);
    if (!resumed.ok) throw new Error(`not resumed: ${resumed.problem.id}`);
    expect(resumed.up.locked).toBe(false);
    expect(resumed.up.written).toBeUndefined();
    expect(resumed.up.raised.hand.raiser).toBe(double.address);
  });

  test("a wallet that reports the batch failed: nothing is deleted on its word, the chain is asked", async () => {
    const double = batchingWallet(ANVIL_KEYS[5]!);
    double.report("failed");
    // It waits for the chain's word, not the wallet's: the Hand is up.
    const outcome = await raise(draft("Called failed, and up"), ctx, portsOf(double, { repeats: false }));
    expect(outcome).toMatchObject({ ok: true, up: { locked: true, record: { title: "Called failed, and up", status: "up" } } });
  });

  test("one the chain does not show either: the record waits when the page is left, and the raise is over once its nonce went elsewhere", async () => {
    const minute = async () => (await rpc("evm_increaseTime", [60]), mine());
    const double = batchingWallet(ANVIL_KEYS[5]!, { loses: true });
    double.report("failed");
    const left = new AbortController();
    let looks = 0;
    const tick = async () => (++looks > 20 ? left.abort(new Error("the screen was left")) : minute());
    expect(await raise(draft("Called failed, and lost"), ctx, portsOf(double, { repeats: false, signal: left.signal, tick }))).toMatchObject({ ok: false, problem: { id: "raise.error.lostSight", pending: true } });
    const kept = (await all("hands")) as RaiseRecord[];
    expect(kept.map((record) => record.status)).toEqual(["sent"]);
    expect(await lockedIntents()).toEqual([kept[0]!.intent]);

    await createWalletClient({ account: privateKeyToAccount(ANVIL_KEYS[5]!), chain: foundry, transport: http(chain.rpc) }).sendTransaction({ to: double.address });
    const again = await resumeRaise(kept[0]!, ctx, (intent, options) => resume(env(undefined, minute), intent, { ...options, wallet: double.wallet }), double.address);
    expect(again).toEqual({ ok: false, problem: { id: "raise.error.dropped" } });
    expect(await unfinished(ctx)).toBeUndefined();
  });
});

describe("a raise the raiser stopped waiting for, and the same words raised again", () => {
  test("it landed meanwhile: no second Hand goes up, and the first is handed back to be followed; other words are another Hand", async () => {
    const { double, count } = await stoppedBatch(ANVIL_KEYS[2]!, false, "Raised, and let go of");
    const [left] = (await all("hands")) as RaiseRecord[];
    stopWaiting(left!);
    expect(await unfinished(ctx)).toBeUndefined();
    double.report("landed");

    const again = await raise(draft("Raised, and let go of"), ctx, portsOf(double, { repeats: false }));
    expect(again).toMatchObject({ ok: false, found: true, problem: { pending: true }, record: { intent: left!.intent } });
    expect(double.batches()).toBe(1);
    expect(await handsCount()).toBe(count + 1n);
    const followed = await resumeRaise(left!, ctx, (intent, options) => resume(env(), intent, { ...options, wallet: double.wallet }), double.address);
    expect(followed.ok && followed.up.written?.description).toMatchObject({ title: "Raised, and let go of" });

    const other = await raise(draft("Another question"), ctx, portsOf(double, { repeats: false }));
    expect(other.ok).toBe(true);
    expect(await handsCount()).toBe(count + 2n);
  });

  test.each([true, false])("it was let go of, and the list of hands found it up: the same words raise no second Hand, and the first is handed back (an account that repeats: %p)", async (repeats) => {
    const { double, count } = await stoppedBatch(ANVIL_KEYS[repeats ? 4 : 3]!, repeats, "Up while nobody looked");
    const [left] = (await all("hands")) as RaiseRecord[];
    stopWaiting(left!);
    double.report("landed");
    // As "My hands" settles what the device holds (screens/my/List.tsx).
    const look = (record: RaiseRecord) => resumeRaise(record, ctx, (intent, options) => resume(env(), intent, { ...options, wallet: double.wallet }), double.address);
    await look(left!);
    expect((await all("hands")).map(({ status }) => status)).toEqual(["up"]);

    const again = await raise(draft("Up while nobody looked"), ctx, portsOf(double, { repeats }));
    expect(again).toMatchObject({ ok: false, found: true, record: { intent: left!.intent, status: "up" } });
    expect(await handsCount()).toBe(count + 1n);
    const shown = await look((again as { record: RaiseRecord }).record);
    expect(shown).toMatchObject({ ok: true, up: { locked: !repeats, record: { intent: left!.intent } } });

    // Shown once: raised once more on purpose, it goes up beside the first.
    expect((await raise(draft("Up while nobody looked"), ctx, portsOf(double, { repeats }))).ok).toBe(true);
    expect(await handsCount()).toBe(count + 2n);
  });

  test("two tabs with the form open and the same words: the second press sends nothing and follows the raise of the first tab, which is still on its way", async () => {
    const { double, count } = await stoppedBatch(ANVIL_KEYS[3]!, false, "Raised in another tab");
    const [other] = (await all("hands")) as RaiseRecord[];
    expect(await raise(draft("Raised in another tab"), ctx, portsOf(double, { repeats: false }))).toMatchObject({ ok: false, found: true, record: { intent: other!.intent } });
    expect(double.batches()).toBe(1);
    expect(await handsCount()).toBe(count + 1n);
    expect((await all("hands")).map(({ intent }) => intent)).toEqual([other!.intent]);
  });

  test("nowhere yet: the new one is sent after it, only where the two exclude each other; with no network nothing is sent", async () => {
    const double = batchingWallet(ANVIL_KEYS[4]!, { loses: true });
    const signal = new AbortController();
    const tick = async () => signal.abort(new Error("the screen was left"));
    await raise(draft("Never came"), ctx, portsOf(double, { repeats: false, signal: signal.signal, tick }));
    const [left] = (await all("hands")) as RaiseRecord[];
    stopWaiting(left!);
    const asked: unknown[] = [];
    const ports: Ports = { ...portsOf(double, { repeats: false }), send: async (_calls, options) => (asked.push(options.after), { ok: false, reason: "rejected", step: 0, sent: [] }) };
    // A moment after it was asked for it may still be on its way: it is followed, not raised beside.
    expect(await raise(draft("Never came"), ctx, ports)).toMatchObject({ ok: false, found: true });
    expect(asked).toEqual([]);
    stopWaiting(left!);
    await rpc("anvil_mine", [numberToHex(DROP_BLOCKS)]);
    await raise(draft("Never came"), ctx, ports);
    expect(asked).toEqual([expect.objectContaining({ from: double.address, nonce: left!.nonce })]);
    await raise(draft("Never came, in other words"), ctx, ports);
    expect(asked).toHaveLength(2);
    expect(asked[1]).toBeUndefined();

    // Its nonce goes after the look: the wallet was asked nothing, the first is followed, and the new one leaves nothing on the device.
    const passed: Ports = { ...ports, send: async (_calls, options) => ({ ok: false, reason: "stopped", step: 0, sent: [], intent: options.after! }) };
    expect(await raise(draft("Never came"), ctx, passed)).toMatchObject({ ok: false, found: true, record: { intent: left!.intent } });
    expect((await all("hands")).map(({ intent }) => intent)).toEqual([left!.intent]);
    stopWaiting(left!);

    // The money is read, and then the network goes.
    const away = new Proxy(client, {
      get: (target, key) => (["getTransactionCount", "getLogs", "getBlockNumber", "getBlock", "getTransactionReceipt"].includes(String(key)) ? () => Promise.reject(new TypeError("Failed to fetch")) : Reflect.get(target, key)),
    });
    expect(await raise(draft("Never came"), { ...ctx, client: away }, ports)).toEqual({ ok: false, problem: { id: "common.error.offline" } });
    expect(asked).toHaveLength(2);
  }, 30_000);

  test("its nonce was found used at a later press: the new one goes after it all the same while that nonce stood only in a pool or went a moment ago, and freely once it went for good", async () => {
    const double = batchingWallet(ANVIL_KEYS[5]!, { loses: true });
    const signal = new AbortController();
    const tick = async () => signal.abort(new Error("the screen was left"));
    await raise(draft("Passed by"), ctx, portsOf(double, { repeats: false, signal: signal.signal, tick }));
    const [left] = (await all("hands")) as RaiseRecord[];
    await rpc("anvil_mine", [numberToHex(DROP_BLOCKS)]);
    // A node that gives no logs: whether the first one came cannot be looked up, and only its nonce speaks.
    const silent = { ...ctx, client: new Proxy(client, { get: (target, key) => (key === "getLogs" ? () => Promise.reject(new Error("no logs here")) : Reflect.get(target, key)) }) };
    const asked: unknown[] = [];
    let passes = true;
    const ports: Ports = {
      ...portsOf(double, { repeats: false }),
      send: async (_calls, options) => (asked.push(options.after?.nonce), passes ? { ok: false, reason: "stopped", step: 0, sent: [], intent: options.after! } : { ok: false, reason: "rejected", step: 0, sent: [] }),
    };
    const press = async () => {
      stopWaiting(left!);
      return raise(draft("Passed by"), silent, ports);
    };
    expect(await press()).toMatchObject({ ok: false, found: true, record: { intent: left!.intent } });
    passes = false;
    // Lost from the pool again: it may come once more.
    await press();
    expect(asked).toEqual([left!.nonce, left!.nonce]);

    const account = privateKeyToAccount(ANVIL_KEYS[5]!);
    const hash = await createWalletClient({ account, chain: foundry, transport: http(chain.rpc) }).sendTransaction({ to: account.address, value: 0n });
    await client.waitForTransactionReceipt({ hash });
    await press();
    expect(asked.slice(2)).toEqual([left!.nonce]);
    await rpc("anvil_mine", [numberToHex(DROP_BLOCKS)]);
    await press();
    expect(asked.slice(3)).toEqual([undefined]);
    expect((await all("hands")).map(({ intent }) => intent)).toEqual([left!.intent]);
  }, 30_000);
});

describe("a batch that never reached the wallet's hands", () => {
  test("the person says no to the batch: nothing moved, and nothing is kept but the spent number", async () => {
    const double = batchingWallet(ANVIL_KEYS[1]!, { refuse: true });
    const before = await balance(double.address);
    const count = await handsCount();
    const ports = portsOf(double, { repeats: false });
    const outcome = await raise(draft("A batch, refused"), ctx, ports);
    expect(outcome).toEqual({ ok: false, problem: { id: "common.error.refused", code: "WALLET 4001 · User rejected the request." } });
    expect(await balance(double.address)).toBe(before);
    expect(await handsCount()).toBe(count);
    expect(await all("hands")).toEqual([]);
    expect(await lockedIntents()).toEqual([]);
    expect(ports.sent).toEqual([]);
    expect(await unfinished(ctx)).toBeUndefined();
  });

  test("a batch that lands while this tab watches: up, with its link, the batch id and the hash kept", async () => {
    const double = batchingWallet(ANVIL_KEYS[2]!);
    double.report("landed");
    const count = await handsCount();
    const outcome = await raise(draft("A batch, landed", 20n * USD), ctx, portsOf(double, { repeats: false }));
    if (!outcome.ok) throw new Error(`not raised: ${outcome.problem.id}`);
    expect(await handsCount()).toBe(count + 1n);
    expect(outcome.up.raised.reward).toBe(20n * USD);
    expect(outcome.up.written?.description).toMatchObject({ status: "attached", title: "A batch, landed" });
    const [kept] = (await all("hands")) as RaiseRecord[];
    expect(kept).toMatchObject({ status: "up", batchId: `0x${"1".padStart(64, "0")}` });
    expect(kept!.txHash).toMatch(/^0x[0-9a-f]{64}$/);
  });
});

describe("the Hand is in the contract, and then something breaks", () => {
  /** A place no link can be written for, whatever the reason would be in a browser. */
  const NOWHERE = "not an address";

  test.each([
    ["repeats", true, ANVIL_KEYS[6]!],
    ["differs", false, ANVIL_KEYS[7]!],
  ] as const)("its link can't be written, for an account whose confirmation %s: the Hand is up all the same, and its link is written when asked again", async (_name, repeats, key) => {
    const double = batchingWallet(key);
    const count = await handsCount();
    const ports = portsOf(double, { repeats });
    const outcome = await raise({ ...draft(`Up with no link, ${repeats}`, 0n), mode: "public" }, { ...ctx, site: NOWHERE, lists: ["nostr"] as never }, ports);
    if (!outcome.ok) throw new Error(`not raised: ${outcome.problem.id}`);
    expect(outcome.up.written).toBeUndefined();
    expect(outcome.up.locked).toBe(!repeats);
    expect((await all("hands")).map(({ status, handId }) => [status, handId])).toEqual([["up", (count + 1n).toString()]]);

    // Asked again while it still can't be written: no link, and nothing lost.
    const still = await rebuild(outcome.up, { ...ctx, site: NOWHERE }, ports);
    expect(still.ok && still.up.written).toBeUndefined();
    // After a reload an account whose confirmations differ comes back to the same screen.
    if (!repeats) {
      const reopened = await resumeRaise((await unfinished(ctx))!, { ...ctx, site: NOWHERE }, () => Promise.reject(new Error("an up hand needs no look")));
      expect(reopened).toMatchObject({ ok: true, up: { locked: true } });
    }

    const again = await rebuild(outcome.up, ctx, ports);
    if (!again.ok) throw new Error(`no link: ${again.problem.id}`);
    expect(again.up.written?.description).toMatchObject({ status: "attached", title: `Up with no link, ${repeats}` });
    // The keys that offer a public Hand to the open lists are still there for its link.
    expect(Object.keys(again.up.listSecrets ?? {})).toEqual(["nostr"]);
    expect(await handsCount()).toBe(count + 1n);
  });

  test.each([
    ["repeats", true, ANVIL_KEYS[8]!],
    ["differs", false, ANVIL_KEYS[5]!],
  ] as const)("the device's store says nothing any more once the raise has left, for an account whose confirmation %s: the Hand and its link come all the same", async (_name, repeats, key) => {
    const double = batchingWallet(key);
    const count = await handsCount();
    const ports = portsOf(double, { repeats });
    const { transaction } = IDBDatabase.prototype;
    const silent = { objectStore: () => ({ put: () => ({}), get: () => ({}) }) } as unknown as IDBTransaction;
    const raiseInSilence = (title: string, on: RaiseContext) =>
      raise(draft(title, 0n), on, {
        ...ports,
        send: (calls, options) =>
          ports.send(calls, {
            ...options,
            onIntent: (intent) => {
              if ("hash" in intent && intent.hash) IDBDatabase.prototype.transaction = () => silent;
              return options.onIntent(intent);
            },
          }),
      });
    try {
      const outcome = await raiseInSilence("A store gone silent", ctx);
      expect(outcome.ok && outcome.up.written?.description).toMatchObject({ status: "attached", title: "A store gone silent" });
      IDBDatabase.prototype.transaction = transaction;

      // The link can't be written either: asked for again, it gets an answer, and never "the copy is lost" for one that is there.
      const bare = await raiseInSilence("Silent, and no link", { ...ctx, site: NOWHERE });
      if (!bare.ok) throw new Error(`not raised: ${bare.problem.id}`);
      const asked = await rebuild(bare.up, { ...ctx, site: NOWHERE }, ports);
      expect(asked).toMatchObject({ ok: true, up: { locked: !repeats } });
      expect(asked.ok && asked.up.written).toBeUndefined();
      IDBDatabase.prototype.transaction = transaction;
      const again = await rebuild(bare.up, ctx, ports);
      expect(again.ok && again.up.written?.description).toMatchObject({ status: "attached", title: "Silent, and no link" });
    } finally {
      IDBDatabase.prototype.transaction = transaction;
    }
    expect(await handsCount()).toBe(count + 2n);
  }, 40_000);

  test("its receipt comes without the contract's record: the raise is still on its way for this device, and the next look finds the Hand", async () => {
    const double = batchingWallet(ANVIL_KEYS[8]!);
    const count = await handsCount();
    const ports = portsOf(double, { repeats: true });
    const outcome = await raise(draft("A receipt cut short", 0n), ctx, {
      ...ports,
      send: async (calls, options) => {
        const result = await ports.send(calls, options);
        return result.ok ? { ...result, receipt: { ...result.receipt, logs: [] } } : result;
      },
    });
    expect(outcome).toMatchObject({ ok: false, problem: { id: "raise.error.lostSight", pending: true }, record: { status: "sent" } });
    const found = await resumeRaise((await unfinished(ctx))!, ctx, (intent, options) => resume(env(), intent, options), double.address);
    expect(found.ok && found.up.raised.hand.handId).toBe(count + 1n);
    expect(await handsCount()).toBe(count + 1n);
  });

  test("the record says the Hand is up only once its link is written: a tab reloaded before that follows the raise, and never opens on an empty form", async () => {
    const double = batchingWallet(ANVIL_KEYS[9]!);
    let left = false;
    const seen: Promise<unknown>[] = [];
    const ports = portsOf(double, { repeats: true });
    const watched: RaiseContext = {
      ...ctx,
      get site() {
        if (left) seen.push(unfinished(ctx).then((record) => record?.status));
        return ctx.site;
      },
    };
    const outcome = await raise(draft("Reloaded while its link is written", 0n), watched, { ...ports, onSent: () => (left = true) });
    expect(outcome.ok && outcome.up.written).toBeDefined();
    expect(await Promise.all(seen)).toEqual(["sent"]);
    expect(await all("hands")).toMatchObject([{ status: "up" }]);
  });
});

describe("the device's store says nothing any more from the moment the wallet is asked", () => {
  /** What `work` comes to before so many of the store's waits have passed. */
  async function inSilence<T>(waits: number, work: () => Promise<T>): Promise<T | "still waiting"> {
    return Promise.race([work(), Bun.sleep(waits * STORE_WAIT_MS + 1_500).then(() => "still waiting" as const)]);
  }
  const { transaction } = IDBDatabase.prototype;
  /** The store is silent from the moment the wallet is asked. */
  const silentOnceAsked = (ports: Ports): Ports => ({
    ...ports,
    send: (calls, options) =>
      ports.send(calls, {
        ...options,
        onIntent: async (intent) => {
          await options.onIntent(intent);
          const nothing = () => ({});
          IDBDatabase.prototype.transaction = () => ({ objectStore: () => ({ put: nothing, get: nothing, getAll: nothing, delete: nothing }) }) as unknown as IDBTransaction;
        },
      }),
  });
  afterEach(() => void (IDBDatabase.prototype.transaction = transaction));

  test("the person declines: the raise ends and says so", async () => {
    const double = batchingWallet(ANVIL_KEYS[1]!, { refuse: true });
    const ports = silentOnceAsked(portsOf(double, { repeats: false }));
    expect(await inSilence(1, () => raise(draft("Declined in silence"), ctx, ports))).toEqual({ ok: false, problem: { id: "common.error.refused", code: "WALLET 4001 · User rejected the request." } });
  }, 20_000);

  test("the wallet's answer is lost, though the Hand went up: the look for it finds the Hand", async () => {
    const double = batchingWallet(ANVIL_KEYS[2]!, { mute: true });
    const count = await handsCount();
    const ports = silentOnceAsked(portsOf(double, { repeats: false }));
    const lost = await inSilence(1, () => raise(draft("Lost in silence"), ctx, ports));
    expect(lost).toMatchObject({ ok: false, problem: { id: "raise.error.unknown", pending: true }, record: { status: "asked" } });
    const { record } = lost as { record: RaiseRecord };
    const found = await inSilence(3, () => resumeRaise(record, ctx, (intent, options) => resume(env(), intent, { ...options, wallet: double.wallet }), double.address));
    expect(found).toMatchObject({ ok: true, up: { raised: { hand: { handId: count + 1n } } } });
    expect(await handsCount()).toBe(count + 1n);

    // The store answers again after a reload: the same Hand with its link, and nothing sent twice.
    IDBDatabase.prototype.transaction = transaction;
    closeDb();
    const again = await resumeRaise((await unfinished(ctx))!, ctx, (intent, options) => resume(env(), intent, { ...options, wallet: double.wallet }), double.address);
    expect(again.ok && again.up.written?.description).toMatchObject({ status: "attached", title: "Lost in silence" });
    expect(await handsCount()).toBe(count + 1n);
  }, 40_000);
});

describe("a raise left in the wallet's window while another tab opens /raise", () => {
  /** A wallet that confirms one send at a time, by a key whose confirmations differ; the raise waits for `open`. */
  const waitingWallet = (key: Hex, window: () => Promise<void>): Double => {
    const double = batchingWallet(key);
    const signer = createWalletClient({ account: privateKeyToAccount(key), chain: foundry, transport: http(chain.rpc) });
    const request = async ({ method, params }: { method: string; params?: unknown }): Promise<unknown> => {
      if (method === "wallet_getCapabilities") return {};
      if (method !== "eth_sendTransaction") return double.wallet.transport.request({ method, params } as never);
      await window();
      const [tx] = params as [{ to: Address; data: Hex }];
      // The nonce is the wallet's own, taken as the person confirms.
      return signer.sendTransaction({ to: tx.to, data: tx.data, gas: 3_000_000n });
    };
    return { ...double, wallet: createWalletClient({ account: double.address, chain: foundry, transport: custom({ request }) }) as SignedInWallet };
  };
  /** Blocks far enough apart that a wait for a send ends in a dozen of them. */
  const later = async () => {
    await rpc("evm_increaseTime", [20]);
    await mine();
  };

  test("that tab calls it dropped, the person confirms after all: the link still comes back after a reload", async () => {
    const key = ANVIL_KEYS[3]!;
    let verdict: Awaited<ReturnType<typeof resumeRaise>> | undefined;
    const double = waitingWallet(key, async () => {
      // The same account sends something else first, and its nonce is gone.
      const account = privateKeyToAccount(key);
      const hash = await createWalletClient({ account, chain: foundry, transport: http(chain.rpc) }).sendTransaction({ to: account.address, value: 0n });
      await client.waitForTransactionReceipt({ hash });
      // The other tab finds the unfinished raise and follows it to the end of its wait.
      const found = await unfinished(ctx);
      verdict = await resumeRaise(found!, ctx, (intent, options) => resume(env(undefined, later), intent, options));
    });
    const outcome = await raise(draft("A raise confirmed late", 0n), ctx, portsOf(double, { repeats: false }));
    expect(verdict).toEqual({ ok: false, problem: { id: "raise.error.dropped" } });
    if (!outcome.ok) throw new Error(`not raised: ${outcome.problem.id}`);
    expect(outcome.up.locked).toBe(true);

    closeDb(); // the reload, before the link was saved
    const kept = await unfinished(ctx);
    expect(kept).toMatchObject({ status: "up", title: "A raise confirmed late" });
    const again = await resumeRaise(kept!, ctx, () => Promise.reject(new Error("an up hand needs no look")));
    expect(again.ok && again.up.written?.address).toBe(outcome.up.written!.address);
  });

  test("that tab calls it dropped between the hash and the block: the copy is there again once the raise is up", async () => {
    const double = waitingWallet(ANVIL_KEYS[3]!, async () => undefined);
    const ports = portsOf(double, { repeats: false });
    const outcome = await raise(draft("A raise dropped too soon", 0n), ctx, {
      ...ports,
      send: async (calls, options) => {
        const result = await ports.send(calls, options);
        await resumeRaise((await unfinished(ctx))!, ctx, async (intent) => ({ ok: false, reason: "dropped", step: 0, sent: [], intent }));
        expect(await lockedIntents()).toEqual([]);
        return result;
      },
    });
    if (!outcome.ok) throw new Error(`not raised: ${outcome.problem.id}`);
    expect(await openSeed(outcome.up.record.intent)).toMatch(/^0x[0-9a-f]{32}$/);
  });
});

describe("a public Hand's keys for the open lists", () => {
  test("a build with a list gets one per kind for a public Hand, in memory only; never for an unlisted Hand, never without a list", async () => {
    const posting: RaiseContext = { ...ctx, lists: ["bitsocial"] };
    const raiseAs = async (key: Hex, mode: Draft["mode"], context: RaiseContext, repeats: boolean) => {
      const double = batchingWallet(key);
      double.report("landed");
      const outcome = await raise({ ...draft(`A ${mode} hand`, 0n), mode }, context, portsOf(double, { repeats }));
      if (!outcome.ok) throw new Error(`not raised: ${outcome.problem.id}`);
      return outcome.up;
    };
    const up = await raiseAs(ANVIL_KEYS[4]!, "public", posting, true);
    expect(up.listSecrets?.bitsocial).toMatch(/^0x[0-9a-f]{64}$/);
    // Fresh for an account whose confirmations differ, and still one per Hand.
    const locked = await raiseAs(ANVIL_KEYS[5]!, "public", posting, false);
    expect(locked.listSecrets?.bitsocial).toMatch(/^0x[0-9a-f]{64}$/);
    expect(locked.listSecrets?.bitsocial).not.toBe(up.listSecrets?.bitsocial);
    // Nothing the device keeps holds it.
    const kept = JSON.stringify(await all("hands"));
    expect(kept).not.toContain(up.listSecrets!.bitsocial!.slice(2));
    expect(kept).not.toContain(locked.listSecrets!.bitsocial!.slice(2));
    expect((await raiseAs(ANVIL_KEYS[4]!, "unlisted", posting, true)).listSecrets).toBeUndefined();
    expect((await raiseAs(ANVIL_KEYS[4]!, "public", ctx, true)).listSecrets).toBeUndefined();
  });
});

describe("details that repeat the title", () => {
  test.each(["public", "unlisted", "hidden"] as const)("%s: the Hand goes up with a link that opens to both", async (mode) => {
    const double = batchingWallet(ANVIL_KEYS[6]!);
    double.report("landed");
    const same = { title: `Who can lend a ladder, ${mode}?`, content: `Who can lend a ladder, ${mode}?` };
    const outcome = await raise({ ...draft(same.title, 0n), ...same, mode }, ctx, portsOf(double, { repeats: true }));
    if (!outcome.ok) throw new Error(`not raised: ${outcome.problem.id}`);
    const opened = await openAddress(outcome.up.written!.address, async () => outcome.up.raised.hand, ctx.options);
    expect(readDescription(opened)).toMatchObject({ status: "attached", ...same });
  });
});

describe("words that do not fit", () => {
  test("are refused before the account is asked anything, and no hand number is spent", async () => {
    const double = batchingWallet(ANVIL_KEYS[1]!);
    const ports: Ports = {
      ...portsOf(double, { repeats: true }),
      signKeys: { text: () => Promise.reject(new Error("the account must not be asked for the keys")), typed: () => Promise.reject(new Error("the account must not be asked for the keys")) },
      send: () => Promise.reject(new Error("nothing may be sent")),
    };
    expect(await raise(draft("т".repeat(161)), ctx, ports)).toEqual({
      ok: false,
      problem: { id: "raise.what.tooLong", values: { n: "161", max: "160" }, nothingSent: true },
    });
    expect(await raise({ ...draft("A title"), content: "д".repeat(1001) }, ctx, ports)).toEqual({
      ok: false,
      problem: { id: "raise.details.tooLong", values: { n: "1001", max: "1000" }, nothingSent: true },
    });
    // A public hand whose words would stand before # in an address no server takes.
    const far = { ...ctx, site: `https://${"a".repeat(2000)}.example` };
    expect(await raise({ ...draft("🙌".repeat(160)), content: "🙏".repeat(1000), mode: "public" }, far, ports)).toEqual({
      ok: false,
      problem: { id: "raise.who.tooLong", nothingSent: true },
    });
    expect(await all("hands")).toEqual([]);
    expect(await bookOf(double.address)).toBeUndefined();
    expect(double.batches()).toBe(0);
  });
});

describe("gas paid in USDC", () => {
  test("with no ETH the balance must hold the reward and the cost in USDC, said before the account is asked anything; ETH is not asked for", async () => {
    const double = batchingWallet(ANVIL_KEYS[1]!);
    const steps: string[] = [];
    const ports: Ports = {
      ...portsOf(double, { repeats: true }),
      signKeys: { text: () => Promise.reject(new Error("the account must not be asked for the keys")), typed: () => Promise.reject(new Error("the account must not be asked for the keys")) },
      send: () => Promise.reject(new Error("nothing may be sent")),
      onStep: (step) => void steps.push(step),
      usdcGas: { gasUsdc: 5_000n },
    };
    const held = await balance(double.address);
    const noEth = { ...ctx, client: { ...ctx.client, getBalance: async () => 0n } as typeof ctx.client };
    expect(await raise(draft("A ride to the airport", held), noEth, ports)).toEqual({
      ok: false,
      problem: { id: "raise.error.shortUsdc", amount: held, gas: 5_000n },
    });
    // A raise the balance cannot pay for cannot be priced, so the screen has no cost to hand over:
    // the sentence names the reward and says "a little more", never "$0 for the cost".
    const more = held + 1n;
    for (const usdcGas of [{}, { gasUsdc: 0n }]) {
      expect(await raise(draft("A ride to the airport", more), ctx, { ...ports, usdcGas })).toEqual({
        ok: false,
        problem: { id: "raise.error.shortUsdcSome", amount: more },
      });
    }
    expect(steps).toEqual([]);
    expect(await bookOf(double.address)).toBeUndefined();
  });
});
