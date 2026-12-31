import "fake-indexeddb/auto";

import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { costOf, TIP_ABI } from "@ahand/sdk";
import { plugin } from "bun";
import { beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, getAddress, type Address, type Hex } from "viem";

import { testChain, testWallet, type TestChain } from "../../wallet/testchain";
import type { Checked } from "./check";

/**
 * /tip closed or reloaded while the tip is on its way. Nothing on the chain refuses a second tip,
 * so the page itself must know the first. The screen, the sending engine and the device's store
 * are the real ones, over a chain in memory (wallet/testchain.ts); what the screen reads of the
 * Hand and which wallet is in are played here. Run by tip-kept.test.ts in a process of its own:
 * the played modules would stand for other files too.
 */

const TIP = getAddress("0x00000000000000000000000000000000000000e1");
plugin({
  name: "ahand-config",
  setup(build) {
    const example = JSON.parse(readFileSync(join(import.meta.dir, "../../config/config.example.json"), "utf8"));
    build.module("virtual:ahand-config", () => ({ contents: `export default ${JSON.stringify({ ...example, tip: TIP })};`, loader: "js" }));
  },
});

const at = (tail: string): Address => getAddress(`0x${tail.padStart(40, "0")}`);
const ME = at("c1");
const { config } = await import("../../config");
const CORE = config.cores.canonical as Address;
const zero = `0x${"0".repeat(64)}` as Hex;
const ROUTE = `0x${"1".repeat(64)}` as Hex;
const GIVE = `0x${"2".repeat(64)}` as Hex;
const token = config.tokens[0]!.address;
const coreHand = { raiser: at("a1"), token, reward: 5_000_000n, openedAt: 1, closedAt: 0, expiry: 2_000_000_000, minClaimBps: 7000, payoutGasK: 250, rootKey: at("b1"), dataHash: zero };
const give = { handHash: zero, routeHash: ROUTE, claimBps: 10_000, signer: at("d1"), payee: at("d2"), dataHash: zero };

let chain: TestChain;
let wallet: ReturnType<typeof testWallet>;
/** Whether blocks come. */
let blocks = true;
/** The Give that Tip names for the next tip. */
let named = GIVE;
/** Whether the wallet's window stays open for good: nothing leaves, and the page never hears. */
let asking = false;

const cost = { status: "ok", gas: 60_000n, cost: costOf(60_000n, config.prices) };
const hooks = await import("../../chain/hooks");
mock.module("../../chain/hooks", () => ({
  ...hooks,
  clientOf: () => chain.client,
  // One look, one block when they come, a moment apart.
  watcherOf: () => ({ nextTip: () => Bun.sleep(3).then(() => (blocks ? chain.mine() : undefined)), refresh: async () => undefined }),
  useHand: () => ({ data: { coreHand, hand: {}, state: "open" }, loading: false }),
  useNow: () => ({ number: 10n, timestamp: 100, stale: false }),
  useChainStatus: () => ({ stale: false, offline: false }),
  useBlockRead: () => ({ data: { allowance: 10n ** 18n, balance: 50_000_000n }, loading: false }),
  useCost: (calls?: unknown[]) => (calls ? cost : { status: "idle" }),
}));
const state = await import("../../wallet/state");
mock.module("../../wallet/state", () => ({
  ...state,
  useWallet: () => ({ status: "connected", address: ME, onChain: true, canSend: true }),
  connectedWallet: async () => wallet.wallet,
  connectedGasOwner: async () => undefined,
  connectedKeptByPrivy: async () => false,
}));

beforeAll(async () => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18303/tip" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { i18n } = await import("@lingui/core");
  const { compileCatalogue } = await import("../../i18n/catalogue");
  const [{ default: common }, { default: thank }] = await Promise.all([import("../../i18n/common/en"), import("./en")]);
  i18n.load("en", compileCatalogue({ ...common, ...thank }));
  i18n.activate("en");
});
// The window stays until this process ends: a screen that was closed still hears the end of its last look.

const db = await import("../../store/db");
let opened = 0;
/** Presses that reached the wallet's window and stayed there. */
let windows = 0;
beforeEach(() => {
  db.configureDb({ name: `ahand-tip-kept-${process.pid}-${opened++}` });
  blocks = true;
  named = GIVE;
  asking = false;
  windows = 0;
  begin();
});

