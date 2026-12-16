import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";

import { ACCOUNT, behave, configured, open, pageMade, place, wait } from "./farcaster-client";

/**
 * A Farcaster phone app's webview around a build that logs in through Privy: the client's account is
 * the one way in, and nothing of Privy loads. In a process of its own, as miniapp-client.tsx says.
 */

configured("base-sepolia.json");
let privyLoads = 0;
mock.module("../src/wallet/privy-host", () => ({ mountPrivy: () => (privyLoads++, new Promise(() => undefined)) }));

beforeAll(() => {
  GlobalRegistrator.register({ url: "http://localhost:3400/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  pageMade();
});
afterAll(async () => {
  place("none");
  await GlobalRegistrator.unregister();
});

test("\"Log in\" asks the client's account at once with no screen of the app's, and no email is offered", async () => {
  behave({ wallet: (method) => (method === "eth_requestAccounts" ? [ACCOUNT] : method === "eth_accounts" ? [] : method === "eth_chainId" ? "0x14a34" : null) });
  place("webview");
  const app = await import("../src/miniapp");
  expect(await app.miniAppAtLast()).toBeDefined();
  expect(app.inMiniApp()).toBe(true);
  expect(app.inWebClient()).toBe(false);

  const { getConnectors } = await import("wagmi/actions");
  const { walletConfig } = await import("../src/wallet/config");
  expect(getConnectors(await walletConfig()).map((c) => c.id)).toEqual(["farcaster"]);

  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { Ambient } = await import("../src/ui/ambient");
  const { ConnectSheet } = await import("../src/wallet/ConnectSheet");
  const told: string[] = [];
  const said: string[] = [];
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => {
    root.render(
      <Ambient lang="en" lens={false}>
        <ConnectSheet onConnected={(address) => void told.push(address)} onClose={() => void told.push("closed")} />
      </Ambient>,
    );
    await wait(0);
    said.push(document.body.textContent ?? "");
    await wait(60);
  });
  expect(said).toEqual([""]);
  expect(told).toEqual([ACCOUNT, "closed"]);
  expect(privyLoads).toBe(0);
  // Nothing is written of it: the client gives its account again on the next visit, as it always did.
  const { disconnectWallet, rejoinMiniApp } = await import("../src/wallet/state");
  await act(() => disconnectWallet());
  expect(localStorage.getItem("ahand-privy")).toBeNull();
  behave({ wallet: (method) => (method === "eth_accounts" ? [ACCOUNT] : method === "eth_chainId" ? "0x14a34" : null) });
  expect(await act(() => rejoinMiniApp())).toBe(ACCOUNT);
  await act(() => disconnectWallet());
  await act(() => root.unmount());
});

test("logged out stays out on the screen they logged in from: it took the way in off the page as they came in, and was told", async () => {
  let asked = 0;
  behave({ wallet: (method) => (method === "eth_requestAccounts" ? (asked++, [ACCOUNT]) : method === "eth_accounts" ? [] : method === "eth_chainId" ? "0x14a34" : null) });
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { Ambient } = await import("../src/ui/ambient");
  const { LogInButton } = await import("../src/wallet/ConnectSheet");
  const { disconnectWallet } = await import("../src/wallet/state");
  const { whoNow } = await import("../src/wallet/who");
  const box = document.body.appendChild(document.createElement("div"));
  const root = createRoot(box);
  const does = (run: () => unknown) =>
    act(async () => {
      await run();
      await wait(100);
    });
  await does(() =>
    root.render(
      <Ambient lang="en" lens={false}>
        <LogInButton />
      </Ambient>,
    ),
  );
  await does(() => box.querySelector("button")!.click());
  expect(whoNow()).toBe(ACCOUNT);
  expect(asked).toBe(1);
  await does(disconnectWallet);
  await act(() => wait(300));
  expect(whoNow()).toBeUndefined();
  expect(asked).toBe(1);
  await act(() => root.unmount());
});

test("after a no the next \"Log in\" asks the phone app again, and its sheet offers the client's account alone", async () => {
  let asked = 0;
  behave({ wallet: (method) => (method === "eth_requestAccounts" ? (asked++, Promise.reject({ code: 4001 })) : method === "eth_accounts" ? [] : method === "eth_chainId" ? "0x14a34" : null) });
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { Ambient } = await import("../src/ui/ambient");
  const { ConnectSheet } = await import("../src/wallet/ConnectSheet");
  for (const times of [1, 2]) {
    const box = document.body.appendChild(document.createElement("div"));
    const root = createRoot(box);
    await act(async () => {
      root.render(
        <Ambient lang="en" lens={false}>
          <ConnectSheet onClose={() => undefined} />
        </Ambient>,
      );
      await wait(100);
    });
    expect(asked).toBe(times);
    expect(document.body.textContent).toContain("You said no. You're not logged in.");
    expect(document.querySelector("[data-testid=login-email]")).toBeNull();
    expect(document.querySelectorAll("[data-testid=kit-connect-option]").length).toBe(1);
    await act(() => root.unmount());
    box.remove();
  }
  expect(privyLoads).toBe(0);
});

describe("a phone app that is slow to give its account, or leaves a request unanswered", () => {
  const SILENT = "Farcaster hasn't answered. If nothing opened, close aHand and open it again.";
  const realTimeout = globalThis.setTimeout;
  let clocks: (() => void)[] = [];
  let state: typeof import("../src/wallet/state");
  let act: typeof import("react").act;

  beforeAll(async () => {
    state = await import("../src/wallet/state");
    const { CLIENT_READ_MS } = await import("../src/wallet/config");
    ({ act } = await import("react"));
    // The sheet's clock goes when a test says so (`outlast`); a request's time limit is short here.
    globalThis.setTimeout = ((run: () => void, ms?: number, ...rest: unknown[]) =>
      ms === state.MINIAPP_CONNECT_MS ? (clocks.push(run), 0) : realTimeout(run, ms === CLIENT_READ_MS ? 50 : ms, ...(rest as []))) as typeof setTimeout;
  });
  afterAll(() => {
    globalThis.setTimeout = realTimeout;
  });

  /** "Log in" pressed in the phone app, in `lang`, with its wallet answering as `wallet` says. */
  async function pressed(lang: "en" | "ru", wallet: (method: string) => unknown) {
    const { createRoot } = await import("react-dom/client");
    const { Ambient } = await import("../src/ui/ambient");
    const { ConnectSheet } = await import("../src/wallet/ConnectSheet");
    await act(() => state.disconnectWallet());
    clocks = [];
    behave({ wallet });
    const told: string[] = [];
    const box = document.body.appendChild(document.createElement("div"));
    const root = createRoot(box);
    const draw = (open: boolean) =>
      root.render(
        <Ambient lang={lang} lens={false}>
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
      says: () => document.body.textContent ?? "",
      outlast: () => does(() => clocks.splice(0).forEach((run) => run())),
      done: () => does(() => (root.unmount(), box.remove())),
    };
  }

  test("a client that gives no account as the page opens is asked again after the first seconds: the person is in with no press", async () => {
    const { whoNow } = await import("../src/wallet/who");
    await act(() => state.disconnectWallet());
    const from = Date.now();
    behave({ wallet: (method) => (method === "eth_accounts" ? (Date.now() - from < 5_000 ? [] : [ACCOUNT]) : method === "eth_chainId" ? "0x14a34" : null) });
    // Gone up by the time the first seconds are over, so the header still says "Log in" then.
    expect(await act(() => state.watchMiniApp(4_000))).toBeUndefined();
    expect(whoNow()).toBeUndefined();
    await act(() => wait(3_000));
    expect(whoNow()).toBe(ACCOUNT);
    await act(() => state.disconnectWallet());
  }, 20_000);

  test("a request for the account left unanswered: the sheet says so, a press asks no second time, and the account the client gives without asking lets them in", async () => {
    let asked = 0;
    let given: string[] = [];
    const choosing = open();
    const page = await pressed("en", (method) => (method === "eth_requestAccounts" ? (asked++, choosing.ask()) : method === "eth_accounts" ? given : method === "eth_chainId" ? "0x14a34" : null));
    expect(page.says()).toBe("");
    await page.outlast();
    expect(page.says()).toContain(SILENT);
    expect(page.says()).not.toContain("Waiting for your answer");
    await page.does(() => document.querySelector<HTMLButtonElement>('button[data-value="farcaster"]')!.click());
    expect(asked).toBe(1);
    expect(page.says()).toContain(SILENT);
    await page.does(() => (given = [ACCOUNT]), 2_000);
    expect(page.told).toEqual([ACCOUNT, "closed"]);
    expect(page.says()).toBe("");
    expect(asked).toBe(1);
    await page.does(() => choosing.refuse());
    await act(() => state.disconnectWallet());
    await page.done();
  }, 20_000);

  test("the same is said in Russian, and the request's own late answer still lets them in", async () => {
    const choosing = open();
    const page = await pressed("ru", (method) => (method === "eth_requestAccounts" ? choosing.ask() : method === "eth_accounts" ? [] : method === "eth_chainId" ? "0x14a34" : null));
    await page.outlast();
    expect(page.says()).toContain("Farcaster не ответил. Если ничего не открылось, закройте aHand и откройте снова.");
    await page.does(() => choosing.give([ACCOUNT]));
    expect(page.told).toEqual([ACCOUNT, "closed"]);
    await act(() => state.disconnectWallet());
    await page.done();
  });

  test("two presses while the client says nothing: the sheet says it has not answered once the first is long unanswered, whatever the second did", async () => {
    let asked = 0;
    const choosing = open();
    const page = await pressed("en", (method) => (method === "eth_requestAccounts" ? (asked++ ? choosing.ask() : Promise.reject({ code: 4001 })) : method === "eth_accounts" ? [] : method === "eth_chainId" ? "0x14a34" : null));
    expect(page.says()).toContain("You said no. You're not logged in.");
    const row = () => document.querySelector<HTMLButtonElement>('button[data-value="farcaster"]')!;
    await page.does(() => row().click());
    await page.does(() => row().click());
    expect(asked).toBe(2);
    expect(page.says()).toContain("Waiting for your answer in Farcaster…");
    await page.outlast();
    expect(page.says()).toContain(SILENT);
    await page.does(() => choosing.give([ACCOUNT]));
    expect(page.told).toEqual([ACCOUNT, "closed"]);
    await act(() => state.disconnectWallet());
    await page.done();
  });

  test("once in, a send and a move to the network wait for the client's network as long as it takes: only letting in has a time limit", async () => {
    behave({ wallet: (method) => (method === "eth_accounts" ? [ACCOUNT] : method === "eth_chainId" ? "0x14a34" : null) });
    expect(await act(() => state.rejoinMiniApp())).toBe(ACCOUNT);
    const sent = `0x${"ab".repeat(32)}` as const;
    // Slower than the limit on what the client tells as it lets someone in (made short here).
    behave({ wallet: (method) => (method === "eth_accounts" ? [ACCOUNT] : method === "eth_chainId" ? wait(200).then(() => "0x14a34") : method === "eth_sendTransaction" ? sent : null) });
    const wallet = (await state.connectedWallet())!;
    expect(await act(() => wallet.sendTransaction({ to: ACCOUNT, value: 0n }))).toBe(sent);
    expect(await act(() => state.switchToAppChain())).toBe(true);
    await act(() => state.disconnectWallet());
  });

  test("a read the client never answers fails after a while: the person is let in by the next one, and nothing is left stuck", async () => {
    const lost = { eth_accounts: 1, eth_chainId: 1 } as Record<string, number>;
    behave({ wallet: (method) => (lost[method]! > 0 ? (lost[method]!--, new Promise(() => undefined)) : method === "eth_accounts" ? [ACCOUNT] : method === "eth_chainId" ? "0x14a34" : null) });
    // The first account is asked again and given; the network after it is never told, so that try lets nobody in.
    expect(await act(() => state.rejoinMiniApp())).toBeUndefined();
    expect(await act(() => state.rejoinMiniApp())).toBe(ACCOUNT);
    await act(() => state.disconnectWallet());
    expect(await act(() => state.rejoinMiniApp())).toBe(ACCOUNT);
    await act(() => state.disconnectWallet());
  });
});

test("a log out stops the client being asked: an account it gives after that, even to an ask under way, lets nobody back in, nor does the app shown again", async () => {
  const state = await import("../src/wallet/state");
  const { whoNow } = await import("../src/wallet/who");
  const { act } = await import("react");
  await act(() => state.disconnectWallet());
  let given: string[] = [];
  let hold = false;
  const held: (() => void)[] = [];
  behave({ wallet: (method) => (method === "eth_accounts" ? (hold ? new Promise((resolve) => held.push(() => resolve(given))) : given) : method === "eth_chainId" ? "0x14a34" : null) });
  expect(await act(() => state.watchMiniApp(0))).toBeUndefined();
  hold = true;
  await act(async () => {
    for (let waited = 0; held.length === 0 && waited < 3_000; waited += 50) await wait(50);
  });
  expect(held.length).toBe(1);
  // Logged out while the client is still answering whether it gives an account: then it gives one.
  await act(() => state.disconnectWallet());
  given = [ACCOUNT];
  hold = false;
  await act(async () => {
    held.splice(0).forEach((answer) => answer());
    await wait(1_500);
  });
  expect(whoNow()).toBeUndefined();
  expect(document.visibilityState).toBe("visible");
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
    await wait(300);
  });
  expect(whoNow()).toBeUndefined();
}, 10_000);
