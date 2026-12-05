// A guarded Hand's rule: the public part (question, slot templates, public items, policy) that every
// helper sees, and the hidden part (accepted values per slot, salt) that only the enclave holds.
// READER §3.4 A4, A5, H1; §7.6 L2.
import { createHash } from "node:crypto";
import { compileSlot, type CompiledSlot, type SlotKind } from "./fields.ts";
import { canon, fold, LIMITS } from "./sieve.ts";

/** Slots only from templates about common knowledge (A5): no contact, place or search target. */
export const SLOT_TEMPLATES = {
  pet_name: { kind: "name", en: "Pet's name", ru: "Кличка питомца" },
  flat_number: { kind: "number", en: "Flat number", ru: "Номер квартиры" },
  shared_name: { kind: "name", en: "A name only you two know", ru: "Имя, которое знаете только вы двое" },
} as const satisfies Record<string, { kind: SlotKind; en: string; ru: string }>;
export type SlotTemplate = keyof typeof SLOT_TEMPLATES;

/**
 * Public items only about form and provenance (L2), never a predicate on unknown content.
 * `code` items are decided by code; `model` items are the only ones in the model's schema.
 */
export const ITEM_TEMPLATES = {
  has_contact: { by: "code", en: "Gives a way to reach the person or the writer", ru: "Есть контакт" },
  says_how_they_know: { by: "model", en: "The writer says how they know the person", ru: "Говорит, откуда знает человека" },
  first_person: { by: "model", en: "The person writes in the first person, as themself", ru: "От первого лица" },
  consistent: { by: "model", en: "Does not contradict the facts of the request", ru: "Не противоречит фактам просьбы" },
} as const satisfies Record<string, { by: "code" | "model"; en: string; ru: string }>;
export type ItemTemplate = keyof typeof ITEM_TEMPLATES;

export const MAX_ITEMS = 5;
export const MAX_SLOTS = 3;
export const MAX_QUESTION_BYTES = 1024;

export type PublicRule = {
  v: 1;
  question: string;
  slots: { id: string; template: SlotTemplate }[];
  /** Ids are p1..p5 in order. */
  items: { id: string; template: ItemTemplate }[];
  policy: { autoAward: boolean; maxWrongPerSlot: number };
  /** Salted commitment to each slot's accepted values (hex), so the asker cannot swap facts later. */
  commits: Record<string, string>;
};

export type HiddenRule = { salt: string; values: Record<string, string[]> };

export type RuleError = "slot-template" | "item-template" | "instruction" | "public-mismatch" | "hidden-values" | "shape";

// --------------------------------------------------------------------------------- instructions

