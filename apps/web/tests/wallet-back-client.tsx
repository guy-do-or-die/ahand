import "fake-indexeddb/auto";

import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import type { EIP1193Provider } from "viem";

import type { PrivyHost } from "../src/wallet/privy";
import { ACCOUNT, configured, wait } from "./farcaster-client";

/**
 * A browser wallet comes back after a reload (src/wallet/wallet-mark.ts, `restoreWallet` in
 * src/wallet/state.ts): the wallet's mark is kept, the wallet is asked with no window which account
 * it still gives the site, and nobody comes in when it gives none, is not there, stays silent, or
 * the person pressed a way in or out meanwhile. The wallet announces itself as a browser's
 * extension does (EIP-6963). wagmi's discovery and the wallet layer are made once per page, so
 * this file runs in a process of its own, which miniapp.test.ts starts. By hand:
 * `bun test ./tests/wallet-back-client.tsx`.
 */

configured("base-sepolia.json");

const RDNS = "io.rabby";
const CHAIN = "0x14a34";
/** Windows a wallet opens: none of them may be asked on the way back. */
const WINDOWS = ["eth_requestAccounts", "wallet_requestPermissions", "eth_signTypedData_v4", "personal_sign", "wallet_switchEthereumChain"];

/** The browser's wallet: what it gives the site, whether it answers, and what it was asked. */
const wallet = { gives: [ACCOUNT] as string[], answers: (): Promise<void> => Promise.resolve(), asked: [] as string[] };
const provider = {
  request: async ({ method }: { method: string }) => {
    wallet.asked.push(method);
    if (method === "eth_chainId") return CHAIN;
    if (method === "eth_accounts") {
      await wallet.answers();
      return wallet.gives;
    }
    if (method === "eth_requestAccounts") return [ACCOUNT];
    if (method === "wallet_requestPermissions") return [{ parentCapability: "eth_accounts", caveats: [{ type: "restrictReturnedAccounts", value: [ACCOUNT] }] }];
    return null;
  },
  on: (event: string, listener: (...args: unknown[]) => void) => void listening.add([event, listener]),
  removeListener: (event: string, listener: (...args: unknown[]) => void) => {
    for (const one of listening) if (one[0] === event && one[1] === listener) listening.delete(one);
  },
} as unknown as EIP1193Provider;
/** What the page listens to on the wallet, as an extension keeps it. */
const listening = new Set<[string, (...args: unknown[]) => void]>();
/** The wallet says something by itself: another account chosen in it, or an unlock. */
const says = (event: string, ...args: unknown[]) => {
  for (const [name, listener] of [...listening]) if (name === event) listener(...args);
};

/** Privy's loaded code, for a log in by email after a browser wallet. */
const KEPT = "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc";
const kept = { request: async ({ method }: { method: string }) => (method === "eth_chainId" ? CHAIN : null), on: () => undefined, removeListener: () => undefined } as unknown as EIP1193Provider;
const host = {
  ways: () => ({}),
  signIn: async () => ({ address: KEPT, provider: kept, embedded: true, signAuthorization: () => Promise.reject(new Error("not asked here")) }),
  restore: async () => undefined,
  signOut: async () => undefined,
  passkeys: () => [],
  addPasskey: async () => [],
  addMoney: async () => "submitted",
} as unknown as PrivyHost;
mock.module("../src/wallet/privy-host", () => ({ mountPrivy: async () => host }));

let state: typeof import("../src/wallet/state");
let who: typeof import("../src/wallet/who");

const mark = () => localStorage.getItem("ahand-wallet");
const windows = () => wallet.asked.filter((method) => WINDOWS.includes(method));

/** The wallet announces itself, as an extension does on a page's request (EIP-6963). */
function announce(rdns = RDNS): void {
  const detail = Object.freeze({ info: { uuid: `uuid-${rdns}`, name: rdns, icon: "data:image/svg+xml,<svg/>", rdns }, provider });
  window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail }));
}

