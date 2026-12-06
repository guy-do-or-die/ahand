import { slotValue, type CheckId, type PublicRule, type SlotId, type SlotKind } from "@ahand/sdk";
import type { Hex } from "viem";

/**
 * The rule a hand with a mod is raised with, built from the Mod piece of /raise, exactly as the
 * mod reads it (apps/mod/src/api.ts `Rule`, version 2): the request the raiser publishes, one to
 * five checks the raiser writes or takes from the mod's suggestion, whether code should look for
 * a way to reach someone, none to two hidden facts (the control question: the raiser's own
 * question and the value only the mod sees, its kind read from that value: `factKind`), the deadline,
 * whether the mod may thank by itself after it, and, when the raiser marks it, that the request
 * seeks a person. Pure: no React, no network.
 *
 * The mod checks the rule again when it arrives (apps/mod/src/rule.ts `checkRule`), after the
 * money is in. What it would refuse for its shape or for a hidden value in a public text is
 * refused here first (`ruleProblem`), since a refusal then strands a raised hand: the tests hold
 * every rule built here to the mod's own check. Instructions and the gate are asked of the mod
 * itself before anything is sent (guarded.ts, POST /v1/gate).
 */

/** How code compares a hidden fact (apps/mod/src/api.ts `SLOT_KINDS`). */
export const SLOT_KINDS = ["name", "number", "word"] as const satisfies readonly SlotKind[];

/** The mod's limits (apps/mod/src/rule.ts). */
export const MAX_CHECKS = 5;
export const MAX_CHECK_CHARS = 160;
export const MAX_FACTS = 2;
export const MAX_LABEL_CHARS = 80;
/** A fact's value, as the mod's field check takes it (apps/mod/src/sieve.ts `LIMITS.fieldChars`). */
export const MAX_FACT_CHARS = 32;
export const MAX_QUESTION_BYTES = 1024;

export interface ModFact {
  /** The raiser's own question, public: "What was the dog called?". */
  label: string;
  /** The answer only the mod sees; how code compares it is read from it (`factKind`). */
  value: string;
}

/** What the Mod piece holds. */
export interface ModForm {
  /** The lines as typed; an empty line is no check. */
  checks: string[];
  /** Whether code looks for a way to reach someone. The screen has no control for it and leaves it off: the mod's suggestion writes a check for a contact where the request needs one. */
  contact: boolean;
  facts: ModFact[];
  autoAward: boolean;
  /**
   * The raiser marks the request as seeking a specific private person, so an answer that tells
   * where someone other than its writer is now is never thanked. Off leaves it to the gate's own
   * reading of the request (apps/mod/src/api.ts `Rule.seeksPerson`).
   */
  seeksPerson?: boolean;
}

export interface RuleForm extends ModForm {
  /** The request as the raiser publishes it: the title, and the details under it. */
  question: string;
  /** Unix seconds, the network's: the guard's `terms.deadline`. */
  deadline: number;
}

/** The rule as the mod reads it (apps/mod/src/api.ts `Rule`), without a named person; keys in its order. */
export interface GuardedRule {
  v: 2;
  question: string;
  checks: { id: CheckId; text: string }[];
  contact: boolean;
  slots: { id: SlotId; label: string; kind: SlotKind; value: string; variants: string[] }[];
  /** R, x-only: the raiser's reveal key. */
  reveal: Hex;
  deadline: number;
  autoAward: boolean;
  /** Only when the raiser marked it: absent leaves it to the gate. */
  seeksPerson?: true;
}

/** The rule item a problem stands under: the request, a check, a hidden fact. */
export type RuleItem = "question" | CheckId | SlotId;

/** What stops a rule before anything is sent: a catalogue id, and the item it is about. */
export interface RuleProblem {
  id:
    | "raise.swipe.needTitle"
    | "raise.mod.tooLong"
    | "raise.mod.checks.none"
    | "raise.mod.checks.tooLong"
    | "raise.mod.checks.same"
    | "raise.mod.fact.fill"
    | "raise.mod.fact.labelLong"
    | "raise.mod.fact.tooLong"
    | "raise.mod.fact.given"
    | "raise.mod.award.needsFact";
  item?: RuleItem;
}

