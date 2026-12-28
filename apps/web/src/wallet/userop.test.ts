import { describe, expect, test } from "bun:test";
import { approveCall, attributionSuffix, raiseCall, thankCall, worstThankGas, PERMIT_CAP, type Hand, type SignedGive, type SignedShake } from "@ahand/sdk";
import { createPublicClient, custom, decodeFunctionData, encodeAbiParameters, encodeErrorResult, encodeEventTopics, http, HttpRequestError, keccak256, numberToHex, parseAbi, parseAbiParameters, size, stringToBytes, TransactionReceiptNotFoundError, zeroAddress, zeroHash, type Address, type Hex, type PublicClient, type TransactionReceipt } from "viem";
import { createBundlerClient, entryPoint08Abi } from "viem/account-abstraction";
import { baseSepolia } from "viem/chains";

import { BLIND_SECONDS, DROP_BLOCKS, DROP_SECONDS } from "../chain/finality";
import { mostToSend, transferCall } from "../shell/money";
import { atNonce, callGasFloor, delegatedTo, opCaps, opGas, overCap, usdcRouteOf, gasInUsdc, handOver, intrinsicGas, opFateOf, prepareUserOp, refusalOfOp, signalsRefusalOfOp, refusedByPerson, shortOfUsdc, throttled, usdcSpent, viemPorts, watchPorts, type Before, type GasOwner, type PreparedOp, type Signing, type UserOpPorts, type UsdcRoute, type WatchPorts } from "./userop";

const USDC: Address = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const CORE: Address = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251";
const ME: Address = "0xa06cAC74A502D53E1e95abA3C0ec8A879f2f18E0";
const route: UsdcRoute = {
  chainId: 84532,
  bundler: "https://public.pimlico.io/v2/84532/rpc",
  usdc: { address: USDC, symbol: "USDC", name: "USDC", version: "2", decimals: 6 },
  gas: { entryPoint: "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108", account: "0xe6Cae83BdE06E4c305530e199D7217f42808555B", paymaster: "0x3BA9A96eE3eFf3A69E2B18886AcF52027EFF8966" },
};
const terms = { token: USDC, reward: 100_000n, expiry: 1_900_000_000, rootKey: ME, payoutGasK: 100, minClaimBps: 7000, dataHash: zeroHash };
const raise = [approveCall(USDC, CORE, 100_000n), raiseCall(CORE, terms)];

/** Base Sepolia's numbers of 2026-11-29: Circle's oracle at a fixed 3000 USD, 0.0077 gwei. */
function before(over: Partial<Before> = {}): Before {
  return { code: undefined, usdc: 1_000_000n, allowance: 0n, permitNonce: 4n, txNonce: 0, opNonce: 3n, eth: 0n, price: { perEther: 3_000_000_000n, spreadBps: 0, extraGas: 35_000n }, paused: false, gasPrice: 7_700_000n, block: 100, ...over };
}

/** The spike's limits; `maxFeePerGas` raised makes the prefund pass the permit's cap. */
const op = (maxFeePerGas = 7_700_000n): PreparedOp =>
  ({ sender: ME, nonce: 3n, callData: "0x", callGasLimit: 342_062n, verificationGasLimit: 51_698n, preVerificationGas: 93_639n, maxFeePerGas, maxPriorityFeePerGas: 1_000n, paymaster: route.gas.paymaster, paymasterVerificationGasLimit: 200_000n, paymasterPostOpGasLimit: 35_000n, paymasterData: "0x00" }) as PreparedOp;

function ports(read: Before, overrides: Partial<UserOpPorts> = {}) {
  const signed: Signing[] = [];
  const permits: bigint[] = [];
  const permitNonces: bigint[] = [];
  const data: Hex[] = [];
  const p: UserOpPorts = {
    read: async () => read,
    signAuthorization: async (nonce) => {
      signed.push("delegation");
      return { address: route.gas.account, chainId: 84532, nonce, r: zeroHash, s: zeroHash, yParity: 0 };
    },
    signPermit: async (value, nonce) => {
      signed.push("permit");
      permits.push(value);
      permitNonces.push(nonce);
      return ("0x" + "11".repeat(65)) as Hex;
    },
    prepare: async (_calls, _nonce, paymasterData) => {
      data.push(paymasterData);
      return op();
    },
    signOp: async () => {
      signed.push("operation");
      return ("0x" + "22".repeat(65)) as Hex;
    },
    hashOf: () => keccak256(stringToBytes("op")),
    send: async () => keccak256(stringToBytes("op")),
    receipt: async () => undefined,
    known: async () => false,
    opNonce: async () => 3n,
    ...overrides,
  };
  return { p, signed, permits, permitNonces, data };
}

