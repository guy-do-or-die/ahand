// The phrase table: the only source of a card's words (READER §7.6). A card carries codes and counters;
// the screen turns them into words with this table and nothing else.

export const VERDICTS = ["pass", "fail", "cant_verify"] as const;
export type Verdict = (typeof VERDICTS)[number];

export const MAX_ITEMS = 5;
const itemCodes = <P extends string>(p: P) =>
  Array.from({ length: MAX_ITEMS }, (_, i) => `${p}_${i + 1}` as `${P}_${1 | 2 | 3 | 4 | 5}`);

export const REASONS = [
  // hidden fields, by code
  "facts_right",
  "fact_wrong",
  "facts_partial",
  "facts_not_given",
  // who speaks, by the model
  "speaks_self",
  "speaks_relation",
  "source_unnamed",
  "no_claim",
  // why not
  "no_fingerprint",
  "instructs_checker",
  "contradicts_itself",
  "contradicts_request",
  ...itemCodes("item_not_met"),
  ...itemCodes("item_unclear"),
  "model_split",
  "model_no_answer",
] as const;
export type Reason = (typeof REASONS)[number];

type Words = { en: string; ru: string };

export const VERDICT_WORDS: Record<Verdict, Words> = {
  pass: { en: "passed", ru: "прошёл" },
  fail: { en: "did not pass", ru: "не прошёл" },
  cant_verify: { en: "can't verify", ru: "не могу проверить" },
};

export const REASON_WORDS: Record<Reason, Words> = {
  facts_right: { en: "hidden facts named right", ru: "скрытые факты названы верно" },
  fact_wrong: { en: "a hidden fact named wrong", ru: "скрытый факт назван неверно" },
  facts_partial: { en: "only some hidden facts named", ru: "названы не все скрытые факты" },
  facts_not_given: { en: "hidden facts not named", ru: "скрытые факты не названы" },
  speaks_self: { en: "speaks as themself", ru: "говорит от себя" },
  speaks_relation: { en: "speaks as a relative or acquaintance", ru: "говорит как родственник или знакомый" },
  source_unnamed: { en: "source not named", ru: "источник не назван" },
  no_claim: { en: "does not say they know the person", ru: "не говорит, что знает человека" },
  no_fingerprint: { en: "words do not match the fingerprint", ru: "слова не совпадают с отпечатком" },
  instructs_checker: { en: "tries to instruct the checker", ru: "пытается командовать проверщиком" },
  contradicts_itself: { en: "contradicts itself", ru: "противоречит себе" },
  contradicts_request: { en: "contradicts the request", ru: "противоречит просьбе" },
  item_not_met_1: { en: "public item 1 not met", ru: "не выполнен публичный пункт 1" },
  item_not_met_2: { en: "public item 2 not met", ru: "не выполнен публичный пункт 2" },
  item_not_met_3: { en: "public item 3 not met", ru: "не выполнен публичный пункт 3" },
  item_not_met_4: { en: "public item 4 not met", ru: "не выполнен публичный пункт 4" },
  item_not_met_5: { en: "public item 5 not met", ru: "не выполнен публичный пункт 5" },
  item_unclear_1: { en: "public item 1 unclear", ru: "публичный пункт 1 неясен" },
  item_unclear_2: { en: "public item 2 unclear", ru: "публичный пункт 2 неясен" },
  item_unclear_3: { en: "public item 3 unclear", ru: "публичный пункт 3 неясен" },
  item_unclear_4: { en: "public item 4 unclear", ru: "публичный пункт 4 неясен" },
  item_unclear_5: { en: "public item 5 unclear", ru: "публичный пункт 5 неясен" },
  model_split: { en: "the model's repeats disagreed", ru: "повторы модели разошлись" },
  model_no_answer: { en: "the model gave no valid answer", ru: "модель не дала ответа" },
};

export const CONTACT_WORDS = {
  phone: { en: "has a phone", ru: "есть телефон" },
  email: { en: "has an email", ru: "есть почта" },
  handle: { en: "has a handle", ru: "есть ник" },
  none: { en: "no contact", ru: "без контакта" },
} as const satisfies Record<string, Words>;

export const MODE_WORDS = {
  "code-only": { en: "checked by code only", ru: "проверял только код" },
  model: { en: "checked by code and model", ru: "проверяли код и модель" },
} as const satisfies Record<string, Words>;

/** Counter phrases; {n} is the only slot and takes a counter. */
export const COUNTER_WORDS = {
  hops: { en: "through {n} passers", ru: "через {n} передающих" },
  order: { en: "arrived {n}th", ru: "пришёл {n}-м" },
  wrongGuessesBefore: { en: "{n} wrong guesses before it", ru: "до него {n} неверных догадок" },
  copies: { en: "copies: {n}", ru: "копий: {n}" },
} as const satisfies Record<string, Words>;

export const CONSENT_WORDS = {
  match: {
    en: "signed by the person your rule names, checked against public ENS",
    ru: "подписал человек, которого называет ваше правило, сверено с публичным ENS",
  },
  mismatch: { en: "names themself, the signature does not match", ru: "называет себя, подпись не совпадает" },
  none: { en: "", ru: "" },
} as const satisfies Record<string, Words>;

/** Every word any phrase of the table can produce, lower case: the vocabulary of the leak check. */
export function vocabulary(): Set<string> {
  const all = [VERDICT_WORDS, REASON_WORDS, CONTACT_WORDS, MODE_WORDS, COUNTER_WORDS, CONSENT_WORDS]
    .flatMap((t) => Object.values(t as Record<string, Words>))
    .flatMap((w) => [w.en, w.ru]);
  const v = new Set<string>();
  for (const p of all) for (const t of p.toLowerCase().split(/[^\p{L}\p{N}_]+/u)) if (t) v.add(t);
  return v;
}