const chars = (text: string) => Array.from(text).length;
/** One line: what the mod's shape check takes for a check or a label. */
const oneLine = (text: string) => text.replace(/[\r\n\t\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
/** Two checks that read the same to the mod (apps/mod/src/sieve.ts `canon`). */
const same = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * The form with its control questions as `facts`: the first one turns on the mod's own thanks at
 * the deadline (the fine-tune can turn it off), the last one removed turns it off, as the mod
 * thanks by itself only where a control question is right.
 */
export function withFacts(form: ModForm, facts: ModFact[]): ModForm {
  if (facts.length === 0) return { ...form, facts, autoAward: false };
  if (form.facts.length === 0) return { ...form, facts, autoAward: true };
  return { ...form, facts };
}

/** The checks the form holds: each line on one line, the empty ones left out. */
export function checksOf(lines: readonly string[]): string[] {
  return lines.map(oneLine).filter((line) => line !== "");
}

/** A form's fact as the mod compares it: the SDK's `slotValue`, the same fold a helper's field gets. */
export const factValue = (typed: string) => slotValue(typed);

/** The words a number's answer is written behind: a flat, a house, a room ("кв 47", "flat 47", "дом 12"). */
const NUMBER_WORDS = "кв|квартира|дом|д|комната|офис|корпус|подъезд|этаж|номер|пәтер|үй|flat|apt|apartment|house|room|unit|suite|office|floor|no|nr";
/** Digits (spaces or dashes between them), one letter after at most, a "№", "#", a short word with a dot or one of NUMBER_WORDS before at most: "47", "047", "кв. 47", "кв 47", "№41", "12б". */
const NUMBER = new RegExp(`^(?:[№#]\\s*|\\p{L}{1,4}\\.\\s*|(?:${NUMBER_WORDS})\\.?\\s*)?\\d(?:[\\d\\s-]*\\d)?\\s*\\p{L}?$`, "iu");
/** Each word with a capital first: "Bandit", "Sabina Alves", "Жұлдыз". */
const NAME = /^\p{Lu}[\p{L}\p{M}'’-]*(?:\s+\p{Lu}[\p{L}\p{M}'’-]*)*$/u;

/**
 * How code compares a fact, read from the answer the raiser typed (the screen asks no kind). The
 * mod compares a name and a word alike, folded across scripts, and a number by its digits with
 * any letters before them dropped ("kv41", "№41", "041" all "41": apps/mod/src/fields.ts
 * `compact`). So a number only where the answer is one, and a letter before it only behind "№",
 * "#", a short word with a dot ("кв. 47") or a word for a flat, a house or a room ("кв 47", "flat
 * 47"): "RTX 3090" and "Авенида Паулиста 12" stay words, so "GTX 3090" and "Руа Аугуста 12" are not taken for them. Else a name when each word has a capital first, a word otherwise, which compare the same.
 */
export function factKind(typed: string): SlotKind {
  const value = factValue(typed);
  if (NUMBER.test(value)) return "number";
  if (NAME.test(value)) return "name";
  return "word";
}

/* ── a hidden value in a public text, as the mod looks for it (apps/mod/src/rule.ts `hiddenInText`) ── */

// Cyrillic (Russian and Kazakh) to Latin, as the mod folds a text (apps/mod/src/sieve.ts): for matching only.
const TR: Record<string, string> = {
  а: "a", ә: "a", б: "b", в: "v", г: "g", ғ: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "i",
  к: "k", қ: "k", л: "l", м: "m", н: "n", ң: "n", о: "o", ө: "o", п: "p", р: "r", с: "s", т: "t", у: "u",
  ұ: "u", ү: "u", ф: "f", х: "h", һ: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", і: "i", ь: "",
  э: "e", ю: "yu", я: "ya",
};
const INVISIBLE = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0]|\udb40[\udc00-\udfff]/g;

