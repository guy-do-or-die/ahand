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
