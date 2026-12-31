import "fake-indexeddb/auto";

import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { costOf, SIGNALS_ABI } from "@ahand/sdk";
import { plugin } from "bun";
import { afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, getAddress, type Address, type Hex } from "viem";

import { testChain, testWallet, type TestChain } from "../../wallet/testchain";

/**
 * /down where the device's store stops answering while the screen stands, and where the account
 * leaves it. The screen, the sending engine, the store and the words' sealing are the real ones,
 * over a chain in memory (wallet/testchain.ts); what the screen reads of the Hand, the relays and
 * which wallet is in are played here. Run by kept-down.test.ts in a process of its own: the played
 * modules would stand for other files too.
 */

const at = (tail: string): Address => getAddress(`0x${tail.padStart(40, "0")}`);
const SIGNALS = at("51");
const example = JSON.parse(readFileSync(join(import.meta.dir, "../../config/config.example.json"), "utf8"));
const TOKEN = example.tokens[0].address as Address;
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${JSON.stringify({ ...example, signals: { address: SIGNALS, measure: TOKEN } })};`, loader: "js" }));
  },
});

const [ME, OTHER, HELPER] = [at("a1"), at("a2"), at("d1")];
const zero = `0x${"0".repeat(64)}` as Hex;
const { config } = await import("../../config");
const { loggedOut, setWho, useWho } = await import("../../wallet/who");
const coreHand = { raiser: ME, token: TOKEN, reward: 5_000_000n, openedAt: 1, closedAt: 50, expiry: 2_000_000_000, minClaimBps: 7000, payoutGasK: 250, rootKey: at("b1"), dataHash: zero };
const thanked = { give: { signer: HELPER, payee: HELPER, claimBps: 10_000, routeHash: zero, dataHash: zero }, list: { names: [], values: [] }, ofHand: { statements: [], texts: [] } };
const downState = { againstRaiser: 0n, againstGiver: false, raiserDownedBy: false, counted: 0n, downed: 0n, donees: [{ doneeId: 1n, account: at("f1") }], measure: TOKEN };

let chain: TestChain;
let wallet: ReturnType<typeof testWallet>;
/** What the wallet does before it takes a transaction. */
let before: () => void = () => undefined;
/** The records the relays were given. */
let given: unknown[] = [];

const cost = { status: "ok", gas: 60_000n, cost: costOf(60_000n, config.prices) };
const hooks = await import("../../chain/hooks");
mock.module("../../chain/hooks", () => ({
  ...hooks,
  clientOf: () => chain.client,
  watcherOf: () => ({ nextTip: () => Bun.sleep(3).then(() => chain.mine()), refresh: async () => undefined }),
  useHand: () => ({ data: { coreHand, hand: {}, state: "thanked" }, loading: false }),
  useNow: () => ({ number: 10n, timestamp: 100, stale: false }),
  useChainStatus: () => ({ stale: false, offline: false }),
  useBlockRead: (key?: string) => ({ data: key?.startsWith("asker:") ? ME : key?.startsWith("7:") ? downState : key ? 10n ** 18n : undefined, loading: false }),
  useCost: (calls?: unknown[]) => (calls ? cost : { status: "idle" }),
}));
mock.module("../thank/thanked", () => ({ useThankedGive: () => thanked }));
const deliver = await import("@ahand/deliver");
mock.module("@ahand/deliver", () => ({ ...deliver, storeBlobs: async (_relays: unknown, events: unknown[]) => (given.push(...events), { ok: true }) }));
const state = await import("../../wallet/state");
mock.module("../../wallet/state", () => ({
  ...state,
  useWallet: () => {
    const who = useWho();
    return who ? { status: "connected", address: who, onChain: true, canSend: true } : { status: "disconnected", onChain: false, canSend: false };
  },
  connectedWallet: async () => wallet.wallet,
  connectedGasOwner: async () => undefined,
  connectedKeptByPrivy: async () => false,
}));

beforeAll(async () => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18303/down" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { i18n } = await import("@lingui/core");
  const { compileCatalogue } = await import("../../i18n/catalogue");
  const [{ default: common }, { default: down }] = await Promise.all([import("../../i18n/common/en"), import("./en")]);
  i18n.load("en", compileCatalogue({ ...common, ...down }));
  i18n.activate("en");
});

const db = await import("../../store/db");
const { STORE_WAIT_MS } = await import("../../store/answered");
const { transaction } = IDBDatabase.prototype;
/** From here on the device's store takes what it is asked and never answers. */
const silence = () => {
  const asked = () => ({});
  const store = { put: asked, get: asked, getAll: asked, delete: asked, index: () => ({ getAll: asked }) };
  IDBDatabase.prototype.transaction = () => ({ objectStore: () => store }) as unknown as IDBTransaction;
};

let opened = 0;
/** Takes the screen of the test away. */
let close: () => Promise<void> = async () => undefined;
beforeEach(async () => {
  db.configureDb({ name: `ahand-kept-down-${process.pid}-${opened++}` });
  await db.openDb();
  given = [];
  before = () => undefined;
  chain = testChain({
    // What Signals logs for a 👎 on the helper.
    effect: (tx) => {
      const { args } = decodeFunctionData({ abi: SIGNALS_ABI, data: tx.data });
      const textHash = (args as unknown as [bigint, unknown, boolean, bigint, Hex])[4];
      return {
        logs: [
          {
            address: SIGNALS,
            topics: encodeEventTopics({ abi: SIGNALS_ABI, eventName: "Down", args: { handId: 7n, from: ME, to: HELPER } }) as Hex[],
            data: encodeAbiParameters([{ type: "uint8" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "bool" }, { type: "uint256" }, { type: "bytes32" }], [1, 50_000n, 50_000n, 5_000_000n, false, 1n, textHash]),
          },
        ],
      };
    },
  });
  wallet = testWallet(chain, ME, { before: () => before() });
  setWho(ME);
});
afterEach(async () => {
  await close();
  IDBDatabase.prototype.transaction = transaction;
  setWho(undefined);
});

async function screen() {
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { default: DownScreen } = await import("./index");
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  const wait = (ms: number) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
  const find = (id: string) => box.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement | null;
  const props = (id: string) => {
    const element = find(id) as unknown as Record<string, Record<string, (event: unknown) => void>>;
    return element[Object.keys(element).find((key) => key.startsWith("__reactProps$"))!]!;
  };
  /** Until it is so, or for `most` ms at least: a busy machine is slower than any fixed wait. */
  const until = async (so: () => boolean, most = 5_000) => {
    for (let n = 0; n < most / 10 && !so(); n++) await wait(10);
  };
  close = () =>
    act(async () => {
      root.unmount();
      box.remove();
    });
  await act(async () => root.render(<DownScreen params={{ chain: String(config.chain.id), hand: "7" }} />));
  await until(() => find("down-swipe")?.disabled === false);
  return {
    wait,
    until,
    find,
    text: () => box.textContent ?? "",
    field: () => (props("down-text") as unknown as { value: string }).value,
    type: (words: string) => act(async () => props("down-text").onChange!({ target: { value: words } })),
    /** Twice, as an assistive tool confirms (ui/hold.ts). */
    press: async () => {
      for (let n = 0; n < 2 && find("down-swipe") && !find("down-swipe")!.disabled; n++) await act(async () => props("down-swipe").onClick!({ preventDefault() {} }));
    },
    who: (address: Address | undefined) => act(async () => setWho(address)),
  };
}

test("the store answers nothing any more: the 👎 goes with its words after one wait, once, and they reach the relays", async () => {
  const down = await screen();
  await down.type("Never came.");
  silence();
  await down.press();
  await down.until(() => wallet.sends() > 0, STORE_WAIT_MS + 3_000);
  expect(wallet.sends()).toBe(1);
  // A second press while it goes sends nothing.
  await down.press();
  await down.until(() => down.find("down-words")?.getAttribute("data-state") === "out", 4 * STORE_WAIT_MS);
  expect(down.find("down-words")?.getAttribute("data-state")).toBe("out");
  expect(down.text()).toContain("Never came.");
  expect(given).toHaveLength(1);
  expect(wallet.sends()).toBe(1);
}, 40_000);

test("the store answers nothing any more and the person says no in the wallet: the screen says so and the button is free again", async () => {
  const down = await screen();
  await down.type("Never came.");
  silence();
  before = () => {
    throw Object.assign(new Error("User rejected the request."), { code: 4001 });
  };
  await down.press();
  await down.until(() => wallet.sends() > 0, STORE_WAIT_MS + 3_000);
  await down.until(() => down.text().includes("Nothing was sent."), 1_000);
  expect(down.text()).toContain("You said no. Nothing was sent.");
  before = () => undefined;
  await down.press();
  await down.until(() => down.find("down-said") !== null, STORE_WAIT_MS + 5_000);
  expect(down.find("down-said")).not.toBeNull();
  // One window a press.
  expect(wallet.sends()).toBe(2);
}, 40_000);

test("words typed go with the person who logs out, wait for an account that only fell away, and those typed before anyone is in stay as they log in", async () => {
  const down = await screen();
  await down.type("Never came.");
  // The wallet locked itself, and opened again.
  await down.who(undefined);
  await down.who(ME);
  expect(down.field()).toBe("Never came.");
  loggedOut(ME);
  await down.who(undefined);
  expect(down.field()).toBe("");
  await down.type("Typed before the login.");
  await down.who(ME);
  expect(down.field()).toBe("Typed before the login.");
  // Another account in its place is another person.
  await down.who(OTHER);
  expect(down.field()).toBe("");
});

test("the words of a 👎 put here leave the screen with the account that put it", async () => {
  const down = await screen();
  await down.type("Never came.");
  await down.press();
  await down.until(() => down.find("down-words")?.getAttribute("data-state") === "out");
  expect(down.text()).toContain("Never came.");
  await down.who(undefined);
  expect(down.text()).not.toContain("Never came.");
  await down.who(OTHER);
  expect(down.text()).not.toContain("Never came.");
  expect(wallet.sends()).toBe(1);
});
