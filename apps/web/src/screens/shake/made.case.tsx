import { closePage, draw, openPage, raiseHand, type Drawn, type Stood } from "../../../tests/screen-stand";

import { afterAll, beforeAll, expect, test } from "bun:test";

/** /shake as a person passing a Hand on meets it. Run by made.test.ts in a process of its own (tests/screen-stand.ts says why). */

beforeAll(() => openPage("/shake"));
afterAll(closePage);

/** Opens a Hand's link in this tab, as a paste on the start page does. */
async function open(stood: Stood): Promise<void> {
  const { rememberText } = await import("../../store/memory");
  rememberText(stood.address);
}

/** Goes to /shake on a new entry and draws it. */
async function passIt(state?: { kept?: string }): Promise<Drawn> {
  const { navigate } = await import("../../router");
  navigate("/h/");
  navigate("/shake", state ? { state } : {});
  const { default: ShakeScreen } = await import("./index");
  return draw(ShakeScreen);
}

const settled = (page: Drawn) => page.until(() => page.find("short-row") ?? page.find("shake-copy")?.querySelector("[data-value]"), "the link to copy");

test("a pass found by Back is shown as the link of its own Hand, whatever link the tab opened since", async () => {
  const quiet = await raiseHand(1n, { mode: "unlisted", title: "Who can lend me a tent?", content: "For two, near the lake." });
  const loud = await raiseHand(2n, { mode: "public", title: "Who paints boats?", content: "A small one." });
  await open(quiet);
  const page = await passIt();
  await page.press("shake-swipe");
  await settled(page);
  const { placeNow } = await import("../../router");
  const entry = placeNow().state!;
  await page.leave();

  await open(loud);
  const back = await passIt(entry);
  await settled(back);
  const link = back.find("shake-copy")!.querySelector("[data-testid=kit-copy-row]")!.getAttribute("data-value")!;
  expect(back.text()).toContain("Who can lend me a tent?");
  expect(back.text()).not.toContain("Who paints boats?");
  // An unlisted Hand's short link keeps its secret after `#`: with nothing there the relays would hold it for anyone to read.
  expect(link).toContain("#");
  await back.leave();
}, 30_000);