describe("before the bundler is asked", () => {
  test("a fresh address: the delegation, a permit for the cap, then the operation; its hash and prefund", async () => {
    const f = ports(before());
    const made = await prepareUserOp(f.p, route, raise, 220_537n, () => undefined);
    expect(made.ok).toBe(true);
    expect(f.signed).toEqual(["delegation", "permit", "operation"]);
    expect(f.permits).toEqual([PERMIT_CAP]);
    // mode 0, the token, the value and the signature
    expect(f.data[0]!.length).toBe(2 + 2 * (1 + 20 + 32 + 65));
    if (made.ok) {
      expect(made.prepared.opHash).toBe(keccak256(stringToBytes("op")));
      expect(made.prepared.prefund).toBe(17_496n);
      expect(made.prepared.fromBlock).toBe(100);
    }
  });

  test("delegated, with room left in the permit: the operation alone, and mode 0 with no permit", async () => {
    const f = ports(before({ code: `0xef0100${route.gas.account.slice(2)}`, allowance: 40_000n }));
    const made = await prepareUserOp(f.p, route, raise, 220_537n, () => undefined);
    expect(made.ok).toBe(true);
    expect(f.signed).toEqual(["operation"]);
    expect(f.data).toEqual(["0x00"]);
  });

  test("gas dearer than the cap: a second permit for twice the prefund within its ceiling, and the bundler again", async () => {
    let calls = 0;
    // Calls the chain simulated at 1 000 000 gas: the shown estimate is 28 701, the prefund's ceiling five times that.
    const f = ports(before({ usdc: 10_000_000n }), { prepare: async () => (calls++, op(30_000_000n)) });
    const made = await prepareUserOp(f.p, route, raise, 1_000_000n, () => undefined);
    expect(made.ok).toBe(true);
    expect(f.permits[0]).toBe(PERMIT_CAP);
    expect(f.permits[1]).toBe(made.ok ? made.prepared.prefund * 2n : 0n);
    expect(f.permits[1]).toBeLessThanOrEqual(opCaps(raise, 1_000_000n, before(), route).prefund);
    expect(calls).toBe(2);
    // The first permit never reached the chain: the second is signed for the same nonce, the token's.
    expect(f.permitNonces).toEqual([4n, 4n]);
  });

  test("a second permit for twice the prefund past its ceiling names the ceiling exactly", async () => {
    // The same calls at 1 000 000 gas; a prefund under the ceiling whose double is past it.
    const ceiling = opCaps(raise, 1_000_000n, before(), route).prefund;
    const f = ports(before({ usdc: 10_000_000n }), { prepare: async () => ({ ...op(30_000_000n), preVerificationGas: 450_000n }) });
    const made = await prepareUserOp(f.p, route, raise, 1_000_000n, () => undefined);
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    expect(made.prepared.prefund).toBeLessThan(ceiling);
    expect(made.prepared.prefund * 2n).toBeGreaterThan(ceiling);
    expect(f.permits).toEqual([PERMIT_CAP, ceiling]);
  });

  test("a prefund above its ceiling signs nothing: no larger permit, no operation, the ETH way", async () => {
    // Delegated, with room for the usual gas: no window is needed before the bundler answers.
    const delegated = { code: `0xef0100${route.gas.account.slice(2)}` as Hex, allowance: 40_000n, usdc: 100_000_000n };
    const ceiling = opCaps(raise, 220_537n, before(delegated), route).prefund;
    expect(ceiling).toBe(PERMIT_CAP);
    // Within the fee's ceiling, with limits a little past the spike's: a prefund past 0.05 USDC.
    const greedy = ports(before(delegated), { prepare: async () => ({ ...op(30_000_000n), preVerificationGas: 600_000n }) });
    const made = await prepareUserOp(greedy.p, route, raise, 220_537n, () => undefined);
    expect(made).toMatchObject({ ok: false, failure: { kind: "fallback", why: expect.stringContaining("prefund") } });
    expect(greedy.signed).toEqual([]);
    // A fresh address signs its delegation and the permit for the cap before the bundler is asked, and nothing after:
    // the same fee and limits, under their own ceilings, and a prefund past its own.
    const fresh = ports(before({ usdc: 100_000_000n }), { prepare: async () => ({ ...op(30_000_000n), preVerificationGas: 600_000n }) });
    expect(await prepareUserOp(fresh.p, route, raise, 220_537n, () => undefined)).toMatchObject({ ok: false, failure: { kind: "fallback", why: expect.stringMatching(/^the prefund \d+ is above \d+$/) } });
    expect(fresh.signed).toEqual(["delegation", "permit"]);
    expect(fresh.permits).toEqual([PERMIT_CAP]);
  });

  test("a bundler's fee past four times the chain's own price, or gas limits past three times the counted gas, sign nothing", async () => {
    const delegated = { code: `0xef0100${route.gas.account.slice(2)}` as Hex, allowance: 40_000n };
    const dear = ports(before(delegated), { prepare: async () => op(7_700_000n * 4n + 1n) });
    expect(await prepareUserOp(dear.p, route, raise, 220_537n, () => undefined)).toMatchObject({ ok: false, failure: { kind: "fallback", why: expect.stringContaining("fee") } });
    expect(dear.signed).toEqual([]);
    // At a hundredth of the price the prefund would fit: the limits alone say no.
    const long = ports(before(delegated), { prepare: async () => ({ ...op(77_000n), verificationGasLimit: 5_000_000n }) });
    expect(await prepareUserOp(long.p, route, raise, 220_537n, () => undefined)).toMatchObject({ ok: false, failure: { kind: "fallback", why: expect.stringContaining("gas limits") } });
    expect(long.signed).toEqual([]);
    // The spike's own operation stays under every ceiling.
    const caps = opCaps(raise, 220_537n, before(), route);
    expect(overCap(op(), 17_496n, caps)).toBeUndefined();
    expect(opGas(op()) * 2n).toBeLessThan(caps.gas);
  });

  test("short of USDC: before any window when the usual gas does not fit, after the bundler when the prefund does not", async () => {
    const poor = ports(before({ usdc: 100_000n }));
    expect(await prepareUserOp(poor.p, route, raise, 220_537n, () => undefined)).toMatchObject({ ok: false, failure: { kind: "short" } });
    expect(poor.signed).toEqual([]);
    // Enough for the reward and the usual gas, not for the prefund the paymaster takes first.
    const close = ports(before({ usdc: 100_000n + 12_000n }));
    const made = await prepareUserOp(close.p, route, raise, 220_537n, () => undefined);
    expect(made).toMatchObject({ ok: false, failure: { kind: "short", gas: 17_496n } });
    expect(close.signed).not.toContain("operation");
    // The bundler's own word for it (AA33: the prefund's transferFrom failed).
    const aa33 = ports(before(), { prepare: async () => Promise.reject(new Error("AA33 reverted: ERC20: transfer amount exceeds balance")) });
    expect(await prepareUserOp(aa33.p, route, raise, 220_537n, () => undefined)).toMatchObject({ ok: false, failure: { kind: "short" } });
  });

  test("the ETH way instead: an address with other code, a paused paymaster, a bundler that fails to estimate", async () => {
    expect(await prepareUserOp(ports(before({ code: "0x6080604052" })).p, route, raise, 1n, () => undefined)).toMatchObject({ ok: false, failure: { kind: "fallback" } });
    expect(await prepareUserOp(ports(before({ code: "0xef0100" + "12".repeat(20) as Hex })).p, route, raise, 1n, () => undefined)).toMatchObject({ ok: false, failure: { kind: "fallback" } });
    expect(await prepareUserOp(ports(before({ paused: true })).p, route, raise, 1n, () => undefined)).toMatchObject({ ok: false, failure: { kind: "fallback" } });
    const down = ports(before(), { prepare: async () => Promise.reject(Object.assign(new Error("HTTP request failed. Status: 429"), { name: "HttpRequestError" })) });
    expect(await prepareUserOp(down.p, route, raise, 1n, () => undefined)).toMatchObject({ ok: false, failure: { kind: "fallback" } });
  });

  test("each window is named while it is open, and only then", async () => {
    const seen: (Signing | undefined)[] = [];
    await prepareUserOp(ports(before()).p, route, raise, 220_537n, (signing) => seen.push(signing));
    expect(seen).toEqual(["delegation", undefined, "permit", undefined, "operation", undefined]);
  });

  test("a call that names its gas (a thank's worst case) lifts callGasLimit to it, with 63/64 and the account's own share; the prefund follows", async () => {
    const worst = { ...raise[1]!, gas: 720_458n };
    expect(callGasFloor(raise)).toBe(0n);
    // A transaction's limit less its own 21 000 and calldata: the execution, then 63/64 and execute's share.
    expect(intrinsicGas("0x00ff")).toBe(21_000n + 4n + 16n);
    expect(callGasFloor([raise[0]!, worst])).toBe(((720_458n - intrinsicGas(worst.data)) * 64n) / 63n + 30_000n);
    const tiny = { ...raise[0]!, gas: 1_000n };
    expect(callGasFloor([tiny])).toBe(30_000n);
    const f = ports(before({ usdc: 10_000_000n }));
    const made = await prepareUserOp(f.p, route, [worst], 220_537n, () => undefined);
    expect(made.ok).toBe(true);
    if (made.ok) {
      expect(made.prepared.op.callGasLimit).toBe(callGasFloor([worst]));
      expect(made.prepared.prefund).toBeGreaterThan(17_496n);
    }
    // A bundler estimate above the floor stands.
    const generous = ports(before(), { prepare: async () => ({ ...op(), callGasLimit: 2_000_000n }) });
    const kept = await prepareUserOp(generous.p, route, [worst], 220_537n, () => undefined);
    if (kept.ok) expect(kept.prepared.op.callGasLimit).toBe(2_000_000n);
  });

  test("a thank paid in USDC with aHand's Builder Code: the call limit holds the worst execution, the suffix adds only its own bytes' gas, and the route carries the suffix", () => {
    const suffix = attributionSuffix();
    if (!suffix) throw new Error("aHand's own code is always there by default");
    expect(size(suffix)).toBe(29);
    // Three Shakes, two of them keeping a margin, payouts of 200 000 gas each: a thank that pays four times.
    const at = (n: number): Address => `0x${n.toString(16).padStart(40, "0")}`;
    const hand: Hand = { handId: 7n, raiser: ME, token: USDC, rootKey: at(0x4007), payoutGasK: 200, minClaimBps: 0, dataHash: zeroHash };
    const signedShakes: SignedShake[] = [];
    let claim = 10_000;
    for (let position = 0; position < 3; ++position) {
      const next = position < 2 ? claim - 1 : claim;
      signedShakes.push({ shake: { nextKey: at(0xb0b0 + position), payee: position < 2 ? at(0xb0001 + position) : zeroAddress, claimBps: claim, nextClaimBps: next, dataHash: zeroHash }, keySig: `0x${"11".repeat(65)}` });
      claim = next;
    }
    const signedGive: SignedGive = { give: { signer: at(0xca401), payee: at(0xb0000), claimBps: claim, routeHash: zeroHash, dataHash: zeroHash }, keySig: `0x${"11".repeat(65)}`, giverSig: `0x${"11".repeat(65)}` };
    const worst = worstThankGas(hand, signedShakes, signedGive, { dataSuffix: suffix });
    // The call the screen sends: Core's own bytes (the builders never add the suffix) and the limit counted with it.
    const thank = { ...thankCall(CORE, hand.handId, signedShakes, signedGive), gas: BigInt(worst.gasLimit) };
    expect(thank.data.endsWith(suffix.slice(2))).toBe(false);
    // The suffix rides on the operation's call data, which preVerificationGas pays; inside the limit it is 28 × 16 + 4 gas spare.
    const spare = BigInt(worst.gasLimit) - intrinsicGas(thank.data) - BigInt(worst.execution);
    expect(spare).toBe(28n * 16n + 4n);
    const floor = callGasFloor([thank]);
    expect(floor).toBe(((BigInt(worst.execution) + spare) * 64n) / 63n + 30_000n);
    expect(floor).toBeGreaterThanOrEqual((BigInt(worst.execution) * 64n) / 63n + 30_000n);
    expect(floor - ((BigInt(worst.execution) * 64n) / 63n + 30_000n)).toBeLessThanOrEqual(((28n * 16n + 4n) * 64n) / 63n + 1n);
    // The route a build makes carries the suffix to the operation (viemPorts passes it as viem's dataSuffix).
    const config = { chain: { id: 84532 }, gas: { bundler: route.bundler } } as Parameters<typeof usdcRouteOf>[0];
    expect(usdcRouteOf(config, suffix)?.dataSuffix).toBe(suffix);
    expect(usdcRouteOf(config)).not.toHaveProperty("dataSuffix");
  });

  test("a thank along a passed-on route goes the USDC way with an honest bundler at its worst gas: the prefund's ceiling counts the call gas the prefund is priced on", async () => {
    const at = (n: number): Address => `0x${n.toString(16).padStart(40, "0")}`;
    const hand: Hand = { handId: 7n, raiser: ME, token: USDC, rootKey: at(0x4007), payoutGasK: 250, minClaimBps: 0, dataHash: zeroHash };
    const thankOf = (shakes: number) => {
      const signedShakes: SignedShake[] = [];
      let claim = 10_000;
      for (let position = 0; position < shakes; ++position) {
        const next = claim - 1;
        signedShakes.push({ shake: { nextKey: at(0xb0b0 + position), payee: at(0xb0001 + position), claimBps: claim, nextClaimBps: next, dataHash: zeroHash }, keySig: `0x${"11".repeat(65)}` });
        claim = next;
      }
      const signedGive: SignedGive = { give: { signer: at(0xca401), payee: at(0xb0000), claimBps: claim, routeHash: zeroHash, dataHash: zeroHash }, keySig: `0x${"11".repeat(65)}`, giverSig: `0x${"11".repeat(65)}` };
      const worst = worstThankGas(hand, signedShakes, signedGive);
      return { ...thankCall(CORE, hand.handId, signedShakes, signedGive), gas: BigInt(worst.gasLimit) };
    };
    // Delegated, no ETH, 0.05 gwei; the chain simulated the thank at 120 000 gas and the bundler asks 1.4 times the price.
    const read = before({ code: `0xef0100${route.gas.account.slice(2)}`, usdc: 10_000_000n, gasPrice: 50_000_000n });
    const simulated = 120_000n;
    for (const [shakes, worst] of [[1, 700_000n], [3, 1_280_000n]] as const) {
      const thank = thankOf(shakes);
      expect(thank.gas).toBeGreaterThan(worst);
      expect(thank.gas).toBeLessThan(worst + 10_000n);
      const f = ports(read, { prepare: async () => ({ ...op(70_000_000n), callGasLimit: simulated }) });
      const made = await prepareUserOp(f.p, route, [thank], simulated, () => undefined);
      expect(made).toMatchObject({ ok: true });
      if (!made.ok) continue;
      expect(made.prepared.op.callGasLimit).toBe(callGasFloor([thank]));
      // Past five times the screen's estimate of the simulated gas: only the floor's own estimate lets it through.
      expect(made.prepared.prefund).toBeGreaterThan(gasInUsdc(simulated, read, route) * 5n);
      expect(made.prepared.prefund).toBeLessThanOrEqual(opCaps([thank], simulated, read, route).prefund);
      expect(f.signed).toEqual(["permit", "permit", "operation"]);
      // A bundler that inflates its fee or its limits past their own ceilings is still refused.
      const caps = opCaps([thank], simulated, read, route);
      const dear = ports(read, { prepare: async () => ({ ...op(caps.maxFeePerGas + 1n), callGasLimit: simulated }) });
      expect(await prepareUserOp(dear.p, route, [thank], simulated, () => undefined)).toMatchObject({ ok: false, failure: { kind: "fallback", why: expect.stringContaining("fee") } });
      const long = ports(read, { prepare: async () => ({ ...op(70_000_000n), callGasLimit: simulated, preVerificationGas: caps.gas }) });
      expect(await prepareUserOp(long.p, route, [thank], simulated, () => undefined)).toMatchObject({ ok: false, failure: { kind: "fallback", why: expect.stringContaining("gas limits") } });
    }
  });

  test("the person closes a window: rejected", async () => {
    const f = ports(before(), { signOp: async () => Promise.reject(Object.assign(new Error("User rejected the request."), { code: 4001 })) });
    expect(await prepareUserOp(f.p, route, raise, 220_537n, () => undefined)).toMatchObject({ ok: false, failure: { kind: "rejected" } });
  });
});