function fold(text: string): string {
  let out = "";
  for (const ch of text) {
    const c = ch.normalize("NFKC").replace(INVISIBLE, "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    for (const x of c) out += TR[x] ?? x;
  }
  return out.replace(/[^a-z0-9]+/g, " ").trim();
}

function compact(kind: SlotKind, raw: string): string {
  const folded = fold(raw).replace(/ /g, "");
  if (kind !== "number") return folded;
  const match = /^[a-z]*?0*(\d+[a-z]?)$/.exec(folded);
  return match ? match[1]! : folded;
}

/** Whether a hidden fact's value stands in `text`: long names anywhere in the folded letters, short ones and numbers as whole words. */
export function factIn(text: string, fact: { kind: SlotKind; value: string }): boolean {
  const value = compact(fact.kind, fact.value);
  if (value === "") return false;
  const folded = fold(text);
  const words = folded.split(" ").filter(Boolean);
  const letters = fact.kind !== "number";
  if (letters && value.length >= 4) return folded.replace(/ /g, "").includes(value);
  if (words.some((word) => compact(fact.kind, word) === value)) return true;
  if (letters) for (let i = 0; i + 1 < words.length; i++) if (words[i]! + words[i + 1]! === value) return true;
  return false;
}

/**
 * Why the form's rule cannot go yet, or undefined. The first problem, in the order the piece is
 * read: the request, the checks, the control question, the award.
 */
export function ruleProblem(form: Pick<RuleForm, "question" | "checks" | "facts" | "autoAward">): RuleProblem | undefined {
  const question = form.question.trim();
  if (!question) return { id: "raise.swipe.needTitle" };
  if (new TextEncoder().encode(question).length > MAX_QUESTION_BYTES) return { id: "raise.mod.tooLong", item: "question" };
  const checks = checksOf(form.checks);
  if (checks.length < 2) return { id: "raise.mod.checks.none" };
  const seen = new Set<string>();
  for (const [i, check] of checks.entries()) {
    const item = `c${i + 1}` as CheckId;
    if (chars(check) > MAX_CHECK_CHARS) return { id: "raise.mod.checks.tooLong", item };
    if (seen.has(same(check))) return { id: "raise.mod.checks.same", item };
    seen.add(same(check));
  }
  if (checks.length > MAX_CHECKS) return { id: "raise.mod.checks.tooLong", item: `c${MAX_CHECKS}` as CheckId };
  for (const [i, fact] of form.facts.slice(0, MAX_FACTS).entries()) {
    const item = `h${i + 1}` as SlotId;
    if (oneLine(fact.label) === "" || factValue(fact.value) === "") return { id: "raise.mod.fact.fill", item };
    if (chars(oneLine(fact.label)) > MAX_LABEL_CHARS) return { id: "raise.mod.fact.labelLong", item };
    if (chars(factValue(fact.value)) > MAX_FACT_CHARS) return { id: "raise.mod.fact.tooLong", item };
  }
  // A hidden value said in a public text is no secret: the mod refuses it (`hidden-in:<item>`), after the raise. Refused here first.
  const texts: [RuleItem, string][] = [["question", question], ...checks.map((text, i): [RuleItem, string] => [`c${i + 1}` as CheckId, text]), ...form.facts.map((fact, i): [RuleItem, string] => [`h${i + 1}` as SlotId, oneLine(fact.label)])];
  for (const [item, text] of texts) if (form.facts.some((fact) => factIn(text, { kind: factKind(fact.value), value: factValue(fact.value) }))) return { id: "raise.mod.fact.given", item };
  if (form.autoAward && form.facts.length === 0) return { id: "raise.mod.award.needsFact" };
  return undefined;
}

/** The rule, its key order the mod's own: its JSON text is what `ruleHash` is taken over. */
export function buildRule(form: RuleForm, reveal: Hex): GuardedRule {
  const problem = ruleProblem(form);
  if (problem) throw new Error(`the rule cannot go: ${problem.id}${problem.item ? ` ${problem.item}` : ""}`);
  return {
    v: 2,
    question: form.question.trim(),
    checks: checksOf(form.checks).map((text, i) => ({ id: `c${i + 1}` as CheckId, text })),
    contact: form.contact,
    slots: form.facts.map((fact, i) => ({ id: `h${i + 1}` as SlotId, label: oneLine(fact.label), kind: factKind(fact.value), value: factValue(fact.value), variants: [] })),
    reveal: reveal.toLowerCase() as Hex,
    deadline: form.deadline,
    autoAward: form.autoAward,
    ...(form.seeksPerson === true ? { seeksPerson: true as const } : {}),
  };
}

/**
 * The rule without its hidden values (apps/mod/src/rule.ts `publicOf`): the Hand's `rule.public`
 * statement. `seeksPerson` only when true and last, as the mod writes it: the mod refuses a public
 * text that is not its own `publicOf` to the byte.
 */
export function publicOf(rule: GuardedRule): PublicRule {
  return {
    v: 2,
    question: rule.question,
    checks: rule.checks.map((check) => ({ id: check.id, text: check.text })),
    contact: rule.contact,
    slots: rule.slots.map((slot) => ({ id: slot.id, label: slot.label, kind: slot.kind })),
    deadline: rule.deadline,
    autoAward: rule.autoAward,
    ...(rule.seeksPerson === true ? { seeksPerson: true as const } : {}),
  };
}