/** A chain with that many blocks behind it, and the wallet on it. */
function begin(startBlock?: number) {
  chain = testChain({
    automine: false,
    ...(startBlock === undefined ? {} : { startBlock }),
    // The fair wait for a send nobody has seen (chain/finality.ts) is over after ten blocks.
    blockSeconds: 20,
    // What AHandTip logs for a tip to the giver alone.
    effect: (tx) => {
      const { args } = decodeFunctionData({ abi: TIP_ABI, data: tx.data });
      const amount = (args as unknown as [bigint, unknown, unknown, bigint])[3];
      return {
        logs: [
          { address: TIP, topics: encodeEventTopics({ abi: TIP_ABI, eventName: "Tipped", args: { handId: 7n, tipper: ME, token } }) as Hex[], data: encodeAbiParameters([{ type: "uint256" }, { type: "bytes32" }], [amount, ROUTE]) },
          {
            address: TIP,
            topics: encodeEventTopics({ abi: TIP_ABI, eventName: "GiverTipped", args: { handId: 7n, signer: give.signer, tipper: ME } }) as Hex[],
            data: encodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "bytes32" }], [give.payee, amount, named]),
          },
        ],
      };
    },
  });
  wallet = testWallet(chain, ME);
  const { sendTransaction } = wallet.wallet;
  wallet.wallet.sendTransaction = ((args) => (asking ? (windows++, (confirm = () => sendTransaction(args)), new Promise((_, no) => (refuse = () => no(Object.assign(new Error("User rejected the request."), { code: 4001 }))))) : sendTransaction(args))) as typeof sendTransaction;
}

/** What the open window sends once the person confirms in it. */
let confirm: () => Promise<unknown> = async () => undefined;
/** The person closes the open window without confirming. */
let refuse: () => void = () => undefined;

/** /tip with the same answer opened. */
async function screen(giveHash = GIVE) {
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { TipFlow } = await import("./TipFlow");
  const sig = `0x${"1b".padStart(130, "1")}`;
  const checked = {
    address: "x",
    opened: { head: { chainId: config.chain.id, core: CORE, handId: 7n }, hand: { dataHash: zero } },
    hand: { handId: 7n },
    signedShakes: [],
    signedGive: { give, keySig: sig, giverSig: sig },
    giveHash,
    gas: { fits: true, gasLimit: 1n, calldataBytes: 1 },
    record: { id: "r" },
  } as unknown as Checked;
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  const wait = (ms: number) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
  const props = (selector: string) => {
    const element = document.querySelector(selector) as unknown as Record<string, Record<string, (event: unknown) => void>>;
    return element[Object.keys(element).find((key) => key.startsWith("__reactProps$"))!]!;
  };
  await act(async () => root.render(<TipFlow checked={checked} onAnother={() => undefined} />));
  const text = () => box.textContent ?? "";
  /** Until it is so, five seconds at the most: a busy machine is slower than any fixed wait. */
  const until = async (so: () => boolean | Promise<boolean>) => {
    for (let n = 0; n < 500 && !(await so()); n++) await wait(10);
  };
  const button = () => box.querySelector('[data-testid="thank-tip-swipe"]') as HTMLButtonElement | null;
  /** The device's record is read, and what the page says of it stands. */
  const says = () => /Already sent from this device|It isn't known yet|Tip sent|nothing left your account/i.test(text());
  await wait(50);
  return {
    wait,
    until,
    text,
    type: (value: string) => act(async () => props('[data-testid="thank-tip-amount"] input').onChange!({ target: { value } })),
    /** Types 5 and presses twice, as an assistive tool confirms (ui/hold.ts); a held button takes no press. */
    tip: async () => {
      if (!document.querySelector('[data-testid="thank-tip-amount"] input')) return;
      await act(async () => props('[data-testid="thank-tip-amount"] input').onChange!({ target: { value: "5" } }));
      await wait(10);
      await until(() => says() || button()?.disabled === false);
      const before = windows;
      const pressed = button()?.disabled === false;
      for (let n = 0; n < 2 && button() && !button()!.disabled; n++) await act(async () => props('[data-testid="thank-tip-swipe"]').onClick!({ preventDefault() {} }));
      // The wallet's answer is on the device, its window stands open, or the tip is in a block.
      if (pressed) await until(async () => text().includes("Tip sent") || windows > before || (await db.all("sends")).some(({ intent }) => intent.hash));
      await wait(20);
    },
    stopWaiting: () => act(async () => props('[data-testid="kit-stop-waiting"]').onClick!({})),
    close: () =>
      act(async () => {
        root.unmount();
        box.remove();
      }),
  };
}

test("reloaded before the tip is in a block, it is said to be on its way, and a second is not sent", async () => {
  blocks = false;
  const first = await screen();
  await first.tip();
  expect(wallet.sends()).toBe(1);
  await first.close();

  const again = await screen();
  await again.tip();
  expect(wallet.sends()).toBe(1);
  expect(again.text()).toContain("Already sent from this device and on its way.");
  // It lands while the page looks on.
  blocks = true;
  await again.until(() => again.text().includes("Tip sent"));
  expect(again.text()).toContain("Tip sent: $5.");
  await again.close();
});