describe("handing over", () => {
  const prepared = { op: { ...op(), signature: "0x22" as Hex }, opHash: keccak256(stringToBytes("op")), fromBlock: 100, prefund: 17_496n };

  /** A real viem bundler client against a server that read the whole operation first, then answered `how`, or never. */
  async function handedTo(how: (id: number) => Response | Promise<Response>, over: Partial<PreparedOp> = {}) {
    let got = 0;
    const server = Bun.serve({
      port: 0,
      async fetch(request) {
        const { id } = (await request.json()) as { id: number };
        got++;
        return how(id);
      },
    });
    try {
      const bundler = createBundlerClient({ client: createPublicClient({ transport: http("http://127.0.0.1:1") }), transport: http(`http://127.0.0.1:${server.port}`, { retryCount: 0, timeout: 300 }) });
      const signed = { ...prepared.op, ...over };
      const f = ports(before(), { send: async () => bundler.sendUserOperation({ ...signed, entryPointAddress: route.gas.entryPoint } as never) });
      const answer = await handOver(f.p, { ...prepared, op: signed });
      expect(got).toBe(1);
      return answer;
    } finally {
      server.stop(true);
    }
  }
  const rpcError = (code: number, message: string) => (id: number) => Response.json({ jsonrpc: "2.0", id, error: { code, message } });

  test("a bundler that took the operation and whose answer was lost: unknown, never \"not sent\"", async () => {
    const lost: [string, () => Response | Promise<Response>][] = [
      ["no answer in time", () => new Promise<Response>(() => undefined)],
      ["a gateway's 502", () => new Response("bad gateway", { status: 502 })],
      ["a page instead of JSON", () => new Response("<html>", { headers: { "content-type": "text/html" } })],
    ];
    for (const [what, how] of lost) expect([what, await handedTo(how)]).toEqual([what, { ok: false, unknown: expect.any(String) }]);
  });

  test("a connection cut after the operation went: unknown, in every browser's words for it", async () => {
    const real = globalThis.fetch;
    const bundler = createBundlerClient({ client: createPublicClient({ transport: http("http://127.0.0.1:1") }), transport: http("http://127.0.0.1:1", { retryCount: 0 }) });
    const f = ports(before(), { send: async (signed) => bundler.sendUserOperation({ ...signed, entryPointAddress: route.gas.entryPoint } as never) });
    try {
      for (const words of ["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource."]) {
        globalThis.fetch = (async () => Promise.reject(new TypeError(words))) as unknown as typeof fetch;
        expect([words, await handOver(f.p, prepared)]).toEqual([words, { ok: false, unknown: expect.any(String) }]);
      }
    } finally {
      globalThis.fetch = real;
    }
  });

  test("the operation's own hex never decides: \"429\" and \"aa33\" inside it", async () => {
    const over = { callData: "0x0429aa33" as Hex };
    expect(await handedTo(() => new Response("bad gateway", { status: 502 }), over)).toEqual({ ok: false, unknown: expect.any(String) });
    expect(await handedTo(rpcError(-32500, "AA25 invalid account nonce"), over)).toMatchObject({ ok: false, failure: { kind: "fallback" } });
  });

  test("turned down by the bundler (a JSON-RPC error) or stopped by its limit (429): not taken, the ETH way; AA33 is short of USDC", async () => {
    expect(await handedTo(rpcError(-32500, "UserOperation reverted during simulation with reason: 0x"))).toMatchObject({ ok: false, failure: { kind: "fallback" } });
    expect(await handedTo(() => new Response("too many requests", { status: 429 }))).toMatchObject({ ok: false, failure: { kind: "fallback" } });
    expect(await handedTo(rpcError(-32500, "UserOperation reverted during simulation with reason: AA33 reverted"))).toMatchObject({ ok: false, failure: { kind: "short", gas: 17_496n } });
    expect(await handOver(ports(before()).p, prepared)).toEqual({ ok: true, opHash: prepared.opHash });
  });
});

