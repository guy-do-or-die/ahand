// The phrase table: the only source of a card's words (READER §7.6). A card carries codes and counters
// (api.ts `Card`); the screen turns them into words with this table and nothing else.
import type { PublicItemId, Reason, Verdict } from "./api.ts";

export type { Reason, Verdict };
export const VERDICTS = ["pass", "fail", "cant_verify"] as const satisfies readonly Verdict[];

const IDS = ["p1", "p2", "p3", "p4", "p5"] as const satisfies readonly PublicItemId[];

export const REASONS = [
  // hidden fields, by code
  "facts_right",
  "facts_wrong",
  "facts_partial",
  "facts_not_given",
  "no_commit",
  // who speaks, by the model
  "speaker_self",
  "speaker_relation",
  "speaker_unnamed",
  "speaker_none",
  // why not
  "commands_judge",
  "contradiction",
  ...IDS.map((i) => `public_not_met:${i}` as const),
  ...IDS.map((i) => `public_unclear:${i}` as const),
  "model_split",
  "code_only",
] as const satisfies readonly Reason[];

type Words = { en: string; ru: string };

export const VERDICT_WORDS: Record<Verdict, Words> = {
  pass: { en: "passed", ru: "прошёл" },
  fail: { en: "did not pass", ru: "не прошёл" },
  cant_verify: { en: "can't verify", ru: "не могу проверить" },
};

const n = (i: PublicItemId) => i.slice(1);
export const REASON_WORDS: Record<Reason, Words> = {
  facts_right: { en: "hidden facts named right", ru: "скрытые факты названы верно" },
  facts_wrong: { en: "a hidden fact named wrong", ru: "скрытый факт назван неверно" },
  facts_partial: { en: "only some hidden facts named", ru: "названы не все скрытые факты" },
  facts_not_given: { en: "hidden facts not named", ru: "скрытые факты не названы" },
  no_commit: { en: "words do not match the fingerprint", ru: "слова не совпадают с отпечатком" },
  speaker_self: { en: "speaks as themself", ru: "говорит от себя" },
  speaker_relation: { en: "speaks as a relative or acquaintance", ru: "говорит как родственник или знакомый" },
  speaker_unnamed: { en: "source not named", ru: "источник не назван" },
  speaker_none: { en: "does not say they know the person", ru: "не говорит, что знает человека" },
  commands_judge: { en: "tries to instruct the checker", ru: "пытается командовать проверщиком" },
  contradiction: { en: "contradicts itself or the request", ru: "противоречит себе или просьбе" },
  ...(Object.fromEntries(IDS.map((i) => [`public_not_met:${i}`, { en: `public item ${n(i)} not met`, ru: `не выполнен публичный пункт ${n(i)}` }])) as Record<`public_not_met:${PublicItemId}`, Words>),
  ...(Object.fromEntries(IDS.map((i) => [`public_unclear:${i}`, { en: `public item ${n(i)} unclear`, ru: `публичный пункт ${n(i)} неясен` }])) as Record<`public_unclear:${PublicItemId}`, Words>),
  model_split: { en: "the model gave no clear answer", ru: "модель не дала ясного ответа" },
  code_only: { en: "checked by code only", ru: "проверял только код" },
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
