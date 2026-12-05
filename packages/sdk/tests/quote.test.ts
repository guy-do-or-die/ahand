import { describe, expect, test } from "vitest";
import { createHash } from "node:crypto";
import { bytesToHex, hexToBytes, sha256, stringToBytes, stringToHex, type Address, type Hex } from "viem";

const sha384Hex = (text: string) => `0x${createHash("sha384").update(text).digest("hex")}`;

import type { AttestBody, InfoBody } from "../../../apps/mod/src/api.ts";
import { checkAppCompose, checkQuote, eventsBound, readTdReport, replayRtmr3, reportDataOf, runtimeEventDigests, type QuotePins } from "../src/quote.js";
import { addressIn, chainIn, fixtureEns, pinnedEns, sepoliaReader } from "../src/ens.js";
import { coinTypeOf, ENS_CHAIN_ID, HANDS_CHAIN_ID, HANDS_COIN_TYPE, handLabel } from "../src/guard-names.js";

const K: Address = "0x1000000000000000000000000000000000000001";
const N: Hex = `0x${"4e".repeat(32)}`;
const J_ID: Address = "0x7000000000000000000000000000000000000007";
const CORE: Address = "0x62B2000000000000000000000000000000008251";
const FACTORY: Address = "0xFAC0000000000000000000000000000000000000";
const USDC: Address = "0x036C000000000000000000000000000000000E7e";
const NONCE: Hex = `0x${"99".repeat(32)}`;
const MRTD: Hex = `0x${"0d".repeat(48)}`;
const RTMR: Hex[] = [0, 1, 2].map((i) => `0x${String(i).repeat(96)}` as Hex);

const APP_COMPOSE = JSON.stringify({
  allowed_envs: ["ACI_KEY", "MOD_ID_KEY"],
  kms_enabled: true,
  local_key_provider_enabled: false,
  public_logs: false,
  docker_compose_file: `services:\n  mod:\n    image: oven/bun@sha256:abc\n    environment:\n      CORE: "${CORE}"\n      FACTORY: "${FACTORY}"\n      USDC: "${USDC}"\n`,
});
const C = sha256(stringToBytes(APP_COMPOSE));

const RAW_EVENTS = [
  { imr: 3, event_type: 0x08000001, event: "compose-hash", event_payload: C.slice(2) },
  { imr: 3, event_type: 0x08000001, event: "key-provider", event_payload: stringToHex(JSON.stringify({ name: "kms", id: "x" })).slice(2) },
  { imr: 3, event_type: 0x08000001, event: "system-ready", event_payload: "" },
];
/** The events with the digests dstack writes (V1), as a real event log carries them. */
const EVENTS = await Promise.all(RAW_EVENTS.map(async (e) => ({ ...e, digest: (await runtimeEventDigests(e.event, e.event_payload)).v1.slice(2) })));

async function quoteOf(reportData: Hex, rtmr3: Hex, debug = false): Promise<Hex> {
  const q = new Uint8Array(48 + 584);
  q[0] = 4;
  const body = 48;
  if (debug) q[body + 120] = 1;
  q.set(hexToBytes(MRTD), body + 136);
  RTMR.forEach((r, i) => q.set(hexToBytes(r), body + 328 + i * 48));
  q.set(hexToBytes(rtmr3), body + 472);
  q.set(hexToBytes(reportData), body + 520);
  return bytesToHex(q);
}

const PINS: QuotePins = { mrtd: [MRTD], rtmr0: [RTMR[0]], rtmr1: [RTMR[1]], rtmr2: [RTMR[2]], compose: [C], ensCompose: false };

function modAt(attest: Partial<AttestBody>, mode: "tee" | "operator" = "tee") {
  return (async (url: string) => {
    const info: InfoBody = { jId: J_ID, k: K, n: N, boot: 1, mode };
    if (url.endsWith("/v1/info")) return new Response(JSON.stringify({ body: JSON.stringify(info), sig: "0x" }));
    return new Response(JSON.stringify({ body: JSON.stringify(attest), sig: "0x" }));
  }) as unknown as typeof fetch;
}

async function goodAttest(change: { debug?: boolean; rtmr3?: Hex; compose?: string; events?: typeof EVENTS } = {}): Promise<AttestBody> {
  const rd = await reportDataOf(K, N, J_ID, NONCE);
  const events = change.events ?? EVENTS;
  const rtmr3 = change.rtmr3 ?? (await replayRtmr3(events));
  return { nonce: NONCE, quote: await quoteOf(rd, rtmr3, change.debug), report_data: rd, event_log: JSON.stringify(events), app_compose: change.compose ?? APP_COMPOSE, vm_config: "{}", preimage: { k: K, n: N, jId: J_ID } };
}

const ens = { core: CORE, factory: FACTORY, token: USDC };
const upToDate = async () => ({ status: "UpToDate" });

