import "fake-indexeddb/auto";

import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { plugin } from "bun";
import { beforeAll, beforeEach, expect, mock, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getAddress, type Address } from "viem";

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
