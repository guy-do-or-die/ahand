import { expect, test } from "bun:test";

import { count, day, inBothZones, money, percent, second, shortAddress, unitsText } from "./format";
import { WORDS } from "./words";

/** Every sentence of a language, with functions called on sample values. */
function sentences(node: unknown, out: string[] = []): string[] {
  if (typeof node === "string") out.push(node);
  else if (typeof node === "function") out.push(String((node as (...args: unknown[]) => unknown)("1", "2")));
  else if (Array.isArray(node)) for (const item of node) sentences(item, out);
  else if (node && typeof node === "object") for (const value of Object.values(node)) sentences(value, out);
  return out;
}

test("no banned word stands on the human layer", () => {
  const banned = /\b(gas|transactions?|sign(s|ed|ing)?|escrow|custody|donations?|bounty|fees?|pot|pocket|hops?|recipients?)\b/i;
  const all = sentences(WORDS.en);
  expect(all.length).toBeGreaterThan(80);
  expect(all.filter((sentence) => banned.test(sentence))).toEqual([]);
  // The kit never says "wallet": the one place that does is the way in itself (wallet/words.ts).
  expect(all.filter((sentence) => /wallet/i.test(sentence))).toEqual([]);
  expect(sentences(WORDS.ru).filter((sentence) => /кошел/i.test(sentence))).toEqual([]);
});

test("Russian has a sentence for every English one, and none is left in English", () => {
  const en = sentences(WORDS.en);
  const ru = sentences(WORDS.ru);
  expect(ru.length).toBe(en.length);
  // The one empty string is the half of "[$40] reward" that a language does not use; a string
  // with no letter in it (each language's quotation marks) is not a sentence to translate.
  const untranslated = ru.filter((sentence) => /\p{L}/u.test(sentence) && !/[а-яё]/i.test(sentence));
  expect(untranslated).toEqual([]);
});

test("the Hand card's lead-in is a whole sentence, so a title of any shape can follow it", () => {
  // "Someone is looking for" / «Кто-то ищет» needs a title that completes it; people type
  // questions (the raise screen's own placeholder is one). A raiser with no name here is "Someone".
  expect(WORDS.en.hand.intro).toBe("Someone raised a hand:");
  expect(WORDS.ru.hand.intro).toBe("Кто-то поднял руку:");
  // It is the bare card's own sentence, with a colon where that one ends.
  expect(WORDS.en.hand.intro).toBe(WORDS.en.hand.bare.replace(/\.$/, ":"));
  expect(WORDS.ru.hand.intro).toBe(WORDS.ru.hand.bare.replace(/\.$/, ":"));
  expect(WORDS.en.hand.introOf("mila.eth")).toBe("mila.eth raised a hand:");
  for (const { hand } of [WORDS.en, WORDS.ru]) expect(hand.introOf("X")).toBe(hand.bareOf("X").replace(/\.$/, ":"));
});

test("the receipt says what was sent, never what somebody got", () => {
  expect(WORDS.en.receipt.caption).toBe("What was sent to whom, from the chain's own records");
  expect(WORDS.ru.receipt.caption).toBe("Кому сколько отправлено — по записям самой сети");
  expect(sentences(WORDS.en.receipt).filter((sentence) => /\b(got|gets?|received?)\b/i.test(sentence))).toEqual([]);
  expect(sentences(WORDS.ru.receipt).filter((sentence) => /получ/i.test(sentence))).toEqual([]);
});

test("the Russian hand card keeps the condition, and the hand is what is open", () => {
  expect(WORDS.ru.hand.ifHelp).toBe("Если поможете и вас поблагодарят");
  expect(WORDS.ru.hand.openUntil("29 янв")).toBe("рука открыта до 29 янв");
  expect(WORDS.ru.hand.wasOpenUntil("29 янв")).toBe("рука была открыта до 29 янв");
  expect(WORDS.ru.hand.ofWhole("$40", "$12")).toBe("из $40: $12 оставили себе по пути");
});

