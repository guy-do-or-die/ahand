import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { plugin } from "bun";

/**
 * aHand with a Farcaster client around it (src/miniapp.ts, src/wallet): the mini app SDK itself,
 * talking to a stand-in for the client that speaks its wire (comlink messages) and can be deaf, slow
 * or silent, as the real ones were seen to be. A page that met a client stays inside it, and the SDK
 * picks its channel once, as it loads: so this file runs in a process of its own, which
 * miniapp.test.ts starts. By hand: `bun test ./tests/miniapp-client.tsx` in apps/web.
 */

const example = readFileSync(join(import.meta.dir, "../src/config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

const ACCOUNT = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface Message {
  id: string;
  type: "GET" | "APPLY";
  path: string[];
  argumentList?: { value: unknown }[];
}

interface Behaviour {
  /** Takes a message: false loses it. `nth` counts the requests for the context since `behave`. */
  hears: (nth: number) => boolean;
  /** How long the answer to a request for the context takes. */
  answersIn: number;
  /** The wallet: an answer to each request, or a promise of one that may never come. */
  wallet: (method: string) => unknown;
}

/** The client: how it behaves now, and what it was asked. */
const client = { hears: () => true, answersIn: 0, wallet: () => null, contexts: 0, ready: 0 } as Behaviour & { contexts: number; ready: number };
const behave = (now: Partial<Behaviour>) => Object.assign(client, { hears: () => true, answersIn: 0, wallet: () => null, contexts: 0, ready: 0 }, now);

async function take(message: Message): Promise<void> {
  const asked = message.path.join(".");
  const nth = asked === "context" ? ++client.contexts : client.contexts;
  if (!client.hears(nth)) return;
  let value: unknown;
  if (asked === "context") {
    await wait(client.answersIn);
    value = { client: { clientFid: 9152, added: false }, user: { fid: 1 } };
  } else if (asked === "ready") client.ready++;
  else if (asked === "getCapabilities") value = ["wallet.getEthereumProvider"];
  else if (asked === "ethProviderRequestV2") {
    const request = message.argumentList![0]!.value as { id: number; method: string };
    const answer = await Promise.resolve(client.wallet(request.method)).then(
      (result) => ({ result }),
      (error: { code: number }) => ({ error }),
    );
    value = { jsonrpc: "2.0", id: request.id, ...answer };
  }
  const data = { id: message.id, type: "RAW", value };
  window.dispatchEvent(new MessageEvent("message", { data }));
  document.dispatchEvent(new MessageEvent("FarcasterFrameCallback", { data }));
}

const page = globalThis as { parent?: unknown; ReactNativeWebView?: unknown };
let own: unknown;

/** Puts the page in the web client's frame, in a phone app's webview, or in neither. */
function place(where: "frame" | "webview" | "none"): void {
  page.parent = where === "frame" ? { postMessage: (message: Message) => void take(message) } : own;
  if (where === "webview") page.ReactNativeWebView = { postMessage: (message: string) => void take(JSON.parse(message) as Message) };
  else delete page.ReactNativeWebView;
}

let copies = 0;
/** The module as a page that just opened has it: nothing asked yet. */
const opened = async () => (await import(`../src/miniapp.ts?client-test=${++copies}`)) as typeof import("../src/miniapp");

beforeAll(() => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18313/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  own = page.parent;
});
afterAll(async () => {
  place("none");
  await GlobalRegistrator.unregister();
});

describe("a client that does not answer at once", () => {
  test("in a frame: one that was not listening yet is asked again, and its splash lifts", async () => {
    const since = Date.now();
    behave({ hears: () => Date.now() - since > 1_200 });
    place("frame");
    const app = await opened();
    const ready = app.miniAppReady();
    expect(await app.miniApp()).toBeDefined();
    expect(app.inMiniApp()).toBe(true);
    await ready;
    expect(client.ready).toBe(1);
  });

  test("in a frame: a busy one that answers only the first request, and late, is heard, and then asked no more", async () => {
    behave({ hears: (nth) => nth === 1, answersIn: 1_300 });
    place("frame");
    const app = await opened();
    expect(await app.miniApp()).toBeDefined();
    expect(app.inMiniApp()).toBe(true);
    const asked = client.contexts;
    await wait(1_200);
    expect(client.contexts).toBe(asked);
  });

  test("in a webview: the page goes on as outside a client after a second, and a late answer still lifts the splash and lets the person in", async () => {
    let listening = false;
    behave({
      hears: () => listening,
      wallet: (method) => (method === "eth_accounts" ? [ACCOUNT] : method === "eth_chainId" ? "0x7a69" : null),
    });
    place("webview");
    const app = await import("../src/miniapp");
    const { rejoinMiniApp } = await import("../src/wallet/state");
    const ready = app.miniAppReady();
    const since = Date.now();
    expect(await app.miniApp()).toBeUndefined();
    expect(Date.now() - since).toBeLessThan(1_500);
    // The wallet layer is made now, for a page outside a client: nothing of the client's in it.
    expect(await rejoinMiniApp()).toBeUndefined();
    expect(app.inMiniApp()).toBe(false);

    listening = true;
    await ready;
    expect(client.ready).toBe(1);
    expect(app.inMiniApp()).toBe(true);
    expect(await app.miniApp()).toBeDefined();
    expect(await rejoinMiniApp()).toBe(ACCOUNT);
  });
});