describe("the app's own ports", () => {
  /** Nothing is signed here. */
  const owner = { address: ME } as GasOwner;
  /** Base Sepolia where three operations of the account ran under key 0 and none under any other; `nonceFails`: its node does not answer for that. */
  const chain = (nonceFails = false) =>
    createPublicClient({
      chain: baseSepolia,
      transport: custom(
        {
          request: async ({ method, params }: { method: string; params?: unknown }) => {
            if (method === "eth_chainId") return numberToHex(84532);
            if (method === "eth_getBlockByNumber") return { number: "0x64", baseFeePerGas: numberToHex(5_000_000), timestamp: "0x1", transactions: [] };
            if (method === "eth_getCode") return `0xef0100${route.gas.account.slice(2)}`;
            if (method !== "eth_call") return numberToHex(1_000_000);
            const { to, data } = (params as [{ to: Address; data: Hex }])[0];
            if (to.toLowerCase() !== route.gas.entryPoint.toLowerCase()) return numberToHex(1, { size: 32 });
            if (nonceFails) throw new HttpRequestError({ url: "https://rpc.example", status: 503 });
            const key = (decodeFunctionData({ abi: entryPoint08Abi, data }).args as readonly [Address, bigint])[1];
            return encodeAbiParameters(parseAbiParameters("uint256"), [key === 0n ? 3n : key << 64n]);
          },
        },
        { retryCount: 0 },
      ),
    }) as unknown as PublicClient;
  const limits = { callGasLimit: "0x5387e", verificationGasLimit: "0xc9f2", preVerificationGas: "0x16dc7", paymasterVerificationGasLimit: "0x30d40", paymasterPostOpGasLimit: "0x88b8" };

  test("an operation carries the account's own next nonce, the one it is followed by", async () => {
    const server = Bun.serve({
      port: 0,
      async fetch(request) {
        const { id, method } = (await request.json()) as { id: number; method: string };
        return Response.json({ jsonrpc: "2.0", id, result: method === "eth_estimateUserOperationGas" ? limits : { fast: { maxFeePerGas: "0x895440", maxPriorityFeePerGas: "0xf4240" } } });
      },
    });
    try {
      const p = await viemPorts(chain(), owner, { ...route, bundler: `http://127.0.0.1:${server.port}` });
      const { opNonce } = await p.read();
      expect(opNonce).toBe(await p.opNonce());
      expect((await p.prepare(raise, opNonce, "0x00", undefined)).nonce).toBe(3n);
    } finally {
      server.stop(true);
    }
  });

  test("a node that does not answer for the nonce is said to be the network, never the bundler", async () => {
    const p = await viemPorts(chain(true), owner, { ...route, bundler: "http://127.0.0.1:1" });
    expect(await prepareUserOp(p, route, raise, 1n, () => undefined)).toMatchObject({ ok: false, failure: { kind: "offline" } });
  });
});

