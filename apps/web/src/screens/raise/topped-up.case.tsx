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
 * /raise inside a Farcaster phone app, a Hand with no reward: aHand puts the ether on the address and the
 * client's own wallet sends (wallet/topup.ts). What becomes of it when the ether came and the send was
 * lost, or the page was closed between the two; and what the screen says of a Hand that went up when
 * its link could not be written. The screen, the sending engine and the device's store
 * are the real ones, over a chain in memory (wallet/testchain.ts); the client, its account and the
 * sponsor server are played. Run by topped-up.test.ts in a process of its own: the played modules
 * would stand for other files too.
 */

plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${readFileSync(join(import.meta.dir, "../../config/config.example.json"), "utf8")};`, loader: "js" }));
  },
});

const RAISER = getAddress(`0x${"a1".padStart(40, "0")}`);
const NEED = 10n ** 15n;
const TITLE = "a spare bicycle pump";
const settings = await import("../../config");
// The chain in memory is a local one, for which a configuration names no sponsor.
const config = { ...settings.config, sponsor: true };
mock.module("../../config", () => ({ ...settings, config }));
const CORE = (config.cores.canonical as Address).toLowerCase();
const PATIENCE_MS = 20_000;
setDefaultTimeout(4 * PATIENCE_MS);

let chain: TestChain;
let wallet: ReturnType<typeof testWallet>;
/** Whether the client's wallet answers with an error and sends nothing. */
let loses = false;

/** Whether no link opens here, as if the writing of one were broken. */
let noLinks = false;
const sdk = { ...(await import("@ahand/sdk")) };
mock.module("@ahand/sdk", () => ({
  ...sdk,
  openAddress: (...args: Parameters<typeof sdk.openAddress>) => (noLinks ? Promise.reject(new Error("no link opens here")) : sdk.openAddress(...args)),
}));
const hooks = await import("../../chain/hooks");
mock.module("../../chain/hooks", () => ({
  ...hooks,
  clientOf: () => chain.client,
  // One look, one block.
  watcherOf: () => ({ nextTip: () => Bun.sleep(3).then(() => chain.mine()), refresh: async () => undefined }),
  useChainStatus: () => ({ stale: false, offline: false }),
  useNow: () => ({ number: BigInt(chain.tip()), timestamp: 1_800_000_000, stale: false }),
}));
const miniapp = await import("../../miniapp");
mock.module("../../miniapp", () => ({ ...miniapp, inMiniApp: () => true, inWebClient: () => false, miniApp: async () => ({ quickAuth: { getToken: async () => ({ token: "qa.token.sig" }) } }) }));
const state = await import("../../wallet/state");
mock.module("../../wallet/state", () => ({ ...state, connectedWallet: async () => wallet.wallet, connectedGasOwner: async () => undefined, connectedKeptByPrivy: async () => false }));
const walletLayer = await import("../../wallet");
mock.module("../../wallet", () => ({ ...walletLayer, useWallet: () => ({ status: "connected", address: RAISER, chainId: config.chain.id }), connectedWallet: async () => wallet.wallet }));
const { setByClient, setWho } = await import("../../wallet/who");
const { forgetFree } = await import("../../wallet/free");
const db = await import("../../store/db");

/** What the sponsor server was asked for, and whether its answer reaches the page: it sends once a day. */
let asked: unknown[] = [];
let answers = true;

beforeAll(async () => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18303/raise" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    if (init?.method !== "POST") return Response.json({ raise: true, thank: true });
    asked.push((JSON.parse(String(init.body)) as { params: unknown }).params);
    if (asked.length > 1) return Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32505, message: "this person's day is full" } });
    chain.eth.set(RAISER.toLowerCase(), NEED);
    return answers ? Response.json({ jsonrpc: "2.0", id: 1, result: { value: numberToHex(NEED), atLeast: numberToHex(NEED) } }) : new Promise(() => undefined);
  }) as unknown as typeof fetch;
  const { i18n } = await import("@lingui/core");
  const { compileCatalogue } = await import("../../i18n/catalogue");
  const [{ default: common }, { default: raise }] = await Promise.all([import("../../i18n/common/en"), import("./en")]);
  i18n.load("en", compileCatalogue({ ...common, ...raise }));
  i18n.activate("en");
});

let named = 0;
beforeEach(async () => {
  asked = [];
  answers = true;
  loses = false;
  noLinks = false;
  forgetFree();
  setByClient(true);
  setWho(RAISER);
  chain = testChain({ blockSeconds: 20, effect: raised });
  chain.eth.set(RAISER.toLowerCase(), 0n);
  chain.onCall = ({ to, data }) => {
    if (to.toLowerCase() !== CORE) return numberToHex(data.startsWith("0x313ce567") ? 6 : 0, { size: 32 });
    const { functionName } = decodeFunctionData({ abi: CORE_ABI, data });
    if (functionName === "eip712Domain") return encodeFunctionResult({ abi: CORE_ABI, functionName, result: ["0x0f", "aHand", "3", 31337n, CORE as Address, zeroHash, []] });
    return numberToHex(31_536_000, { size: 32 });
  };
  wallet = testWallet(chain, RAISER, {
    before: () => {
      if (loses) throw Object.assign(new Error("Internal JSON-RPC error."), { code: -32603 });
    },
  });
  db.configureDb({ name: `ahand-topped-up-${process.pid}-${named++}` });
  // An account whose confirmations differ: nothing is asked for its keys.
  const by = db.ownerKey(config.chain.id, CORE, RAISER);
  db.setStoreKey(by, await db.deviceStoreKey(by));
  await db.put("books", { raiser: RAISER.toLowerCase(), book: "0x0102030405060708", next: 0, repeats: false });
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

/** The screen, opened, with the words written and no reward. */
async function open() {
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { default: RaiseScreen } = await import("./index");
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  const find = (id: string) => box.querySelector<HTMLElement>(`[data-testid="${id}"]`);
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
  const button = () => find("raise-swipe") as HTMLButtonElement | null;
  await act(async () => root.render(<RaiseScreen />));
  return {
    find,
    until,
    write: async () => {
      await until(() => find("raise-what") !== null);
      await change(find("raise-what")!, TITLE);
      await click(box.querySelector<HTMLElement>('[data-testid="raise-reward-chip"][data-value="custom"]')!);
      await change(find("raise-reward-custom")!.querySelector("input")!, "0");
    },
    /** Two presses with no hold confirm, as an assistive tool presses (ui/hold.ts). */
    raise: async () => {
      await until(() => button()?.disabled === false);
      await click(button()!);
      await click(button()!);
    },
    stopWaiting: async () => {
      await until(() => find("raise-stop-waiting") !== null);
      await click(find("raise-stop-waiting")!);
    },
    showLink: () => click(find("raise-copy-show")!),
    close: () => act(async () => (root.unmount(), box.remove())),
  };
}
const hands = async () => (await db.all("hands")).map(({ status, nonce }) => [status, nonce]);
/** Long enough for a send nobody saw to be let go of. */
const later = () => {
  for (let n = 0; n < 12; n++) chain.mine();
};

test("the ether came and the send was lost: let go of and pressed again, it is asked for once more at the same nonce, with no second top-up", async () => {
  loses = true;
  const page = await open();
  await page.write();
  await page.raise();
  await page.stopWaiting();
  expect(asked).toEqual([[RAISER, "raise"]]);
  expect(wallet.sends()).toBe(1);
  later();
  loses = false;
  await page.raise();
  await page.until(() => page.find("raise-up") !== null);
  expect(wallet.sends()).toBe(2);
  expect(asked).toHaveLength(1);
  expect(await hands()).toEqual(expect.arrayContaining([["asked", 0], ["up", 0]]));
  await page.close();
});

test("the ether came and the send, thought lost, landed meanwhile: the next press shows its Hand, and neither the wallet nor the server is asked again", async () => {
  loses = true;
  const page = await open();
  await page.write();
  const { sendTransaction } = wallet.wallet;
  let call: TxIn | undefined;
  wallet.wallet.sendTransaction = (async (tx: { to: Address; data: Hex }) => ((call = { from: RAISER, to: tx.to, data: tx.data }), sendTransaction(tx as never))) as never;
  await page.raise();
  await page.stopWaiting();
  later();
  chain.broadcast(call!);
  await page.raise();
  await page.until(() => page.find("raise-up") !== null);
  expect(wallet.sends()).toBe(1);
  expect(asked).toHaveLength(1);
  expect(await hands()).toEqual([["up", 0]]);
  await page.close();
});

test("the page closed after the ether was sent and before the wallet was asked: the next visit is told it is not free, sends nothing by that press, and by the one after it sends once with that ether", async () => {
  answers = false;
  const first = await open();
  await first.write();
  await first.raise();
  await first.until(() => asked.length === 1);
  await first.close();
  expect(wallet.sends()).toBe(0);

  forgetFree(); // the page loaded anew
  const again = await open();
  await again.write();
  await again.raise();
  await again.until(() => again.find("raise-error") !== null);
  expect(again.find("raise-error")!.dataset.value).toBe("common.error.notFree");
  expect(wallet.sends()).toBe(0);
  await again.raise();
  await again.until(() => again.find("raise-up") !== null);
  expect(wallet.sends()).toBe(1);
  expect(asked).toHaveLength(2);
  await again.close();
});

/** Last, for it leaves its Hand on the tab's history entry. */
test("the Hand is up and its link can't be written: the screen says it is up and offers the link, says so when it fails again, and shows it once it can. Nothing is sent twice", async () => {
  noLinks = true;
  const page = await open();
  await page.write();
  await page.raise();
  await page.until(() => page.find("raise-up") !== null);
  expect(page.find("raise-up")!.dataset.handId).toBe("12");
  expect(page.find("raise-steps")).toBeNull();
  expect(page.find("raise-copy")).toBeNull();
  // Nothing to save yet, so nothing holds the person here.
  expect((page.find("raise-own") as HTMLButtonElement).disabled).toBe(false);

  await page.showLink();
  await page.until(() => page.find("raise-error") !== null);
  expect(page.find("raise-error")!.dataset.value).toBe("my.other.failed");
  expect((page.find("raise-copy-show") as HTMLButtonElement).disabled).toBe(false);

  noLinks = false;
  await page.showLink();
  await page.until(() => page.find("raise-copy") !== null);
  expect(page.find("raise-error")).toBeNull();
  expect(page.find("raise-saved-tick")).not.toBeNull();
  expect((page.find("raise-own") as HTMLButtonElement).disabled).toBe(true);
  expect(wallet.sends()).toBe(1);
  expect(await hands()).toEqual([["up", 0]]);
  await page.close();
});
