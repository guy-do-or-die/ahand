import "fake-indexeddb/auto";

import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { describeHand, packAttachments, toText, type Hand } from "@ahand/sdk";
import { i18n } from "@lingui/core";
import { plugin } from "bun";
import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { compileCatalogue } from "../i18n/catalogue";
import common from "../i18n/common/en";
import words from "../screens/hand/en";

/**
 * A page opened at a number alone, on a site that stood on another network until it had 53 Hands:
 * over the screen it says where the Hand of that number is now. Run by old-number.test.ts in a
 * process of its own: the router takes the address the page was opened at when it loads.
 */

const example = JSON.stringify({ ...JSON.parse(readFileSync(join(import.meta.dir, "../config/config.example.json"), "utf8")), elsewhere: { chainId: 84532, site: "https://play.example", oldHands: 53 } });
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

const AT = "/12?d=AgFPaBc";

beforeAll(() => {
  GlobalRegistrator.register({ url: `http://127.0.0.1:18303${AT}` });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  i18n.load("en", compileCatalogue({ ...common, ...words }));
  i18n.activate("en");
});
afterAll(() => GlobalRegistrator.unregister());

async function line(): Promise<HTMLAnchorElement | null> {
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { OldNumber } = await import("./OldNumber");
  const { arrivedAt } = await import("../router");
  const { resolve } = await import("../routes");
  const box = document.createElement("div");
  const root = createRoot(box);
  const place = arrivedAt();
  await act(async () => root.render(<OldNumber place={place} params={resolve(place).params} />));
  await act(async () => new Promise((done) => setTimeout(done, 50)));
  return box.querySelector("a");
}

test("the line leads to the same address at the other site, and gives way to a link or to a Hand this device keeps", async () => {
  const { config } = await import("../config");
  const { configureDb, handKey, put, remove } = await import("../store/db");
  const { forget, remember } = await import("../store/memory");
  configureDb({ name: `ahand-old-number-${process.pid}` });

  const shown = await line();
  expect(shown?.textContent).toBe("Hand 12 from the test network is on play.example now");
  expect(shown?.getAttribute("href")).toBe(`https://play.example${AT}`);

  // The link this page was opened with names its Hand's network itself.
  remember({ before: `http://127.0.0.1:18303${AT}`, fragment: "AQ", via: "address" });
  expect(await line()).toBeNull();
  forget();
  expect(await line()).not.toBeNull();

  const core = config.cores.canonical!;
  await put("hands", { intent: "mine", raiser: core, chainId: config.chain.id, core, book: "0x0102030405060708", n: 0, mode: "unlisted", title: "mine", hand: handKey(config.chain.id, core, 12n), handId: "12", status: "up" } as never);
  expect(await line()).toBeNull();
  await remove("hands", "mine");
});

test("over a Hand the line waits for the network, and never stands where the address carries that Hand's own words", async () => {
  const mine = describeHand({ mode: "public", title: "Who can lend me a tent?" });
  const other = describeHand({ mode: "public", title: "Who can fix a bike?" });
  const core = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251" as const;
  const held = { ...(await import("../screens/hand/useHeld")) };
  let answer: () => Promise<Hand>;
  mock.module("../screens/hand/useHeld", () => ({ ...held, getHand: () => answer() }));
  const hand: Hand = { handId: 12n, raiser: core, token: core, rootKey: core, payoutGasK: 250, minClaimBps: 7_000, dataHash: mine.dataHash };
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { navigate } = await import("../router");
  await import("../screens/hand/index");
  const { App } = await import("../app");

  /** Whether the line stands over Hand 12 opened at `search`: before the network answered, and after. */
  const over = async (search: string, from: () => Promise<Hand>): Promise<boolean[]> => {
    let go = () => {};
    const asked = new Promise<void>((done) => (go = done));
    answer = () => asked.then(from);
    navigate(`/12${search}`, { replace: true });
    const box = document.createElement("div");
    const root = createRoot(box);
    /** Looked for over and over for a while, so that its absence is not only that it is late. */
    const stands = async () => {
      for (let tries = 0; tries < 12; tries++) {
        await act(async () => new Promise((done) => setTimeout(done, 25)));
        if (box.querySelector('[data-testid="shell-old-number"]')) return true;
      }
      return false;
    };
    await act(async () => root.render(<App />));
    const before = await stands();
    go();
    const after = await stands();
    await act(async () => root.unmount());
    return [before, after];
  };
  const d = (made: typeof mine) => `?d=${toText(packAttachments(made.publicPart!))}`;
  const { HttpRequestError } = await import("viem");

  expect(await over(d(mine), async () => hand)).toEqual([false, false]);
  expect(await over(d(other), async () => hand)).toEqual([false, true]);
  expect(await over("", async () => hand)).toEqual([false, true]);
  // The network did not answer: whose the address is stays unknown.
  expect(await over(d(other), () => Promise.reject(new HttpRequestError({ url: "http://127.0.0.1:1" })))).toEqual([false, false]);
});