describe("line 3: the quote", () => {
  test("report_data is sha256 of the tag and the three keys, then the nonce", async () => {
    const rd = await reportDataOf(K, N, J_ID, NONCE);
    const pre = new Uint8Array([...stringToBytes("ahand-mod/v1"), ...hexToBytes(K), ...hexToBytes(N), ...hexToBytes(J_ID)]);
    expect(rd).toBe(`${sha256(pre)}${NONCE.slice(2)}`);
  });

  test("the TD report is read at TDX's offsets", async () => {
    const td = readTdReport(hexToBytes(await quoteOf(`0x${"77".repeat(64)}`, `0x${"33".repeat(48)}`, true)));
    expect(td).toEqual({ debug: true, mrtd: MRTD, rtmr: [...RTMR, `0x${"33".repeat(48)}`], reportData: `0x${"77".repeat(64)}` });
  });

  test("a mod on the operator's machine is 'operator', with its own word for K, N and J_id", async () => {
    const check = await checkQuote({ endpoint: "https://j", ens, fetch: modAt({}, "operator") });
    expect(check).toMatchObject({ state: "operator", k: K, n: N, jId: J_ID });
  });

  test("a whole quote passes", async () => {
    const check = await checkQuote({ endpoint: "https://j", ens, fetch: modAt(await goodAttest()), verify: upToDate, pins: PINS, nonce: NONCE });
    expect(check.why).toBeUndefined();
    expect(check.state).toBe("pass");
    expect(check.facts.compose).toBe(C);
  });

  test.each([
    ["no quote verifier", {}, { verify: undefined }, "no-quote-verifier"],
    ["a TD in debug", { debug: true }, {}, "debug"],
    ["an event log that does not replay to RTMR3", { rtmr3: `0x${"00".repeat(48)}` as Hex }, {}, "rtmr3"],
    ["an OS that is not pinned", {}, { pins: { ...PINS, mrtd: [] } }, "os-not-pinned"],
    ["a compose that is not pinned", {}, { pins: { ...PINS, compose: [] } }, "compose-not-pinned"],
    ["a stale TCB", {}, { verify: async () => ({ status: "OutOfDate" }) }, "tcb"],
    ["a compose ENS does not list after the freeze", {}, { ens: { ...ens, compose: `0x${"00".repeat(32)}` } }, "compose-not-in-ens"],
    ["no ahand.compose once the freeze requires it", {}, { pins: { ...PINS, ensCompose: true } }, "compose-not-in-ens"],
    [
      "payloads swapped under the real digests (the pinned compose-hash and kms claimed by another image)",
      { events: EVENTS.map((e) => (e.event === "key-provider" ? { ...e, event_payload: stringToHex(JSON.stringify({ name: "local" })).slice(2) } : e)).map((e, i) => (i === 1 ? { ...e, event_payload: stringToHex(JSON.stringify({ name: "kms", id: "forged" })).slice(2) } : e)) },
      {},
      "event-digest",
    ],
  ] as [string, Parameters<typeof goodAttest>[0], Record<string, unknown>, string][])("refuses %s", async (_what, attest, input, why) => {
    const check = await checkQuote({ endpoint: "https://j", ens, fetch: modAt(await goodAttest(attest)), verify: upToDate, pins: PINS, nonce: NONCE, ...(input as object) });
    expect(check).toMatchObject({ state: "fail", why });
  });

  test("a compose ENS lists after the freeze passes", async () => {
    const check = await checkQuote({ endpoint: "https://j", ens: { ...ens, compose: `0x${"00".repeat(32)},${C}` }, fetch: modAt(await goodAttest()), verify: upToDate, pins: { ...PINS, ensCompose: true }, nonce: NONCE });
    expect(check.state).toBe("pass");
  });

  test("an event's digest must be its own name and payload's, V1 or V2 as dstack writes them", async () => {
    const { v1, v2 } = await runtimeEventDigests("compose-hash", "abcd");
    // cc-eventlog's own test vector for V2's preimage.
    expect(v2).toBe(sha384Hex('{"name":"compose-hash","payload":"abcd","type":134217729}'));
    expect(await eventsBound([{ imr: 3, event: "compose-hash", event_payload: "abcd", digest: v1.slice(2) }])).toBe(true);
    expect(await eventsBound([{ imr: 3, event: "compose-hash", event_payload: "abcd", digest: v2.slice(2) }])).toBe(true);
    expect(await eventsBound([{ imr: 3, event: "compose-hash", event_payload: "abce", digest: v1.slice(2) }])).toBe(false);
    expect(await eventsBound([{ imr: 3, event_type: 1, event: "compose-hash", event_payload: "abcd", digest: v1.slice(2) }])).toBe(false);
  });

  test("refuses a quote for another nonce", async () => {
    const check = await checkQuote({ endpoint: "https://j", ens, fetch: modAt(await goodAttest()), verify: upToDate, pins: PINS, nonce: `0x${"98".repeat(32)}` });
    expect(check).toMatchObject({ state: "fail", why: "nonce" });
  });

  test.each([
    ["a third env", { allowed_envs: ["ACI_KEY", "MOD_ID_KEY", "X"] }, "compose-envs"],
    ["a local key provider", { local_key_provider_enabled: true }, "compose-local-keys"],
    ["public logs", { public_logs: true }, "compose-public-logs"],
    ["an ssh service", { docker_compose_file: "services:\n  ssh:\n" }, "compose-ssh-or-dev"],
  ])("app_compose with %s is refused", (_what, change, why) => {
    expect(checkAppCompose(JSON.stringify({ ...JSON.parse(APP_COMPOSE), ...change }), ens)).toBe(why);
  });

  test("records pinned by the build hold the quoted compose to their Core, factory and token", async () => {
    const pinned = await pinnedEns({ core: CORE, token: USDC, jId: J_ID, endpoint: "https://j", factory: FACTORY, factoryChain: 84532 }).mod(84532);
    const ask = async (records: typeof pinned) => checkQuote({ endpoint: "https://j", ens: records, fetch: modAt(await goodAttest()), verify: upToDate, pins: PINS, nonce: NONCE });
    expect((await ask(pinned)).state).toBe("pass");
    const other: Address = "0x9999999999999999999999999999999999999999";
    expect(await ask({ ...pinned, core: other })).toMatchObject({ state: "fail", why: "compose-core" });
    expect(await ask({ ...pinned, factory: other })).toMatchObject({ state: "fail", why: "compose-factory" });
    expect(await ask({ ...pinned, token: other })).toMatchObject({ state: "fail", why: "compose-usdc" });
  });

  test("app_compose must carry ENS's Core, factory and USDC as literals", () => {
    expect(checkAppCompose(APP_COMPOSE, ens)).toBeUndefined();
    expect(checkAppCompose(APP_COMPOSE, { ...ens, core: FACTORY.replace("FAC", "FAD") as Address })).toBe("compose-core");
  });
});

