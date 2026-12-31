import "fake-indexeddb/auto";

import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { CORE_ABI, costOf } from "@ahand/sdk";
import { plugin } from "bun";
import { afterAll, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { encodeAbiParameters, encodeEventTopics, encodeFunctionResult, getAddress, type Address, type Hex } from "viem";

import { testChain, testWallet, type TestChain } from "../../wallet/testchain";
import type { Checked } from "./check";

/**
 * /thank as the raiser meets it when its send is not a plain one: the screen, the sending engine
 * (wallet/send.ts) and the device's store are the real ones, over a chain in memory
 * (wallet/testchain.ts); what the screen reads of the Hand and which wallet is in are played here.
 * Run by kept-thank.test.ts in a process of its own: the played modules would stand for other
 * files too.
 */

plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${readFileSync(join(import.meta.dir, "../../config/config.example.json"), "utf8")};`, loader: "js" }));
  },
});

const at = (tail: string): Address => getAddress(`0x${tail.padStart(40, "0")}`);
const RAISER = at("a1");
const { config } = await import("../../config");
const CORE = config.cores.canonical as Address;
const zero = `0x${"0".repeat(64)}`;
const coreHand = { raiser: RAISER, token: config.tokens[0]!.address, reward: 5_000_000n, openedAt: 1, closedAt: 0, expiry: 2_000_000_000, minClaimBps: 7000, payoutGasK: 250, rootKey: at("b1"), dataHash: zero };

let chain: TestChain;
/** What the wallet does with a request to send: throws, or lets it go on the chain. */
let before: (() => void) | undefined;
let wallet: ReturnType<typeof testWallet>;
/** When the Hand was thanked for this very answer, by the chain's clock; none while it is open. */
let closed: number | undefined;

const cost = { status: "ok", gas: 60_000n, cost: costOf(60_000n, config.prices) };
const hooks = await import("../../chain/hooks");
mock.module("../../chain/hooks", () => ({
  ...hooks,
  clientOf: () => chain.client,
  // One look, one block, a moment apart.
  watcherOf: () => ({ nextTip: () => Bun.sleep(3).then(() => chain.mine()), refresh: async () => undefined }),
  useHand: () => ({ data: { coreHand: closed ? { ...coreHand, closedAt: closed } : coreHand, hand: {}, state: closed ? "thanked" : "open" }, loading: false }),
  useNow: () => ({ number: 10n, timestamp: 100, stale: false }),
  useChainStatus: () => ({ stale: false, offline: false }),
  useBlockRead: () => ({ loading: true }),
  useCost: (calls?: unknown[]) => (calls ? cost : { status: "idle" }),
}));
const state = await import("../../wallet/state");
mock.module("../../wallet/state", () => ({
  ...state,
  useWallet: () => ({ status: "connected", address: RAISER, onChain: true, canSend: true }),
  connectedWallet: async () => wallet.wallet,
  connectedGasOwner: async () => undefined,
  connectedKeptByPrivy: async () => false,
}));

beforeAll(async () => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18303/thank" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { i18n } = await import("@lingui/core");
  const { compileCatalogue } = await import("../../i18n/catalogue");
  const [{ default: common }, { default: thank }] = await Promise.all([import("../../i18n/common/en"), import("./en")]);
  i18n.load("en", compileCatalogue({ ...common, ...thank }));
  i18n.activate("en");
});
afterAll(async () => {
  // A screen that was closed still hears the end of its last look.
  await Bun.sleep(200);
  await GlobalRegistrator.unregister();
});

const db = await import("../../store/db");
const { STORE_WAIT_MS } = await import("../../store/answered");
let named = 0;
beforeEach(() => {
  db.configureDb({ name: `ahand-kept-thank-${process.pid}-${named++}` });
  // Fifteen seconds a block: the ten blocks and 150 seconds of the wait are ten looks.
  chain = testChain({ blockSeconds: 15 });
  before = undefined;
  closed = undefined;
  wallet = testWallet(chain, RAISER, { before: () => before?.() });
});

/** The screen for a checked answer, with what its record keeps. */
async function screen(record: Record<string, unknown> = {}) {
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { ThankFlow } = await import("./Flow");
  const give = { handHash: zero, routeHash: `0x${"1".repeat(64)}`, claimBps: 10_000, signer: at("d1"), payee: at("d2"), dataHash: zero };
  const sig = `0x${"1b".padStart(130, "1")}`;
  const checked = {
    address: "x",
    opened: { head: { chainId: config.chain.id, core: CORE, handId: 7n }, hand: { dataHash: zero, raiser: RAISER }, ofHand: { statements: [], attachments: [] }, signedShakes: [], seen: { shape: "bare" } },
    hand: { handId: 7n, raiser: RAISER },
    signedShakes: [],
    signedGive: { give, keySig: sig, giverSig: sig },
    giveHash: `0x${"2".repeat(64)}`,
    verdict: "first",
    dropped: [],
    firstSeen: 1,
    checkedAt: 1n,
    gas: { fits: true, gasLimit: 1_000_000, calldataBytes: 1 },
    record: { id: `0x${"2".repeat(64)}`, hand: db.handKey(config.chain.id, CORE, 7n), giveLink: "x", firstSeen: 1, routeKeys: [], ...record },
  } as unknown as Checked;
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  const wait = (ms: number) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
  await act(async () => root.render(<ThankFlow checked={checked} onAnother={() => undefined} />));
  const find = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const click = (id: string) =>
    act(async () => {
      if (!find(id)) throw new Error(`${id} is not on the screen: ${document.body.textContent}`);
      const element = find(id) as unknown as Record<string, { onClick(event: unknown): void }>;
      element[Object.keys(element).find((key) => key.startsWith("__reactProps$"))!]!.onClick({ preventDefault() {} });
    });
  return {
    wait,
    click,
    find,
    text: () => document.body.textContent ?? "",
    button: () => find("thank-swipe") as unknown as HTMLButtonElement,
    /** Two presses with no hold confirm, as an assistive tool presses (ui/hold.ts). */
    press: async () => {
      await click("thank-swipe");
      if (find("thank-swipe")) await click("thank-swipe");
      await wait(100);
    },
    close: () =>
      act(async () => {
        root.unmount();
        box.remove();
      }),
  };
}

/** What the record keeps of a thank whose wallet was asked and never answered: the page went before. */
const asked = () => ({ kind: "tx" as const, chainId: config.chain.id, step: 0, of: 1, from: RAISER, nonce: 0, fromBlock: chain.tip(), action: "thank" as const });
const stored = async () => (await db.get("inbox", `0x${"2".repeat(64)}`)) as { thank?: { hash?: string } } | undefined;
const STOP = "kit-stop-waiting";

test("a thank the wallet was asked for before a reload and never sent: said not to be known, and after the wait the raiser may let go of it and thank", async () => {
  const thank = await screen({ thank: asked() });
  expect(thank.text()).toContain("It isn't known yet whether this went out.");
  await thank.wait(200);
  // The reward left the raiser when the Hand went up: a balance says nothing of a thank, so nobody is sent to look at it.
  expect(thank.text()).toContain("the next visit checks again");
  await thank.click(STOP);
  await thank.wait(50);
  expect(thank.find(STOP) === null).toBe(true);
  expect(thank.button().disabled).toBe(false);
  await thank.press();
  expect(wallet.sends()).toBe(1);
  await thank.close();
});

test("a thank whose answer was lost on this page is let go of the same way", async () => {
  before = () => {
    throw Object.assign(new Error("Internal JSON-RPC error."), { code: -32603 });
  };
  const thank = await screen();
  await thank.press();
  await thank.wait(200);
  expect(thank.button().disabled).toBe(true);
  await thank.click(STOP);
  await thank.wait(50);
  expect(thank.button().disabled).toBe(false);
  await thank.close();
});

test("a thank whose answer was lost may be let go of before the wait has run its course: the button is free, and the record keeps it", async () => {
  // The chain's clock stands, so no wait is ever over.
  chain = testChain({ blockSeconds: 0 });
  wallet = testWallet(chain, RAISER, { before: () => before?.() });
  before = () => {
    throw Object.assign(new Error("Internal JSON-RPC error."), { code: -32603 });
  };
  const thank = await screen();
  await thank.press();
  await thank.wait(100);
  expect(thank.text()).not.toContain("The network doesn't see it yet.");
  expect(thank.button().disabled).toBe(true);
  await thank.click(STOP);
  await thank.wait(50);
  expect(thank.find(STOP) === null).toBe(true);
  expect(thank.button().disabled).toBe(false);
  expect((await stored())?.thank).toMatchObject({ kind: "tx", from: RAISER, action: "thank" });
  await thank.close();
});

test("a thank whose answer was lost and which stands in a node's pool: Stop waiting looks once more, finds it, and frees no button for a second", async () => {
  chain.automine = false;
  const mine = chain.mine;
  chain.mine = () => undefined;
  let pooled: Hex | undefined;
  wallet = testWallet(chain, RAISER, {
    afterBroadcast: (hash) => {
      pooled = hash;
      throw Object.assign(new Error("Internal JSON-RPC error."), { code: -32603 });
    },
  });
  const thank = await screen();
  await thank.press();
  await thank.click(STOP);
  await thank.wait(50);
  expect(thank.button().disabled).toBe(true);
  // Still looked for, and it may be let go of again: once the pool has lost it, it is.
  expect(thank.find(STOP) === null).toBe(false);
  chain.drop(pooled!);
  chain.mine = mine;
  await thank.wait(100);
  await thank.click(STOP);
  await thank.wait(50);
  expect(thank.button().disabled).toBe(false);
  expect(wallet.sends()).toBe(1);
  await thank.close();
});

test("a thank the wallet took and the network has not seen: the page is not covered for it, letting go keeps its record, and the next visit looks again", async () => {
  const hash = `0x${"ab".repeat(32)}`;
  const record = { thank: { ...asked(), hash } };
  await db.put("inbox", { id: `0x${"2".repeat(64)}`, hand: db.handKey(config.chain.id, CORE, 7n), giveLink: "x", firstSeen: 1, routeKeys: [], ...record } as never);
  const thank = await screen(record);
  await thank.wait(200);
  expect(document.querySelector('[data-covered="true"]') === null).toBe(true);
  expect(thank.text()).toContain("the next visit checks again");
  // Said once, by the steps: not also that it is on its way.
  expect(thank.text()).toContain("The network doesn't see it yet.");
  expect(thank.text()).not.toContain("on its way");
  await thank.click(STOP);
  await thank.wait(50);
  expect(thank.button().disabled).toBe(false);
  expect((await stored())?.thank?.hash).toBe(hash);
  // Pressed again and refused in the wallet: nothing new went, and the first may still land.
  before = () => {
    throw Object.assign(new Error("User rejected the request."), { code: 4001 });
  };
  await thank.press();
  expect(thank.text()).toContain("You said no.");
  expect((await stored())?.thank?.hash).toBe(hash);
  await thank.close();
});

/** What Core logs of the thank for the answer on the screen. */
function thankedLogs() {
  const terms = [{ type: "uint256" }, { type: "uint16" }, { type: "bytes32" }, { type: "bytes32" }] as const;
  const { reward, token } = coreHand;
  const log = (eventName: "Thanked" | "Given" | "Paid", args: Record<string, unknown>, data: Hex) => ({ address: CORE, topics: encodeEventTopics({ abi: CORE_ABI, eventName, args: { handId: 7n, ...args } } as never) as Hex[], data });
  return {
    logs: [
      log("Thanked", { token }, encodeAbiParameters([{ type: "uint256" }, { type: "bytes32" }], [reward, zero as Hex])),
      log("Given", { signer: at("d1"), payee: at("d2") }, encodeAbiParameters(terms, [reward, 10_000, `0x${"1".repeat(64)}`, zero as Hex])),
      log("Paid", { token, payee: at("d2") }, encodeAbiParameters([{ type: "uint256" }], [reward])),
    ],
  };
}

/** A thank is let go of, and lands for the answer `answered` as the second one goes, which Core then refuses. */
async function landsBeside(answered: Hex) {
  const thank = await screen({ thank: asked() });
  await thank.wait(200);
  await thank.click(STOP);
  await thank.wait(50);
  let went = false;
  before = () => {
    before = undefined;
    chain.effect = () =>
      went
        ? { reverted: true }
        : thankedLogs();
    chain.broadcast({ from: RAISER, to: CORE, data: "0x" });
    went = true;
    closed = 1_800_000_000 + chain.tip() * 15;
    chain.onCall = () => encodeFunctionResult({ abi: CORE_ABI, functionName: "thanks", result: [answered, zero as Hex, at("d1"), 10_000, 0] });
  };
  await thank.press();
  await thank.wait(300);
  expect(wallet.sends()).toBe(1);
  expect(thank.text()).not.toContain("The reward is still in the contract");
  return thank;
}

test("a thank let go of lands as the second goes, and Core refuses the second: the page shows the thank that went, and never says that the reward is still in the contract", async () => {
  const thank = await landsBeside(`0x${"2".repeat(64)}`);
  expect(thank.find("thank-done") === null).toBe(false);
  await thank.close();
});

test("a thank for another answer lands as this one goes: the page says whose it was, and never that the reward is still in the contract", async () => {
  const thank = await landsBeside(`0x${"3".repeat(64)}`);
  expect(thank.text()).toContain("This hand was already thanked for another answer.");
  await thank.close();
});

test("a browser that keeps nothing (its storage is refused): the wallet is asked all the same", async () => {
  db.configureDb({
    name: `ahand-refused-${process.pid}`,
    factory: {
      open() {
        throw Object.assign(new Error("The operation is insecure."), { name: "SecurityError" });
      },
    } as unknown as IDBFactory,
  });
  const thank = await screen();
  await thank.press();
  expect(wallet.sends()).toBe(1);
  await thank.close();
});

const { transaction } = IDBDatabase.prototype;
/** From here on the device's store takes what it is asked and never answers. */
const silence = () => {
  const silent = { objectStore: () => ({ put: () => ({}), get: () => ({}) }) } as unknown as IDBTransaction;
  IDBDatabase.prototype.transaction = () => silent;
};

test("the device's store says nothing any more once the thank has left: its receipt comes all the same, and the wallet was asked once", async () => {
  chain.effect = thankedLogs;
  wallet = testWallet(chain, RAISER, { afterBroadcast: silence });
  const thank = await screen();
  try {
    await thank.press();
    // One wait for the store, for the hash; what the receipt says waits for nothing.
    await thank.wait(STORE_WAIT_MS + 500);
    expect(thank.find("thank-done") === null).toBe(false);
    expect(document.querySelector('[data-covered="true"]') === null).toBe(true);
    expect(wallet.sends()).toBe(1);
  } finally {
    IDBDatabase.prototype.transaction = transaction;
  }
  // The record still names the thank from before the silence, so the next visit finds it on the chain.
  expect((await stored())?.thank).toMatchObject({ kind: "tx", action: "thank" });
  await thank.close();
}, 15_000);

test("Stop waiting for a thank whose answer was lost, in a browser whose store went silent: it is looked for in a node's pool first, and no second one is offered beside it", async () => {
  chain.automine = false;
  chain.mine = () => undefined;
  wallet = testWallet(chain, RAISER, {
    afterBroadcast: () => {
      throw Object.assign(new Error("Internal JSON-RPC error."), { code: -32603 });
    },
  });
  const thank = await screen();
  await stored(); // opened while it still answers
  silence();
  try {
    await thank.press();
    await thank.wait(STORE_WAIT_MS + 500);
    await thank.click(STOP);
    await thank.wait(50);
    expect(thank.button().disabled).toBe(true);
    expect(wallet.sends()).toBe(1);
  } finally {
    IDBDatabase.prototype.transaction = transaction;
  }
  await thank.close();
}, 15_000);