test("the raiser's words, the amount note and the copy buttons are said in both languages", () => {
  expect(WORDS.en.hand.wordsLabel).toBe("In the raiser's words — not checked");
  expect(WORDS.ru.hand.wordsLabel).toBe("Словами поднявшего руку — не проверено");
  // On the raiser's own screens the same label speaks to the raiser (viewer "raiser").
  expect(WORDS.en.hand.raiser.wordsLabel).toBe("In your own words — nobody checked them");
  expect(WORDS.ru.hand.raiser.wordsLabel).toBe("Вашими словами — их никто не проверял");
  expect(WORDS.en.hand.amountFlag("$5,000", "$1")).toBe("The words mention $5,000. The reward on chain is $1.");
  expect(WORDS.ru.hand.amountFlag("$5 000", "$1")).toBe("В тексте написано $5 000. Награда в контракте — $1.");
  expect([WORDS.en.hand.readAll, WORDS.ru.hand.readAll]).toEqual(["Read all", "Читать целиком"]);
  expect([WORDS.en.copy.link, WORDS.ru.copy.link, WORDS.en.copy.share, WORDS.ru.copy.share]).toEqual(["Copy link", "Скопировать ссылку", "Share", "Поделиться"]);
  // Inside a Farcaster client each button says where the link goes.
  expect([WORDS.en.copy, WORDS.ru.copy].map((say) => [say.message, say.linkShort, say.post, say.more])).toEqual([
    ["Message", "Copy", "Post", "More…"],
    ["В личку", "Скопировать", "В ленту", "Ещё…"],
  ]);
  expect(WORDS.en.money.thousands("1000")).toBe("Is that a thousand or more? Write it without a comma: 1000.");
  expect(WORDS.ru.money.thousands("1000")).toBe("Это тысяча или больше? Напишите без запятой: 1000.");
});

test("hands are counted in proper Russian", () => {
  expect([1, 2, 5, 11, 21, 22].map(WORDS.ru.routeProofs.count)).toEqual(["Уже 1 рука.", "Уже 2 руки.", "Уже 5 рук.", "Уже 11 рук.", "Уже 21 рука.", "Уже 22 руки."]);
  expect([1, 2].map(WORDS.en.routeProofs.count)).toEqual(["1 hand so far.", "2 hands so far."]);
});

test("money is cut to cents and never rounded up", () => {
  expect(money(40_000_000n, 6, "en")).toBe("$40");
  expect(money(28_000_000n, 6, "ru")).toBe("$28");
  expect(money(800_000n, 6, "en")).toBe("$0.80");
  expect(money(800_000n, 6, "ru")).toBe("$0,80");
  expect(money(27_999_999n, 6, "en")).toBe("$27.99");
  expect(money(40_000_000n, 6, "en", { cents: true })).toBe("$40.00");
  expect(money(1_234_500_000n, 6, "en")).toBe("$1,234.50");
  expect(money(9n, 6, "en")).toBe("under $0.01");
  expect(money(0n, 6, "en")).toBe("$0");
});

test("dates, shares and addresses", () => {
  const noon20Dec = Date.UTC(2026, 11, 20, 12) / 1000;
  expect(day(noon20Dec, "en", "UTC")).toBe("20 Dec");
  expect(day(noon20Dec, "ru", "UTC")).toBe("20 дек");
  expect(percent(7000, "en")).toBe("70%");
  expect(percent(250, "ru")).toBe("2,5%");
  expect(count(1234n)).toBe("1\u00a0234");
  expect(count(182_000)).toBe("182\u00a0000");
  expect(count(999)).toBe("999");
  expect(unitsText(40_000_000n, 6)).toBe("40");
  expect(unitsText(1n, 6)).toBe("0.000001");
  expect(shortAddress("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266")).toBe("0xf39F…2266");
});

test("a second of the chain's clock reads in the reader's zone and in UTC", () => {
  const expiry = 1_797_768_000; // 20 Dec 2026, 12:00:00 UTC
  expect(second(expiry, "en", "UTC")).toBe("20 Dec 2026, 12:00:00 UTC");
  expect(second(expiry, "en", "Asia/Tbilisi")).toBe("20 Dec 2026, 16:00:00 GMT+4");
  expect(second(expiry, "ru", "Asia/Tbilisi")).toBe("20 дек. 2026 г., 16:00:00 GMT+4");
  expect(second(expiry + 59, "en", "America/New_York")).toBe("20 Dec 2026, 07:00:59 GMT-5");
  expect(inBothZones(expiry, "en", "Asia/Tbilisi")).toEqual(["20 Dec 2026, 16:00:00 GMT+4", "20 Dec 2026, 12:00:00 UTC"]);
  // A date that falls on another day there is said so: the two lines differ by the day too.
  expect(inBothZones(expiry + 9 * 3600, "en", "Asia/Tbilisi")).toEqual(["21 Dec 2026, 01:00:00 GMT+4", "20 Dec 2026, 21:00:00 UTC"]);
  // A reader in UTC gets the one line.
  expect(inBothZones(expiry, "ru", "UTC")).toEqual(["20 дек. 2026 г., 12:00:00 UTC"]);
});
