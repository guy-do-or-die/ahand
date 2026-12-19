import "fake-indexeddb/auto";

import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { i18n } from "@lingui/core";
import { plugin } from "bun";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { compileCatalogue } from "../i18n/catalogue";
import common from "../i18n/common/en";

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
  i18n.load("en", compileCatalogue(common));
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