describe("an operation's fate", () => {
  const receipt = { transactionHash: "0xaa" as Hex, status: "success" } as TransactionReceipt;
  const client = (tip: bigint, known: Record<string, TransactionReceipt> = { "0xaa": receipt }, seconds = 0n) =>
    ({
      getBlockNumber: async () => tip,
      getBlock: async () => ({ number: tip, timestamp: seconds }),
      getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
        if (known[hash]) return known[hash];
        throw new TransactionReceiptNotFoundError({ hash });
      },
    }) as unknown as PublicClient;
  const sent = { opHash: keccak256(stringToBytes("op")), opNonce: 3, fromBlock: 100, from: ME };
  const look = (tip: bigint, over: Partial<Pick<UserOpPorts, "receipt" | "known" | "opNonce">>, probe?: () => Promise<Hex | undefined>) =>
    opFateOf(client(tip), { receipt: async () => undefined, known: async () => false, opNonce: async () => 3n, ...over }, sent, probe);

  test("the bundler's receipt: landed, with whether the calls went through", async () => {
    expect(await look(101n, { receipt: async () => ({ success: true, txHash: "0xaa" }) })).toMatchObject({ state: "landed", success: true });
    expect(await look(101n, { receipt: async () => ({ success: false, txHash: "0xaa", reason: "0x" }) })).toMatchObject({ state: "landed", success: false });
  });

  test("the nonce moved in the newest block and nothing else is found yet: the nodes may stand blocks apart, so it is waiting, never dropped", async () => {
    const opNonce = async (at?: bigint) => (at! >= 1_000n ? 4n : 3n);
    expect(await opFateOf(client(1_000n, undefined, BigInt(10 * DROP_SECONDS)), { receipt: async () => undefined, known: async () => false, opNonce, ran: async () => undefined }, sent, async () => undefined, { block: 0, at: 0 })).toEqual({ state: "waiting" });
  });

  test("the nonce is read at the block the look then searches up to, not at a later one", async () => {
    const asked: (bigint | undefined)[] = [];
    let searchedTo: number | undefined;
    const fate = await opFateOf(client(1_000n, undefined, BigInt(10 * DROP_SECONDS)), { receipt: async () => undefined, known: async () => false, opNonce: async (at) => (asked.push(at), 4n), ran: async (_hash, _from, to) => ((searchedTo = to), undefined) }, sent, async () => undefined, { block: 0, at: 0 });
    // And once more, that many blocks below it: nodes behind it have answered for the rest of the look.
    expect(asked).toEqual([1_000n, 1_000n - BigInt(DROP_BLOCKS)]);
    expect(searchedTo).toBe(1_000);
    expect(fate).toEqual({ state: "dropped" });
  });

  test("no bundler: the action's own effect finds it", async () => {
    expect(await look(101n, { receipt: async () => Promise.reject(new Error("fetch failed")) }, async () => "0xaa")).toMatchObject({ state: "landed", success: true });
  });

  test("never dropped while its nonce is free: unseen once nobody holds it and the wait from the hand-over has run in blocks and by the clock", async () => {
    // The wait began at the hand-over: block 140 at second 0, though the operation was prepared at block 100 (Privy's windows took forty blocks).
    const since = { block: 140, at: 0 };
    const at = (tip: bigint, now: number, over: Partial<Pick<UserOpPorts, "receipt" | "known" | "opNonce">> = {}, probe?: () => Promise<Hex | undefined>) =>
      opFateOf(client(tip, undefined, BigInt(now)), { receipt: async () => undefined, known: async () => false, opNonce: async () => 3n, ...over }, sent, probe, since);
    // Counted from the hand-over, not from the block the operation was prepared at.
    expect(await at(BigInt(100 + DROP_BLOCKS), DROP_SECONDS)).toEqual({ state: "waiting" });
    expect(await at(BigInt(140 + DROP_BLOCKS), DROP_SECONDS - 1)).toEqual({ state: "waiting" });
    expect(await at(BigInt(140 + DROP_BLOCKS), DROP_SECONDS)).toEqual({ state: "unseen" });
    expect(await at(1_000n, 10 * DROP_SECONDS, { known: async () => true })).toEqual({ state: "waiting" });
    // A bundler that does not answer is not "it does not hold it": the person may stop waiting for it only much later.
    const gone = { known: async () => Promise.reject(new Error("fetch failed")) };
    expect(await at(1_000n, BLIND_SECONDS - 1, gone)).toEqual({ state: "waiting" });
    expect(await at(1_000n, BLIND_SECONDS, gone)).toEqual({ state: "unseen" });
    // Its nonce went past it: dropped when its effect was looked for and is not there; without a probe nothing is certain.
    expect(await at(1_000n, 10 * DROP_SECONDS, { opNonce: async () => 4n }, async () => undefined)).toEqual({ state: "dropped" });
    expect(await at(1_000n, 10 * DROP_SECONDS, { opNonce: async () => 4n })).toEqual({ state: "waiting" });
    expect(await at(BigInt(140 + DROP_BLOCKS - 1), 10 * DROP_SECONDS, { opNonce: async () => 4n }, async () => undefined)).toEqual({ state: "waiting" });
  });

  describe("once its nonce went past it", () => {
    // A device kept the operation's intent, the bundler turned it down, and the account's later operations used its nonce.
    const since = { block: 140, at: 0 };
    const tip = BigInt(140 + DROP_BLOCKS);
    const failed = { transactionHash: "0xbb" as Hex, status: "success" } as TransactionReceipt;
    const at = (over: Partial<WatchPorts>, probe?: () => Promise<Hex | undefined>, now = DROP_SECONDS, block = tip) =>
      opFateOf(client(block, { "0xaa": receipt, "0xbb": failed }, BigInt(now)), { receipt: async () => undefined, known: async () => false, opNonce: async () => 4n, ...over }, sent, probe, since);

    test("the EntryPoint has no record of it over the whole stretch: dropped, with no probe and whatever the bundler says", async () => {
      const asked: [number, number][] = [];
      const ran = async (_opHash: Hex, from: number, to: number) => (asked.push([from, to]), undefined);
      expect(await at({ ran })).toEqual({ state: "dropped" });
      // From the block it was prepared at to the block read after the nonce.
      expect(asked).toEqual([[100, 140 + DROP_BLOCKS]]);
      // A bundler that does not answer, or still lists it, cannot keep an operation whose nonce is gone waiting for ever.
      expect(await at({ ran, known: async () => Promise.reject(new Error("429 too many requests")) })).toEqual({ state: "dropped" });
      expect(await at({ ran, known: async () => true })).toEqual({ state: "dropped" });
      // Its effect looked for too, and not there.
      expect(await at({ ran }, async () => undefined)).toEqual({ state: "dropped" });
    });

    test("never before the wait from the hand-over has run its course, in blocks and by the clock", async () => {
      const ran = async () => undefined;
      expect(await at({ ran }, undefined, DROP_SECONDS, tip - 1n)).toEqual({ state: "waiting" });
      expect(await at({ ran }, undefined, DROP_SECONDS - 1)).toEqual({ state: "waiting" });
    });

    test("an operation that ran is never called dropped: the EntryPoint's record finds it though the bundler lost its receipt, failed calls and all", async () => {
      expect(await at({ ran: async () => ({ success: true, txHash: "0xaa" }) }, async () => undefined)).toMatchObject({ state: "landed", success: true, receipt: { transactionHash: "0xaa" } });
      // Its calls failed, so the action's effect is not on the chain: it ran all the same, and paid its gas.
      expect(await at({ ran: async () => ({ success: false, txHash: "0xbb", reason: "0x1234" }) }, async () => undefined)).toEqual({ state: "landed", receipt: failed, success: false, reason: "0x1234" });
      // A record whose transaction the node does not give yet: waiting, not dropped.
      expect(await at({ ran: async () => ({ success: true, txHash: "0xcc" }) })).toEqual({ state: "waiting" });
      // A chain that does not answer is not "no record": the look fails and its caller waits.
      expect(at({ ran: async () => Promise.reject(new Error("block range too large")) })).rejects.toThrow("block range too large");
    });

    test("the EntryPoint's record is read as soon as the nonce moves, so an operation whose calls failed ends at once, without the bundler", async () => {
      const ran = async () => ({ success: false, txHash: "0xbb" as Hex, reason: "0x1234" as Hex });
      expect(await at({ ran }, async () => undefined, 1, 141n)).toEqual({ state: "landed", receipt: failed, success: false, reason: "0x1234" });
    });

    test("its effect is looked for again after the nonce is read: an operation that lands between the two reads is found", async () => {
      let nonceRead = false;
      const opNonce = async () => ((nonceRead = true), 4n);
      const probe = async () => (nonceRead ? ("0xaa" as Hex) : undefined);
      expect(await at({ opNonce }, probe)).toMatchObject({ state: "landed", success: true });
      nonceRead = false;
      expect(await at({ opNonce, ran: async () => undefined }, probe)).toMatchObject({ state: "landed", success: true });
    });
  });
});

