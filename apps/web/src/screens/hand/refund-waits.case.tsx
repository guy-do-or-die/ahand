import "fake-indexeddb/auto";

import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { i18n } from "@lingui/core";
import { plugin } from "bun";
import { afterAll, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { zeroHash, type Address, type Hex } from "viem";

import type { ReactNode } from "react";

import type { Hand, HandLog } from "@ahand/sdk";

/**
 * What a Hand's own page, its raiser's page and its row in the lists say once its reward was sent
 * back: that it went back, or, where the token refused the raiser's address, that it is in Core
 * still and where to take it, and while that is not known only that the Hand closed. The screens
 * are the real ones; the network is played here. Run by refund-waits.test.ts in a process of its
 * own: the played modules would stand for other files too.
 */
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${readFileSync(join(import.meta.dir, "../../config/config.example.json"), "utf8")};`, loader: "js" }));
  },
});

/** `payout`: what the refund logged, or how the read of it ends. `held`: what Core holds for the raiser now, undefined while unread. `first`: with `held` undefined, how the read followed to its end ends; the one made with every block only goes on, as where each block takes the place of a read before it failed. `reads`: how often the closing events were asked for. `again`: of each draw that asked what Core holds, whether the next block asks it again. */
const net = { payout: "Paid" as "Paid" | "Pending" | "fails" | "silent", held: 0n as bigint | undefined, first: "fails" as "fails" | "silent" | bigint, reads: 0, again: [] as boolean[], now: 100 };
const RAISER: Address = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const CLOSED = 1_798_000_000;
const REWARD = 5_000_000n;
const TX = `0x${"ab".repeat(32)}` as Hex;

const sdk = { ...(await import("@ahand/sdk")) };
mock.module("@ahand/sdk", () => ({
  ...sdk,
  getHandFor: () => async () => hand,
  readPending: async () => {
    if (net.held !== undefined) return net.held;
    if (net.first === "fails") throw new Error("the node does not answer this");
    return net.first === "silent" ? new Promise(() => undefined) : net.first;
  },
  findLaterHands: () => new Promise(() => undefined),
  handLogsAt: async (): Promise<HandLog[]> => {
    net.reads++;
    if (net.payout === "fails") throw new Error("the node keeps no logs");
    if (net.payout === "silent") return new Promise(() => undefined);
    const log = (eventName: string, logIndex: number, args: object) => ({ eventName, args: { handId: 7n, token: hand.token, ...args }, address: CORE, blockNumber: 9n, logIndex, transactionHash: TX }) as unknown as HandLog;
    return [log("Refunded", 0, { reward: REWARD }), log(net.payout, 1, { payee: RAISER, amount: REWARD })];
  },
}));
const chain = { ...(await import("../../chain")) };
mock.module("../../chain", () => ({
  ...chain,
  // Whatever else a screen asks of the network stays unanswered.
  clientOf: () => new Proxy({}, { get: () => () => new Promise(() => undefined) }),
  useNow: () => ({ number: 9n, timestamp: CLOSED + net.now, stale: false }),
  useChainStatus: () => ({ tip: { number: 9n, timestamp: CLOSED + net.now }, stale: false, offline: false }),
  useHand: () => ({ loading: false, atBlock: 9n, data: { state: "refunded", hand, coreHand: { ...hand, closedAt: CLOSED, expiry: CLOSED - 100, openedAt: CLOSED - 900, reward: REWARD } } }),
  usePending: (core?: Address, token?: Address, payee?: Address, _chainId?: number, over?: (held: bigint, at: { timestamp: number }) => boolean) => {
    const asked = core !== undefined && token !== undefined && payee !== undefined;
    if (asked && net.held !== undefined) net.again.push(!over?.(net.held, { timestamp: CLOSED + net.now }));
    return asked && net.held !== undefined ? { loading: false, data: net.held } : { loading: asked };
  },
  useBlockRead: (key?: string) => ({ loading: key !== undefined }),
}));

const { config } = await import("../../config");
const CORE: Address = config.cores.canonical!;
const hand: Hand = { handId: 7n, raiser: RAISER, token: config.tokens[0]!.address, rootKey: "0x552DCDa754D7D75e01b9F101079Ec697570E849A", payoutGasK: 250, minClaimBps: 7_000, dataHash: zeroHash };

beforeAll(async () => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18303/7" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { compileCatalogue } = await import("../../i18n/catalogue");
  i18n.load("en", compileCatalogue({ ...(await import("../../i18n/common/en")).default, ...(await import("./en")).default, ...(await import("../my/en")).default, ...(await import("../give/en")).default }));
  i18n.activate("en");
});
afterAll(() => GlobalRegistrator.unregister());
beforeEach(() => void Object.assign(net, { payout: "Paid", held: 0n, first: "fails", reads: 0, again: [], now: 100 }));

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { Ambient } = await import("../../ui/ambient");

/** One screen drawn, once its reads have come: what it says, and where its way to the money leads. */
async function draw(screen: ReactNode) {
  const box = document.createElement("div");
  const root = createRoot(box);
  await act(async () => {
    root.render(
      <Ambient lang="en" lens={false}>
        {screen}
      </Ambient>,
    );
    await Bun.sleep(150);
  });
  await act(async () => Bun.sleep(50));
  // What is drawn: words that only keep a place are not.
  const seen = box.cloneNode(true) as HTMLElement;
  for (const hidden of seen.querySelectorAll(".invisible")) hidden.remove();
  const said = { text: seen.textContent ?? "", place: box.querySelector(".ah-hand__state")?.textContent ?? "", way: box.querySelector('a[href^="/waiting"]')?.getAttribute("href") ?? undefined, ending: box.querySelector(".ah-hand__state")?.getAttribute("aria-busy") === "true" ? "waits" : "said" };
  await act(async () => root.unmount());
  return said;
}

/** The Hand's own page and its raiser's page of it. */
async function drawn() {
  const { default: HandView } = await import("./index");
  const { default: HandPage } = await import("../my/HandPage");
  return [await draw(<HandView params={{ chain: String(config.chain.id), hand: "7" }} />), await draw(<HandPage chainId={config.chain.id} handId={7n} />)];
}

/** The Hand's row in the three lists: raised, passed on, answered. */
async function rows() {
  const { handKey, put } = await import("../../store/db");
  const { default: MyScreen } = await import("../my/index");
  const at = { chainId: config.chain.id, core: CORE, handId: "7" };
  const key = handKey(at.chainId, CORE, 7n);
  await put("hands", { intent: "up", raiser: RAISER.toLowerCase(), chainId: at.chainId, core: CORE, book: "0x0102030405060708", n: 0, mode: "unlisted", title: "asked", hand: key, handId: "7", status: "up" } as never);
  await put("shaken", { id: "passed", hand: key, ...at, position: 0 } as never);
  await put("given", { id: "given", hand: at, giveLink: "https://ahand.in/h#g", words: "I can", answerSalt: `0x${"11".repeat(32)}`, at: 1 } as never);
  const said: string[] = [];
  for (const list of ["raised", "shaken", "given"]) said.push((await draw(<MyScreen params={{ list }} />)).text);
  return said;
}

const BACK = "The reward went back on";
const CLOSED_ON = "This hand closed on";
const WAITS = "so the reward waits in the contract for them.";

test("the token refused the raiser: neither page says the reward went back, and both lead to where it waits", async () => {
  Object.assign(net, { payout: "Pending", held: REWARD });
  for (const page of await drawn()) {
    expect(page.text).not.toContain(BACK);
    expect(page.text).toContain(CLOSED_ON);
    expect(page.text).toContain(WAITS);
    expect(page.way).toBe(`/waiting?for=${RAISER}`);
  }
  // Each page read the closing events once, the Hand's own for its receipt too.
  expect(net.reads).toBe(2);
});

test("Core holds money for the raiser and the closing events cannot be read, or are not yet: the pages say only that the Hand closed", async () => {
  for (const payout of ["fails", "silent"]) {
    Object.assign(net, { payout, held: REWARD });
    for (const page of await drawn()) {
      expect(page.text).toContain(CLOSED_ON);
      expect(page.text).not.toContain(BACK);
      expect(page.text).not.toContain(WAITS);
    }
  }
});

test("what Core holds is being read: neither page says how the Hand ended, and the sentence's place waits", async () => {
  Object.assign(net, { held: undefined, first: "silent" });
  for (const page of await drawn()) {
    expect(page.text).not.toContain(BACK);
    expect(page.text).not.toContain(CLOSED_ON);
    expect(page.ending).toBe("waits");
    // As tall as the sentence that comes there, on however many lines it stands.
    expect(page.place).toContain(BACK);
  }
});

test("the first read of what Core holds came and the one made with every block has not: the pages say it went back", async () => {
  Object.assign(net, { held: undefined, first: 0n });
  for (const page of await drawn()) expect(page.text).toContain(BACK);
});

test("what Core holds cannot be read, and with every block it is asked again: the pages and the rows say only that the Hand closed", async () => {
  net.held = undefined;
  for (const text of [...(await drawn()).map((page) => page.text), ...(await rows())]) {
    expect(text).toMatch(/This hand (closed on|is closed)/);
    expect(text).not.toContain(BACK);
  }
});

test("taken out since: it went back, and nothing leads to money that is no longer there", async () => {
  net.payout = "Pending";
  for (const page of await drawn()) {
    expect(page.text).toContain(BACK);
    expect(page.text).not.toContain(WAITS);
    expect(page.way).toBeUndefined();
  }
});

test("a reward that went back is said so, also while other money waits for the same raiser", async () => {
  net.held = 3_000_000n;
  for (const page of await drawn()) {
    expect(page.text).toContain(BACK);
    expect(page.text).not.toContain(WAITS);
  }
});

test("the rows of the three lists say it went back only where Core holds nothing for the raiser", async () => {
  for (const text of await rows()) expect(text).toContain(BACK);
  net.held = REWARD;
  for (const text of await rows()) {
    expect(text).toContain("This hand is closed.");
    expect(text).not.toContain(BACK);
  }
});

test("with nothing held for the raiser, the raiser's page reads no closing events, and what Core holds is not asked again a minute after the closing", async () => {
  await drawn();
  // The Hand's own page reads them for its receipt, once.
  expect(net.reads).toBe(1);
  expect(new Set(net.again)).toEqual(new Set([false]));
  // A node may be behind another for a moment: a closing just made is asked about on every block.
  Object.assign(net, { again: [], now: 5 });
  await drawn();
  expect(new Set(net.again)).toEqual(new Set([true]));
});
