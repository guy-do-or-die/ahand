import { slotValue, type PublicRule, type PublicTemplate, type SlotId, type SlotTemplate } from "@ahand/sdk";
import type { Hex } from "viem";

/**
 * The rule a guarded Hand is raised with, built from the page's form, exactly as tools/guard.ts
 * builds it and the mod reads it (packages/mod/src/api.ts `Rule`): the question, one or two hidden
 * facts the right helper knows, the public items the raiser wants an answer to have, the deadline
 * and whether the mod may thank the best answer by itself after it. Pure: no React, no network.
 *
 * The mod checks the rule again when it arrives (packages/mod/src/rule.ts `checkRule`), after the
 * money is in: what it would refuse for its shape is refused here first (`ruleProblem`), so a raise
 * is never sent with a rule the mod cannot take. The tests hold every rule built here to the
 * mod's own check.
 */

/** The kinds of hidden fact, as the mod's templates name them: shared knowledge only, never a contact or a place. */
export const FACT_KINDS = ["pet_name", "apartment_number", "shared_name"] as const satisfies readonly SlotTemplate[];
export type FactKind = (typeof FACT_KINDS)[number];

/** What the raiser may ask an answer to have, as the mod's public templates name them. */
export const ITEMS = ["has_contact", "first_person", "no_contradiction"] as const satisfies readonly PublicTemplate[];
export type Item = (typeof ITEMS)[number];

/** The mod holds one or two hidden facts (packages/mod/src/rule.ts `MAX_SLOTS`). */
export const MAX_FACTS = 2;
/** A fact's value, as the mod's field check takes it (packages/mod/src/sieve.ts `LIMITS.fieldChars`). */
export const MAX_FACT_CHARS = 32;
/** The question's UTF-8 bytes (packages/mod/src/rule.ts `MAX_QUESTION_BYTES`). */
export const MAX_QUESTION_BYTES = 1024;

export interface Fact {
  kind: FactKind;
  value: string;
}

export interface RuleForm {
  question: string;
  facts: Fact[];
  items: Item[];
  /** Unix seconds, the network's: the guard's `terms.deadline`. */
  deadline: number;
  autoAward: boolean;
}

/** The rule as the mod reads it (packages/mod/src/api.ts `Rule`), without a named person. */
export interface GuardedRule {
  v: 1;
  question: string;
  public: { id: PublicRule["public"][number]["id"]; template: Item }[];
  slots: { id: SlotId; template: FactKind; value: string; variants: string[] }[];
  /** R, x-only: the raiser's reveal key. */
  reveal: Hex;
  deadline: number;
  autoAward: boolean;
}

/** What stops a rule before anything is sent: a catalogue id. */
export type RuleProblem = "raise-guarded.check.none" | "raise-guarded.check.tooLong" | "raise-guarded.check.inQuestion" | "raise.swipe.needTitle" | "raise-guarded.what.tooLong";

/** A form's fact as the mod compares it: the SDK's `slotValue`, the same fold a helper's field gets. */
export const factValue = (typed: string) => slotValue(typed);

/** Letters and digits only, lower case: how a fact is looked for in the question. */
const bare = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * Why the form's rule cannot go yet, or undefined. A fact the question gives away is no check:
 * the mod refuses it (`hidden-in-question`), so it is refused here too, a little more widely.
 */
export function ruleProblem(form: Pick<RuleForm, "question" | "facts">): RuleProblem | undefined {
  const question = form.question.trim();
  if (!question) return "raise.swipe.needTitle";
  if (new TextEncoder().encode(question).length > MAX_QUESTION_BYTES) return "raise-guarded.what.tooLong";
  const facts = form.facts.map((fact) => factValue(fact.value));
  if (facts.length === 0 || facts.length > MAX_FACTS || facts.some((value) => value === "")) return "raise-guarded.check.none";
  if (facts.some((value) => Array.from(value).length > MAX_FACT_CHARS)) return "raise-guarded.check.tooLong";
  const said = bare(question);
  if (facts.some((value) => bare(value) !== "" && said.includes(bare(value)))) return "raise-guarded.check.inQuestion";
  return undefined;
}

/** The rule, its key order the mod's own: its JSON text is what `ruleHash` is taken over. */
export function buildRule(form: RuleForm, reveal: Hex): GuardedRule {
  const problem = ruleProblem(form);
  if (problem) throw new Error(`the rule cannot go: ${problem}`);
  const items = ITEMS.filter((item) => form.items.includes(item));
  return {
    v: 1,
    question: form.question.trim(),
    public: items.map((template, i) => ({ id: `p${i + 1}` as GuardedRule["public"][number]["id"], template })),
    slots: form.facts.map((fact, i) => ({ id: `h${i + 1}` as SlotId, template: fact.kind, value: factValue(fact.value), variants: [] })),
    reveal: reveal.toLowerCase() as Hex,
    deadline: form.deadline,
    autoAward: form.autoAward,
  };
}

/** The rule without its hidden values (packages/mod/src/rule.ts `publicOf`): the Hand's `rule.public` statement. */
export function publicOf(rule: GuardedRule): PublicRule {
  return {
    v: 1,
    question: rule.question,
    public: rule.public.map((item) => ({ id: item.id, template: item.template })),
    slots: rule.slots.map((slot) => ({ id: slot.id, template: slot.template })),
    deadline: rule.deadline,
    autoAward: rule.autoAward,
  };
}
