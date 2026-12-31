import "fake-indexeddb/auto";

import { CORE_ABI } from "@ahand/sdk";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { plugin } from "bun";
import { beforeAll, beforeEach, expect, mock, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, encodeFunctionResult, getAddress, numberToHex, zeroHash, type Address, type Hex } from "viem";

import { testChain, type TestChain } from "../../wallet/testchain";

/**
 * /raise opened over a raise this device was asked for and the wallet never sent. The screen, the
 * sending engine and the device's store are the real ones, over a chain in memory
 * (wallet/testchain.ts) that makes a block at every look. Run by waited.test.ts in a process of its
 * own: the played module would stand for other files too.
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
const CORE = (config.cores.canonical as Address).toLowerCase();
let chain: TestChain;
/** How long a test waits for what it knows will come; each test has more than two such waits. */
const PATIENCE_MS = 20_000;
setDefaultTimeout(4 * PATIENCE_MS);

const hooks = await import("../../chain/hooks");
mock.module("../../chain/hooks", () => ({
  ...hooks,
  clientOf: () => chain.client,
  // One look, one block.
  watcherOf: () => ({ nextTip: () => Bun.sleep(3).then(() => chain.mine()), refresh: async () => undefined }),
  useChainStatus: () => ({ stale: false, offline: false }),
  useNow: () => ({ number: BigInt(chain.tip()), timestamp: 1_800_000_000, stale: false }),
}));

/** Who is in, and the window that lets them in: a press on it brings an account that pays the cost in USDC. */
let who: Record<string, unknown> = { status: "disconnected" };
const wallet = await import("../../wallet");
mock.module("../../wallet", () => ({
  ...wallet,
  useWallet: () => who,
  ConnectSheet: ({ onConnected }: { onConnected: (address: Address) => void }) => (
    <button type="button" data-testid="log-in" onClick={() => ((who = { status: "connected", address: RAISER, chainId: config.chain.id, usdcGas: true }), onConnected(RAISER))} />
  ),
}));

