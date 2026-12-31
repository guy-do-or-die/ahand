import { broken, chain, closePage, draw, openPage, raiseHand, type Drawn, type Stood } from "../../../tests/screen-stand";

import type { OutboxEntry } from "@ahand/deliver";
import { giveHash, openAddress } from "@ahand/sdk";
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Address } from "viem";

import { TID } from "../../testids";

/** /give as a helper meets it. Run by give.test.ts in a process of its own (tests/screen-stand.ts says why). */

const PAYEE: Address = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";

/** How long a line to the relay holds a message back. */
let slow = 0;

beforeAll(async () => {
  await openPage("/give");
  const Line = globalThis.WebSocket;
  globalThis.WebSocket = class extends Line {
    override send(data: Parameters<WebSocket["send"]>[0]) {
      setTimeout(() => super.send(data), slow);
    }
  };
});
afterAll(closePage);

/** Opens a Hand's link in this tab, as a paste on the start page does. */
async function open(stood: Stood): Promise<void> {
  const { rememberText } = await import("../../store/memory");
  rememberText(stood.address);
}

/** Goes to /give on a new entry and draws it. */
async function answerHere(state?: { kept?: string }): Promise<Drawn> {
  const { navigate } = await import("../../router");
  navigate("/h/");
  navigate("/give", state ? { state } : {});
  const { default: GiveScreen } = await import("./index");
  return draw(GiveScreen);
}

/** The helper writes an answer, pastes where the thanks go and confirms. */
async function send(page: Drawn, words: string): Promise<void> {
  await page.until(() => document.querySelector("#give-words"), "the answer's field");
  await page.type("#give-words", words);
  await page.press("Someone else");
  await page.type("textarea.ah-address", PAYEE);
  await page.press("give-swipe", 2);
}

/** What the device's outbox holds for a Hand. */
async function outboxOf(stood: Stood): Promise<OutboxEntry[]> {
  const { outboxStore } = await import("../../store/db");
  const store = outboxStore<OutboxEntry>();
  const all = await Promise.all((await store.keys()).map((key) => store.get(key)));
  return all.filter((entry): entry is OutboxEntry => entry?.envelope.hand.handId === stood.hand.handId.toString()).sort((a, b) => a.at - b.at);
}

/** Core thanks this answer. */
async function thank(stood: Stood, address: string): Promise<void> {
  const { LINK_OPTIONS } = await import("../../chain/paths");
  const opened = await openAddress(address, async () => stood.hand, LINK_OPTIONS);
  stood.thanked = giveHash(opened.hand, opened.signedGive!.give);
  stood.closedAt = chain.now;
}

const delivered = (page: Drawn) => page.until(() => page.text().includes("Delivered"), "the relay's word");

/** Two Hands' links opened in this tab one after the other, the first one answered. Gives back the entry its answer stands on. */
async function twoInOneTab(first: Stood, other: Stood, words: string, writes: (form: Drawn) => Promise<void>): Promise<{ kept?: string }> {
  await open(first);
  const page = await answerHere();
  await send(page, words);
  if (slow === 0) await delivered(page);
  const { placeNow } = await import("../../router");
  const entry = placeNow().state!;
  await page.leave();
  await open(other);
  const form = await answerHere();
  await form.until(() => document.querySelector("#give-words"), "the other Hand's form");
  await writes(form);
  await form.leave();
  return entry;
}

test("an answer found by Back stands under its own Hand and writes to its own raiser, whatever link the tab opened since", async () => {
  const first = await raiseHand(1n, { mode: "unlisted", title: "Who fixes old cameras?", content: "A Leica." });
  const other = await raiseHand(2n, { mode: "unlisted", title: "Who paints boats?", content: "A small one." });
  const entry = await twoInOneTab(first, other, "I know a shop.", async () => undefined);

  const back = await answerHere(entry);
  await delivered(back);
  await back.type('[data-testid="give-reply-input"]', "Ask for Nino, +995 555 000 000.");
  await back.press("give-reply-send");
  await Bun.sleep(300);
  expect((await outboxOf(other)).map((sent) => sent.envelope.text)).toEqual([]);
  expect((await outboxOf(first)).map((sent) => [sent.envelope.text, sent.to])).toEqual([
    ["I know a shop.", first.inbox.pub],
    ["Ask for Nino, +995 555 000 000.", first.inbox.pub],
  ]);
  await back.until(() => back.text().includes("Who fixes old cameras?"), "its own Hand");
  expect(back.text()).not.toContain("Who paints boats?");
  await back.leave();
}, 30_000);

