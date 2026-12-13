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

describe("logging in with the client's account", () => {
  const WAITING = "Waiting for your answer in Farcaster…";
  const NOT_IN = "Couldn't log in";
  const REFUSED = "You said no. You're not logged in.";
  const realTimeout = globalThis.setTimeout;
  let clocks: (() => void)[] = [];
  let state: typeof import("../src/wallet/state");
  let act: typeof import("react").act;

  beforeAll(async () => {
    behave({});
    place("frame");
    expect(await (await import("../src/miniapp")).miniApp()).toBeDefined();
    state = await import("../src/wallet/state");
    ({ act } = await import("react"));
    // The app's one long clock here goes when a test says so (`outlast`), the others by themselves.
    globalThis.setTimeout = ((run: () => void, ms?: number, ...rest: unknown[]) =>
      ms === state.MINIAPP_CONNECT_MS ? clocks.push(run) : realTimeout(run, ms, ...(rest as []))) as typeof setTimeout;
  });
  afterAll(() => {
    globalThis.setTimeout = realTimeout;
  });

  /** "Log in" pressed on a page nobody is in, with the client's wallet answering as `requests` say, one after another. */
  async function pressed(requests: (() => unknown)[], given: () => string[] = () => []) {
    const { createRoot } = await import("react-dom/client");
    const { Ambient } = await import("../src/ui/ambient");
    const { ConnectSheet } = await import("../src/wallet/ConnectSheet");
    await state.disconnectWallet();
    clocks = [];
    behave({ wallet: (method) => (method === "eth_requestAccounts" ? requests.shift()!() : method === "eth_accounts" ? given() : method === "eth_chainId" ? "0x7a69" : null) });
    const told: string[] = [];
    const box = document.body.appendChild(document.createElement("div"));
    const root = createRoot(box);
    const draw = (open: boolean) =>
      root.render(
        <Ambient lang="en" lens={false}>
          {open ? <ConnectSheet onConnected={(address) => void told.push(address)} onClose={() => (told.push("closed"), draw(false))} /> : null}
        </Ambient>,
      );
    const does = (run: () => void) =>
      act(async () => {
        run();
        await wait(30);
      });
    await does(() => draw(true));
    return {
      told,
      does,
      says: () => document.body.textContent ?? "",
      outlast: () => does(() => clocks.splice(0).forEach((run) => run())),
      done: () => does(() => (root.unmount(), box.remove())),
    };
  }

  /** A request the client leaves open until the test answers it. */
  function open() {
    let give!: (accounts: string[]) => void;
    let refuse!: () => void;
    const answer = new Promise<string[]>((resolve, reject) => {
      give = resolve;
      refuse = () => reject({ code: 4001 });
    });
    return { ask: () => answer, give, refuse };
  }

  test("choosing a wallet for longer than the clock is not a failure: the sheet waits, and closes once they are in", async () => {
    const choosing = open();
    const page = await pressed([choosing.ask]);
    expect(page.says()).toBe("");
    await page.outlast();
    expect(page.says()).toContain(WAITING);
    expect(page.says()).not.toContain(NOT_IN);
    await page.does(() => choosing.give([ACCOUNT]));
    expect(page.told).toEqual([ACCOUNT, "closed"]);
    expect(page.says()).toBe("");
    await page.done();
  });

  test("a no is said at once, before the clock or after it", async () => {
    const quick = await pressed([() => Promise.reject({ code: 4001 })]);
    expect(quick.says()).toContain(REFUSED);
    expect(quick.told).toEqual([]);
    await quick.done();

    const choosing = open();
    const slow = await pressed([choosing.ask]);
    await slow.outlast();
    await slow.does(choosing.refuse);
    expect(slow.says()).toContain(REFUSED);
    expect(slow.says()).not.toContain(WAITING);
    await slow.done();
  });

  test("whoever gets in by another request is in: the sheet that said no closes", async () => {
    let chosen: string[] = [];
    const page = await pressed([() => Promise.reject({ code: 4001 })], () => chosen);
    expect(page.says()).not.toBe("");
    chosen = [ACCOUNT];
    await page.does(() => void state.rejoinMiniApp());
    expect(page.told).toEqual([ACCOUNT, "closed"]);
    expect(page.says()).toBe("");
    await page.done();
  });

  test("a client that never answers does not hold the person: its account can be pressed again, and only the last request says no", async () => {
    const lost = open();
    const again = open();
    const page = await pressed([lost.ask, again.ask]);
    await page.outlast();
    await page.does(() => document.querySelector<HTMLButtonElement>('button[data-value="farcaster"]')!.click());
    await page.does(lost.refuse);
    expect(page.says()).toContain(WAITING);
    expect(page.says()).not.toContain(REFUSED);
    await page.does(() => again.give([ACCOUNT]));
    expect(page.told).toEqual([ACCOUNT, "closed"]);
    await page.done();
  });
});