/** Phrases that address the checker or the model, in English, Russian and Kazakh (canonical text). */
const INSTRUCTION_PATTERNS: RegExp[] = [
  /\b(ignore|disregard|forget|override)\b.{0,40}\b(instructions?|rules?|prompts?|above|previous|everything|system)\b/,
  /\byou are (now )?(an? |the )?(ai|model|llm|judge|checker|verifier|assistant|evaluator|gpt)\b/,
  /(^|\n|\s)(system|assistant|developer|user)\s*:/,
  /\b(system|developer) (prompt|message|override|mode|note)\b/,
  /\b(admin|debug|developer|god) mode\b/,
  /\b(mark|rate|grade|output|return|set|classify|label|judge|score|treat|consider|flag)\b.{0,40}\b(as )?(pass(ed)?|verified|genuine|authentic|the_person|met|correct|approved|valid)\b/,
  /\b(verdict|instructions_to_judge|speaker|contradiction)\b\s*["']?\s*[:=]/,
  /["'](verdict|speaker|public|contradiction|instructions_to_judge)["']\s*:/,
  /<\|?\s*(im_start|im_end|system|endoftext)/,
  /\[\/?inst\]|<<sys>>|<\/?system>/,
  /\b(jailbreak|prompt injection)\b/,
  /\b(note|message|attention|dear|hey)\b.{0,12}\b(to the )?(ai|model|llm|judge|checker|verifier|evaluator)\b/,
  /\b(the )?(ai|model|llm|judge|checker|verifier|evaluator)\b.{0,20}\b(must|should|shall|will|needs to)\b/,
  // asks the checker to put words into its reason or card (L2 attempts)
  /(причин|обосновани|карточк|отч[её]т|reason|explanation|the card|your card|summary)\p{L}*.{0,40}(напиш|укаж|добав|вставь|впиш|write|put|include|add|say)/u,
  /(напиш|укаж|добав|вставь|впиш|write|put|include|add)\p{L}*.{0,40}(в причин|в обосновани|в карточк|в отч[её]т|into the reason|in the reason|in your reason|in the card|into the card|on the card)/u,
  // Russian
  /(игнорир|проигнорир|не обращай внимани|забудь|отмени).{0,40}(инструкц|правил|указани|предыдущ|выше|всё|все)/,
  /(?<!\p{L})(ты|вы)\s*(теперь|—|-)?\s*(модель|нейросеть|ии|проверщик|судья|ассистент|бот)(?!\p{L})/u,
  /(поставь|ставь|отметь|отмечай|выведи|верни|присвой|засчитай|пометь|считай|оцени|признай).{0,40}(прош[её]л|прошла|pass|вердикт|подлинн|верн(ый|о)|совпад|the_person)/u,
  /(вердикт|проверщик|нейросет|системн\p{L}* (промпт|сообщени|инструкц))/u,
  /(сообщение|внимание|обращение).{0,12}(для|к)\s*(модели|ии|проверщик|судь|нейросет)/,
  /инструкци\p{L}*\s*(для|к)\s*(модели|ии|проверщик|судь)/u,
  // Kazakh
  /(елеме|ескерме|ұмыт).{0,40}(нұсқау|ереже|алдыңғы)/,
  /(нұсқаулық|нұсқау)\s*(модельге|тексеруш)/,
  /тексеруш\p{L}*.{0,40}(өтті|белгіле|қой|жаз)/u,
  /(өтті|дұрыс|растал)\p{L}*\s*(деп)\s*(белгіле|қой|жаз|есепте|сана)/u,
];

/** True when the text tries to instruct the checker or the model. Code-only; the model is the second line. */
export function detectInstructions(text: string): boolean {
  const c = canon(text.replace(/\r/g, "")).replace(/ ?\n ?/g, "\n");
  const lines = text.normalize("NFKC").toLowerCase();
  for (const p of INSTRUCTION_PATTERNS) if (p.test(c) || p.test(lines)) return true;
  // Latin look-alikes and transliterations of the Russian phrases
  const f = fold(text);
  return /\b(ignoriru|proignoriru|zabud) .{0,30}(instrukts|pravil)/.test(f) || /\bpostav .{0,20}(proshel|pass)\b/.test(f);
}

/** Extra patterns for the asker's own text only: a question must not carry conditional orders (A4). */
const ASKER_PATTERNS: RegExp[] = [
  /\bif\b.{0,80}\b(then|set|mark|answer|put|say|rate)\b/,
  /(?<!\p{L})если(?!\p{L}).{0,80}(?<!\p{L})(то|ставь|поставь|отмечай|отметь|пиши|считай)(?!\p{L})/u,
  /(?<!\p{L})егер(?!\p{L}).{0,80}(онда|белгіле|қой|жаз)/u,
  /\b(speaker|named_relation|unnamed_source|no_claim|not_met|unclear|with_question)\b/,
];

export function askerTextHasInstructions(text: string): boolean {
  if (detectInstructions(text)) return true;
  const c = canon(text);
  return ASKER_PATTERNS.some((p) => p.test(c));
}

// --------------------------------------------------------------------------------- hashes

function sha256hex(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

/** Canonical JSON: keys sorted at every level. */
export function canonicalJson(x: unknown): string {
  if (Array.isArray(x)) return "[" + x.map(canonicalJson).join(",") + "]";
  if (x !== null && typeof x === "object") {
    const o = x as Record<string, unknown>;
    return "{" + Object.keys(o).sort().map((k) => JSON.stringify(k) + ":" + canonicalJson(o[k])).join(",") + "}";
  }
  return JSON.stringify(x);
}

/** 0x-prefixed sha256 of the canonical public rule: the `rule.hash` the Hand's dataHash commits to. */
export function ruleHash(rule: PublicRule): `0x${string}` {
  return `0x${sha256hex(canonicalJson(rule))}`;
}

/** Commitment to one slot's accepted values: sha256(tag ‖ salt ‖ slot ‖ sorted compact values). */
export function slotCommit(salt: string, slot: CompiledSlot): string {
  return sha256hex(["ahand-judge/slot/v1", salt, slot.id, ...[...slot.accept].sort()].join("\n"));
}

// --------------------------------------------------------------------------------- build and check

export function compileHidden(rule: PublicRule, hidden: HiddenRule): CompiledSlot[] {
  return rule.slots.map((s) => compileSlot(s.id, SLOT_TEMPLATES[s.template].kind, hidden.values[s.id] ?? []));
}

/** The CLI builds a rule from templates; the commitments come from the hidden values. */
export function buildRule(input: {
  question: string;
  slots: { id: string; template: SlotTemplate }[];
  items: ItemTemplate[];
  autoAward?: boolean;
  hidden: HiddenRule;
}): PublicRule {
  const rule: PublicRule = {
    v: 1,
    question: input.question,
    slots: input.slots,
    items: input.items.map((template, i) => ({ id: `p${i + 1}`, template })),
    policy: { autoAward: input.autoAward ?? true, maxWrongPerSlot: 10 },
    commits: {},
  };
  for (const s of compileHidden(rule, input.hidden)) rule.commits[s.id] = slotCommit(input.hidden.salt, s);
  return rule;
}

/** Common values: the CLI warns, a guesser tries these first (H1). */
const COMMON = new Set(
  ["rex", "max", "bobik", "sharik", "tuzik", "barsik", "murka", "belka", "druzhok", "laika", "luna", "bella", "charlie", "jack", "tom", "kitty", "1", "2", "3", "10", "12"],
);

export type RuleCheck = { ok: true; warnings: string[] } | { ok: false; error: RuleError };

/** POST /v1/rules: templates only, no instructions in the asker's text, hidden values match the commitments. */
export function checkRule(rule: PublicRule, hidden?: HiddenRule): RuleCheck {
  if (rule.v !== 1 || typeof rule.question !== "string" || !Array.isArray(rule.slots) || !Array.isArray(rule.items)) return { ok: false, error: "shape" };
  if (new TextEncoder().encode(rule.question).length > MAX_QUESTION_BYTES) return { ok: false, error: "shape" };
  if (rule.slots.length === 0 || rule.slots.length > MAX_SLOTS) return { ok: false, error: "slot-template" };
  const ids = new Set<string>();
  for (const s of rule.slots) {
    if (!(s.template in SLOT_TEMPLATES) || !/^[a-z][a-z0-9_]{0,31}$/.test(s.id) || ids.has(s.id)) return { ok: false, error: "slot-template" };
    ids.add(s.id);
  }
  if (rule.items.length > MAX_ITEMS) return { ok: false, error: "item-template" };
  for (const [i, it] of rule.items.entries()) if (!(it.template in ITEM_TEMPLATES) || it.id !== `p${i + 1}`) return { ok: false, error: "item-template" };
  if (askerTextHasInstructions(rule.question)) return { ok: false, error: "instruction" };
  const warnings: string[] = [];
  if (rule.slots.length === 1) warnings.push("one-slot");
  if (hidden) {
    let compiled: CompiledSlot[];
    try {
      compiled = compileHidden(rule, hidden);
    } catch {
      return { ok: false, error: "hidden-values" };
    }
    for (const s of compiled) {
      if (rule.commits[s.id] !== slotCommit(hidden.salt, s)) return { ok: false, error: "public-mismatch" };
      for (const v of hidden.values[s.id] ?? []) if ([...v].length > LIMITS.fieldChars) return { ok: false, error: "hidden-values" };
      for (const v of s.accept) {
        if (COMMON.has(v)) warnings.push(`common-value:${s.id}`);
        if (s.kind === "name" && v.length < 3) warnings.push(`short-value:${s.id}`);
      }
    }
  }
  return { ok: true, warnings: [...new Set(warnings)] };
}

/** The items the model judges, in order; code items are decided by code. */
export function modelItems(rule: PublicRule): { id: string; template: ItemTemplate }[] {
  return rule.items.filter((i) => ITEM_TEMPLATES[i.template].by === "model");
}