describe("the EntryPoint's own record of an operation", () => {
  test("its UserOperationEvent, looked for by the operation's hash window by window over the whole stretch, with the revert reason of failed calls", async () => {
    const opHash = keccak256(stringToBytes("op"));
    const other = keccak256(stringToBytes("another op"));
    const entryPoint = route.gas.entryPoint;
    const log = (eventName: "UserOperationEvent" | "UserOperationRevertReason", hash: Hex, block: bigint, data: Hex) => ({
      address: entryPoint,
      topics: encodeEventTopics({ abi: entryPoint08Abi, eventName, args: { userOpHash: hash, sender: ME, ...(eventName === "UserOperationEvent" ? { paymaster: route.gas.paymaster } : {}) } } as never),
      data,
      blockNumber: numberToHex(block),
      blockHash: zeroHash,
      transactionHash: keccak256(stringToBytes(`tx ${hash} ${block}`)),
      transactionIndex: "0x0",
      logIndex: "0x0",
      removed: false,
    });
    const ran = (success: boolean) => encodeAbiParameters(parseAbiParameters("uint256, bool, uint256, uint256"), [3n, success, 1n, 1n]);
    const notOpen = encodeErrorResult({ abi: parseAbi(["error NotOpen()"]), errorName: "NotOpen" });
    const chain = [
      log("UserOperationEvent", other, 1_500n, ran(true)),
      log("UserOperationEvent", opHash, 4_321n, ran(false)),
      log("UserOperationRevertReason", opHash, 4_321n, encodeAbiParameters(parseAbiParameters("uint256, bytes"), [3n, notOpen])),
    ];
    const asked: [bigint, bigint][] = [];
    const client = createPublicClient({
      transport: custom({
        async request({ method, params }: { method: string; params: unknown[] }) {
          if (method !== "eth_getLogs") throw new Error(`unexpected ${method}`);
          const [filter] = params as [{ address: Address; fromBlock: Hex; toBlock: Hex; topics: (Hex | null)[] }];
          const [from, to] = [BigInt(filter.fromBlock), BigInt(filter.toBlock)];
          asked.push([from, to]);
          return chain.filter((l) => l.address === filter.address && BigInt(l.blockNumber) >= from && BigInt(l.blockNumber) <= to && filter.topics.every((topic, i) => topic === null || l.topics[i] === topic));
        },
      }),
    });
    const ports = watchPorts(client, "http://127.0.0.1:1/rpc", entryPoint, ME);
    expect(await ports.ran!(opHash, 100, 5_100)).toEqual({ success: false, txHash: chain[1]!.transactionHash, reason: notOpen });
    // Every window from the block it was prepared at to the one asked for, then the reason in the event's own block.
    expect(asked[0]![0]).toBe(100n);
    expect(asked.at(-2)![1]).toBe(5_100n);
    expect(asked.at(-1)).toEqual([4_321n, 4_321n]);
    expect(asked.length).toBeGreaterThan(2);
    expect(await ports.ran!(opHash, 4_322, 5_100)).toBeUndefined();
    expect(await ports.ran!(keccak256(stringToBytes("never handed over")), 100, 5_100)).toBeUndefined();
  });
});

