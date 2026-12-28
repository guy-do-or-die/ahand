import "fake-indexeddb/auto";

import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { i18n } from "@lingui/core";
import { plugin } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { compileCatalogue } from "../../i18n/catalogue";
import common from "../../i18n/common/en";
import my from "./en";

/**
 * A device keeps what it raised, passed on and answered on every network the site has ever run on.
 * Once the site moves to another one, a kept record of the old network must not stop a screen: the
 * lists name only this site's own, the record stays in the store under the other site's name, and
 * an old address says why it does not open and leads there. Run by other-network.test.ts in a process of its own: the lists open the tab's
 * outbox, which a process opens once, and other files' tests need theirs over a relay.
 */

const THERE = "https://play.example";
/** The stand's configuration, on a site that names the one its old Hands are on now. */
const example = JSON.stringify({ ...JSON.parse(readFileSync(join(import.meta.dir, "../../config/config.example.json"), "utf8")), elsewhere: { chainId: 84532, site: THERE } });
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

const HERE = 31337;
const ELSEWHERE = 84532;
const RAISER = "0x14dc79964da2c08b23698b3d3cc7ca32193d9955";
const GIVE_LINK = "https://ahand.in/h#g";

beforeAll(() => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18303/my/raised" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  i18n.load("en", compileCatalogue({ ...common, ...my }));
  i18n.activate("en");
});
afterAll(() => GlobalRegistrator.unregister());

async function seed(): Promise<string> {
  const { config } = await import("../../config");
  const { configureDb, handKey, outboxStore, put } = await import("../../store/db");
  configureDb({ name: `ahand-my-elsewhere-${process.pid}` });
  expect(config.chain.id).toBe(HERE);
  const core = config.cores.trusted[0]!.core;
  for (const chainId of [HERE, ELSEWHERE]) {
    const hand = { chainId, core, handId: "16" };
    const key = handKey(chainId, core, 16n);
    await put("hands", { intent: `up-${chainId}`, raiser: RAISER, chainId, core, book: "0x0102030405060708", n: 0, mode: "unlisted", title: `raised on ${chainId}`, hand: key, handId: "16", status: "up" } as never);
    await put("hands", { intent: `sent-${chainId}`, raiser: RAISER, chainId, core, book: "0x0102030405060708", n: 1, mode: "unlisted", title: `unfinished on ${chainId}`, status: "dropped" } as never);
    await put("shaken", { id: `shaken-${chainId}`, hand: key, chainId, core, handId: "16", position: 0 } as never);
    await put("given", { id: crypto.randomUUID(), hand, giveLink: GIVE_LINK, words: `by hand on ${chainId}`, answerSalt: `0x${"11".repeat(32)}`, at: 1 } as never);
    await put("inbox", { id: `0x${chainId}`, hand: key, giveLink: GIVE_LINK, firstSeen: 1, thank: { kind: "tx", chainId, hash: "0x01" } } as never);
    const sent = crypto.randomUUID();
    await outboxStore().set(sent, { key: sent, to: `0x${"22".repeat(32)}`, envelope: { v: 1, kind: "give", hand, giveLink: GIVE_LINK, text: `sent on ${chainId}` }, at: 1, acks: 1, of: 1 } as never);
  }
  return core;
}

async function open(params: Record<string, string>, lens?: boolean): Promise<{ text: () => string; box: HTMLElement; done: () => Promise<void> }> {
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { default: MyScreen } = await import("./index");
  const { Ambient } = await import("../../ui");
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  await act(async () => root.render(lens === undefined ? <MyScreen params={params} /> : <Ambient lens={lens}><MyScreen params={params} /></Ambient>));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 200)));
  return { box, text: () => box.textContent ?? "", done: () => act(async () => (root.unmount(), box.remove())) };
}

describe("records of a network this site does not read", () => {
  test("are not listed, stop no list, and stay in the store", async () => {
    const core = await seed();
    const { all, handKey } = await import("../../store/db");
    const raised = await open({ list: "raised" });
    // The words are sealed for the account, so a row is known by what it stands for.
    expect([...raised.box.querySelectorAll('[data-testid="my-item"]')].map((row) => row.getAttribute("data-value"))).toEqual([handKey(HERE, core, 16n), `sent-${HERE}`]);
    expect(raised.box.querySelectorAll('[data-testid="my-thank-on-way"]').length).toBe(1);
    await raised.done();

    const shaken = await open({ list: "shaken" });
    expect(shaken.box.querySelectorAll('[data-testid="my-shaken-item"]').length).toBe(1);
    await shaken.done();

    const given = await open({ list: "given" });
    expect(given.text()).toContain(`sent on ${HERE}`);
    expect(given.text()).toContain(`by hand on ${HERE}`);
    expect(given.text()).not.toContain(String(ELSEWHERE));
    await given.done();

    // The other network is a test one: with the lens off, nothing of it stands under the lists.
    for (const list of ["raised", "shaken", "given"]) {
      const page = await open({ list }, false);
      expect(page.box.querySelector('[data-testid="my-there"]')).toBeNull();
      await page.done();
    }

    // Under the lens, below each list, what it kept from the other network leads to the Hand where it is read: a raised one through its page here.
    const there = async (list: string) => {
      const page = await open({ list }, true);
      const rows = [...page.box.querySelectorAll('[data-testid="my-there-item"]')].map((row) => `${row.getAttribute("data-value")} ${row.querySelector("a")!.getAttribute("href")}`);
      const said = page.box.querySelector('[data-testid="my-there"]')?.textContent;
      await page.done();
      expect(said).toContain("On play.example");
      return rows;
    };
    expect(await there("raised")).toEqual(["16 /my/raised/84532/16"]);
    expect(await there("shaken")).toEqual([`16 ${THERE}/16`]);
    expect(await there("given")).toEqual([`16 ${THERE}/h/#g`, `16 ${THERE}/h/#g`]);

    expect((await all("hands")).filter((record) => record.chainId === ELSEWHERE).length).toBe(2);
    expect((await all("shaken")).length).toBe(2);
    expect((await all("given")).length).toBe(2);
  });

  test("an old address of one raised hand says that this site does not read its network", async () => {
    const page = await open({ list: "raised", chain: String(ELSEWHERE), hand: "16" });
    expect(page.box.querySelector('[data-testid="my-other-network"]')).not.toBeNull();
    expect(page.text()).toContain("names a network this site doesn't read");
    expect(page.box.querySelector('[data-testid="shell-open-there"]')!.textContent).toBe("Open it on play.example");
    // The place its link and its answers are made from: without it the other site can read neither.
    expect(page.box.querySelector('[data-testid="my-device-code"]')!.getAttribute("data-value")).toBe("0x0102030405060708");
    await page.done();
  });
});
