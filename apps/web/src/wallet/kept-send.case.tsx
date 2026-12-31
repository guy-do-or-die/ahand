import "fake-indexeddb/auto";

import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { plugin } from "bun";
import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, custom, getAddress, RpcRequestError, type Address, type Hex, type PublicClient } from "viem";
import { foundry } from "viem/chains";

import type { Probe } from "./send";
import type { KeptSend } from "./useKeptSend";
import { testChain, testWallet, type TestChain } from "./testchain";

/**
 * What a screen's button knows of its own send (useKeptSend.ts), where nothing on the chain would
 * refuse a second one. The hook, the sending engine and the device's store are the real ones, over a
 * chain in memory (testchain.ts). Which wallet is in is played here. Run by kept-send.test.ts in a
 * process of its own: the played modules would stand for other files too.
 */

plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${readFileSync(join(import.meta.dir, "../config/config.example.json"), "utf8")};`, loader: "js" }));
  },
});

const at = (tail: string): Address => getAddress(`0x${tail.padStart(40, "0")}`);
const ME = at("c1");
const call = { to: at("aa"), data: "0x" as const };

let chain: TestChain;
let wallet: ReturnType<typeof testWallet>;
let client: PublicClient;
/** Whether blocks come. */
let blocks = true;
/** How each block was waited for. */
let looks: ("hurried" | "idle")[] = [];

const { config } = await import("../config");
const hooks = await import("../chain/hooks");
mock.module("../chain/hooks", () => ({
  ...hooks,
  clientOf: () => client,
  // One look, one block when they come, a moment apart.
  watcherOf: () => ({ nextTip: (_after?: bigint, idle = false) => (looks.push(idle ? "idle" : "hurried"), Bun.sleep(3)).then(() => (blocks ? chain.mine() : undefined)), refresh: async () => undefined }),
  useCost: () => ({ status: "idle" }),
}));
const state = await import("./state");
mock.module("./state", () => ({ ...state, connectedWallet: async () => wallet.wallet, connectedGasOwner: async () => undefined, connectedKeptByPrivy: async () => false }));

beforeAll(async () => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18303/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // The store's own wait is seconds long: a tenth of a second here.
  const { STORE_WAIT_MS } = await import("../store/answered");
  const later = globalThis.setTimeout;
  globalThis.setTimeout = ((run: () => void, ms?: number) => later(run, ms === STORE_WAIT_MS ? 100 : ms)) as typeof setTimeout;
  const { i18n } = await import("@lingui/core");
  const { compileCatalogue } = await import("../i18n/catalogue");
  const { default: common } = await import("../i18n/common/en");
  i18n.load("en", compileCatalogue(common));
  i18n.activate("en");
});
afterAll(async () => {
  // A screen that was closed still hears the end of its last look.
  await Bun.sleep(200);
  await GlobalRegistrator.unregister();
});

/** How long the store takes over a read, in ms. */
let slow = 0;
const store = await import("../store/db");
const { get } = store;
mock.module("../store/db", () => ({ ...store, get: async (...args: Parameters<typeof get>) => get(...args).finally(() => Bun.sleep(slow)) }));
const db = await import("../store/db");
let named = 0;
beforeEach(() => {
  slow = 0;
  db.configureDb({ name: `ahand-kept-send-${process.pid}-${named++}` });
  blocks = true;
  looks = [];
  probe = undefined;
  told = [];
  // Twenty seconds a block: the fair wait (chain/finality.ts) is over after ten of them.
  chain = testChain({ automine: false, blockSeconds: 20 });
  wallet = testWallet(chain, ME);
  client = chain.client;
});

/** Looks for the send's own effect on the chain; none unless a test gives one. */
let probe: Probe | undefined;
/** What the screen was told of a send from before it opened. */
let told: string[] = [];

/** A screen with one button that sends `call`, and what the hook tells it. */
async function screen() {
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { useKeptSend } = await import("./useKeptSend");
  let kept!: KeptSend;
  function Screen() {
    kept = useKeptSend(`transfer:31337:${named}`, probe ? { transfer: probe } : {}, (result) => void told.push(result.ok ? "landed" : result.reason));
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Screen />));
  const wait = (ms: number) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
  const held = () => kept.holding || !["idle", "done", "failed"].includes(kept.tx.state.phase);
  /** Until it is so, five seconds at the most: a busy machine is slower than any fixed wait. */
  const until = async (so: () => boolean) => {
    for (let n = 0; n < 500 && !so(); n++) await wait(10);
  };
  await wait(20);
  return {
    wait,
    until,
    held,
    kept: () => kept,
    press: async () => {
      if (held()) return;
      await act(async () => void kept.send([call], { steps: [{ action: "transfer" }] }));
    },
    stopWaiting: () => act(async () => kept.stopWaiting!()),
    close: () => act(async () => root.unmount()),
  };
}

test("a send is looked for in a hurry until it is in a block, and at the page's own pace from there to final", async () => {
  const page = await screen();
  await page.until(() => !page.held());
  await page.press();
  await page.until(() => page.kept().tx.state.reached === "final");
  expect(page.kept().tx.state.reached).toBe("final");
  expect(looks).toContain("hurried");
  expect(looks).toContain("idle");
  expect(looks.indexOf("idle")).toBe(looks.lastIndexOf("hurried") + 1);
  await page.close();
});

test("closed while its first checks run and opened again: the send goes once, and is followed", async () => {
  blocks = false;
  client = createPublicClient({ chain: foundry, transport: custom({ request: async (args) => (await Bun.sleep(50), chain.request(args)) }) }) as PublicClient;
  const first = await screen();
  await first.until(() => !first.held());
  await first.press();
  await first.close();
  expect(wallet.sends()).toBe(0);

  const again = await screen();
  // The page knows that a press is under way, and says so.
  expect(again.held()).toBe(true);
  expect(again.kept().unknown).toBe(true);
  await again.press();
  await again.until(() => wallet.sends() === 1);
  await again.wait(100);
  expect(again.held()).toBe(true);
  await again.press();
  await again.wait(100);
  expect(wallet.sends()).toBe(1);
  await again.close();
});

test("closed while the press still reads the device's record: the screen opened again holds its button", async () => {
  blocks = false;
  slow = 60;
  const first = await screen();
  await first.until(() => !first.held());
  await first.press();
  await first.close();
  const again = await screen();
  await again.until(() => wallet.sends() === 1 || !again.held());
  expect(wallet.sends()).toBe(1);
  expect(again.held()).toBe(true);
  await again.close();
});

test("a press that goes nowhere after its screen was closed leaves the next one free", async () => {
  chain.onCall = () => {
    throw new RpcRequestError({ body: {}, url: "http://node", error: { code: 3, message: "execution reverted" } });
  };
  const first = await screen();
  await first.until(() => !first.held());
  await first.press();
  await first.close();
  const again = await screen();
  await again.until(() => !again.held());
  expect(again.held()).toBe(false);
  expect(again.kept().unknown).toBe(false);
  await again.close();
});

test("two screens of one place, both open before the first press: the second follows the first one's send", async () => {
  blocks = false;
  const one = await screen();
  const two = await screen();
  await one.until(() => !one.held());
  await one.press();
  await one.until(() => one.kept().tx.state.phase === "watching");
  await one.wait(50);
  await two.press();
  await two.until(() => two.kept().resumed);
  await two.wait(50);
  await two.press();
  await two.wait(50);
  expect(wallet.sends()).toBe(1);
  expect(two.held()).toBe(true);
  expect(two.kept().resumed).toBe(true);
  await one.close();
  await two.close();
});

test("a send the network never saw can be let go of, and the next press is a new one", async () => {
  blocks = false;
  const first = await screen();
  await first.until(() => !first.held());
  await first.press();
  await first.until(() => first.kept().tx.state.phase === "watching");
  await first.wait(50);
  await first.close();
  const [lost] = (await db.all("sends")).map(({ intent }) => intent.hash!);
  chain.drop(lost!);

  const again = await screen();
  expect(again.kept().stopWaiting).toBeUndefined();
  blocks = true;
  await again.until(() => again.kept().stopWaiting !== undefined);
  expect(again.held()).toBe(true);
  await again.stopWaiting();
  await again.until(() => !again.held());
  await again.press();
  await again.until(() => wallet.sends() === 2);
  expect(wallet.sends()).toBe(2);
  await again.close();
});

test("a send from days ago that did land, its hash never kept: nothing lets go of it before the look is over, and what the look finds is told", async () => {
  // It went out and landed after the page was gone, so the record has no hash.
  const hash = await wallet.wallet.sendTransaction({ to: call.to, data: call.data } as never);
  for (let n = 0; n < 200; n++) chain.mine();
  await db.put("sends", { id: `transfer:31337:${named}`, intent: { kind: "tx", chainId: 31337, step: 0, of: 1, action: "transfer", from: ME, nonce: 0, fromBlock: 0 } });
  // The look is still reading the days between.
  let end!: () => void;
  const read = new Promise<void>((resolve) => (end = resolve));
  let looks = 0;
  probe = async () => (looks++, await read, hash);
  const again = await screen();
  await again.until(() => looks === 1);
  await again.wait(100);
  expect(again.held()).toBe(true);
  expect(again.kept().unknown).toBe(true);
  expect(again.kept().stopWaiting).toBeUndefined();
  end();
  await again.until(() => !again.held());
  expect(told).toEqual(["landed"]);
  expect(await db.all("sends")).toEqual([]);
  expect(wallet.sends()).toBe(1);
  await again.close();
});

test("a send that lands just as the person stops waiting is told as sent, and the button is not offered for a second", async () => {
  // Nothing at its nonce, as for an account that is a contract: its calls leave under another account's.
  await db.put("sends", { id: `transfer:31337:${named}`, intent: { kind: "tx", chainId: 31337, step: 0, of: 1, action: "transfer", from: ME, nonce: 9, fromBlock: 0 } });
  let hash: Hex | undefined;
  probe = async () => hash;
  const again = await screen();
  await again.until(() => again.kept().stopWaiting !== undefined);
  blocks = false;
  await again.wait(20);
  hash = await wallet.wallet.sendTransaction({ to: call.to, data: call.data } as never);
  chain.mine();
  await again.stopWaiting();
  await again.until(() => !again.held());
  expect(told).toEqual(["landed"]);
  expect(await db.all("sends")).toEqual([]);
  expect(wallet.sends()).toBe(1);
  await again.close();
});

test("a send let go of stays on the device when the next press is refused in the wallet: the next visit looks for it again", async () => {
  blocks = false;
  const first = await screen();
  await first.until(() => !first.held());
  await first.press();
  await first.until(() => first.kept().tx.state.phase === "watching");
  await first.wait(50);
  await first.close();
  const [lost] = (await db.all("sends")).map(({ intent }) => intent.hash!);
  chain.drop(lost!);

  const again = await screen();
  blocks = true;
  await again.until(() => again.kept().stopWaiting !== undefined);
  await again.stopWaiting();
  await again.until(() => !again.held());
  const { sendTransaction } = wallet.wallet;
  wallet.wallet.sendTransaction = async () => {
    throw Object.assign(new Error("User rejected the request."), { code: 4001 });
  };
  await again.press();
  await again.until(() => again.kept().tx.state.phase === "failed");
  await again.wait(50);
  expect((await db.all("sends")).map(({ intent }) => intent.hash)).toEqual([lost]);
  // In this visit they have already let go of it: the next press sends.
  wallet.wallet.sendTransaction = sendTransaction;
  await again.press();
  await again.until(() => wallet.sends() === 2);
  expect(wallet.sends()).toBe(2);
  await again.close();
});

test("a send let go of that landed before the next press: the press tells it as sent, and pays nothing more", async () => {
  let landed: Hex | undefined;
  probe = async () => landed;
  const page = await neverAnswered();
  await page.stopWaiting();
  blocks = true;
  await page.until(() => !page.held());
  expect(told).toEqual(["stopped"]);
  // Minutes later it comes after all.
  landed = await wallet.wallet.sendTransaction({ to: call.to, data: call.data } as never);
  chain.mine();
  await page.press();
  await page.until(() => told.length > 1);
  expect(told).toEqual(["stopped", "landed"]);
  await page.until(() => !page.held());
  expect(wallet.sends()).toBe(1);
  expect(await db.all("sends")).toEqual([]);
  await page.close();
});

test("an operation let go of that may still run: the next press takes no way beside it, whatever ETH there is", async () => {
  // Its bundler answers nobody, and the EntryPoint's nonce is free.
  chain.onCall = () => `0x${"0".repeat(64)}`;
  const kept = { kind: "userop" as const, chainId: 31337, of: 1, action: "transfer" as const, from: ME, fromBlock: 0, opHash: `0x${"0b".repeat(32)}` as Hex, opNonce: 0, bundler: "http://127.0.0.1:9", entryPoint: at("ee") };
  await db.put("sends", { id: `transfer:31337:${named}`, intent: kept });
  const page = await screen();
  await page.until(() => page.kept().stopWaiting !== undefined);
  await page.stopWaiting();
  await page.until(() => !page.held());
  await page.press();
  const ended = () => page.kept().tx.state.result;
  await page.until(() => ended()?.ok === false && (ended() as { reason: string }).reason !== "stopped");
  expect(ended()).toMatchObject({ ok: false, reason: "offline", sent: [] });
  await page.wait(50);
  expect(wallet.sends()).toBe(0);
  // It is still looked for on the next visit.
  expect((await db.all("sends")).map(({ intent }) => intent)).toEqual([kept]);
  await page.close();
});

/** A page opened on a take-out whose wallet's window it never heard from again, once the person may stop waiting for it. */
async function neverAnswered() {
  await db.put("sends", { id: `transfer:31337:${named}`, intent: { kind: "tx", chainId: 31337, step: 0, of: 1, action: "transfer", from: ME, nonce: 0, fromBlock: 0 } });
  const page = await screen();
  await page.until(() => page.kept().stopWaiting !== undefined);
  blocks = false;
  await page.wait(20);
  return page;
}

test("pressed twice after a let go, while a slow store is still read: one new send", async () => {
  const page = await neverAnswered();
  await page.stopWaiting();
  blocks = true;
  await page.until(() => !page.held());
  blocks = false;
  slow = 90;
  await page.press();
  await page.wait(40);
  await page.press();
  await page.until(() => wallet.sends() > 0);
  await page.wait(300);
  expect(wallet.sends()).toBe(1);
  await page.close();
});

/** A chain that turns away the first `fails` requests from the moment it is set, as a phone does that comes back from its wallet's window. */
function shaky() {
  const net = { fails: 0 };
  client = createPublicClient({ chain: foundry, transport: custom({ request: async (args) => (net.fails > 0 ? (net.fails--, Promise.reject(new TypeError("Failed to fetch"))) : chain.request(args)) }, { retryCount: 0 }) }) as PublicClient;
  return net;
}

test("a send let go of that landed, and the network fails the next press's look: the look is made again, and nothing goes twice", async () => {
  let landed: Hex | undefined;
  probe = async () => landed;
  const net = shaky();
  const page = await neverAnswered();
  await page.stopWaiting();
  blocks = true;
  await page.until(() => !page.held());
  landed = await wallet.wallet.sendTransaction({ to: call.to, data: call.data } as never);
  chain.mine();
  // The reading of how far back to look, and the look itself.
  net.fails = 2;
  await page.press();
  await page.until(() => told.length > 1 || wallet.sends() > 1);
  expect(told).toEqual(["stopped", "landed"]);
  expect(wallet.sends()).toBe(1);
  await page.close();
});

test("with no network at all the next press after a let go sends nothing and says so, and leaves the button free", async () => {
  const net = shaky();
  const page = await neverAnswered();
  await page.stopWaiting();
  blocks = true;
  await page.until(() => !page.held());
  net.fails = Infinity;
  let result: unknown;
  const { act } = await import("react");
  await act(async () => void page.kept().send([call], { steps: [{ action: "transfer" }] }).then((end) => (result = end)));
  expect(page.held()).toBe(true);
  await page.until(() => result !== undefined);
  expect(result).toMatchObject({ ok: false, reason: "offline", sent: [] });
  net.fails = 0;
  await page.until(() => !page.held());
  expect(wallet.sends()).toBe(0);
  await page.press();
  await page.until(() => wallet.sends() === 1);
  expect(wallet.sends()).toBe(1);
  await page.close();
}, 20_000);

test("let go of with nothing known of it, its screen closed and opened again: the next press still looks, and what came meanwhile is told", async () => {
  let landed: Hex | undefined;
  probe = async () => landed;
  const page = await neverAnswered();
  await page.stopWaiting();
  blocks = true;
  await page.until(() => !page.held());
  await page.close();
  expect(await db.all("sends")).toEqual([]);
  landed = await wallet.wallet.sendTransaction({ to: call.to, data: call.data } as never);
  chain.mine();
  const again = await screen();
  expect(again.held()).toBe(false);
  await again.press();
  await again.until(() => told.length > 1 || wallet.sends() > 1);
  expect(told).toEqual(["stopped", "landed"]);
  expect(wallet.sends()).toBe(1);
  // It is over: the press after it is a send of its own.
  await again.until(() => !again.held());
  probe = undefined;
  await again.press();
  await again.until(() => wallet.sends() === 2);
  expect(wallet.sends()).toBe(2);
  await again.close();
});

test("a send confirmed in the wallet's own window as the person stops waiting is still followed: it stands in the pool, in no block yet", async () => {
  let landed: Hex | undefined;
  probe = async () => landed;
  const page = await neverAnswered();
  const hash = await wallet.wallet.sendTransaction({ to: call.to, data: call.data } as never);
  await page.stopWaiting();
  await page.wait(100);
  expect(page.held()).toBe(true);
  await page.press();
  chain.mine();
  landed = hash;
  await page.until(() => told.length > 0);
  expect(told).toEqual(["landed"]);
  expect(wallet.sends()).toBe(1);
  await page.close();
});

test("a send let go of that lands after the next press's look and before the wallet is asked: it is told as sent, and the wallet is not asked", async () => {
  let landed: Hex | undefined;
  probe = async () => landed;
  const page = await neverAnswered();
  await page.stopWaiting();
  blocks = true;
  await page.until(() => !page.held());
  blocks = false;
  // The look has found nothing; it comes into a block while the new one is being tried.
  chain.onCall = () => {
    if (landed) return;
    landed = chain.broadcast({ from: ME, to: call.to, data: call.data });
    chain.mine();
  };
  await page.press();
  await page.until(() => told.length > 1 || wallet.sends() > 0);
  await page.wait(50);
  expect(wallet.sends()).toBe(0);
  expect(told).toEqual(["stopped", "landed"]);
  await page.until(() => !page.held());
  expect(await db.all("sends")).toEqual([]);
  await page.close();
});

test("a send let go of that comes into a pool, is lost from it, let go of again, and comes into the pool once more as the next press is tried: the wallet is not asked beside it", async () => {
  const page = await neverAnswered();
  const letGoOf = async () => {
    blocks = true;
    await page.until(() => page.kept().stopWaiting !== undefined);
    await page.stopWaiting();
    await page.until(() => !page.held());
    blocks = false;
  };
  await letGoOf();
  for (const round of [1, 2]) {
    let pooled: Hex | undefined;
    chain.onCall = () => void (pooled ??= chain.broadcast({ from: ME, to: call.to, data: call.data }));
    await page.press();
    await page.until(() => (pooled !== undefined && page.kept().resumed && page.held()) || wallet.sends() > 0);
    await page.wait(50);
    expect(wallet.sends(), `round ${round}`).toBe(0);
    chain.onCall = undefined;
    chain.drop(pooled!);
    await letGoOf();
  }
  // Nowhere at last: the next press sends, at the nonce of the first.
  await page.press();
  await page.until(() => wallet.sends() === 1);
  expect(wallet.sends()).toBe(1);
  await page.close();
});

/** Lets go of what a page waits for, and holds the blocks again. */
async function letGoOf(page: Awaited<ReturnType<typeof screen>>) {
  blocks = true;
  await page.until(() => page.kept().stopWaiting !== undefined);
  await page.stopWaiting();
  await page.until(() => !page.held());
  blocks = false;
}

test("a send let go of whose nonce stands above the account's next one: a new one below it would leave it free to run too, so the wallet is not asked", async () => {
  // It was asked for beside another send, which every pool has lost since.
  await db.put("sends", { id: `transfer:31337:${named}`, intent: { kind: "tx", chainId: 31337, step: 0, of: 1, action: "transfer", from: ME, nonce: 1, fromBlock: 0, hash: `0x${"1".repeat(64)}` } });
  const page = await screen();
  await letGoOf(page);
  await page.press();
  await page.until(() => page.held() && page.kept().resumed);
  await page.wait(50);
  expect(wallet.sends()).toBe(0);
  await letGoOf(page);
  // Something else has taken the nonce below: now the two exclude each other.
  chain.broadcast({ from: ME, to: call.to, data: call.data });
  chain.mine();
  await page.press();
  await page.until(() => wallet.sends() === 1);
  expect(wallet.sends()).toBe(1);
  await page.close();
});

test("let go of with nothing known of it, its screen opened again and a press refused in the wallet: the press after it still looks", async () => {
  let landed: Hex | undefined;
  probe = async () => landed;
  const page = await neverAnswered();
  await letGoOf(page);
  await page.close();
  const again = await screen();
  const { sendTransaction } = wallet.wallet;
  wallet.wallet.sendTransaction = async () => {
    throw Object.assign(new Error("User rejected the request."), { code: 4001 });
  };
  await again.press();
  await again.until(() => again.kept().tx.state.phase === "failed" && !again.held());
  await again.wait(50);
  wallet.wallet.sendTransaction = sendTransaction;
  // The first one, confirmed in the wallet after all.
  landed = chain.broadcast({ from: ME, to: call.to, data: call.data });
  chain.mine();
  blocks = true;
  await again.press();
  await again.until(() => told.length > 1 || wallet.sends() > 0);
  expect(wallet.sends()).toBe(0);
  expect(told).toEqual(["stopped", "landed"]);
  await again.close();
});

test("a send let go of with nothing known of it, found in a pool by the next press: it is on the device again, for a page loaded anew to follow", async () => {
  const page = await neverAnswered();
  await letGoOf(page);
  expect(await db.all("sends")).toEqual([]);
  chain.broadcast({ from: ME, to: call.to, data: call.data });
  await page.press();
  await page.until(() => page.held() && page.kept().resumed);
  await page.wait(50);
  expect((await db.all("sends")).map(({ intent }) => intent)).toMatchObject([{ kind: "tx", nonce: 0 }]);
  await page.close();
});

test("a send let go of in two screens of one place, and pressed again in one, whose wallet still asks: a press in the other follows that one, and the wallet is asked once", async () => {
  await db.put("sends", { id: `transfer:31337:${named}`, intent: { kind: "tx", chainId: 31337, step: 0, of: 1, action: "transfer", from: ME, nonce: 0, fromBlock: 0, hash: `0x${"1".repeat(64)}` } });
  const one = await screen();
  const two = await screen();
  for (const page of [one, two]) await letGoOf(page);
  let asked = 0;
  wallet.wallet.sendTransaction = () => (asked++, new Promise(() => undefined));
  await one.press();
  await one.until(() => asked === 1);
  // The window stays open longer than a send that left takes to be seen.
  for (let n = 0; n < 12; n++) chain.mine();
  await two.press();
  await two.until(() => two.held() && two.kept().resumed);
  await two.wait(50);
  expect(asked).toBe(1);
  expect(two.held()).toBe(true);
  await one.close();
  await two.close();
});

test("a send let go of twice that lands between the next press's look and the reading of its nonce: the wallet is not asked beside it", async () => {
  let landed: Hex | undefined;
  let last = false;
  let looked = false;
  probe = async () => ((looked = last), landed);
  // The last look finds its nonce free, and the block comes before anything more is asked of that nonce.
  const land = () => {
    looked = last = false;
    landed = chain.broadcast({ from: ME, to: call.to, data: call.data });
    chain.mine();
  };
  client = createPublicClient({ chain: foundry, transport: custom({ request: async (args) => (looked && args.method === "eth_getTransactionCount" && land(), chain.request(args)) }) }) as PublicClient;
  const page = await neverAnswered();
  await letGoOf(page);
  let pooled: Hex | undefined;
  chain.onCall = () => void (pooled ??= chain.broadcast({ from: ME, to: call.to, data: call.data }));
  await page.press();
  await page.until(() => pooled !== undefined && page.kept().resumed && page.held());
  chain.onCall = undefined;
  chain.drop(pooled!);
  await letGoOf(page);
  last = true;
  blocks = true;
  await page.press();
  await page.until(() => told.length > 2 || wallet.sends() > 0);
  await page.wait(50);
  expect(landed).toBeDefined();
  expect(wallet.sends()).toBe(0);
  expect(told.at(-1)).toBe("landed");
  await page.close();
});

test("a send let go of that takes the nonce of the next one, for another amount, whose answer is lost too: the press after it looks for the first again", async () => {
  let landed: Hex | undefined;
  probe = async () => landed;
  const page = await neverAnswered();
  await letGoOf(page);
  // The wallet asks the person, and meanwhile the first comes: the wallet's own node turns the new one down.
  const { sendTransaction } = wallet.wallet;
  wallet.wallet.sendTransaction = async () => {
    landed = chain.broadcast({ from: ME, to: call.to, data: call.data });
    chain.mine();
    throw Object.assign(new Error("nonce too low"), { code: -32000 });
  };
  const { act } = await import("react");
  const pay = () => act(async () => void page.kept().send([call], { steps: [{ action: "transfer", probe: async () => undefined }] }));
  blocks = true;
  await pay();
  await page.until(() => page.kept().tx.state.result?.ok === false && !page.held());
  expect(page.kept().tx.state.result).toMatchObject({ ok: false, reason: "dropped" });
  await page.wait(50);
  wallet.wallet.sendTransaction = sendTransaction;
  await pay();
  await page.until(() => told.length > 1 || wallet.sends() > 0);
  expect(wallet.sends()).toBe(0);
  expect(told).toEqual(["stopped", "landed"]);
  await page.close();
});

test("stopping without a network lets go of nothing until one look has been made: a send that landed meanwhile is told as sent", async () => {
  let landed: Hex | undefined;
  probe = async () => landed;
  let down = false;
  client = createPublicClient({ chain: foundry, transport: custom({ request: async (args) => (down ? Promise.reject(new Error("no network")) : chain.request(args)) }, { retryCount: 0 }) }) as PublicClient;
  const page = await neverAnswered();
  landed = await wallet.wallet.sendTransaction({ to: call.to, data: call.data } as never);
  down = true;
  chain.mine();
  await page.stopWaiting();
  await page.wait(100);
  expect(page.held()).toBe(true);
  down = false;
  blocks = true;
  await page.until(() => told.length > 0);
  expect(told).toEqual(["landed"]);
  expect(wallet.sends()).toBe(1);
  await page.close();
});

test("a store that never answers holds neither the button nor the send", async () => {
  db.configureDb({ name: "silent", factory: { open: () => ({}) } as unknown as IDBFactory });
  const page = await screen();
  await page.until(() => !page.held());
  await page.press();
  await page.until(() => wallet.sends() === 1);
  expect(wallet.sends()).toBe(1);
  await page.close();
});

test("the store says nothing any more once a send has left: how it ended is said as its button comes free, never after it, with the same sum still in the form", async () => {
  const { transaction } = IDBDatabase.prototype;
  const { act } = await import("react");
  const page = await screen();
  await page.until(() => !page.held());
  const nothing = new Proxy({}, { get: () => () => nothing }) as never;
  wallet = testWallet(chain, ME, { afterBroadcast: () => void (IDBDatabase.prototype.transaction = () => nothing) });
  let said = false;
  try {
    await act(async () => void page.kept().send([call], { steps: [{ action: "transfer" }] }).then(({ ok }) => (said = ok)));
    await page.until(() => wallet.sends() === 1 && !page.held());
    expect(said).toBe(true);
  } finally {
    IDBDatabase.prototype.transaction = transaction;
  }
  await page.close();
});

/** A tip of two steps, the permission and the tip itself, on a place of its own, whose effect the probe reads. */
async function tipScreen() {
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { useKeptSend } = await import("./useKeptSend");
  let kept!: KeptSend;
  const ended: string[] = [];
  function Screen() {
    kept = useKeptSend(`tip:${named}`, { approve: async () => undefined, tip: probe! }, (result) => void ended.push(result.ok ? `${result.step + 1} of ${result.of}` : result.reason));
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Screen />));
  const until = async (so: () => boolean) => {
    for (let n = 0; n < 500 && !so(); n++) await act(async () => Bun.sleep(10));
  };
  return { ended, until, kept: () => kept, act, close: () => act(async () => root.unmount()) };
}

describe("a send of two steps whose record on the device stops at the first", () => {
  /** The permission is on the chain, and the device kept that and nothing after it. */
  async function permitted() {
    const fromBlock = chain.tip();
    const hash = chain.broadcast({ from: ME, to: call.to, data: "0x" });
    chain.mine();
    await db.put("sends", { id: `tip:${named}`, intent: { kind: "tx", chainId: 31337, step: 0, of: 2, action: "approve", from: ME, nonce: 0, fromBlock, hash } });
  }
  let tipped: Hex | undefined;
  beforeEach(() => {
    tipped = undefined;
    probe = async () => (tipped && (await chain.client.getTransactionReceipt({ hash: tipped }).catch(() => undefined)) ? tipped : undefined);
  });

  test("the second went out too: it is told as sent, and never offered again as if it had not", async () => {
    await permitted();
    tipped = chain.broadcast({ from: ME, to: call.to, data: "0x" });
    chain.mine();
    const tip = await tipScreen();
    await tip.until(() => tip.ended.length > 0);
    expect(tip.ended).toEqual(["2 of 2"]);
    expect(await db.all("sends")).toEqual([]);
    await tip.close();
  });

  test("the second still stands in a node's pool: the button is held until it lands", async () => {
    await permitted();
    blocks = false;
    tipped = chain.broadcast({ from: ME, to: call.to, data: "0x" });
    const tip = await tipScreen();
    await tip.act(async () => Bun.sleep(200));
    expect(tip.ended).toEqual([]);
    expect(tip.kept().holding).toBe(true);
    blocks = true;
    await tip.until(() => tip.ended.length > 0);
    expect(tip.ended).toEqual(["2 of 2"]);
    await tip.close();
  });

  test("the second is lost from the pool: it may be let go of, and the next press is a new one", async () => {
    await permitted();
    blocks = false;
    tipped = chain.broadcast({ from: ME, to: call.to, data: "0x" });
    const tip = await tipScreen();
    await tip.until(() => tip.kept().unknown);
    chain.drop(tipped);
    blocks = true;
    await tip.until(() => tip.kept().stopWaiting !== undefined);
    await tip.act(async () => tip.kept().stopWaiting!());
    await tip.until(() => !tip.kept().holding);
    expect(tip.ended).toEqual(["stopped"]);
    expect(wallet.sends()).toBe(0);
    await tip.act(async () => void tip.kept().send([call], { steps: [{ action: "tip", probe: probe! }] }));
    await tip.until(() => wallet.sends() > 0);
    expect(wallet.sends()).toBe(1);
    await tip.close();
  });

  test("the second never went, whether or not the account sent something else since: said at once, and offered again", async () => {
    await permitted();
    const alone = await tipScreen();
    await alone.until(() => alone.ended.length > 0);
    expect(alone.ended).toEqual(["1 of 2"]);
    await alone.close();

    await db.put("sends", { id: `tip:${named}`, intent: { kind: "tx", chainId: 31337, step: 0, of: 2, action: "approve", from: ME, nonce: 0, fromBlock: 5, hash: (await chain.client.getBlock({ blockNumber: 6n })).transactions[0]! } });
    chain.broadcast({ from: ME, to: call.to, data: "0x" });
    for (let n = 0; n < 20; n++) chain.mine();
    const tip = chain.tip();
    const beside = await tipScreen();
    await beside.until(() => beside.ended.length > 0);
    expect(beside.ended).toEqual(["1 of 2"]);
    // Without the ten blocks a send whose fate is not known is waited for.
    expect(chain.tip() - tip).toBeLessThan(10);
    await beside.close();
  });

  /** No node answers for the account's next nonce, `times` times over; everything else is answered. */
  function countFails(times: number) {
    let left = times;
    const request = async (args: { method: string; params?: unknown }) => {
      if (args.method === "eth_getTransactionCount" && (args.params as unknown[])[1] === "pending" && left-- > 0) throw new TypeError("Failed to fetch");
      return chain.request(args);
    };
    client = createPublicClient({ chain: foundry, transport: custom({ request }, { retryCount: 0 }) }) as PublicClient;
  }

  test("a node fails to say how much the account has sent: it is asked again, and the second is neither made up nor missed", async () => {
    await permitted();
    countFails(1);
    const never = await tipScreen();
    await never.until(() => never.ended.length > 0);
    expect(never.ended).toEqual(["1 of 2"]);
    expect(await db.all("sends")).toEqual([]);
    await never.close();

    const fromBlock = chain.tip();
    const hash = chain.broadcast({ from: ME, to: call.to, data: "0x" });
    chain.mine();
    await db.put("sends", { id: `tip:${named}`, intent: { kind: "tx", chainId: 31337, step: 0, of: 2, action: "approve", from: ME, nonce: 1, fromBlock, hash } });
    tipped = chain.broadcast({ from: ME, to: call.to, data: "0x" });
    chain.mine();
    countFails(1);
    const went = await tipScreen();
    await went.until(() => went.ended.length > 0);
    expect(went.ended).toEqual(["2 of 2"]);
    await went.close();
  });

  test("closed while no node says it: the record stays as it was, and the next visit finds the truth", async () => {
    await permitted();
    countFails(Infinity);
    const shut = await tipScreen();
    await shut.act(async () => Bun.sleep(300));
    expect(shut.ended).toEqual([]);
    expect(shut.kept().holding).toBe(true);
    await shut.close();
    await Bun.sleep(1_200);
    expect((await db.all("sends")).map(({ intent }) => intent)).toMatchObject([{ step: 0, action: "approve", nonce: 0 }]);
    client = chain.client;
    const again = await tipScreen();
    await again.until(() => again.ended.length > 0);
    expect(again.ended).toEqual(["1 of 2"]);
    await again.close();
  });
});

test("Stop waiting for money that can go twice sends the person to their balance first, and promises no later look", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { whyNot } = await import("../screens/care");
  const kept = { resumed: true, holding: true, unknown: false, tx: { state: { phase: "watching" } }, stopWaiting: () => undefined } as unknown as KeptSend;
  const said = (action: "fund" | "extend") => renderToStaticMarkup(whyNot({ problem: undefined, kept, cost: undefined, action }));
  expect(said("fund")).toContain("look at your balance before you press again");
  expect(said("extend")).toContain("the next visit checks again");
});

test("the ✋ that wait in the person sheet: recording them can be let go of too", async () => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { SignalsRow } = await import("../shell/signals");
  const signals = at("e2");
  await db.put("sends", { id: `signals:${config.chain.id}:${signals.toLowerCase()}:${ME.toLowerCase()}:raise`, intent: { kind: "tx", chainId: config.chain.id, step: 0, of: 1, from: ME, nonce: 0, fromBlock: 1, action: "mint", effect: { hand: "7" }, hash: `0x${"1".repeat(64)}` } });
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  const mine = { signals, account: ME, waiting: { raise: [7n], shake: [], thank: [] }, onTaken: () => undefined };
  await act(async () => root.render(<SignalsRow read={{ counts: [1n, 0n, 0n, 0n, 0n, 0n], counted: 0n, downed: 0n }} lens={false} mine={mine} />));
  const disc = [...box.querySelectorAll("button")].find((button) => button.textContent?.includes("✋"))!;
  await act(async () => disc.click());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
  expect(box.textContent).toContain("Already sent from this device");
  const stop = () => box.querySelector<HTMLButtonElement>('[data-testid="kit-stop-waiting"]');
  expect(stop()).not.toBeNull();
  const wait = (ms: number) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
  const until = async (so: () => boolean) => {
    for (let n = 0; n < 500 && !so(); n++) await wait(10);
  };
  await act(async () => stop()!.click());
  await until(() => !box.textContent!.includes("Already sent from this device"));
  await wait(50);
  expect(wallet.sends()).toBe(0);
  // The next press shuts the line, and the one after it opens the line and records anew: the ✋ is not held for good.
  await act(async () => disc.click());
  await wait(50);
  expect(wallet.sends()).toBe(0);
  await act(async () => disc.click());
  await until(() => wallet.sends() === 1);
  await wait(50);
  expect(wallet.sends()).toBe(1);
  await act(async () => (root.unmount(), box.remove()));
});
