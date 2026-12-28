import { plugin } from "bun";
import { afterEach, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Inside a Farcaster phone app, a Hand with no reward is made free by ether put on the address first
 * (topup.ts): the token asked of the client, the server's answer, the wait for the ether, and what a
 * press that was told it is free does when it does not come. Run by topup.test.ts in a process of its
 * own: the played modules would stand for other files too.
 */

plugin({
  name: "ahand-config",
  setup(build) {
    const sepolia = JSON.parse(readFileSync(join(import.meta.dir, "../config/base-sepolia.json"), "utf8")) as Record<string, unknown>;
    build.module("virtual:ahand-config", () => ({ contents: `export default ${JSON.stringify({ ...sepolia, sponsor: true })};`, loader: "js" }));
  },
});

const ADDRESS = "0x00000000000000000000000000000000000000a1";
let client = { phone: true };
let balances: bigint[] = [];
let tokenAsked = 0;
mock.module("../miniapp", () => ({
  inMiniApp: () => true,
  inWebClient: () => !client.phone,
  miniApp: async () => ({ quickAuth: { getToken: async () => (tokenAsked++, { token: "qa.token.sig" }) } }),
}));
mock.module("./who", () => ({ whoByClient: () => true, whoNow: () => ADDRESS }));
mock.module("../chain/hooks", () => ({ clientOf: () => ({ getBalance: async () => (balances.length > 1 ? balances.shift()! : (balances[0] ?? 0n)) }) }));
mock.module("./state", () => ({ connectedKeptByPrivy: async () => false }));

const { topUp, topUpAccount } = await import("./topup");
const { forgetFree, freeAtPress } = await import("./free");

let server: (body: { method: string; params: unknown[] }, auth: string | null) => Response = () => Response.json({ raise: true, thank: true });
const posted: { method: string; params: unknown[]; auth: string | null }[] = [];
globalThis.fetch = (async (_url: string, init?: RequestInit) => {
  if (!init || init.method !== "POST") return Response.json({ raise: true, thank: true });
  const body = JSON.parse(String(init.body)) as { method: string; params: unknown[] };
  const auth = new Headers(init.headers).get("authorization");
  posted.push({ ...body, auth });
  return server(body, auth);
}) as unknown as typeof fetch;

afterEach(() => {
  forgetFree();
  client = { phone: true };
  balances = [];
  tokenAsked = 0;
  posted.length = 0;
});

const need = 10_000n * 1_000_000_000n;
const brings = () => Response.json({ jsonrpc: "2.0", id: 1, result: { value: `0x${need.toString(16)}`, atLeast: `0x${need.toString(16)}` } });

describe("ether put on the address inside a Farcaster phone app", () => {
  test("only a phone app's own account: never in the web client", () => {
    expect(topUpAccount()).toBe(true);
    client = { phone: false };
    expect(topUpAccount()).toBe(false);
  });

  test("the client's token goes as a bearer with the address, and the page waits until the ether is there", async () => {
    server = brings;
    balances = [0n, 0n, need];
    expect(await topUp("raise")).toBe(true);
    expect(tokenAsked).toBe(1);
    expect(posted).toEqual([{ jsonrpc: "2.0", id: 1, method: "ahand_topUp", params: [ADDRESS, "raise"], auth: "Bearer qa.token.sig" } as never]);
  });

  test("turned down, or perhaps sent: false, and nothing is asked again", async () => {
    server = () => Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32505, message: "this person's day is full" } });
    expect(await topUp("raise")).toBe(false);
    server = () => new Response(null, { status: 502 });
    expect(await topUp("thank")).toBe(false);
    expect(posted).toHaveLength(2);
  });

  test("a press told it is free: the ether brought, it sends as anywhere else; turned down, it stops with nothing sent", async () => {
    server = brings;
    balances = [need];
    expect(await freeAtPress("raise", true, true)).toBe(false);
    forgetFree();
    server = () => Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32000, message: "the day is full" } });
    expect(await freeAtPress("thank", true, true)).toBe("not-free");
    // Not told it is free: no stop, the person pays.
    forgetFree();
    expect(await freeAtPress("thank", false, true)).toBe(false);
  });
});