test("an answer delivered late leaves another Hand's form and its words alone, and stands on its own entry", async () => {
  const first = await raiseHand(3n, { mode: "unlisted", title: "Who bakes rye bread?", content: "A loaf a week." });
  const other = await raiseHand(4n, { mode: "unlisted", title: "Who tunes pianos?", content: "An upright." });
  slow = 1_000;
  const entry = await twoInOneTab(first, other, "My aunt does.", async (form) => {
    await form.type("#give-words", "I tune them.");
    await Bun.sleep(1_500);
    slow = 0;
    expect(form.text()).toContain("Who tunes pianos?");
    expect(document.querySelector<HTMLTextAreaElement>("#give-words")?.value).toBe("I tune them.");
  });
  const back = await answerHere(entry);
  await delivered(back);
  await back.until(() => back.text().includes("Who bakes rye bread?"), "its own Hand");
  await back.leave();
}, 30_000);

/** Answers a Hand and has it thanked; for the first two seconds that `when` holds, the node spoils each read of the thank as `how` says. */
async function thankedWhile(hand: Stood, how: "drops" | "behind", when: (page: Drawn) => boolean): Promise<void> {
  await open(hand);
  const page = await answerHere();
  await send(page, "I do.");
  await delivered(page);
  let [spoiled, over] = [0, false];
  const spoil = () => {
    if (!hand.closedAt || over || !when(page)) return false;
    if (++spoiled === 1) setTimeout(() => (over = true), 2_000);
    return true;
  };
  if (how === "behind") broken.behind = spoil;
  else broken.drops = (name) => name === "thanks" && spoil();
  await thank(hand, page.find("give-copy")!.getAttribute("data-value")!);
  await page.until(() => page.find("give-thanked"), "the news of the thanks", 15_000);
  expect(spoiled).toBeGreaterThan(0);
  broken.drops = broken.behind = () => false;
  await page.leave();
}

test("told of the thanks though the first read of whose answer it was failed", async () => {
  // Once the card says that the Hand was thanked, what is asked next is whose answer it was.
  await thankedWhile(await raiseHand(5n, { mode: "unlisted", title: "Who speaks Georgian?", content: "One letter." }), "drops", (page) => page.text().includes("Thanked on"));
}, 30_000);

test("told of the thanks though the node asked first was a block behind and had none yet", async () => {
  await thankedWhile(await raiseHand(6n, { mode: "unlisted", title: "Who mends shoes?", content: "One pair." }), "behind", () => true);
}, 30_000);

test("an address typed for the thanks goes with the account that leaves, and the next one's answer does not name it", async () => {
  await open(await raiseHand(8n, { mode: "unlisted", title: "Who can lend me a tent?", content: "For two, near the lake." }));
  const { loggedOut, setWho } = await import("../../wallet/who");
  const ACCOUNT = "0x90F79bf6EB2c4f870365E785982E1f101E93b906";
  const page = await answerHere();
  const named = () => page.find(TID.give.payee)!.dataset.value;
  await page.until(() => document.querySelector("#give-words"), "the answer's field");
  setWho(ACCOUNT);
  await page.type("#give-words", "Take mine.");
  await page.press("Someone else");
  await page.type("textarea.ah-address", PAYEE);
  await page.until(() => named() === PAYEE, "the address named");
  // A wallet that locked and is back.
  setWho(undefined);
  await Bun.sleep(100);
  setWho(ACCOUNT);
  await Bun.sleep(100);
  expect(named()).toBe(PAYEE);
  loggedOut(ACCOUNT);
  setWho(undefined);
  await page.until(() => named() === "", "an answer that names nobody yet");
  expect(document.querySelector("textarea.ah-address")).toBeNull();
  await page.leave();
}, 30_000);
