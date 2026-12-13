import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { ACCOUNT, behave, client, configured, open, pageMade, place, pressBack, wait } from "./farcaster-client";

/**
 * aHand with a Farcaster client around it (src/miniapp.ts, src/wallet): the mini app SDK itself,
 * talking to a stand-in for the client (farcaster-client.ts). A page that met a client stays inside
 * it, and the SDK picks its channel once, as it loads: so this file runs in a process of its own,
 * which miniapp.test.ts starts. By hand: `bun test ./tests/miniapp-client.tsx` in apps/web.
 */

configured("config.example.json");

let copies = 0;
/** The module as a page that just opened has it: nothing asked yet. */
const opened = async () => (await import(`../src/miniapp.ts?client-test=${++copies}`)) as typeof import("../src/miniapp");

beforeAll(() => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18313/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  pageMade();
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
  }, 20_000);
});

describe("a phone's own Back", () => {
  const can = ["wallet.getEthereumProvider", "back"];
  const phone = (agent: string) => Object.defineProperty(navigator, "userAgent", { value: agent, configurable: true });
  const ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel) Chrome/140 Mobile";
  let back = 0;
  const went = () => ((back = 0), (window.history.back = () => void back++));
  const history = { canGoBack: false };

  test("is asked for once, closes the sheet on top, then goes a step back, and from the first screen closes the app on Android alone", async () => {
    for (const [agent, closes] of [[ANDROID, ["close"]], ["Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)", []]] as const) {
      localStorage.clear();
      phone(agent);
      behave({ can });
      place("webview");
      went();
      Object.defineProperty(window, "navigation", { value: history, configurable: true });
      const app = await opened();
      await app.miniAppBack();
      expect(client.told).toEqual(["back true"]);

      history.canGoBack = true;
      const sheet = document.body.appendChild(document.createElement("dialog"));
      sheet.setAttribute("open", "");
      let closed = 0;
      sheet.addEventListener("cancel", () => (closed++, sheet.remove()));
      pressBack();
      expect([closed, back]).toEqual([1, 0]);
      pressBack();
      expect([closed, back]).toEqual([1, 1]);

      history.canGoBack = false;
      pressBack();
      await wait(10);
      expect(back).toBe(1);
      expect(client.told).toEqual(["back true", ...closes]);
      // This copy of the module stays in the process: its Back goes with it.
      (await import("@farcaster/miniapp-sdk")).sdk.back.onback = null;
    }
  });

  test("a client that loads the app again and again for it is asked twice and then left alone, and its splash lifts all the same; one that let the page live is asked every time", async () => {
    phone(ANDROID);
    place("webview");
    const real = globalThis.setTimeout;
    let settle: (() => void) | undefined;
    globalThis.setTimeout = ((run: () => void, ms?: number, ...rest: unknown[]) => (ms === 6_000 ? ((settle = run), 0) : real(run, ms, ...(rest as [])))) as typeof setTimeout;
    const load = async (lives: boolean) => {
      behave({ can });
      const app = await opened();
      await app.miniAppBack();
      await app.miniAppReady();
      if (lives) settle?.();
      settle = undefined;
      return client.told.length;
    };
    try {
      localStorage.clear();
      // The client's one reload, and then a page that lives: asked again at each opening.
      for (const lives of [false, true, false, true, true]) expect(await load(lives)).toBe(2);
      localStorage.clear();
      const asked: number[] = [];
      for (let n = 0; n < 24; n++) asked.push(await load(false));
      expect(asked).toEqual([2, 2, ...Array(21).fill(1), 2]);
    } finally {
      globalThis.setTimeout = real;
    }
  });

  test("is not asked of the web client, nor of a phone app that has none", async () => {
    for (const [where, says] of [["frame", can], ["webview", ["wallet.getEthereumProvider"]]] as const) {
      localStorage.clear();
      behave({ can: [...says] });
      place(where);
      await (await opened()).miniAppBack();
      expect(client.told).toEqual([]);
    }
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
    const does = (run: () => void, ms = 30) =>
      act(async () => {
        run();
        await wait(ms);
      });
    await does(() => draw(true));
    return {
      told,
      does,
      /** Past the moment a refusal counts: the client is first asked whether it gives an account after all. */
      refused: () => does(() => undefined, 2_100),
      says: () => document.body.textContent ?? "",
      outlast: () => does(() => clocks.splice(0).forEach((run) => run())),
      done: () => does(() => (root.unmount(), box.remove())),
    };
  }

  test("choosing a wallet for longer than the clock is not a failure: the sheet waits, and closes once they are in", async () => {
    const choosing = open();
    const page = await pressed([choosing.ask]);
    expect(page.says()).toBe("");
    await page.outlast();
    expect(page.says()).toContain(WAITING);
    expect(page.says()).not.toContain(NOT_IN);
    // Nothing was found in this browser here, and the one name is the app's own word.
    expect(page.says()).not.toContain("Found in this browser");
    expect(page.says()).not.toContain("This site can't check them");
    await page.does(() => choosing.give([ACCOUNT]));
    expect(page.told).toEqual([ACCOUNT, "closed"]);
    expect(page.says()).toBe("");
    await page.done();
  });

  test("a no is said once the client is seen to give no account, before the clock or after it", async () => {
    const quick = await pressed([() => Promise.reject({ code: 4001 })]);
    expect(quick.says()).toBe("Opening log in…");
    await quick.refused();
    expect(quick.says()).toContain(REFUSED);
    expect(quick.told).toEqual([]);
    await quick.done();

    const choosing = open();
    const slow = await pressed([choosing.ask]);
    await slow.outlast();
    await slow.does(choosing.refuse);
    await slow.refused();
    expect(slow.says()).toContain(REFUSED);
    expect(slow.says()).not.toContain(WAITING);
    await slow.done();
  });

  test("a wallet chosen for longer than the client itself waits: it answers no and gives the account, and the person is in with no word of a refusal", async () => {
    let chosen: string[] = [];
    const choosing = open();
    const page = await pressed([choosing.ask], () => chosen);
    await page.outlast();
    await page.does(() => {
      choosing.refuse();
      setTimeout(() => (chosen = [ACCOUNT]), 200);
    });
    expect(page.says()).toContain(WAITING);
    await page.does(() => undefined, 1_000);
    expect(page.told).toEqual([ACCOUNT, "closed"]);
    expect(page.says()).toBe("");
    await page.done();
  });

  test("whoever gets in by another request is in: the sheet that said no closes", async () => {
    let chosen: string[] = [];
    const page = await pressed([() => Promise.reject({ code: 4001 })], () => chosen);
    await page.refused();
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
