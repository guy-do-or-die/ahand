import { describe, expect, test } from "bun:test";
import { HttpRequestError, RpcRequestError, UserRejectedRequestError, type Address, type Hex } from "viem";

import { FREE_CALL_GAS_CAP, freeCallGas, freeRouteOf, freeWayOf, prepareFreeOp, type FreePorts, type FreeRoute } from "./freeop";
import { handOver, type PreparedOp } from "./userop";

/**
 * aHand paying the gas, before its server is asked and as it answers. The whole way, over the real
 * EntryPoint and the server's own handler, is apps/web/tests/sponsor-fork.ts.
 */
const ACCOUNT: Address = "0xe6Cae83BdE06E4c305530e199D7217f42808555B";
const route: FreeRoute = { chainId: 8453, server: "https://site.example/api/sponsor", gas: { entryPoint: "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108", account: ACCOUNT } };
const call = { to: "0x00000000000000000000000000000000000000c0" as Address, data: "0x12" as Hex, value: 0n };
const HASH = `0x${"0f".repeat(32)}` as Hex;
const signedAuthorization = { address: ACCOUNT, chainId: 8453, nonce: 3, r: HASH, s: HASH, yParity: 0 as const };

function portsOf(more: Partial<FreePorts> = {}) {
  const signed: string[] = [];
  const ports: FreePorts = {
    read: async () => ({ code: undefined, txNonce: 3, opNonce: 2n, block: 100 }),
    callData: async () => "0xabcd",
    signAuthorization: async (nonce) => (signed.push(`delegation ${nonce}`), signedAuthorization),
    signOp: async () => (signed.push("operation"), "0x99"),
    hashOf: () => HASH,
    send: async () => HASH,
    receipt: async () => undefined,
    known: async () => false,
    opNonce: async () => 2n,
    ...more,
  };
  return { ports, signed };
}
const prepare = (ports: FreePorts, calls = [call], gas = 130_000n) => prepareFreeOp(ports, route, calls, gas, () => undefined);

describe("an operation aHand pays for", () => {
  test("a first one carries the delegation; it names no paymaster and no fee, and the limits stand on the simulation", async () => {
    const { ports, signed } = portsOf();
    const made = await prepare(ports);
    expect(signed).toEqual(["delegation 3", "operation"]);
    expect(made).toMatchObject({ ok: true, prepared: { opHash: HASH, fromBlock: 100, prefund: 0n } });
    const op = made.ok ? made.prepared.op : ({} as PreparedOp);
    expect(op).toMatchObject({ nonce: 2n, callData: "0xabcd", preVerificationGas: 0n, maxFeePerGas: 0n, maxPriorityFeePerGas: 0n, factory: "0x7702", authorization: signedAuthorization, signature: "0x99" });
    expect("paymaster" in op).toBe(false);
    const more = op.callGasLimit - freeCallGas(130_000n);
    expect(more >= 0n && more < 1_000n).toBe(true);
    // Pressed again after a lost one, it is another operation: the server has not seen its hash.
    const limits = await Promise.all(Array.from({ length: 8 }, async () => ((again) => (again.ok ? again.prepared.op.callGasLimit : 0n))(await prepare(ports))));
    expect(new Set(limits).size).toBeGreaterThan(1);
  });

  test("a later one is the operation alone", async () => {
    const { ports, signed } = portsOf({ read: async () => ({ code: `0xef0100${ACCOUNT.slice(2)}`, txNonce: 4, opNonce: 5n, block: 100 }) });
    const made = await prepare(ports);
    expect(signed).toEqual(["operation"]);
    expect(made.ok && "authorization" in made.prepared.op).toBe(false);
  });

  test("two calls, a call too large, code of another's or a silent network: the person's own way, with nothing signed", async () => {
    const cases: [Partial<FreePorts>, (typeof call)[], bigint][] = [
      [{}, [call, call], 1n],
      [{}, [call], FREE_CALL_GAS_CAP],
      [{ read: async () => ({ code: `0xef0100${"11".repeat(20)}`, txNonce: 4, opNonce: 5n, block: 100 }) }, [call], 1n],
      [{ read: () => Promise.reject(new Error("offline")) }, [call], 1n],
    ];
    for (const [more, calls, gas] of cases) {
      const { ports, signed } = portsOf(more);
      expect(await prepare(ports, calls, gas)).toMatchObject({ ok: false, failure: { kind: "fallback" } });
      expect(signed).toEqual([]);
    }
  });

  test("the person's no is a no, never another way", async () => {
    const { ports } = portsOf({ signOp: () => Promise.reject(new UserRejectedRequestError(new Error("closed"))) });
    expect(await prepare(ports)).toMatchObject({ ok: false, failure: { kind: "rejected" } });
  });
});