test("landed while the page was away: the same answer opened again says how much was sent", async () => {
  blocks = false;
  const first = await screen();
  await first.tip();
  await first.close();
  chain.mine();

  blocks = true;
  const again = await screen();
  await again.until(() => again.text().includes("Tip sent"));
  expect(again.text()).toContain("Tip sent: $5.");
  await again.tip();
  expect(wallet.sends()).toBe(1);
  await again.close();

  // Said once: the next visit is a new tip's.
  const later = await screen();
  await later.tip();
  expect(wallet.sends()).toBe(2);
  await later.close();
});

test("reloaded in the wallet's window: whether it went out is said in one line, and once it can be let go of a new tip goes", async () => {
  asking = true;
  blocks = false;
  const first = await screen();
  await first.tip();
  await first.close();

  asking = false;
  const again = await screen();
  await again.until(() => again.text().includes("It isn't known yet"));
  expect(again.text()).toContain("It isn't known yet whether this went out.");
  expect(again.text()).not.toContain("Sending…");
  blocks = true;
  await again.until(() => again.text().includes("look at your balance"));
  expect(again.text()).toContain("look at your balance before you press again");
  await again.stopWaiting();
  await again.until(() => !again.text().includes("It isn't known yet"));
  await again.tip();
  expect(wallet.sends()).toBe(1);
  await again.close();
});

test("confirmed in the wallet after the page was gone, and opened again hours later: nothing is let go of while the days between are read, and the tip is told as sent", async () => {
  begin(20_000);
  asking = true;
  const first = await screen();
  await first.tip();
  await first.close();
  await confirm();
  chain.mine();
  const [record] = await db.all("sends");
  expect(record!.intent.hash).toBeUndefined();
  await db.put("sends", { ...record!, intent: { ...record!.intent, fromBlock: 0 } });
  // A read of the logs takes its time, as over a network.
  const { getLogs } = chain.client;
  let read = 0;
  chain.client.getLogs = (async (args: never) => (read++, await Bun.sleep(10), getLogs(args))) as unknown as typeof getLogs;

  asking = false;
  const again = await screen();
  let offered = false;
  await again.until(() => ((offered ||= document.querySelector('[data-testid="kit-stop-waiting"]') !== null), again.text().includes("Tip sent")));
  expect(read).toBeGreaterThan(5);
  expect(offered).toBe(false);
  expect(again.text()).toContain("Tip sent: $5.");
  expect(await db.all("sends")).toEqual([]);
  expect(wallet.sends()).toBe(1);
  await again.close();
});

test("a tip that never left is not taken for a later one to another answer that came by the same route", async () => {
  asking = true;
  const first = await screen();
  await first.tip();
  await first.close();

  asking = false;
  const other = `0x${"3".repeat(64)}` as Hex;
  named = other;
  const second = await screen(other);
  await second.tip();
  await second.until(() => second.text().includes("Tip sent"));
  expect(second.text()).toContain("Tip sent: $5.");
  await second.close();

  const again = await screen();
  await again.until(() => /Tip sent|nothing left your account/.test(again.text()));
  expect(again.text()).not.toContain("Tip sent");
  expect(again.text()).toContain("nothing left your account");
  await again.close();
});

test("a tip the wallet sent and the network never saw: before a new press the person is sent to their balance", async () => {
  blocks = false;
  const first = await screen();
  await first.tip();
  await first.close();
  const [record] = await db.all("sends");
  chain.drop(record!.intent.hash!);

  blocks = true;
  const again = await screen();
  await again.until(() => again.text().includes("look at your balance"));
  expect(again.text()).toContain("Already sent from this device and on its way.");
  expect(again.text()).toContain("look at your balance before you press again");
  await again.close();
});

test("a sum typed and not sent goes as its person logs out or another account comes in, not with one that fell away and is back; one being sent stands till its end", async () => {
  const { loggedOut, setWho } = await import("../../wallet/who");
  const { act } = await import("react");
  const field = () => document.querySelector<HTMLInputElement>('[data-testid="thank-tip-amount"] input')?.value;
  const logOut = () => act(async () => (loggedOut(ME), setWho(undefined)));
  const OTHER = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
  setWho(ME);
  const page = await screen();
  await page.type("7");
  await act(async () => setWho(undefined));
  await act(async () => setWho(ME));
  expect(field()).toBe("7");
  await act(async () => setWho(OTHER));
  expect(field()).toBe("");
  await act(async () => setWho(ME));
  await page.type("7");
  await logOut();
  expect(field()).toBe("");

  await act(async () => setWho(ME));
  asking = true;
  await page.tip();
  expect(windows).toBe(1);
  await logOut();
  expect(field()).toBe("5");
  await act(async () => refuse());
  await page.until(() => field() === "");
  expect(field()).toBe("");
  await page.close();
});