describe("ENS helpers", () => {
  test("a chain's coin type is ENSIP-11's", () => {
    expect(coinTypeOf(11155111)).toBe(2158638759n);
    // The Hands' chain, Base Sepolia: ahand.eth's addr for it is the Core.
    expect(HANDS_CHAIN_ID).toBe(84532);
    expect(HANDS_COIN_TYPE).toBe(2147568180n);
    expect(coinTypeOf(1)).toBe(60n);
  });

  test("the names stay on Ethereum Sepolia, another chain than the Hands'", () => {
    expect(ENS_CHAIN_ID).toBe(11155111);
    expect(ENS_CHAIN_ID).not.toBe(HANDS_CHAIN_ID);
  });

  test("a Hand's label carries its chain", () => {
    expect(handLabel(HANDS_CHAIN_ID, "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251", 7n)).toBe("h84532-62b211df-7");
    expect(handLabel(11155111, "0xA04fBac5B6e3DB6f4a2e077A79452C8C460eb9A7", 7n)).toBe("h11155111-a04fbac5-7");
  });

  test("an address and a chain are read from a CAIP-10 record", () => {
    expect(addressIn(`eip155:84532:${FACTORY.toLowerCase()}`)?.toLowerCase()).toBe(FACTORY.toLowerCase());
    expect(chainIn(`eip155:84532:${FACTORY}`)).toBe(84532);
    expect(addressIn("nothing")).toBeUndefined();
  });

  test("the second RPC is asked only when the first fails, and both failing is a failure", async () => {
    const asked: number[] = [];
    const clients = [0, 1].map((i) => ({ i }) as never);
    const reader = sepoliaReader(["a", "b"], clients);
    expect(await reader.read(async (c: any) => (asked.push(c.i), c.i))).toBe(0);
    expect(await reader.read(async (c: any) => {
      asked.push(c.i);
      if (c.i === 0) throw new Error("down");
      return c.i;
    })).toBe(1);
    expect(asked).toEqual([0, 0, 1]);
    await expect(reader.read(async () => Promise.reject(new Error("down")))).rejects.toThrow("down");
  });

  test("a stand's fixture never has a Hand name", async () => {
    const fixture = fixtureEns({ core: CORE, jId: J_ID });
    expect(fixture.source).toBe("fixture");
    expect(await fixture.handName(FACTORY, 84532, 1n)).toBeUndefined();
  });

  test("pinned records are the caller's own values, with no block, no spawner and no Hand name", async () => {
    const records = { core: CORE, token: USDC, jId: J_ID, endpoint: "https://mod.example", factory: FACTORY, factoryChain: 84532 };
    const pinned = pinnedEns({ ...records, spawner: FACTORY });
    expect(pinned.source).toBe("pinned");
    expect(await pinned.mod(84532)).toEqual(records);
    expect(await pinned.handName(FACTORY, 84532, 1n)).toBeUndefined();
  });
});
