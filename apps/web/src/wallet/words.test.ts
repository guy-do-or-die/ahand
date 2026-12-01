import { expect, test } from "bun:test";

import { safeIcon } from "./icons";
import { WALLET_WORDS } from "./words";

/** Every sentence of a language, with functions called on sample values. */
function sentences(node: unknown, out: string[] = []): string[] {
  if (typeof node === "string") out.push(node);
  else if (typeof node === "function") out.push(String((node as (...args: unknown[]) => unknown)(2, 3)));
  else if (node && typeof node === "object") for (const value of Object.values(node)) sentences(value, out);
  return out;
}

const human = (lang: "en" | "ru") => {
  const { dev: _dev, window: _window, ...rest } = WALLET_WORDS[lang];
  return sentences(rest);
};

/** The human layer without the places named by the word itself on the first screen of logging in: "Wallet", "Another wallet", the wallets' own top line and their list opening. */
const humanBut = (lang: "en" | "ru") => {
  const { wallet: _wallet, otherWallet: _otherWallet, walletsTitle: _walletsTitle, walletsWait: _walletsWait, ...ways } = WALLET_WORDS[lang].ways;
  const { dev: _dev, ways: _ways, ...rest } = WALLET_WORDS[lang];
  return sentences({ ...rest, ways });
};

test("no banned word on the human layer, 'wallet' among them but for its one row", () => {
  const banned = /\b(gas|transactions?|sign(s|ed|ing|ature|atures|er|ers)?|escrow|custody|donations?|bounty|fees?|safe)\b/i;
  expect(human("en").filter((s) => banned.test(s))).toEqual([]);
  expect(humanBut("en").filter((s) => /wallet/i.test(s))).toEqual([]);
  const bannedRu = /газ(?!\p{L})|транзакци|подпи[сш]|эскроу|комисси|безопасн/iu;
  expect(human("ru").filter((s) => bannedRu.test(s))).toEqual([]);
  expect(humanBut("ru").filter((s) => /кошел/i.test(s))).toEqual([]);
  expect([WALLET_WORDS.en.ways.wallet, WALLET_WORDS.ru.ways.wallet, WALLET_WORDS.en.ways.otherWallet, WALLET_WORDS.ru.ways.otherWallet]).toEqual(["Wallet", "Кошелёк", "Another wallet", "Другой кошелёк"]);
});

test("Russian has every sentence, in Russian, speaking as «вы»", () => {
  const en = sentences(WALLET_WORDS.en);
  const ru = sentences(WALLET_WORDS.ru);
  expect(ru.length).toBe(en.length);
  expect(ru.filter((s) => !/[а-яё]/i.test(s))).toEqual([]);
  expect(ru.filter((s) => /(?<!\p{L})(ты|тебя|тебе|тобой|тво\p{L}*)(?!\p{L})/iu.test(s) || /(?<!\p{L})(?!лишь)\p{L}{2,}(ешь|ёшь|ишь)(ся)?(?!\p{L})/u.test(s))).toEqual([]);
});

test("a wallet's icon is accepted only as a data: image", () => {
  expect(safeIcon("data:image/png;base64,iVBORw0KGgo=")).toBe("data:image/png;base64,iVBORw0KGgo=");
  expect(safeIcon("data:image/svg+xml;charset=utf-8,%3Csvg%3E")).toBe("data:image/svg+xml;charset=utf-8,%3Csvg%3E");
  for (const bad of ["https://evil.example/i.png", "//evil.example/i.png", "javascript:alert(1)", "data:text/html;base64,PHNjcmlwdD4=", "blob:https://x/1", "", undefined, 42]) {
    expect(safeIcon(bad)).toBeUndefined();
  }
  expect(safeIcon(`data:image/png;base64,${"A".repeat(300_000)}`)).toBeUndefined();
});
