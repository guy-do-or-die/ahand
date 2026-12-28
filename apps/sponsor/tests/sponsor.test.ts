import { describe, expect, test } from "bun:test";

import { aHandCoreAbi } from "@ahand/abi";
import { concat, encodeFunctionData, HttpRequestError, numberToHex, RpcRequestError, zeroAddress, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { refusedByNode, viemChain, type SponsorChain } from "../src/chain.ts";
import { checkSettings, configOf, DAY_ETH } from "../src/config.ts";
import { privyLogin } from "../src/login.ts";
import { EXECUTE, MAX_CALL_GAS, MAX_SUFFIX, PASS_GAS, paidFor, RAISE_GAS, readOp, THANK_GAS, thankGas } from "../src/rules.ts";
import { HAND_HAD, MAX_BODY, MOST_GWEI, needOf, NO_FREE_HAND, PERSON_HAD, sponsorFunction, TOP_UP_LEAST_GWEI, type SponsorConfig } from "../src/sponsor.ts";
import { dayKey, freeKey, lastingMarkOf, NONCE, RAISES_PER_DAY } from "../src/store.ts";
import { memoryStore } from "./store.ts";

/**
 * The sponsor server over a chain that answers from here: what it takes, what it refuses before it
 * asks anybody, the day's bounds, and the three ways a sending ends. The same handler over the real
 * EntryPoint, account and Core is apps/web/tests/sponsor-fork.ts.
 */

const CORE: Address = "0x00000000000000000000000000000000000000c0";
const ENTRY_POINT: Address = "0x00000000000000000000000000000000000000e9";
const PERSON: Address = "0x00000000000000000000000000000000000000a1";
const HASH = `0x${"0f".repeat(32)}` as Hex;
const WORD = `0x${"11".repeat(32)}` as Hex;
const NOW = Date.parse("2026-12-21T12:00:00Z");

const raise = (reward = 0n) =>
  encodeFunctionData({ abi: aHandCoreAbi, functionName: "raise", args: [zeroAddress, reward, 2_000_000_000, PERSON, 250, 7_000, WORD] });
const thank = (handId = 7n) =>
  encodeFunctionData({
    abi: aHandCoreAbi,
    functionName: "thank",
    args: [handId, [], { give: { signer: CORE, payee: CORE, claimBps: 10_000, routeHash: WORD, dataHash: WORD }, keySig: WORD, giverSig: WORD }, WORD],
  });
const execute = (data: Hex, target = CORE, value = 0n) => encodeFunctionData({ abi: EXECUTE, functionName: "execute", args: [target, value, data] });
const wire = (more: Record<string, unknown> = {}) => ({
  sender: PERSON,
  nonce: "0x0",
  callData: execute(raise()),
  callGasLimit: "0x493e0",
  verificationGasLimit: "0x186a0",
  preVerificationGas: "0x0",
  maxFeePerGas: "0x0",
  maxPriorityFeePerGas: "0x0",
  signature: `0x${"22".repeat(65)}`,
  ...more,
});

function chainOf(more: Partial<SponsorChain> = {}) {
  const sent: Parameters<SponsorChain["send"]>[0][] = [];
  const chain: SponsorChain = {
    chainId: 8453,
    // One operation, one hash: told apart by its signature here.
    hashOf: (op) => `0x${op.signature!.slice(2, 66)}`,
    hand: async () => ({ raiser: PERSON, reward: 0n }),
    delegation: async () => ({}),
    tryOut: async () => ({ gas: 400_000n, data: "0x1234" }),
    price: async () => ({ maxFeePerGas: 7_000_000n, maxPriorityFeePerGas: 1n, most: 3_000_000_000_000n, held: 10n ** 16n }),
    held: async () => 10n ** 16n,
    balanceOf: async () => 0n,
    codeOf: async () => false,
    transferPrice: async () => ({ maxFeePerGas: 7_000_000n, maxPriorityFeePerGas: 1n, most: 21_000n * 7_000_000n, l1: 0n }),
    nonce: async () => 5,
    send: async (tx) => {
      sent.push(tx);
      return "sent";
    },
    ...more,
  };
  return { chain, sent };
}

function server(chainMore: Partial<SponsorChain> = {}, more: Partial<SponsorConfig> = {}) {
  const { chain, sent } = chainOf(chainMore);
  const store = memoryStore();
  const lines: string[] = [];
  const handle = sponsorFunction({
    core: CORE,
    entryPoint: ENTRY_POINT,
    whoAsks: async (token) => (token.startsWith("good") ? `did:${token}` : undefined),
    whoFarcaster: async (token) => (token.startsWith("fid") ? Number(token.slice(3)) : undefined),
    dayGwei: 100_000,
    now: () => NOW,
    log: (line) => void lines.push(line),
    paying: { chain, store: store.command, secret: "s" },
    ...more,
  });
  const ask = async (body: unknown, token: string | undefined = "good") => {
    const answer = await handle(new Request("https://site.example/api/sponsor", { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {}, body: typeof body === "string" ? body : JSON.stringify(body) }));
    return { status: answer.status, ...(answer.status === 200 ? ((await answer.json()) as { result?: unknown; error?: { code: number; message: string } }) : {}) };
  };
  const send = (op: unknown, token?: string, to: unknown = ENTRY_POINT) => ask({ jsonrpc: "2.0", id: 1, method: "eth_sendUserOperation", params: [op, to] }, token);
  const openTo = async () => (await (await handle(new Request("https://site.example/api/sponsor"))).json()) as { raise: boolean; thank: boolean };
  const open = async () => (await openTo()).raise;
  /** Free Hands of an address not yet thanked for, as raises paid on days before would leave them. */
  const raised = (count = 1, address: Address = PERSON) => store.values.set(freeKey(lastingMarkOf("s", "address", address.toLowerCase())), String(count));
  const freeHandsOf = (address: Address = PERSON) => Number(store.values.get(freeKey(lastingMarkOf("s", "address", address.toLowerCase()))) ?? 0);
  const topUp = (address: unknown, token?: string, what: unknown = "raise") => ask({ jsonrpc: "2.0", id: 2, method: "ahand_topUp", params: [address, what] }, token);
  return { handle, ask, send, open, openTo, sent, store, lines, raised, freeHandsOf, topUp };
}
const withFree = <T extends { raised: (count?: number) => void }>(it: T, count = 1): T => (it.raised(count), it);
const signed = (i: number) => ({ signature: `0x${i.toString(16).padStart(64, "0")}${"33".repeat(33)}` });

describe("what aHand pays for", () => {
  const paid = (more: Record<string, unknown>) => paidFor(readOp(wire(more))!, CORE);

  test("a raise with no reward and a thanks, with a Builder Code after either", () => {
    expect(paid({})).toEqual({ action: "raise" });
    expect(paid({ callData: execute(thank()) })).toEqual({ action: "thank", handId: 7n });
    expect(paid({ callData: concat([execute(raise()), `0x${"80".repeat(MAX_SUFFIX)}`]) })).toEqual({ action: "raise" });
  });

  test("a thanks may use more with each pass, up to a bound", () => {
    expect([thankGas(0), thankGas(3), thankGas(100)]).toEqual([THANK_GAS, THANK_GAS + 3n * PASS_GAS, MAX_CALL_GAS]);
  });

  test("nothing else", () => {
    const others: [Record<string, unknown>, RegExp][] = [
      [{ callData: execute(raise(1n)) }, /reward/],
      [{ callData: execute(raise(), PERSON) }, /not a call to Core/],
      [{ callData: execute(raise(), CORE, 1n) }, /ether/],
      [{ callData: execute("0x") }, /not a raise/],
      [{ callData: execute("0x12345678") }, /not a raise/],
      [{ callData: execute(encodeFunctionData({ abi: aHandCoreAbi, functionName: "fund", args: [1n, 1n] })) }, /not a raise/],
      [{ callData: execute(encodeFunctionData({ abi: aHandCoreAbi, functionName: "refund", args: [1n] })) }, /not a raise/],
      [{ callData: execute(concat([raise(), "0x00"])) }, /loose/],
      [{ callData: raise() }, /not one call/],
      [{ callData: concat([execute(raise()), `0x${"80".repeat(MAX_SUFFIX + 1)}`]) }, /not one call/],
      [{ callData: `0x${"00".repeat(8_193)}` }, /too long/],
      [{ callGasLimit: numberToHex(RAISE_GAS + 1n) }, /too high/],
      [{ callData: execute(thank()), callGasLimit: numberToHex(THANK_GAS + 1n) }, /too high/],
      [{ verificationGasLimit: "0x186a1" }, /too high/],
      [{ maxFeePerGas: "0x1" }, /fee/],
      [{ maxPriorityFeePerGas: "0x1" }, /fee/],
      [{ preVerificationGas: "0x1" }, /fee/],
      [{ nonce: numberToHex(1n << 64n) }, /key/],
      [{ signature: `0x${"22".repeat(64)}` }, /signature/],
    ];
    for (const [more, why] of others) expect({ more, why: (paid(more) as { refused?: string }).refused }).toEqual({ more, why: expect.stringMatching(why) });
  });

  test("an operation with anything unread in it is not read at all", () => {
    const auth = { address: PERSON, chainId: "0x2105", nonce: "0x0", r: WORD, s: WORD, yParity: "0x0" };
    expect(readOp(wire({ factory: "0x7702", factoryData: "0x", eip7702Auth: auth }))).toMatchObject({ factory: "0x7702", authorization: { address: PERSON, chainId: 8453, nonce: 0, yParity: 0 } });
    const bad: unknown[] = [
      null,
      [],
      "0x",
      wire({ paymaster: PERSON }),
      wire({ paymasterData: "0x" }),
      wire({ initCode: "0x" }),
      wire({ sender: "0x1" }),
      wire({ nonce: 0 }),
      wire({ nonce: `0x${"1".repeat(65)}` }),
      wire({ callData: "0x123" }),
      wire({ signature: undefined }),
      wire({ factory: "0x7702" }),
      wire({ eip7702Auth: auth }),
      wire({ factory: PERSON, eip7702Auth: auth }),
      wire({ factory: "0x7702", factoryData: "0x01", eip7702Auth: auth }),
      wire({ factory: "0x7702", eip7702Auth: { ...auth, yParity: "0x2" } }),
      wire({ factory: "0x7702", eip7702Auth: { ...auth, more: 1 } }),
    ];
    for (const value of bad) expect({ value, op: readOp(value) }).toEqual({ value, op: undefined });
  });
});

describe("the server", () => {
  test("sends a good operation once, and counts it", async () => {
    const { send, sent, store, open } = server();
    expect(await open()).toBe(true);
    const answer = await send(wire(signed(1)));
    expect(answer).toMatchObject({ status: 200, result: signed(1).signature.slice(0, 66) });
    expect(sent).toEqual([{ data: "0x1234", gas: 400_000n, nonce: 5, maxFeePerGas: 7_000_000n, maxPriorityFeePerGas: 1n }]);
    expect(await send(wire(signed(1)))).toMatchObject({ status: 200, result: answer.result });
    expect(sent).toHaveLength(1);
    // Once it is in a block a trial of it fails, and it was sent all the same: today, and tomorrow.
    for (const later of [0, 86_400_000]) {
      const after = server({ tryOut: async () => ({ refused: "EntryPoint refuses the operation" }) }, { now: () => NOW + later });
      for (const [key, day] of store.days) after.store.days.set(key, day);
      expect(await after.send(wire(signed(1)))).toMatchObject({ status: 200, result: answer.result });
      expect(after.sent).toEqual([]);
    }
    expect(store.days.get(dayKey("2026-12-21"))!.get("spent")).toBe(3_000);
  });

  test("keeps no name, no address and no two marks that are alike", async () => {
    const { send, store, lines } = server();
    await send(wire(signed(1)));
    await send(wire({ ...signed(2), callData: execute(thank()) }));
    const kept = [...store.days.values()].flatMap((day) => [...day.keys()]);
    expect(kept.filter((key) => /^(person|address|op):[0-9a-f]{32}$/.test(key))).toHaveLength(4);
    // A thanks is kept under its Hand's mark, holding the operation's: neither names the Hand nor the operation.
    const hands = [...store.values].filter(([key]) => key.startsWith("ahand:sponsor:hand:"));
    expect(hands.map(([key, value]) => [/^ahand:sponsor:hand:[0-9a-f]{32}$/.test(key), /^op:[0-9a-f]{32}$/.test(value)])).toEqual([[true, true]]);
    // An address's free Hands are a count under its lasting mark, which is not its day's.
    const free = [...store.values].filter(([key]) => key.startsWith("ahand:sponsor:address:"));
    expect(free.map(([key, value]) => [/^ahand:sponsor:address:[0-9a-f]{32}$/.test(key), value])).toEqual([[true, "0"]]);
    expect(kept).not.toContain(free[0]![0].slice("ahand:sponsor:".length));
    expect(JSON.stringify([kept.filter((key) => key !== "spent"), hands, free, lines])).not.toMatch(/did:|good|0x|a1|:7\b/i);
  });

  test("what does not belong here ends before anybody is asked", async () => {
    const never = () => Promise.reject(new Error("asked"));
    const { send, ask, handle, lines } = server({ hand: never, delegation: never, tryOut: never, price: never }, { whoAsks: never });
    expect((await send(wire({ callData: execute(raise(1n)) }))).error?.message).toBe("the Hand has a reward");
    expect((await send(wire(), "good", PERSON)).error?.message).toBe("another EntryPoint");
    expect((await send({ ...wire(), more: 1 })).error?.message).toMatch(/not an operation/);
    expect((await ask("{")).error?.code).toBe(-32700);
    expect((await ask([1])).error?.code).toBe(-32600);
    expect((await ask("x".repeat(MAX_BODY + 1))).error?.message).toBe("the request is too long");
    expect((await ask({ id: 1, method: "eth_call" })).error?.code).toBe(-32601);
    for (const method of ["eth_getUserOperationReceipt", "eth_getUserOperationByHash"]) expect(await ask({ id: 1, method, params: [HASH] }, undefined)).toMatchObject({ status: 200, result: null });
    expect((await handle(new Request("https://site.example/api/sponsor", { method: "PUT" }))).status).toBe(405);
    expect((await handle(new Request("https://site.example/api/other"))).status).toBe(404);
    expect(lines.some((line) => line.includes("a check failed"))).toBe(false);
  });

  test("a login that is not good, a reward, another's Hand, a delegation or a call that would fail: refused, and the day untouched", async () => {
    const cases: [ReturnType<typeof server>, unknown, string | undefined, string][] = [
      [server(), wire(), "bad", "nobody is logged in"],
      [withFree(server({ hand: async () => ({ raiser: PERSON, reward: 1n }) })), wire({ callData: execute(thank()) }), "good", "the Hand has a reward"],
      [withFree(server({ hand: async () => ({ raiser: CORE, reward: 0n }) })), wire({ callData: execute(thank()) }), "good", "the Hand is another's"],
      [server({ delegation: async () => ({ refused: "no" }) }), wire(), "good", "no"],
      [server({ tryOut: async () => ({ refused: "the call would fail" }) }), wire(), "good", "the call would fail"],
      [server({ price: async () => ({ maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, most: 2n, held: 1n }) }), wire(), "good", "nothing is left to pay with"],
      [server({ price: async () => ({ maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, most: BigInt(MOST_GWEI + 1) * 1_000_000_000n, held: 10n ** 18n }) }), wire(), "good", "the network is too dear now"],
      [server({ tryOut: () => Promise.reject(new Error("down")) }), wire(), "good", "the checks could not be made"],
    ];
    for (const [{ send, sent, store }, op, token, why] of cases) {
      expect((await send(op, token)).error?.message).toBe(why);
      expect(sent).toEqual([]);
      expect(store.days.size).toBe(0);
    }
  });

  const someone = (i: number): Address => `0x${String(i).padStart(40, "0")}`;
  const thankFor = (i: number, handId: bigint) => wire({ ...signed(i), callData: execute(thank(handId)) });

  test("one raise a day for a login, and one for an address", async () => {
    expect(RAISES_PER_DAY).toBe(1);
    // The same login from another address, and another login from the same address: the second raise is refused.
    for (const second of [{ op: wire({ ...signed(2), sender: someone(2) }), token: "good1" }, { op: wire(signed(2)), token: "good2" }]) {
      const { send, sent } = server();
      expect((await send(wire(signed(1)), "good1")).error).toBeUndefined();
      expect((await send(second.op, second.token)).error).toEqual({ code: -32505, message: PERSON_HAD });
      expect(sent).toHaveLength(1);
    }
    // Another login from another address has a raise of its own, and the next day the first has one again.
    const { send, sent, store } = server();
    expect((await send(wire(signed(1)), "good1")).error).toBeUndefined();
    expect((await send(wire({ ...signed(2), sender: someone(2) }), "good2")).error).toBeUndefined();
    const tomorrow = server({}, { now: () => NOW + 86_400_000 });
    for (const [key, day] of store.days) tomorrow.store.days.set(key, day);
    expect((await tomorrow.send(wire(signed(3)), "good1")).error).toBeUndefined();
    expect([sent.length, tomorrow.sent.length]).toEqual([2, 1]);
  });

  test("after the day's raise, the thanks for one's own free Hand is still paid for", async () => {
    const { send, sent, store } = server();
    expect((await send(wire(signed(1)), "good1")).error).toBeUndefined();
    expect((await send(thankFor(2, 7n), "good1")).error).toBeUndefined();
    // And for another free Hand of one's own, raised on another day: a thanks is counted by its Hand, not by the day.
    const tomorrow = server({}, { now: () => NOW + 86_400_000 });
    for (const [key, day] of store.days) tomorrow.store.days.set(key, day);
    for (const [key, value] of store.values) tomorrow.store.values.set(key, value);
    expect((await tomorrow.send(wire(signed(3)), "good1")).error).toBeUndefined();
    const later = server({}, { now: () => NOW + 3 * 86_400_000 });
    for (const [key, value] of tomorrow.store.values) later.store.values.set(key, value);
    expect((await later.send(thankFor(4, 8n), "good1")).error).toBeUndefined();
    expect([sent.length, tomorrow.sent.length, later.sent.length]).toEqual([2, 1, 1]);
  });

  test("no more thanks are paid than raises were: Hands with no reward raised at one's own cost are thanked for at one's own cost too", async () => {
    // One login, many Hands of its own with no reward raised without aHand, a thanks for each: none is paid.
    const { send, sent, freeHandsOf, openTo } = server();
    for (const i of [1, 2, 3]) expect((await send(thankFor(i, BigInt(i)), "good1")).error).toEqual({ code: -32500, message: NO_FREE_HAND });
    expect(sent).toEqual([]);
    // One free raise: one thanks, for whichever of the address's Hands, and the next is refused again.
    expect((await send(wire(signed(4)), "good1")).error).toBeUndefined();
    expect(freeHandsOf()).toBe(1);
    expect((await send(thankFor(5, 5n), "good1")).error).toBeUndefined();
    expect(freeHandsOf()).toBe(0);
    for (const [i, token] of [[6, "good1"], [7, "good2"]] as const) expect((await send(thankFor(i, BigInt(i)), token)).error?.message).toBe(NO_FREE_HAND);
    expect(sent).toHaveLength(2);
    // The day is not used up by them: another person's free raise is still paid.
    expect(await openTo()).toEqual({ raise: true, thank: true });
    expect((await send(wire({ ...signed(8), sender: someone(8) }), "good8")).error).toBeUndefined();
  });

  test("a free Hand's count follows what was certainly sent: a raise the network refused gives none, a thanks it refused gives it back", async () => {
    let refuse = true;
    const { send, sent, freeHandsOf } = server({ send: async (tx) => (refuse ? "refused" : (sent.push(tx), "sent")) });
    expect((await send(wire(signed(1)))).error?.message).toBe("the network did not take it");
    expect(freeHandsOf()).toBe(0);
    expect((await send(thankFor(2, 7n))).error?.message).toBe(NO_FREE_HAND);
    refuse = false;
    expect((await send(wire(signed(3)), "good2")).error).toBeUndefined();
    refuse = true;
    expect((await send(thankFor(4, 7n))).error?.message).toBe("the network did not take it");
    expect(freeHandsOf()).toBe(1);
    refuse = false;
    expect((await send(thankFor(5, 7n))).error).toBeUndefined();
    expect(freeHandsOf()).toBe(0);
  });

  test("one thanks for a Hand: a second, by the same login or another, is refused", async () => {
    const { send, sent } = withFree(server(), 3);
    expect((await send(thankFor(1, 7n), "good1")).error).toBeUndefined();
    for (const token of ["good1", "good2"]) expect((await send(thankFor(2, 7n), token)).error).toEqual({ code: -32500, message: HAND_HAD });
    expect(sent).toHaveLength(1);
  });

  test("a thanks lost on its way and pressed again is not paid for twice; one the network refused may be", async () => {
    // Perhaps sent: the app was told nothing (502), and the person presses again, which signs another operation.
    const tried: unknown[] = [];
    const lost = withFree(server({ send: async (tx) => (tried.push(tx), "unknown" as const) }), 3);
    expect(await lost.send(thankFor(1, 7n))).toEqual({ status: 502 });
    expect((await lost.send(thankFor(2, 7n))).error?.message).toBe(HAND_HAD);
    // The same operation again is on its way as far as this server knows: its hash, and nothing sent.
    expect((await lost.send(thankFor(1, 7n))).result).toBe(signed(1).signature.slice(0, 66));
    // The next day too.
    const tomorrow = server({}, { now: () => NOW + 86_400_000 });
    for (const [key, value] of lost.store.values) tomorrow.store.values.set(key, value);
    expect((await tomorrow.send(thankFor(3, 7n))).error?.message).toBe(HAND_HAD);
    expect([tried.length, tomorrow.sent.length]).toEqual([1, 0]);
    // Certainly not sent: the Hand's room is given back, and the next press is paid for.
    let first = true;
    const went: unknown[] = [];
    const refused = withFree(server({ send: async (tx) => (first ? ((first = false), "refused" as const) : (went.push(tx), "sent" as const)) }));
    expect((await refused.send(thankFor(1, 7n))).error?.message).toBe("the network did not take it");
    expect((await refused.send(thankFor(2, 7n))).error).toBeUndefined();
    expect(went).toHaveLength(1);
  });

  test("a day has a bound for everybody", async () => {
    const small = server({}, { dayGwei: 5_000 });
    expect((await small.send(wire(signed(1)), "good1")).error).toBeUndefined();
    expect((await small.send(wire({ ...signed(2), sender: CORE }), "good2")).error?.message).toBe("the day is full");
    expect(await small.open()).toBe(false);
  });

  test("a day full of raises still has room for thanks, and thanks too have an end", async () => {
    const { send, sent, openTo } = withFree(server({}, { dayGwei: 15_000 }), 3);
    const raiseBy = (i: number) => send(wire({ ...signed(i), sender: someone(i) }), `good${i}`);
    for (const i of [1, 2, 3]) expect((await raiseBy(i)).error).toBeUndefined();
    expect((await raiseBy(4)).error?.message).toBe("the day is full");
    expect(await openTo()).toEqual({ raise: false, thank: true });
    for (const i of [5, 6]) expect((await send(thankFor(i, BigInt(i)))).error).toBeUndefined();
    expect((await send(thankFor(7, 7n))).error?.message).toBe("the day is full");
    expect(sent).toHaveLength(5);
  });

  test("closed to new Hands (SPONSOR_RAISES=off), it still pays for the thanks of free Hands, and only for them", async () => {
    const off = configOf({ chainId: 8453, rpcUrls: ["https://rpc.example"], core: CORE, privyAppId: "app1" }, { SPONSOR_RAISES: "off" });
    const { send, sent, openTo } = withFree(server({}, { raisesGwei: off.raisesGwei }));
    expect(await openTo()).toEqual({ raise: false, thank: true });
    expect((await send(wire(signed(1)))).error?.message).toBe("new Hands are not paid for now");
    expect((await send(wire({ ...signed(2), callData: execute(thank()) }))).error).toBeUndefined();
    expect(sent).toHaveLength(1);
    const funded = withFree(server({ hand: async () => ({ raiser: PERSON, reward: 1n }) }, { raisesGwei: off.raisesGwei }));
    expect((await funded.send(wire({ ...signed(3), callData: execute(thank()) }))).error?.message).toBe("the Hand has a reward");
  });

  test("refused by the network: said as such, and the room given back; perhaps sent: never called refused, and the room stays", async () => {
    const no = server({ send: async () => "refused" });
    expect((await no.send(wire(signed(1)))).error?.message).toBe("the network did not take it");
    expect(no.store.days.get(dayKey("2026-12-21"))!.get("spent")).toBe(0);
    expect(no.store.values.has(NONCE)).toBe(false);
    for (const send of [async () => "unknown" as const, () => Promise.reject(new Error("lost"))]) {
      const maybe = server({ send });
      expect(await maybe.send(wire(signed(1)))).toEqual({ status: 502 });
      expect(maybe.store.days.get(dayKey("2026-12-21"))!.get("spent")).toBe(3_000);
      // Asked again, it is on its way as far as this server knows.
      expect((await maybe.send(wire(signed(1)))).result).toBeDefined();
    }
  });

  test("slow checks end before anything is counted or sent", async () => {
    let at = NOW;
    const { send, sent, store } = server({ tryOut: async () => ((at += 13_000), { gas: 1n, data: "0x" }) }, { now: () => at });
    expect((await send(wire(signed(1)))).error?.message).toBe("the checks took too long");
    expect([sent, store.days.size]).toEqual([[], 0]);
  });

  test("a turn that ran out sends nothing", async () => {
    const { send, sent, store } = server({ nonce: async () => (store.values.set("ahand:sponsor:turn", "another's"), 5) });
    expect((await send(wire(signed(1)))).error?.message).toBe("the network did not take it");
    expect(sent).toEqual([]);
    expect(store.values.get("ahand:sponsor:turn")).toBe("another's");
  });

  test("after one that was perhaps sent, the next uses the chain's own count: no gap is left", async () => {
    let first = true;
    const { send, sent } = server({ send: async (tx) => (sent.push(tx), first ? ((first = false), "unknown") : "sent") });
    await send(wire(signed(1)));
    await send(wire({ ...signed(2), sender: CORE }), "good2");
    expect(sent.map((tx) => tx.nonce)).toEqual([5, 5]);
  });

  test("raises leave a day's bound in the account, and thanks may take it", async () => {
    const held = 100_000n * 10n ** 9n + 2_000n * 10n ** 9n;
    const { send, openTo, sent } = withFree(server({ held: async () => held, price: async () => ({ maxFeePerGas: 7_000_000n, maxPriorityFeePerGas: 1n, most: 3_000_000_000_000n, held }) }));
    expect(await openTo()).toEqual({ raise: false, thank: true });
    expect((await send(wire(signed(1)))).error?.message).toBe("nothing is left to pay with");
    expect((await send(wire({ ...signed(2), callData: execute(thank()) }))).error).toBeUndefined();
    expect(sent.length).toBe(1);
  });

  test("however many ask whether it is open, one reading answers them", async () => {
    let read = 0;
    const { open } = server({ held: async () => (read++, 10n ** 16n) });
    expect(new Set(await Promise.all(Array.from({ length: 20 }, open)))).toEqual(new Set([true]));
    expect(read).toBe(1);
  });

  test("a reading that failed is not kept: the next one who asks is told how it is", async () => {
    let down = true;
    const { open } = server({ held: async () => { if (down) throw new Error("no node"); return 10n ** 16n; } });
    expect(await open()).toBe(false);
    down = false;
    expect(await open()).toBe(true);
  });

  test("two at once take turns, each with a nonce of its own", async () => {
    const { send, sent } = server();
    await Promise.all([send(wire({ ...signed(1), sender: CORE }), "good1"), send(wire(signed(2)), "good2")]);
    expect(sent.map((tx) => tx.nonce).toSorted()).toEqual([5, 6]);
  });

  test("with no key or no store it is closed, and says so", async () => {
    const { send, open } = server({}, { paying: undefined });
    expect(await open()).toBe(false);
    expect((await send(wire())).error?.message).toBe("nothing is paid here");
  });
});

describe("the settings", () => {
  const settings = { chainId: 8453, rpcUrls: ["https://rpc.example"], core: CORE, privyAppId: "app1" };
  const env = { SPONSOR_KEY: "11".repeat(32), SPONSOR_REDIS_REST_URL: "https://store.example", SPONSOR_REDIS_REST_TOKEN: "t" };

  test("a key and a store are needed to pay, and a day has a bound of its own", () => {
    expect(configOf(checkSettings(settings), env).paying).toBeDefined();
    expect(configOf(settings as never, env).dayGwei).toBe(DAY_ETH * 1e9);
    expect(configOf(settings as never, { ...env, SPONSOR_DAY_ETH: "0.002" }).dayGwei).toBe(2_000_000);
    expect(configOf(settings as never, env).raisesGwei).toBeUndefined();
    expect(configOf(settings as never, { ...env, SPONSOR_RAISES: "Off" })).toMatchObject({ raisesGwei: 0, dayGwei: DAY_ETH * 1e9 });
    for (const less of [{ SPONSOR_KEY: undefined }, { SPONSOR_KEY: "short" }, { SPONSOR_REDIS_REST_URL: "" }, { SPONSOR_REDIS_REST_URL: undefined, UPSTASH_REDIS_REST_URL: "https://counts.example", UPSTASH_REDIS_REST_TOKEN: "t" }, { SPONSOR_DAY_ETH: "1" }, { SPONSOR_DAY_ETH: "-1" }, { SPONSOR_DAY_ETH: "much" }]) {
      expect({ less, paying: configOf(settings as never, { ...env, ...less }).paying }).toEqual({ less, paying: undefined });
    }
  });

  test("a wrong key is told of without being told", () => {
    const lines: string[] = [];
    configOf(settings as never, { ...env, SPONSOR_KEY: "not-a-key-but-secret" }, (line) => void lines.push(line));
    expect(lines).toEqual(["sponsor: SPONSOR_KEY is not 32 bytes of hex"]);
  });

  test("anything missing stops the function as it starts", () => {
    for (const less of [{ chainId: 1 }, { rpcUrls: [] }, { core: "0x1" }, { privyAppId: "a/b" }]) expect(() => checkSettings({ ...settings, ...less })).toThrow("sponsor");
  });
});

describe("the login", () => {
  test("a token of this app's, signed by a key Privy serves, says who; any other says nobody", async () => {
    const make = async (kid: string) => ({ kid, pair: (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair });
    const [own, other] = [await make("own"), await make("other")];
    let asked = 0;
    const keys = [{ ...(await crypto.subtle.exportKey("jwk", own.pair.publicKey)), kid: "own" }];
    const who = privyLogin("app1", { now: () => NOW, fetchFn: (async (url: string) => (asked++, expect(url).toBe("https://auth.privy.io/api/v1/apps/app1/jwks.json"), Response.json({ keys }))) as never });
    const at = NOW / 1_000;
    const token = async (claims: Record<string, unknown> = {}, head: Record<string, unknown> = {}, by = own) => {
      const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
      const said = `${part({ alg: "ES256", kid: "own", ...head })}.${part({ iss: "privy.io", aud: "app1", sub: "did:privy:x", iat: at, exp: at + 60, ...claims })}`;
      return `${said}.${Buffer.from(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, by.pair.privateKey, new TextEncoder().encode(said))).toString("base64url")}`;
    };
    expect(await who(await token())).toBe("did:privy:x");
    const bad = [
      await token({ aud: "app2" }),
      await token({ iss: "someone" }),
      await token({ exp: at - 31 }),
      await token({ exp: undefined }),
      await token({ iat: at + 31 }),
      await token({ sub: "" }),
      await token({}, { alg: "none" }),
      await token({}, { alg: "HS256" }),
      await token({}, { kid: "unknown" }),
      await token({}, {}, other),
      "a.b",
      "a.b.c",
      `${await token()}.d`,
      "x".repeat(5_000),
    ];
    for (const value of bad) expect({ value: value.slice(0, 40), who: await who(value) }).toEqual({ value: value.slice(0, 40), who: undefined });
    // The unknown key asked for nothing new: the keys had just come.
    expect(asked).toBe(1);
  });
});

describe("the network's answers to a transaction", () => {
  const url = "https://rpc.example";
  const said = (code: number, message: string, status?: number) => new RpcRequestError({ body: {}, url, error: { code, message }, ...(status ? { status } : {}) } as never);

  test("a node's own no and a limit before it are certain; a gateway's error, with a code or without, is not", () => {
    for (const no of [said(-32000, "insufficient funds for gas * price + value"), said(-32000, "nonce too low"), said(-32000, "transaction underpriced"), said(-32003, "txpool is full"), said(-32005, "rate limited"), said(-32016, "over the limit"), said(1, "anything", 429), new HttpRequestError({ url, status: 429 })]) {
      expect({ no: no.message, certain: refusedByNode(no) }).toEqual({ no: no.message, certain: true });
    }
    for (const maybe of [said(-32015, "gateway timeout", 504), said(-32603, "internal error"), said(-32011, "no backend is currently healthy", 503), said(-32000, "nonce too low", 502), new HttpRequestError({ url, status: 502 }), new Error("timeout")]) {
      expect({ maybe: maybe.message, certain: refusedByNode(maybe) }).toEqual({ maybe: maybe.message, certain: false });
    }
  });

  test("a gateway that asked twice says \"nonce too low\" of the very transaction it took: it is looked for first", async () => {
    for (const there of [true, false]) {
      const node = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) {
        const { id, method } = (await request.json()) as { id: number; method: string };
        if (method === "eth_sendRawTransaction") return Response.json({ jsonrpc: "2.0", id, error: { code: -32000, message: "nonce too low" } });
        return Response.json({ jsonrpc: "2.0", id, result: there ? { hash: HASH, type: "0x2" } : null });
      } });
      const chain = viemChain({ chainId: 8453, rpcUrls: [node.url.href], core: CORE, entryPoint: ENTRY_POINT, implementation: CORE }, privateKeyToAccount(WORD));
      expect(await chain.send({ data: "0x", gas: 21_000n, nonce: 1, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n })).toBe(there ? "sent" : "refused");
      node.stop(true);
    }
  });

  test("a silent node is asked once and then stands behind the others", async () => {
    const asked = { silent: 0, good: 0 };
    const node = (name: "silent" | "good") =>
      Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) {
        asked[name]++;
        const { id } = (await request.json()) as { id: number };
        return name === "silent" ? new Response(null, { status: 503 }) : Response.json({ jsonrpc: "2.0", id, result: "0x5" });
      } });
    const [silent, good] = [node("silent"), node("good")];
    try {
      const chain = viemChain({ chainId: 8453, rpcUrls: [silent.url.href, good.url.href], core: CORE, entryPoint: ENTRY_POINT, implementation: CORE }, privateKeyToAccount(WORD));
      for (let i = 0; i < 4; i++) expect(await chain.nonce()).toBe(5);
      expect(asked).toEqual({ silent: 1, good: 4 });
    } finally {
      silent.stop(true);
      good.stop(true);
    }
  });
});

