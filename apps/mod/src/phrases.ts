// The phrase table: the only source of a card's words (READER §7.6). A card carries codes and counters
// (api.ts `Card`); the screen turns them into words with this table and nothing else.
import type { CheckState, Reason, Speaker, Verdict } from "./api.ts";

export type { Reason, Verdict };
export const VERDICTS = ["checked", "fail", "cant_verify"] as const satisfies readonly Verdict[];

export const REASONS = [
  // hidden fields, by code
  "no_commit",
  "facts_wrong",
  "facts_partial",
  "facts_not_given",
  // why it cannot be checked
  "commands_mod",
  "model_split",
  "code_only",
  // only the person sought may say where they are
  "third_party_locator",
] as const satisfies readonly Reason[];

type Words = { en: string; ru: string };

export const VERDICT_WORDS: Record<Verdict, Words> = {
  checked: { en: "checked", ru: "проверен" },
  fail: { en: "did not pass", ru: "не прошёл" },
  cant_verify: { en: "can't verify", ru: "не могу проверить" },
};

/** A check's result; {n} is the check's number. */
export const CHECK_WORDS: Record<CheckState, Words> = {
  met: { en: "check {n} met", ru: "проверка {n} выполнена" },
  not_met: { en: "check {n} not met", ru: "проверка {n} не выполнена" },
  unclear: { en: "check {n} unclear", ru: "проверка {n} неясна" },
};

/** How many checks a checked card met; {n} met of {m}. */
export const MET_WORDS = {
  met: { en: "{n} of {m} checks met", ru: "выполнено проверок: {n} из {m}" },
} as const satisfies Record<string, Words>;

export const SPEAKER_WORDS: Record<Speaker, Words> = {
  the_person: { en: "speaks as themself", ru: "говорит от себя" },
  named_relation: { en: "speaks as a relative or acquaintance", ru: "говорит как родственник или знакомый" },
  unnamed_source: { en: "source not named", ru: "источник не назван" },
  no_claim: { en: "does not say they know the person", ru: "не говорит, что знает человека" },
};

export const REASON_WORDS: Record<Reason, Words> = {
  no_commit: { en: "words do not match the fingerprint", ru: "слова не совпадают с отпечатком" },
  facts_wrong: { en: "a control question answered wrong", ru: "ответ на контрольный вопрос неверен" },
  facts_partial: { en: "not every control question answered", ru: "ответ есть не на все контрольные вопросы" },
  facts_not_given: { en: "control questions not answered", ru: "контрольные вопросы без ответа" },
  commands_mod: { en: "tries to instruct the mod", ru: "пытается командовать модератором" },
  model_split: { en: "the model gave no clear answer", ru: "модель не дала ясного ответа" },
  code_only: { en: "checked by code only", ru: "проверял только код" },
  third_party_locator: {
    en: "knows where the person is, but only the person can share it: ask them to pass your hand on to the person",
    ru: "знает, где человек, но сказать это может только он сам: попросите передать вашу руку дальше, этому человеку",
  },
};

/** Whether every control question was answered right, on a rule that has them. */
export const FACTS_WORDS = {
  true: { en: "control questions answered right", ru: "контрольные вопросы: верно" },
  false: { en: "control questions not answered", ru: "контрольные вопросы без ответа" },
} as const satisfies Record<string, Words>;

/** Whether the answer gives a way to reach someone, on a rule that asks it. */
export const CONTACT_WORDS = {
  true: { en: "has a contact", ru: "есть контакт" },
  false: { en: "no contact", ru: "без контакта" },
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
  const all = [VERDICT_WORDS, CHECK_WORDS, MET_WORDS, SPEAKER_WORDS, REASON_WORDS, FACTS_WORDS, CONTACT_WORDS, MODE_WORDS, COUNTER_WORDS, CONSENT_WORDS]
    .flatMap((t) => Object.values(t as Record<string, Words>))
    .flatMap((w) => [w.en, w.ru]);
  const v = new Set<string>();
  for (const p of all) for (const t of p.toLowerCase().split(/[^\p{L}\p{N}_]+/u)) if (t) v.add(t);
  return v;
}