describe("asking the bundler seldom", () => {
  test("on the first look and every fifteenth one after; in between no receipt yet and the operation still held", async () => {
    const asked: string[] = [];
    const ports = throttled({
      receipt: async () => (asked.push("receipt"), { success: true, txHash: "0xaa" as Hex }),
      known: async () => (asked.push("known"), false),
      opNonce: async () => 3n,
    });
    const op = keccak256(stringToBytes("op"));
    expect(await ports.receipt(op)).toMatchObject({ txHash: "0xaa" });
    expect(await ports.known(op)).toBe(false);
    for (let look = 1; look < 15; look++) {
      expect(await ports.receipt(op)).toBeUndefined();
      expect(await ports.known(op)).toBe(true);
    }
    expect(await ports.receipt(op)).toMatchObject({ txHash: "0xaa" });
    expect(asked).toEqual(["receipt", "known", "receipt"]);
  });

  test("a minute of looks at a pending operation, one a second, asks the bundler four times: its receipt, and whether it holds it only once the wait is over", async () => {
    const asked: string[] = [];
    const ports = throttled({
      receipt: async () => (asked.push("receipt"), undefined),
      known: async () => (asked.push("known"), true),
      opNonce: async () => 3n,
      ran: async () => undefined,
    });
    const chain = (now: number) => ({ getBlock: async () => ({ number: BigInt(1_000 + now * 5), timestamp: BigInt(now) }) }) as unknown as PublicClient;
    const sent = { opHash: keccak256(stringToBytes("op")), opNonce: 3, fromBlock: 1_000, from: ME };
    const look = (now: number) => opFateOf(chain(now), ports, sent, undefined, { block: 1_000, at: 0 });
    for (let now = 0; now < 60; now++) expect(await look(now)).toEqual({ state: "waiting" });
    expect(asked).toEqual(["receipt", "receipt", "receipt", "receipt"]);
    expect(await look(10 * DROP_SECONDS)).toEqual({ state: "waiting" });
    expect(asked).toContain("known");
  });

  test("the EntryPoint's record is the chain's, not the bundler's: read on every look", async () => {
    let reads = 0;
    const ports = throttled({ receipt: async () => undefined, known: async () => false, opNonce: async () => 3n, ran: async () => (reads++, undefined) });
    const op = keccak256(stringToBytes("op"));
    await ports.ran!(op, 100, 200);
    await ports.ran!(op, 100, 201);
    expect(reads).toBe(2);
    expect(throttled({ receipt: async () => undefined, known: async () => false, opNonce: async () => 3n }).ran).toBeUndefined();
  });

  test("the nonce is read at the block the follow names, not at the node's latest one", async () => {
    const asked: (bigint | undefined)[] = [];
    const ports = throttled({ receipt: async () => undefined, known: async () => false, opNonce: async (at) => (asked.push(at), 3n), ran: async () => undefined });
    const chain = { getBlock: async () => ({ number: 1_234n, timestamp: 5n }) } as unknown as PublicClient;
    await opFateOf(chain, ports, { opHash: keccak256(stringToBytes("op")), opNonce: 3, fromBlock: 1_000, from: ME });
    expect(asked).toEqual([1_234n]);
  });
});