const db = await import("../../store/db");
beforeAll(async () => {
  // Never taken away: a follow that a closed screen cut short still ends after the last test.
  GlobalRegistrator.register({ url: "http://127.0.0.1:18303/raise" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { i18n } = await import("@lingui/core");
  const { compileCatalogue } = await import("../../i18n/catalogue");
  const [{ default: common }, { default: raise }] = await Promise.all([import("../../i18n/common/en"), import("./en")]);
  i18n.load("en", compileCatalogue({ ...common, ...raise }));
  i18n.activate("en");
});
let named = 0;
beforeEach(() => {
  who = { status: "disconnected" };
  db.configureDb({ name: `ahand-waited-${process.pid}-${named++}` });
  chain = testChain({ blockSeconds: 20 });
});

/** A raise the wallet was asked for at `nonce` and never sent: what the device holds of it. */
const asked = (intent: string, nonce: number) =>
  db.put("hands", { intent, raiser: RAISER.toLowerCase(), chainId: config.chain.id, core: CORE, book: "0x0102030405060708", n: 0, mode: "unlisted", title: "a spare bicycle pump", rootKey: at("dead"), dataHash: `0x${"11".repeat(32)}`, status: "asked", from: RAISER, nonce, fromBlock: chain.tip() } as never);

/** The screen, opened; `shows` names what it is, `until` waits for it. */
async function open() {
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { default: RaiseScreen } = await import("./index");
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  const find = (id: string) => box.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const wait = (ms: number) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
  const shows = () => (find("raise-pending") ? "waiting" : find("raise-what") ? "form" : "nothing");
  await act(async () => root.render(<RaiseScreen />));
  return {
    find,
    wait,
    shows,
    /** Waits for the screen (or for `when`), as long as a busy machine needs. */
    async until(want: string, when: () => boolean | Promise<boolean> = () => shows() === want) {
      for (let looks = PATIENCE_MS / 10; looks > 0 && !(await when()); looks--) await wait(10);
      expect(shows()).toBe(want);
    },
    press: (id: string) => act(async () => find(id)!.click()),
    write: (id: string, value: string) =>
      act(async () => {
        const field = find(id) as unknown as Record<string, { onChange: (event: unknown) => void }>;
        field[Object.keys(field).find((key) => key.startsWith("__reactProps$"))!]!.onChange({ target: { value } });
      }),
    done: () => act(async () => (root.unmount(), box.remove())),
  };
}

test("Stop waiting keeps the form open while blocks go on coming", async () => {
  await asked("never-sent", 0);
  const screen = await open();
  await screen.until("waiting");
  await screen.press("raise-stop-waiting");
  expect(screen.shows()).toBe("form");
  await screen.wait(300);
  expect(screen.shows()).toBe("form");
  expect(screen.find("raise-error")?.textContent).toBeUndefined();
  await screen.done();
});

/** The first try was never sent, its nonce went to another transaction, and the raiser has raised again since: `later` is what the device holds of that raise. */
async function raisedAgain(later: Record<string, unknown>): Promise<void> {
  await asked("first-try", 0);
  chain.broadcast({ from: RAISER, to: RAISER, data: "0x" });
  await db.put("hands", { ...(await db.get("hands", "first-try")), intent: "second-try", n: 1, rootKey: at("beef"), fromBlock: chain.tip(), ...later } as never);
}

test("a first try that never left is not told as the last raise once a later one is up, now or on the next visit", async () => {
  await raisedAgain({ status: "up", handId: "12", hand: db.handKey(config.chain.id, CORE, 12n) });
  const screen = await open();
  await screen.until("waiting");
  await screen.until("form");
  expect(screen.find("raise-error")?.textContent).toBeUndefined();
  expect((await db.get("hands", "first-try"))?.status).toBe("dropped");
  await screen.done();
  const next = await open();
  await next.until("form");
  await next.wait(100);
  expect(next.find("raise-error")?.textContent).toBeUndefined();
  await next.done();
});

test("a later raise that is still on its way is followed next", async () => {
  await raisedAgain({ status: "asked", nonce: 1 });
  const screen = await open();
  await screen.until("waiting", async () => (await db.get("hands", "first-try"))?.status === "dropped");
  await screen.wait(100);
  expect(screen.shows()).toBe("waiting");
  expect(screen.find("raise-pending")!.textContent).not.toContain("didn't go through");
  expect((await db.get("hands", "second-try"))?.status).toBe("asked");
  await screen.done();
});

test("with no raise after it, a try that never left is told as before, now and on the next visit", async () => {
  await asked("only-try", 0);
  chain.broadcast({ from: RAISER, to: RAISER, data: "0x" });
  for (let visit = 0; visit < 2; visit++) {
    const screen = await open();
    await screen.until("form", () => screen.find("raise-error") !== null);
    expect(screen.find("raise-error")?.textContent).toContain("Your last raise didn't go through");
    await screen.done();
  }
});

test("a device that takes no writes still comes to the form: the first try is looked for once", async () => {
  await raisedAgain({ status: "up", handId: "12", hand: db.handKey(config.chain.id, CORE, 12n) });
  const store = IDBObjectStore.prototype;
  const { put } = store;
  store.put = () => {
    throw new DOMException("the device is full", "QuotaExceededError");
  };
  try {
    const screen = await open();
    await screen.until("form");
    // Looked for in a circle, it would be waited for again and again.
    let waits = 0;
    for (let looks = 0; looks < 50; looks++) {
      await screen.wait(10);
      if (looks > 25 && screen.shows() === "waiting") waits++;
    }
    expect(waits).toBe(0);
    await screen.done();
  } finally {
    store.put = put;
  }
});

/** Core's limits, the token's decimals, and `money` of it in the account. */
function holding(money: bigint) {
  chain.onCall = ({ to, data }) => {
    if (to.toLowerCase() !== CORE) return numberToHex(data.startsWith("0x313ce567") ? 6 : data.startsWith("0x70a08231") ? money : 0, { size: 32 });
    const { functionName } = decodeFunctionData({ abi: CORE_ABI, data });
    if (functionName === "eip712Domain") return encodeFunctionResult({ abi: CORE_ABI, functionName, result: ["0x0f", "aHand", "3", 31337n, CORE as Address, zeroHash, []] });
    return numberToHex(31_536_000, { size: 32 });
  };
}

test("after Stop waiting, an account logged in on the way of the next press pays the cost in USDC, and the raise let go of does not come back", async () => {
  await asked("let-go", 0);
  holding(0n);
  chain.eth.set(RAISER.toLowerCase(), 0n);
  const screen = await open();
  await screen.until("waiting");
  await screen.press("raise-stop-waiting");
  await screen.write("raise-what", "Who has a spare bicycle pump?");
  await screen.until("form", () => !(screen.find("raise-swipe") as HTMLButtonElement).disabled);
  // Two presses with no hold confirm, as an assistive tool presses (ui/hold.ts).
  await screen.press("raise-swipe");
  await screen.press("raise-swipe");
  await screen.press("log-in");
  await screen.until("form", () => screen.find("raise-error") !== null);
  expect(screen.find("raise-error")?.dataset.value).toMatch(/^raise\.error\.shortUsdc/);
  expect(screen.find("raise-error")?.textContent).not.toContain("ETH");
  await screen.wait(100);
  expect(screen.shows()).toBe("form");
  expect((await db.all("hands")).map(({ intent }) => intent)).toEqual(["let-go"]);
  await screen.done();
});

test("the same words pressed while another tab's raise still waits in its wallet's window: it is not said to be on its way, and Stop waiting frees the next press", async () => {
  const by = db.ownerKey(config.chain.id, CORE, RAISER);
  db.setStoreKey(by, await db.deviceStoreKey(by));
  await db.put("books", { raiser: RAISER.toLowerCase(), book: "0x0102030405060708", next: 1, repeats: false } as never);
  who = { status: "connected", address: RAISER, chainId: config.chain.id };
  holding(1_000_000_000n);
  const screen = await open();
  await screen.until("form");
  await screen.write("raise-what", "a spare bicycle pump");
  await asked("the-other-tab", 0);
  await screen.until("form", () => !(screen.find("raise-swipe") as HTMLButtonElement).disabled);
  await screen.press("raise-swipe");
  await screen.press("raise-swipe");
  await screen.until("waiting");
  await screen.wait(50);
  expect(screen.find("raise-pending")?.dataset.unknown).toBe("true");
  expect(screen.find("raise-pending")!.textContent).not.toContain("Your last raise is still on its way");
  await screen.press("raise-stop-waiting");
  expect(screen.shows()).toBe("form");
  await screen.done();
});

test("after Stop waiting the same words are pressed, and the raise let go of turns out dropped: the form stands, and the tab keeps it again", async () => {
  const by = db.ownerKey(config.chain.id, CORE, RAISER);
  db.setStoreKey(by, await db.deviceStoreKey(by));
  await db.put("books", { raiser: RAISER.toLowerCase(), book: "0x0102030405060708", next: 1, repeats: false } as never);
  who = { status: "connected", address: RAISER, chainId: config.chain.id };
  holding(1_000_000_000n);
  const { takeKeptRaise } = await import("./kept");
  const screen = await open();
  const press = async () => {
    await screen.until("form", () => !(screen.find("raise-swipe") as HTMLButtonElement).disabled);
    await screen.press("raise-swipe");
    await screen.press("raise-swipe");
  };
  await screen.until("form");
  await screen.write("raise-what", "a spare bicycle pump");
  await asked("dropped-after-all", 0);
  await press();
  await screen.until("waiting");
  await screen.press("raise-stop-waiting");
  await screen.until("form");
  // That raise may still land, so its words are not kept yet. Then its nonce goes to another transaction.
  expect(takeKeptRaise()).toBeUndefined();
  chain.broadcast({ from: RAISER, to: RAISER, data: "0x" });
  await press();
  await screen.until("form", () => screen.find("raise-error") !== null);
  expect(screen.find("raise-error")?.dataset.value).toBe("raise.error.dropped");
  expect(takeKeptRaise()?.poster).toBe("a spare bicycle pump");
  await screen.done();
});

/** What Core logs of the raise `record` stands for, as Hand 12. */
function raisedLog(record: { rootKey?: string; dataHash?: string }) {
  const terms = [{ type: "uint256" }, { type: "uint64" }, { type: "address" }, { type: "uint16" }, { type: "uint16" }, { type: "bytes32" }] as const;
  return {
    address: CORE as Address,
    topics: encodeEventTopics({ abi: CORE_ABI, eventName: "Raised", args: { handId: 12n, raiser: RAISER, token: at("cc") } }) as Hex[],
    data: encodeAbiParameters(terms, [20_000_000n, 1_800_100_000n, record.rootKey as Address, 250, 7000, record.dataHash as Hex]),
  };
}

test("reloaded on a Hand that went up while the device's store took no writes: it is found here again, and its own page is opened only once the device knows its number", async () => {
  const { navigate, placeNow } = await import("../../router");
  const { getEntriesByType } = performance;
  performance.getEntriesByType = (() => [{ type: "reload" }]) as never;
  // Everywhere the screen went: going elsewhere would close it, and here nothing does.
  const went: string[] = [];
  const { replaceState } = window.history;
  window.history.replaceState = function (this: History, ...to: Parameters<typeof replaceState>) {
    went.push(new URL(String(to[2]), "http://site.test").pathname);
    return replaceState.apply(window.history, to);
  };
  try {
    await asked("up-and-not-written", 0);
    const record = (await db.get("hands", "up-and-not-written"))!;
    chain.effect = () => ({ logs: [raisedLog(record)] });
    chain.broadcast({ from: RAISER, to: CORE as Address, data: "0x" });
    const reloaded = () => navigate("/raise", { replace: true, state: { kept: "gone-with-the-tab", to: "/my/raised/12" } });
    reloaded();
    const screen = await open();
    await screen.until("nothing", () => screen.find("raise-up") !== null);
    expect(screen.find("raise-up")!.dataset.handId).toBe("12");
    expect(went).not.toContain("/my/raised/12");
    await screen.done();

    reloaded();
    const next = await open();
    for (let looks = 0; looks < 100 && placeNow().path === "/raise"; looks++) await next.wait(10);
    expect(placeNow().path).toBe("/my/raised/12");
    await next.done();
  } finally {
    performance.getEntriesByType = getEntriesByType;
    window.history.replaceState = replaceState;
    navigate("/raise", { replace: true });
  }
});

/** Last, for it leaves its Hand on the tab's history entry. */
test("after Stop waiting the same words are raised again, and the first raise has come meanwhile: its Hand is shown, and no second one goes up", async () => {
  const by = db.ownerKey(config.chain.id, CORE, RAISER);
  db.setStoreKey(by, await db.deviceStoreKey(by)); // the tab that sent it reads its words
  await asked("came-after-all", 0);
  const before = (await db.get("hands", "came-after-all"))!;
  await db.put("books", { raiser: RAISER.toLowerCase(), book: before.book, next: 1, repeats: false });
  who = { status: "connected", address: RAISER, chainId: config.chain.id };
  holding(1_000_000_000n);
  const screen = await open();
  await screen.until("waiting");
  await screen.press("raise-stop-waiting");
  await screen.write("raise-what", "a spare bicycle pump");
  // The first one, confirmed in the wallet after all.
  chain.effect = () => ({ logs: [raisedLog(before)] });
  chain.broadcast({ from: RAISER, to: CORE as Address, data: "0x" });
  await screen.until("form", () => !(screen.find("raise-swipe") as HTMLButtonElement).disabled);
  await screen.press("raise-swipe");
  await screen.press("raise-swipe");
  await screen.until("nothing", () => screen.find("raise-up") !== null);
  expect(screen.find("raise-up")?.dataset.handId).toBe("12");
  expect((await db.all("hands")).map(({ intent, status }) => [intent, status])).toEqual([["came-after-all", "up"]]);
  await screen.done();
});
