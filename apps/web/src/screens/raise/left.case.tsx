import "fake-indexeddb/auto";

import { CORE_ABI } from "@ahand/sdk";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { plugin } from "bun";
import { beforeAll, beforeEach, expect, mock, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, encodeFunctionResult, getAddress, numberToHex, zeroHash, type Address, type Hex } from "viem";

import { testChain, testWallet, type TestChain, type TxIn } from "../../wallet/testchain";

/**
 * What is typed on /raise when its account leaves (kept.ts): the form as the next person at this
 * browser finds it, and a raise that is under way meanwhile. The screen, the sending engine, the
 * device's store and the frame's word of who is in are the real ones, over a chain in memory
 * (wallet/testchain.ts); the wallet is played. Run by left.test.ts in a process of its own: the
 * played modules would stand for other files too.
 */

plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${readFileSync(join(import.meta.dir, "../../config/config.example.json"), "utf8")};`, loader: "js" }));
  },
});

const at = (tail: string): Address => getAddress(`0x${tail.padStart(40, "0")}`);
const RAISER = at("a1");
const OTHER = at("b2");
const { config } = await import("../../config");
const CORE = (config.cores.canonical as Address).toLowerCase();
const PATIENCE_MS = 20_000;
setDefaultTimeout(4 * PATIENCE_MS);

let chain: TestChain;
let wallet: ReturnType<typeof testWallet>;
/** What the wallet's window waits for before it sends. */
let window_: Promise<void> = Promise.resolve();
/** Who the way in lets in when it is pressed. */
let comes: Address = RAISER;

const hooks = await import("../../chain/hooks");
mock.module("../../chain/hooks", () => ({
  ...hooks,
  clientOf: () => chain.client,
  // One look, one block.
  watcherOf: () => ({ nextTip: () => Bun.sleep(3).then(() => chain.mine()), refresh: async () => undefined }),
  useChainStatus: () => ({ stale: false, offline: false }),
  useNow: () => ({ number: BigInt(chain.tip()), timestamp: 1_800_000_000, stale: false }),
}));
const { loggedOut, setWho, useWho, whoNow } = await import("../../wallet/who");
const signedIn = async () => (whoNow() ? wallet.wallet : undefined);
const state = await import("../../wallet/state");
mock.module("../../wallet/state", () => ({ ...state, connectedWallet: signedIn, connectedGasOwner: async () => undefined, connectedKeptByPrivy: async () => false }));
const layer = await import("../../wallet");
mock.module("../../wallet", () => ({
  ...layer,
  useWallet: () => {
    const address = useWho();
    return address ? { status: "connected", address, chainId: config.chain.id } : { status: "disconnected" };
  },
  connectedWallet: signedIn,
  ConnectSheet: ({ onConnected }: { onConnected: (address: Address) => void }) => <button type="button" data-testid="log-in" onClick={() => (setWho(comes), onConnected(comes))} />,
}));
const db = await import("../../store/db");
await import("./kept");

beforeAll(async () => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18303/raise" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { i18n } = await import("@lingui/core");
  const { compileCatalogue } = await import("../../i18n/catalogue");
  const [{ default: common }, { default: raise }] = await Promise.all([import("../../i18n/common/en"), import("./en")]);
  i18n.load("en", compileCatalogue({ ...common, ...raise }));
  i18n.activate("en");
});

let named = 0;
beforeEach(async () => {
  setWho(undefined);
  loggedOut(undefined);
  window_ = Promise.resolve();
  comes = RAISER;
  chain = testChain({ blockSeconds: 20, effect: raised });
  chain.eth.set(RAISER.toLowerCase(), 10n ** 18n);
  chain.onCall = ({ to, data }) => {
    if (to.toLowerCase() !== CORE) return numberToHex(data.startsWith("0x313ce567") ? 6 : 0, { size: 32 });
    const { functionName } = decodeFunctionData({ abi: CORE_ABI, data });
    if (functionName === "eip712Domain") return encodeFunctionResult({ abi: CORE_ABI, functionName, result: ["0x0f", "aHand", "3", 31337n, CORE as Address, zeroHash, []] });
    return numberToHex(31_536_000, { size: 32 });
  };
  wallet = testWallet(chain, RAISER);
  const { sendTransaction } = wallet.wallet;
  wallet.wallet.sendTransaction = (async (tx: never) => (await window_, sendTransaction(tx))) as never;
  db.configureDb({ name: `ahand-left-${process.pid}-${named++}` });
  // Accounts whose confirmations differ: nothing is asked for their keys.
  for (const [address, book] of [[RAISER, "0x0102030405060708"], [OTHER, "0x0102030405060709"]] as const) {
    const by = db.ownerKey(config.chain.id, CORE, address);
    db.setStoreKey(by, await db.deviceStoreKey(by));
    await db.put("books", { raiser: address.toLowerCase(), book, next: 0, repeats: false });
  }
});

/** What Core logs of a raise. */
function raised({ data }: TxIn) {
  const { functionName, args } = decodeFunctionData({ abi: CORE_ABI, data });
  if (functionName !== "raise") return {};
  const p = (Array.isArray(args) && typeof args[0] === "object" ? args[0] : undefined) as Record<string, never> | undefined;
  const [token, reward, expiry, rootKey, payoutGasK, minClaimBps, dataHash] = p ? [p.token, p.reward, p.expiry, p.rootKey, p.payoutGasK, p.minClaimBps, p.dataHash] : (args as never as [never, never, never, never, never, never, never]);
  const terms = [{ type: "uint256" }, { type: "uint64" }, { type: "address" }, { type: "uint16" }, { type: "uint16" }, { type: "bytes32" }] as const;
  return {
    logs: [{ address: CORE as Address, topics: encodeEventTopics({ abi: CORE_ABI, eventName: "Raised", args: { handId: 12n, raiser: RAISER, token } }) as Hex[], data: encodeAbiParameters(terms, [reward, BigInt(expiry), rootKey, payoutGasK, minClaimBps, dataHash]) }],
  };
}

const TITLE = "Someone to sit with my father";
const DETAILS = "He was let out of hospital on Monday.";

/** The screen, opened on its form. */
async function open() {
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { default: RaiseScreen } = await import("./index");
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  // The steps of a raise under way stand over the page, outside the screen's own box (ui/Busy.tsx).
  const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const wait = (ms: number) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
  const until = async (so: () => boolean) => {
    for (let looks = PATIENCE_MS / 10; looks > 0 && !so(); looks--) await wait(10);
    expect(so(), box.textContent ?? "").toBe(true);
  };
  const click = (element: HTMLElement) => act(async () => element.click());
  const change = (element: HTMLElement, value: string) =>
    act(async () => {
      const field = element as unknown as Record<string, { onChange: (event: unknown) => void }>;
      field[Object.keys(field).find((key) => key.startsWith("__reactProps$"))!]!.onChange({ target: { value }, currentTarget: { value } });
    });
  const chosen = (id: string) => box.querySelector<HTMLElement>(`[data-testid="${id}"][aria-checked="true"]`)?.dataset.value;
  const button = () => find("raise-swipe") as HTMLButtonElement | null;
  /** The days and the mode alone, with no words. */
  const choose = async () => {
    await click(box.querySelector<HTMLElement>('[data-testid="raise-expiry-chip"][data-value="90"]')!);
    await click(box.querySelector<HTMLElement>('[data-testid="raise-visibility"][data-value="hidden"] input')!);
  };
  await act(async () => root.render(<RaiseScreen />));
  await until(() => find("raise-what") !== null);
  await wait(50);
  return {
    find,
    until,
    wait,
    /** Every choice other than the one a new form starts with. */
    write: async (reward = "7") => {
      await change(find("raise-what")!, TITLE);
      await change(find("raise-details")!, DETAILS);
      await click(box.querySelector<HTMLElement>('[data-testid="raise-reward-chip"][data-value="custom"]')!);
      await change(find("raise-reward-custom")!.querySelector("input")!, reward);
      await choose();
    },
    choose,
    form: () => ({
      title: (find("raise-what") as HTMLTextAreaElement | null)?.value,
      details: (find("raise-details") as HTMLTextAreaElement | null)?.value,
      reward: chosen("raise-reward-chip"),
      days: chosen("raise-expiry-chip"),
      mode: box.querySelector<HTMLInputElement>('[data-testid="raise-visibility"] input:checked')?.value,
    }),
    who: (address: Address | undefined) => act(async () => setWho(address)),
    logOut: () => act(async () => (loggedOut(whoNow()), setWho(undefined))),
    logIn: () => click(find("log-in")!),
    /** Two presses with no hold confirm, as an assistive tool presses (ui/hold.ts). */
    raise: async () => {
      await until(() => button()?.disabled === false);
      await click(button()!);
      await click(button()!);
    },
    press: (id: string) => click(find(id)!),
    another: async () => {
      const own = () => [...box.querySelectorAll("button")].find((one) => one.textContent!.includes("Raise another hand"));
      await until(() => own()?.disabled === false);
      await click(own()!);
    },
    close: () => act(async () => (root.unmount(), box.remove())),
  };
}
type Page = Awaited<ReturnType<typeof open>>;

/** The form as a first visit finds it. */
let fresh: ReturnType<Page["form"]>;
const TYPED = { title: TITLE, details: DETAILS, reward: "custom", days: "90", mode: "hidden" };
const expectNew = (page: Page) => expect(page.form()).toEqual(fresh);

test("a new form, to compare with", async () => {
  const page = await open();
  fresh = page.form();
  expect(fresh).toMatchObject({ title: "", details: "", mode: "unlisted" });
  await page.write();
  expect(page.form()).toEqual(TYPED);
  await page.close();
});

test("typed with nobody in, the words stay as their person logs in, and go as they log out: the next account finds a new form", async () => {
  const page = await open();
  await page.write();
  await page.who(RAISER);
  expect(page.form()).toEqual(TYPED);
  await page.logOut();
  expectNew(page);
  await page.who(OTHER);
  expectNew(page);
  await page.close();
});

test("chosen with no words after somebody logged out, the days and the mode stay as the next person logs in", async () => {
  const page = await open();
  await page.who(RAISER);
  await page.logOut();
  await page.choose();
  await page.who(OTHER);
  expect(page.form()).toEqual({ ...fresh, days: "90", mode: "hidden" });
  await page.close();
});

test("another account in its place takes them too; one that fell away and is back finds them", async () => {
  const page = await open();
  await page.who(RAISER);
  await page.write();
  await page.who(undefined);
  expect(page.form()).toEqual(TYPED);
  await page.who(RAISER);
  expect(page.form()).toEqual(TYPED);
  await page.who(OTHER);
  expectNew(page);
  await page.close();
});

test("opened again with nobody in, the form is a new one until the account that typed it is in", async () => {
  const first = await open();
  await first.who(RAISER);
  await first.write();
  await first.close();
  setWho(undefined);
  const again = await open();
  expect(again.form()).toEqual(fresh);
  await again.who(RAISER);
  expect(again.form()).toEqual(TYPED);
  await again.logOut();
  expectNew(again);
  await again.close();
});

test("a press that lets another account in raises nothing of the words of the one before", async () => {
  comes = OTHER;
  chain.eth.set(OTHER.toLowerCase(), 10n ** 18n);
  wallet = testWallet(chain, OTHER);
  const page = await open();
  await page.who(RAISER);
  await page.write("0");
  await page.who(undefined);
  await page.raise();
  await page.until(() => page.find("log-in") !== null);
  await page.logIn();
  await page.wait(100);
  expectNew(page);
  expect(wallet.sends()).toBe(0);
  expect(await db.all("hands")).toEqual([]);
  await page.close();
});

test("a raise that fails after its account left leaves a new form", async () => {
  const page = await open();
  await page.who(RAISER);
  await page.write("0");
  let refuse = () => undefined as void;
  window_ = new Promise((_, no) => (refuse = () => no(Object.assign(new Error("User rejected the request."), { code: 4001 }))));
  await page.raise();
  await page.until(() => page.find("raise-steps")?.dataset.step === "raise");
  await page.logOut();
  // Under way, the form it came from stands under the steps.
  expect(page.form()).toEqual(TYPED);
  refuse();
  await page.until(() => page.find("raise-steps") === null);
  expect(page.find("raise-up")).toBeNull();
  expectNew(page);
  await page.close();
});

/** Last, for it leaves its Hand on the tab's history entry. */
test("a raise under way as its account logs out goes up with its own words, and the form after it is new", async () => {
  const page = await open();
  await page.who(RAISER);
  await page.write("0");
  let confirm = () => undefined as void;
  window_ = new Promise((yes) => (confirm = yes));
  await page.raise();
  await page.until(() => page.find("raise-steps")?.dataset.step === "raise");
  await page.logOut();
  confirm();
  await page.until(() => page.find("raise-up") !== null);
  expect(page.find("raise-up")!.dataset.handId).toBe("12");
  expect(wallet.sends()).toBe(1);
  expect((await db.all("hands")).map(({ status }) => status)).toEqual(["up"]);
  await page.press("raise-saved-tick");
  await page.another();
  await page.until(() => page.find("raise-what") !== null);
  expectNew(page);
  await page.close();
});