describe("what its server answers", () => {
  const prepared = { op: {} as never, opHash: HASH, fromBlock: 1, prefund: 0n };
  const url = route.server;
  const answered = (error: unknown) => handOver({ send: () => Promise.reject(error) }, prepared);

  test("a refusal in JSON-RPC: certainly not sent, and the send ends there (send.ts \"not-free\")", async () => {
    for (const code of [-32500, -32505, -32000]) expect(await answered(new RpcRequestError({ body: {}, url, error: { code, message: "the day is full" } }))).toMatchObject({ ok: false, failure: { kind: "fallback" } });
  });

  test("a 502, a timeout or a lost answer may come after it was sent: unknown, and never a second sending", async () => {
    for (const error of [new HttpRequestError({ url, status: 502 }), new HttpRequestError({ url }), new Error("timeout")]) expect(await answered(error)).toMatchObject({ ok: false, unknown: expect.any(String) });
  });
});

test("the route stands only where the build says so and the network has an EntryPoint", () => {
  const chain = { id: 8453 } as never;
  const gas = { ...route.gas, paymaster: ACCOUNT };
  expect(freeRouteOf({ chain, sponsor: true }, gas, "https://site.example")).toEqual({ ...route, gas });
  expect(freeRouteOf({ chain, sponsor: false }, gas, "https://site.example")).toBeUndefined();
  expect(freeRouteOf({ chain }, gas, "https://site.example")).toBeUndefined();
  expect(freeRouteOf({ chain, sponsor: true }, undefined, "https://site.example")).toBeUndefined();
});

describe("a send a screen asked to go free (useSend)", () => {
  const madeWith: string[] = [];
  const portsOfToken = async (_owner: unknown, _route: FreeRoute, token: string) => (madeWith.push(token), portsOf().ports);
  const owner = (token: () => Promise<string | null>) => ({ accessToken: token });

  test("asked, with a login that gives its token: aHand's way, its ports made with that token when the send needs them", async () => {
    const way = await freeWayOf(true, owner(async () => "token"), route, portsOfToken);
    expect(typeof way === "object" && way.route).toEqual(route);
    expect(madeWith).toEqual([]);
    if (typeof way === "object") await way.ports();
    expect(madeWith).toEqual(["token"]);
  });

  test("not asked: no way of aHand's, and the token is never read", async () => {
    let read = 0;
    expect(await freeWayOf(false, owner(async () => (read++, "token")), route, portsOfToken)).toBeUndefined();
    expect(read).toBe(0);
  });

  test("asked, and no route, no login, no token or a token that fails: not free, never the person's own way", async () => {
    const cases: [Parameters<typeof freeWayOf>[1], FreeRoute | undefined][] = [
      [owner(async () => "token"), undefined],
      [undefined, route],
      [{}, route],
      [owner(async () => null), route],
      [owner(() => Promise.reject(new Error("logged out"))), route],
    ];
    for (const [who, where] of cases) expect(await freeWayOf(true, who, where, portsOfToken)).toBe("not-free");
  });
});
