import { describe, expect, test } from "bun:test";

import { aHandCoreAbi } from "@ahand/abi";
import { concat, encodeFunctionData, numberToHex, zeroAddress, type Address, type Hex } from "viem";

import type { SponsorChain } from "../src/chain.ts";
import { checkSettings, configOf, DAY_ETH } from "../src/config.ts";
import { privyLogin } from "../src/login.ts";
import { EXECUTE, MAX_CALL_GAS, MAX_SUFFIX, paidFor, readOp } from "../src/rules.ts";
import { MAX_BODY, sponsorFunction, type SponsorConfig } from "../src/sponsor.ts";
import { dayKey, NONCE, PER_DAY } from "../src/store.ts";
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
  const open = async () => ((await (await handle(new Request("https://site.example/api/sponsor"))).json()) as { open: boolean }).open;
  return { handle, ask, send, open, sent, store, lines };
}
const signed = (i: number) => ({ signature: `0x${i.toString(16).padStart(64, "0")}${"33".repeat(33)}` });

describe("what aHand pays for", () => {
  const paid = (more: Record<string, unknown>) => paidFor(readOp(wire(more))!, CORE);

  test("a raise with no reward and a thanks, with a Builder Code after either", () => {
    expect(paid({})).toEqual({ action: "raise" });
    expect(paid({ callData: execute(thank()) })).toEqual({ action: "thank", handId: 7n });
    expect(paid({ callData: concat([execute(raise()), `0x${"80".repeat(MAX_SUFFIX)}`]) })).toEqual({ action: "raise" });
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
      [{ callGasLimit: numberToHex(MAX_CALL_GAS + 1n) }, /too high/],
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
    const kept = [...store.days.values()].flatMap((day) => [...day.keys()]);
    expect(kept.filter((key) => /^(person|address):[0-9a-f]{32}$/.test(key))).toHaveLength(2);
    expect(JSON.stringify([kept.filter((key) => !key.startsWith("op:")), lines])).not.toMatch(/did:|good|0x|a1/i);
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
      [server({ hand: async () => ({ raiser: PERSON, reward: 1n }) }), wire({ callData: execute(thank()) }), "good", "the Hand has a reward"],
      [server({ hand: async () => ({ raiser: CORE, reward: 0n }) }), wire({ callData: execute(thank()) }), "good", "the Hand is another's"],
      [server({ delegation: async () => ({ refused: "no" }) }), wire(), "good", "no"],
      [server({ tryOut: async () => ({ refused: "the call would fail" }) }), wire(), "good", "the call would fail"],
      [server({ price: async () => ({ maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, most: 2n, held: 1n }) }), wire(), "good", "nothing is left to pay with"],
      [server({ tryOut: () => Promise.reject(new Error("down")) }), wire(), "good", "the checks could not be made"],
    ];
    for (const [{ send, sent, store }, op, token, why] of cases) {
      expect((await send(op, token)).error?.message).toBe(why);
      expect(sent).toEqual([]);
      expect(store.days.size).toBe(0);
    }
  });

  test("a person, an address and a day have their bounds", async () => {
    const { send, sent } = server();
    for (let i = 0; i < PER_DAY; i++) expect((await send(wire({ ...signed(i), sender: `0x${String(i).padStart(40, "0")}` }))).error).toBeUndefined();
    expect((await send(wire(signed(90)))).error).toMatchObject({ code: -32505, message: "this person's day is full" });
    expect(sent).toHaveLength(PER_DAY);
    const same = server();
    for (let i = 0; i < PER_DAY; i++) expect((await same.send(wire(signed(i)), `good${i}`)).error).toBeUndefined();
    expect((await same.send(wire(signed(90)), "good90")).error?.message).toBe("this person's day is full");
    const small = server({}, { dayGwei: 5_000 });
    expect((await small.send(wire(signed(1)), "good1")).error).toBeUndefined();
    expect((await small.send(wire({ ...signed(2), sender: CORE }), "good2")).error?.message).toBe("the day is full");
    expect(await small.open()).toBe(false);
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
  const env = { SPONSOR_KEY: "11".repeat(32), UPSTASH_REDIS_REST_URL: "https://store.example", UPSTASH_REDIS_REST_TOKEN: "t" };

  test("a key and a store are needed to pay, and a day has a bound of its own", () => {
    expect(configOf(checkSettings(settings), env).paying).toBeDefined();
    expect(configOf(settings as never, env).dayGwei).toBe(DAY_ETH * 1e9);
    expect(configOf(settings as never, { ...env, SPONSOR_DAY_ETH: "0.002" }).dayGwei).toBe(2_000_000);
    for (const less of [{ SPONSOR_KEY: undefined }, { SPONSOR_KEY: "short" }, { UPSTASH_REDIS_REST_URL: "" }, { SPONSOR_DAY_ETH: "1" }, { SPONSOR_DAY_ETH: "-1" }, { SPONSOR_DAY_ETH: "much" }]) {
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
