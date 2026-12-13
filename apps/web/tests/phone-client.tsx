import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, mock, test } from "bun:test";

import { ACCOUNT, behave, configured, pageMade, place, wait } from "./farcaster-client";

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