describe("ether put on an address inside a Farcaster phone app", () => {
  const OTHER: Address = "0x00000000000000000000000000000000000000b2";
  const value = needOf(7_000_000n, 0n);
  const hex = (n: bigint) => `0x${n.toString(16)}`;

  test("what is sent for one action: its gas at today's fee four times over, never less than the least", () => {
    expect(needOf(1_000_000n, 0n)).toBe(BigInt(TOP_UP_LEAST_GWEI) * 1_000_000_000n);
    expect(needOf(100_000_000n, 1_000n)).toBe(250_000n * 100_000_000n * 4n + 2_000n);
  });

  test("the cost is sent whatever the address holds, and the answer says what it then holds at least", async () => {
    const it = server({ balanceOf: async () => 1_000n });
    expect((await it.topUp(PERSON, "fid7")).result).toEqual({ value: hex(value), atLeast: hex(1_000n + value) });
    expect(it.sent).toHaveLength(1);
    expect(it.sent[0]).toMatchObject({ to: PERSON.toLowerCase(), value, data: "0x", gas: 21_000n, nonce: 5 });
    const rich = server({ balanceOf: async () => 10n ** 18n });
    expect((await rich.topUp(PERSON, "fid7")).result).toEqual({ value: hex(value), atLeast: hex(10n ** 18n + value) });
    expect(rich.sent).toHaveLength(1);
  });

  test("once a day for an account and for an address, by kind: a raise's and a thanks' apart", async () => {
    const it = server();
    expect((await it.topUp(PERSON, "fid7")).result).toBeDefined();
    expect((await it.topUp(OTHER, "fid7")).error?.message).toBe(PERSON_HAD);
    expect((await it.topUp(PERSON, "fid8")).error?.message).toBe(PERSON_HAD);
    expect((await it.topUp(PERSON, "fid7", "thank")).result).toBeDefined();
    expect((await it.topUp(PERSON, "fid7", "thank")).error?.message).toBe(PERSON_HAD);
    expect(it.sent).toHaveLength(2);
  });

  test("the next day it is had again, and a top-up takes nothing of an address's free raise paid the other way", async () => {
    let at = NOW;
    const it = server({}, { now: () => at });
    expect((await it.topUp(PERSON, "fid7")).result).toBeDefined();
    at = NOW + 86_400_000;
    expect((await it.topUp(PERSON, "fid7")).result).toBeDefined();
    // The same address's raise paid by an operation that day still goes.
    expect((await it.send({ ...wire(), ...signed(41) })).result).toBeDefined();
    expect(it.sent).toHaveLength(3);
  });

  test("nobody, a bad address or kind, an address with code, no domain for the mini app or new Hands closed: refused with nothing sent", async () => {
    const it = server();
    expect((await it.topUp(PERSON, "good-privy")).error?.message).toBe("nobody is logged in");
    expect((await it.topUp(PERSON, undefined)).error?.message).toBe("nobody is logged in");
    expect((await it.topUp("0x12", "fid7")).error?.message).toBe("not an address");
    expect((await it.topUp(PERSON, "fid7", "tip")).error?.message).toBe("not a raise or a thanks");
    expect((await server({ codeOf: async () => true }).topUp(PERSON, "fid7")).error?.message).toBe("the address has code");
    expect((await server({}, { whoFarcaster: undefined }).topUp(PERSON, "fid7")).error?.message).toBe("nothing is paid here");
    expect((await server({}, { raisesGwei: 0 }).topUp(PERSON, "fid7")).error?.message).toBe("new Hands are not paid for now");
    expect((await server({}, { raisesGwei: 0 }).topUp(PERSON, "fid7", "thank")).result).toBeDefined();
    expect(it.sent).toHaveLength(0);
  });

  test("a day that is full, an account with too little, or a network refusal give the day back and send nothing more", async () => {
    const full = server({}, { dayGwei: 1_000 });
    expect((await full.topUp(PERSON, "fid7")).error?.message).toBe("the day is full");
    const poor = server({ held: async () => 1_000n });
    expect((await poor.topUp(PERSON, "fid7")).error?.message).toBe("nothing is left to pay with");
    const refused = server({ send: async () => "refused" });
    expect((await refused.topUp(PERSON, "fid7")).error?.message).toBe("the network did not take it");
    // Given back: the same account may ask again that day.
    expect((await refused.topUp(PERSON, "fid7")).error?.message).toBe("the network did not take it");
    const lost = server({ send: async () => "unknown" });
    expect((await lost.topUp(PERSON, "fid7")).status).toBe(502);
    expect((await lost.topUp(PERSON, "fid7")).error?.message).toBe(PERSON_HAD);
  });
});
