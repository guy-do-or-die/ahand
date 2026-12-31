import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BunPlugin } from "bun";

/**
 * One browser, two tabs of the site: the wallet layer built once and loaded twice, so each tab has a
 * memory of its own, over the storage and the channel tabs share. Privy is a stand-in that behaves as
 * its SDK does here: the session is the browser's, and a tab that read it goes on with its own copy.
 */

const SRC = join(import.meta.dir, "../src");
const KEPT = "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc";
const OTHER = "0x976EA74026E726554dB657fA54763abd0C3a0aa9";

type Tab = { state: typeof import("../src/wallet/state"); who: typeof import("../src/wallet/who") };
/** The browser's one Privy session, by its account. */
const browser = globalThis as unknown as { privySession?: string };

const PRIVY_HOST = `
let here = globalThis.privySession;
const provider = { request: async ({ method }) => (method === "eth_chainId" ? "0x14a34" : null), on() {}, removeListener() {} };
const session = () => ({ address: here, provider, embedded: true });
export const mountPrivy = async () => ({
  signIn: async () => session(((here ??= globalThis.privySession ??= "${KEPT}"))),
  restore: async () => (here ? session() : undefined),
  signOut: async () => { if (here) here = globalThis.privySession = undefined; },
  passkeys: () => [],
});`;

const stands: BunPlugin = {
  name: "two-tabs",
  setup(build) {
    build.onResolve({ filter: /^virtual:ahand-config$/ }, () => ({ path: "config", namespace: "stand" }));
    build.onResolve({ filter: /\/privy-host$/ }, () => ({ path: "privy-host", namespace: "stand" }));
    build.onLoad({ filter: /^config$/, namespace: "stand" }, () => ({ contents: `export default ${readFileSync(join(SRC, "config/base-sepolia.json"), "utf8")}`, loader: "js" }));
    build.onLoad({ filter: /^privy-host$/, namespace: "stand" }, () => ({ contents: PRIVY_HOST, loader: "js" }));
    build.onLoad({ filter: /^tab$/, namespace: "stand" }, () => ({ contents: `export * as state from "${SRC}/wallet/state"; export * as who from "${SRC}/wallet/who";`, loader: "js", resolveDir: SRC }));
    build.onResolve({ filter: /^two-tabs:tab$/ }, () => ({ path: "tab", namespace: "stand" }));
  },
};

/** The browser's own wallet, which announces itself to every tab; `answers` holds what it says of its accounts. */
const RDNS = "io.rabby";
const wallet = { gives: OTHER, answers: Promise.resolve() };
const provider = {
  request: async ({ method }: { method: string }) => {
    if (method === "eth_chainId") return "0x14a34";
    if (method === "eth_accounts") await wallet.answers;
    if (method === "eth_accounts" || method === "eth_requestAccounts") return [wallet.gives];
    return method === "wallet_requestPermissions" ? [{ parentCapability: "eth_accounts", caveats: [{ type: "restrictReturnedAccounts", value: [wallet.gives] }] }] : null;
  },
  on: () => undefined,
  removeListener: () => undefined,
};

let folder: string;
let tabs = 0;
let reloads = 0;
const heard = () => new Promise((resolve) => setTimeout(resolve, 50));

/** Opens another tab of the site. */
async function tab(): Promise<Tab> {
  const file = join(folder, `tab-${++tabs}.js`);
  copyFileSync(join(folder, "tab.js"), file);
  return (await import(file)) as Tab;
}

beforeAll(async () => {
  GlobalRegistrator.register({ url: "https://test.ahand.in/" });
  window.addEventListener("eip6963:requestProvider", () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info: { uuid: "a-wallet", name: RDNS, icon: "data:image/svg+xml,<svg/>", rdns: RDNS }, provider }) })));
  Object.defineProperty(location, "reload", { configurable: true, value: () => void reloads++ });
  folder = mkdtempSync(join(tmpdir(), "ahand-two-tabs-"));
  const made = await Bun.build({ entrypoints: ["two-tabs:tab"], plugins: [stands], target: "browser", define: { "process.env.NODE_ENV": '"test"' } });
  if (!made.success) throw new AggregateError(made.logs, "the wallet layer did not build");
  await Bun.write(join(folder, "tab.js"), made.outputs.find((one) => one.kind === "entry-point")!);
});

afterAll(async () => {
  rmSync(folder, { recursive: true, force: true });
  await GlobalRegistrator.unregister();
});

beforeEach(() => {
  browser.privySession = undefined;
  localStorage.clear();
  reloads = 0;
});

test("logged out in one tab, the person is logged out in the other: no account, and none let in again unasked", async () => {
  const [a, b] = [await tab(), await tab()];
  expect(await a.state.connectWallet("privy")).toEqual({ ok: true, address: KEPT });
  expect(await b.state.connectWallet("privy", { restore: true })).toEqual({ ok: true, address: KEPT });

  // Each tab is told that it was a log out, and whose: what waits for an account that only fell away goes then (screens/raise/kept.ts).
  const outs: string[] = [];
  a.who.onLogOut((who) => outs.push(`a:${who?.toLowerCase()}`));
  b.who.onLogOut((who) => outs.push(`b:${who?.toLowerCase()}`));
  await b.state.disconnectWallet();
  expect(b.who.whoNow()).toBeUndefined();
  await heard();
  expect(a.who.whoNow()).toBeUndefined();
  expect(outs).toEqual([`b:${KEPT.toLowerCase()}`, `a:${KEPT.toLowerCase()}`]);
  expect((await a.state.connectWallet("privy", { restore: true })).ok).toBe(false);
  expect(reloads).toBe(0);
});

test("a tab that slept and hears of it once someone else is in leaves their session alone and starts anew", async () => {
  const [a, b] = [await tab(), await tab()];
  await a.state.connectWallet("privy");
  await b.state.connectWallet("privy", { restore: true });
  await b.state.disconnectWallet();
  browser.privySession = OTHER;
  localStorage.setItem("ahand-privy", "1");
  await heard();
  expect(a.who.whoNow()).toBeUndefined();
  expect(browser.privySession).toBe(OTHER);
  expect(localStorage.getItem("ahand-privy")).toBe("1");
  expect(reloads).toBe(1);
});

test("a tab that slept with a browser wallet's account and hears of it once someone else is in by email leaves their session and its mark alone and starts anew", async () => {
  const [a, b] = [await tab(), await tab()];
  await a.state.connectWallet(RDNS);
  expect(await b.state.restoreWallet()).toBe(OTHER);
  await a.state.disconnectWallet();
  browser.privySession = KEPT;
  localStorage.setItem("ahand-privy", "1");
  await heard();
  expect(b.who.whoNow()).toBeUndefined();
  expect(browser.privySession).toBe(KEPT);
  expect(localStorage.getItem("ahand-privy")).toBe("1");
  expect(reloads).toBe(1);
});

test("a browser wallet's account leaves the other tab too, and one still coming back by itself there does not come in", async () => {
  const [a, b, c] = [await tab(), await tab(), await tab()];
  expect(await a.state.connectWallet(RDNS)).toEqual({ ok: true, address: OTHER });
  expect(await b.state.restoreWallet()).toBe(OTHER);
  let answer = () => undefined as void;
  wallet.answers = new Promise<void>((resolve) => (answer = resolve));
  const back = c.state.restoreWallet();
  await heard();
  await a.state.disconnectWallet();
  await heard();
  answer();
  expect(await back).toBeUndefined();
  expect([a, b, c].map((one) => one.who.whoNow())).toEqual([undefined, undefined, undefined]);
});