describe("Take out of all that is held, with the gas in USDC", () => {
  const held = 25_000_000n;
  const gas = 45_000n;
  /** A transfer's own limits, as the bundler fills them: the paymaster asks for all of them before the transfer runs. */
  const filled = async (): Promise<PreparedOp> => ({ ...op(), callGasLimit: 70_000n, maxFeePerGas: 9_240_000n });

  test("the whole balance is short: the paymaster takes its part first, and it is said before any window", async () => {
    const f = ports(before({ usdc: held }), { prepare: filled });
    expect(await prepareUserOp(f.p, route, [transferCall(USDC, CORE, held)], gas, () => undefined)).toMatchObject({ ok: false, failure: { kind: "short" } });
    expect(f.signed).toEqual([]);
  });

  test("the most the sheet offers goes through, from a fresh address and from one that has delegated", async () => {
    for (const code of [undefined, `0xef0100${route.gas.account.slice(2).toLowerCase()}` as Hex]) {
      const read = before({ usdc: held, code });
      const most = mostToSend(held, gasInUsdc(gas, read, route));
      expect(held - most).toBeLessThan(50_000n);
      const f = ports(read, { prepare: filled });
      expect((await prepareUserOp(f.p, route, [transferCall(USDC, CORE, most)], gas, () => undefined)).ok).toBe(true);
    }
  });

  test("it still goes through when the bundler asks over twice the network's price", async () => {
    const read = before({ usdc: held, code: `0xef0100${route.gas.account.slice(2).toLowerCase()}` as Hex });
    const most = mostToSend(held, gasInUsdc(gas, read, route));
    const f = ports(read, { prepare: async () => ({ ...(await filled()), maxFeePerGas: (read.gasPrice * 22n) / 10n }) });
    expect((await prepareUserOp(f.p, route, [transferCall(USDC, CORE, most)], gas, () => undefined)).ok).toBe(true);
  });
});

describe("small readings", () => {
  test("the nonce after an operation let go of: its own while it is free, none once it is used, and that of an operation kept by a build with a key for each", () => {
    expect(atNonce(4n, undefined)).toBe(4n);
    expect(atNonce(4n, 4)).toBe(4n);
    // A node behind the one that gave the first its nonce.
    expect(atNonce(3n, 4)).toBe(4n);
    expect(atNonce(5n, 4)).toBeUndefined();
    const own = BigInt(Date.UTC(2026, 11, 28)) << 64n;
    expect(atNonce(4n, Number(own))).toBe(own);
  });

  test("the USDC an action moves out: its approves of the USDC, never the paymaster's, and its transfers", () => {
    expect(usdcSpent(raise, USDC, route.gas.paymaster)).toBe(100_000n);
    expect(usdcSpent([approveCall(USDC, route.gas.paymaster, 5n), raise[1]!], USDC, route.gas.paymaster)).toBe(0n);
    expect(usdcSpent([approveCall(CORE, CORE, 5n)], USDC, route.gas.paymaster)).toBe(0n);
    expect(usdcSpent([transferCall(USDC, CORE, 7n)], USDC, route.gas.paymaster)).toBe(7n);
    expect(usdcSpent([transferCall(CORE, CORE, 7n)], USDC, route.gas.paymaster)).toBe(0n);
  });

  test("a delegation is to this implementation exactly", () => {
    expect(delegatedTo(`0xef0100${route.gas.account.slice(2).toLowerCase()}`, route.gas.account)).toBe(true);
    expect(delegatedTo("0x", route.gas.account)).toBe(false);
    expect(delegatedTo(undefined, route.gas.account)).toBe(false);
  });

  test("Core's refusal inside a failed operation, bare or in Simple7702Account's ExecuteError", () => {
    const notOpen = encodeErrorResult({ abi: parseAbi(["error NotOpen()"]), errorName: "NotOpen" });
    expect(refusalOfOp(notOpen)).toMatchObject({ name: "NotOpen" });
    const wrapped = encodeErrorResult({ abi: parseAbi(["error ExecuteError(uint256 index, bytes reason)"]), errorName: "ExecuteError", args: [1n, notOpen] });
    expect(refusalOfOp(wrapped)).toMatchObject({ name: "NotOpen" });
    expect(refusalOfOp("0x")).toBeUndefined();
  });

  test("Signals' refusal is named the same two ways, and never read as Core's", () => {
    const unlisted = encodeErrorResult({ abi: parseAbi(["error UnlistedDonee()"]), errorName: "UnlistedDonee" });
    const wrapped = encodeErrorResult({ abi: parseAbi(["error ExecuteError(uint256 index, bytes reason)"]), errorName: "ExecuteError", args: [2n, unlisted] });
    for (const reason of [unlisted, wrapped]) {
      expect(signalsRefusalOfOp(reason)).toBe("UnlistedDonee");
      expect(refusalOfOp(reason)).toBeUndefined();
    }
    expect(signalsRefusalOfOp(undefined)).toBeUndefined();
  });

  test("the person's no and the paymaster's shortfall are told apart from other errors", () => {
    expect(refusedByPerson(Object.assign(new Error("x"), { code: 4001 }))).toBe(true);
    expect(refusedByPerson(new Error("User rejected the request."))).toBe(true);
    expect(refusedByPerson(new Error("execution reverted"))).toBe(false);
    expect(shortOfUsdc(new Error("UserOperation reverted during simulation with reason: AA33 reverted 0x"))).toBe(true);
    expect(shortOfUsdc(new Error("AA23 reverted"))).toBe(false);
  });
});