/** The page as it opens again: nobody in, the wallet as given, its mark as `marked`. */
async function reloaded(marked: string | null = RDNS): Promise<void> {
  await state.disconnectWallet();
  Object.assign(wallet, { gives: [ACCOUNT], answers: () => Promise.resolve(), asked: [] });
  if (marked === null) localStorage.removeItem("ahand-wallet");
  else localStorage.setItem("ahand-wallet", marked);
}

beforeAll(async () => {
  GlobalRegistrator.register({ url: "http://localhost:3400/" });
  window.addEventListener("eip6963:requestProvider", () => announce());
  state = await import("../src/wallet/state");
  who = await import("../src/wallet/who");
  // The wallet layer is made, and has heard the wallet, before the first test.
  await state.restoreWallet();
});
afterAll(async () => {
  await GlobalRegistrator.unregister();
});
beforeEach(() => reloaded());

describe("a browser wallet comes back after a reload", () => {
  test("its mark lets the person back in with the account the wallet still gives, and no window opens", async () => {
    expect(await state.restoreWallet()).toBe(ACCOUNT);
    expect(who.whoNow()).toBe(ACCOUNT);
    expect(wallet.asked).toContain("eth_accounts");
    expect(windows()).toEqual([]);
    expect(mark()).toBe(RDNS);
  });

  test("connecting a browser wallet marks it by the name it announced, and logging out takes the mark out", async () => {
    await reloaded(null);
    const outcome = await state.connectWallet(RDNS);
    expect(outcome).toEqual({ ok: true, address: ACCOUNT });
    expect(mark()).toBe(RDNS);
    await state.disconnectWallet();
    expect(mark()).toBeNull();
    expect(await state.restoreWallet()).toBeUndefined();
    expect(who.whoNow()).toBeUndefined();
  });

  test("a wallet that gives the site no account now (locked, or the permission taken back) lets nobody in, and its mark stays for the next visit", async () => {
    wallet.gives = [];
    expect(await state.restoreWallet()).toBeUndefined();
    expect(who.whoNow()).toBeUndefined();
    expect(windows()).toEqual([]);
    expect(mark()).toBe(RDNS);
  });

  test("a marked wallet that does not announce itself lets nobody in", async () => {
    await reloaded("io.metamask");
    expect(await state.restoreWallet()).toBeUndefined();
    expect(who.whoNow()).toBeUndefined();
    expect(wallet.asked).toEqual([]);
    expect(mark()).toBe("io.metamask");
  });

  test("a mark that is not a wallet's name is not read", async () => {
    await reloaded("<script>");
    expect(await state.restoreWallet()).toBeUndefined();
    expect(wallet.asked).toEqual([]);
  });

  test("a log out while the wallet is still being asked lets nobody in, however late it answers", async () => {
    let answer = () => undefined as void;
    wallet.answers = () => new Promise<void>((resolve) => (answer = resolve));
    const back = state.restoreWallet();
    await wait(50);
    await state.disconnectWallet();
    answer();
    expect(await back).toBeUndefined();
    await wait(50);
    expect(who.whoNow()).toBeUndefined();
  });

  test("a log out after the wallet gave the account, while the connection is still being made, lets that account in not even for a moment", async () => {
    let answer = () => undefined as void;
    let reads = 0;
    // The first read says who is there; the second, the connection's own, waits.
    wallet.answers = () => (++reads === 1 ? Promise.resolve() : new Promise<void>((resolve) => (answer = resolve)));
    const seen: (string | undefined)[] = [];
    who.onWhoChange((_, now) => void seen.push(now));
    const back = state.restoreWallet();
    await wait(50);
    expect(reads).toBe(2);
    await state.disconnectWallet();
    answer();
    expect(await back).toBeUndefined();
    await wait(50);
    expect(who.whoNow()).toBeUndefined();
    expect(seen).not.toContain(ACCOUNT);
    expect(wallet.asked).not.toContain("wallet_revokePermissions");
  });

  test("a way pressed before the restore began, as the page opened, wins over it", async () => {
    const since = (await import("../src/wallet/last-way")).wayPresses();
    await state.disconnectWallet();
    localStorage.setItem("ahand-wallet", RDNS);
    expect(await state.restoreWallet(since)).toBeUndefined();
    expect(who.whoNow()).toBeUndefined();
  });

  test("a press still connecting when the restore would begin is not overtaken", async () => {
    let answer = () => undefined as void;
    wallet.answers = () => new Promise<void>((resolve) => (answer = resolve));
    const pressed = state.connectWallet(RDNS);
    await wait(30);
    const since = (await import("../src/wallet/last-way")).wayPresses();
    expect(await state.restoreWallet(since)).toBeUndefined();
    answer();
    wallet.answers = () => Promise.resolve();
    expect(await pressed).toEqual({ ok: true, address: ACCOUNT });
  });

  test("a refused restore leaves the wallet no way to let the person in by itself later", async () => {
    let answer = () => undefined as void;
    let reads = 0;
    wallet.answers = () => (++reads === 1 ? Promise.resolve() : new Promise<void>((resolve) => (answer = resolve)));
    const back = state.restoreWallet();
    await wait(50);
    await state.disconnectWallet();
    answer();
    expect(await back).toBeUndefined();
    await wait(30);
    wallet.answers = () => Promise.resolve();
    says("accountsChanged", [ACCOUNT]);
    says("connect", { chainId: CHAIN });
    await wait(100);
    expect(who.whoNow()).toBeUndefined();
  });

  test("a wallet that lets the person in only after the wait is over is refused then, not taken late", async () => {
    let answer = () => undefined as void;
    let reads = 0;
    wallet.answers = () => (++reads === 1 ? Promise.resolve() : new Promise<void>((resolve) => (answer = resolve)));
    const seen: (string | undefined)[] = [];
    who.onWhoChange((_, now) => void seen.push(now));
    expect(await state.restoreWallet()).toBeUndefined();
    answer();
    await wait(50);
    expect(who.whoNow()).toBeUndefined();
    expect(seen).not.toContain(ACCOUNT);
  }, 15_000);

  test("a wallet that gave the account, then gives none as the connection is made (locked just then), lets nobody in", async () => {
    let reads = 0;
    const gives = wallet.gives;
    wallet.answers = async () => {
      if (++reads === 2) wallet.gives = [];
    };
    expect(await state.restoreWallet()).toBeUndefined();
    expect(who.whoNow()).toBeUndefined();
    wallet.gives = gives;
  });

  test("a press of the same wallet meanwhile keeps the person in with it", async () => {
    let answer = () => undefined as void;
    wallet.answers = () => new Promise<void>((resolve) => (answer = resolve));
    const back = state.restoreWallet();
    await wait(50);
    wallet.answers = () => Promise.resolve();
    answer();
    const pressed = await state.connectWallet(RDNS);
    await back;
    expect(pressed).toEqual({ ok: true, address: ACCOUNT });
    expect(who.whoNow()).toBe(ACCOUNT);
  });

  test("a wallet that stays silent lets nobody in after a while, and holds nothing up", async () => {
    wallet.answers = () => new Promise<void>(() => undefined);
    const ms = state.WALLET_ANNOUNCE_MS + state.WALLET_ACCOUNTS_MS;
    const started = performance.now();
    expect(await state.restoreWallet()).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(ms + 1_000);
    expect(who.whoNow()).toBeUndefined();
  }, 15_000);

  test("connecting a browser wallet takes Privy's mark out: the last way in is the one that comes back", async () => {
    await reloaded(null);
    localStorage.setItem("ahand-privy", "1");
    await state.connectWallet(RDNS);
    expect(localStorage.getItem("ahand-privy")).toBeNull();
    expect(mark()).toBe(RDNS);
  });

  test("logging in by email after a browser wallet takes the wallet's mark out: Privy's own mark brings that session back", async () => {
    await state.connectWallet(RDNS);
    expect(mark()).toBe(RDNS);
    const outcome = await state.logIn();
    expect(outcome).toEqual({ ok: true, address: KEPT });
    expect(mark()).toBeNull();
    expect(localStorage.getItem("ahand-privy")).toBe("1");
  });
});
