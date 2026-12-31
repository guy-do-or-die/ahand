import { closePage, draw, openPage, raiseHand, type Drawn, type Stood } from "../../../tests/screen-stand";

import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Address } from "viem";

import { TID } from "../../testids";

/** /shake as a person passing a Hand on meets it. Run by made.test.ts in a process of its own (tests/screen-stand.ts says why). */

const PAYEE: Address = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
const ACCOUNT: Address = "0x90F79bf6EB2c4f870365E785982E1f101E93b906";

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

test("an address typed for the share goes with the account that leaves, and one typed before anyone was in stays as its person logs in", async () => {
  await open(await raiseHand(3n, { mode: "unlisted", title: "Who can lend me a tent?", content: "For two, near the lake." }));
  const { loggedOut, setWho } = await import("../../wallet/who");
  const page = await passIt();
  const named = () => page.find(TID.shake.payee)!.dataset.value;
  const type = async () => {
    await page.press("Someone else");
    await page.type("textarea.ah-address", PAYEE);
    await page.until(() => named() === PAYEE, "the address named");
  };
  await page.until(() => page.find(TID.shake.payee), "the question of who is thanked");
  await type();
  setWho(ACCOUNT);
  await Bun.sleep(100);
  expect(named()).toBe(PAYEE);
  // A wallet that locked and is back.
  setWho(undefined);
  await Bun.sleep(100);
  setWho(ACCOUNT);
  await Bun.sleep(100);
  expect(named()).toBe(PAYEE);
  loggedOut(ACCOUNT);
  setWho(undefined);
  await page.until(() => named() === "", "a pass that names nobody");
  expect(document.querySelector("textarea.ah-address")).toBeNull();
  await page.leave();
}, 30_000);
