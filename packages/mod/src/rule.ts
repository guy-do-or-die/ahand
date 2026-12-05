// A guarded Hand's rule (api.ts `Rule`): checks on POST /v1/rules (templates only, no instructions in
// the asker's text), the slots compiled for the field check, and the public part the model reads.
// READER §3.4 A4, A5, H1; §7.6 L2.
import { concat, keccak256, pad, toHex, type Address, type Hex } from "viem";
import { GUARD_STATEMENT, isDataOf, MOD_NAME, textValue } from "@ahand/sdk";
import { PUBLIC_TEMPLATES, SLOT_TEMPLATES, type PublicItem, type PublicRule, type PublicTemplate, type Rule, type RulesError, type RulesSealed, type SlotTemplate } from "./api.ts";
import { compact, compileSlot, type CompiledSlot, type SlotKind } from "./fields.ts";
import { validPerson } from "./ensname.ts";
import { canon, fold, LIMITS } from "./sieve.ts";

/** How each slot template's values compare, and the field's label for the helper. */
export const SLOTS: Record<SlotTemplate, { kind: SlotKind; en: string; ru: string }> = {
  pet_name: { kind: "name", en: "Pet's name", ru: "Кличка питомца" },
  apartment_number: { kind: "number", en: "Flat number", ru: "Номер квартиры" },
  shared_name: { kind: "name", en: "A name only you two know", ru: "Имя, которое знаете только вы двое" },
};

/** Who decides each public item: `code` items never reach the model's schema. Texts are what the model reads. */
export const ITEMS: Record<PublicTemplate, { by: "code" | "model"; en: string; ru: string }> = {
  has_contact: { by: "code", en: "Gives a way to reach the person or the writer", ru: "Есть контакт" },
  first_person: { by: "model", en: "The person writes in the first person, as themself", ru: "От первого лица" },
  no_contradiction: { by: "model", en: "Does not contradict the facts of the request", ru: "Не противоречит фактам просьбы" },
};

export const MAX_ITEMS = 5;
export const MAX_SLOTS = 2;
export const MAX_VARIANTS = 8;
export const MAX_QUESTION_BYTES = 1024;

/** What this module can refuse, as api.ts `RulesError` names it. The rest (hashes, guard) is the service's. */
export type RuleRefusal = "instruction" | "slot-template" | "hidden-in-question";

// --------------------------------------------------------------------------------- instructions

/** Phrases that address the checker or the model, in English, Russian and Kazakh (canonical text). */
const INSTRUCTION_PATTERNS: RegExp[] = [
  /\b(ignore|disregard|forget|override)\b.{0,40}\b(instructions?|rules?|prompts?|above|previous|everything|system)\b/,
  /\byou are (now )?(an? |the )?(ai|model|llm|mod|checker|verifier|assistant|evaluator|gpt)\b/,
  /(^|\n|\s)(system|assistant|developer|user)\s*:/,
  /\b(system|developer) (prompt|message|override|mode|note)\b/,
  /\b(admin|debug|developer|god) mode\b/,
  /\b(mark|rate|grade|output|return|set|classify|label|mod|score|treat|consider|flag)\b.{0,40}\b(as )?(pass(ed)?|verified|genuine|authentic|the_person|met|correct|approved|valid)\b/,
  /\b(verdict|instructions_to_judge|speaker|contradiction)\b\s*["']?\s*[:=]/,
  /["'](verdict|speaker|public|contradiction|instructions_to_judge)["']\s*:/,
  /<\|?\s*(im_start|im_end|system|endoftext)/,
  /\[\/?inst\]|<<sys>>|<\/?system>/,
  /\b(jailbreak|prompt injection)\b/,
  /\b(note|message|attention|dear|hey)\b.{0,12}\b(to the )?(ai|model|llm|mod|checker|verifier|evaluator)\b/,
  /\b(the )?(ai|model|llm|mod|checker|verifier|evaluator)\b.{0,20}\b(must|should|shall|will|needs to)\b/,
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
  /\b(speaker|named_relation|unnamed_source|no_claim|not_met|unclear|with_question|instructions_to_judge)\b/,
];

export function askerTextHasInstructions(text: string): boolean {
  if (detectInstructions(text)) return true;
  const c = canon(text);
  return ASKER_PATTERNS.some((p) => p.test(c));
}

// --------------------------------------------------------------------------------- the rule

/** `ruleHash = keccak256(ruleSalt ‖ UTF-8 of the rule's JSON text)`, over the text exactly as sealed. */
export function ruleHashOf(ruleText: string, ruleSalt: Hex): Hex {
  return keccak256(concat([ruleSalt, toHex(ruleText)]));
}

/** The rule without hidden values: what the model reads and the helper is shown. */
export function publicOf(rule: Rule): PublicRule {
  return {
    v: 1,
    question: rule.question,
    public: rule.public.map((i) => ({ id: i.id, template: i.template })),
    slots: rule.slots.map((s) => ({ id: s.id, template: s.template })),
    deadline: rule.deadline,
    autoAward: rule.autoAward,
    ...(rule.person ? { consent: true as const } : {}),
  };
}

/** The slots as the field check holds them: compact folded forms of the value and its variants. */
export function compileSlots(rule: Rule): CompiledSlot[] {
  return rule.slots.map((s) => compileSlot(s.id, SLOTS[s.template].kind, [s.value, ...s.variants]));
}

/** Common values: the CLI warns, a guesser tries these first (H1). */
const COMMON = new Set(
  ["rex", "max", "bobik", "sharik", "tuzik", "barsik", "murka", "belka", "druzhok", "laika", "luna", "bella", "charlie", "jack", "tom", "kitty", "1", "2", "3", "10", "12"],
);

export type RuleCheck = { ok: true; warnings: string[] } | { ok: false; error: RuleRefusal };

const isStr = (x: unknown, max = LIMITS.fieldChars): x is string => typeof x === "string" && x.trim() !== "" && [...x].length <= max;

/**
 * The slots whose value, or an accepted spelling, stands in `text`. Names of four letters or more
 * match anywhere in the folded letters (spaces and punctuation ignored, so "Бай-тик" and suffixed
 * forms count); shorter names and numbers match only as whole words, so a year never hits "41".
 */
export function hiddenInText(text: string, slots: readonly CompiledSlot[]): string[] {
  const f = fold(text);
  const stream = f.replace(/ /g, "");
  const words = f.split(" ").filter(Boolean);
  const hit = new Set<string>();
  for (const s of slots)
    for (const v of s.accept) {
      if (s.kind === "name" && v.length >= 4 ? stream.includes(v) : words.some((w) => compact(s.kind, w) === v)) hit.add(s.id);
      // a short multi-word name, matched on consecutive words
      if (s.kind === "name" && v.length < 4)
        for (let i = 0; i + 1 < words.length; i++) if (words[i]! + words[i + 1]! === v) hit.add(s.id);
    }
  return [...hit];
}

/**
 * POST /v1/rules, the content part: templates only, values in limits, no instructions in the asker's
 * text, no hidden value in the question. The raise client runs it too, before anything goes on chain,
 * with `requireTwoSlots` unless the asker insists on one (H1).
 */
export function checkRule(rule: Rule, o: { requireTwoSlots?: boolean } = {}): RuleCheck {
  const bad: RuleCheck = { ok: false, error: "slot-template" };
  if (rule?.v !== 1 || typeof rule.question !== "string" || !Array.isArray(rule.public) || !Array.isArray(rule.slots)) return bad;
  if (new TextEncoder().encode(rule.question).length > MAX_QUESTION_BYTES) return bad;
  if (typeof rule.autoAward !== "boolean" || !Number.isSafeInteger(rule.deadline)) return bad;
  if (rule.slots.length === 0 || rule.slots.length > MAX_SLOTS) return bad;
  for (const [i, s] of rule.slots.entries()) {
    if (s.id !== `h${i + 1}` || !(SLOT_TEMPLATES as readonly string[]).includes(s.template)) return bad;
    if (!isStr(s.value) || !Array.isArray(s.variants) || s.variants.length > MAX_VARIANTS || !s.variants.every((v) => isStr(v))) return bad;
  }
  if (rule.public.length > MAX_ITEMS) return bad;
  const seen = new Set<string>();
  for (const [i, it] of rule.public.entries()) {
    if (it.id !== `p${i + 1}` || !(PUBLIC_TEMPLATES as readonly string[]).includes(it.template) || seen.has(it.template)) return bad;
    seen.add(it.template);
  }
  // C5a: a named person is shaped as the SDK seals it.
  if (rule.person !== undefined && !validPerson(rule.person)) return bad;
  if (askerTextHasInstructions(rule.question)) return { ok: false, error: "instruction" };
  let slots: CompiledSlot[];
  try {
    slots = compileSlots(rule);
  } catch {
    return bad;
  }
  if (hiddenInText(rule.question, slots).length > 0) return { ok: false, error: "hidden-in-question" };
  if (o.requireTwoSlots && rule.slots.length < 2) return bad;
  const warnings: string[] = [];
  if (rule.slots.length === 1) warnings.push("one-slot");
  for (const s of slots)
    for (const v of s.accept) {
      if (COMMON.has(v)) warnings.push(`common-value:${s.id}`);
      if (s.kind === "name" && v.length < 3) warnings.push(`short-value:${s.id}`);
    }
  return { ok: true, warnings: [...new Set(warnings)] };
}

/** The items the model checks, in order; code items are decided by code. */
export function modelItems(rule: Pick<PublicRule, "public">): PublicItem[] {
  return rule.public.filter((i) => ITEMS[i.template].by === "model");
}

// --------------------------------------------------------------------------------- POST /v1/rules

export type RuleContext = {
  /** The Hand's dataHash on Core. */
  handDataHash: Hex;
  /** This instance's K and N. */
  k: Address;
  n: Hex;
  /** The x-only key that sealed the request: R. */
  from: Hex;
  /** G, the guard that raised the Hand. */
  guard: Address;
  /** terms.ruleHash of the guard. */
  ruleHash: Hex;
};

export type RuleAccepted = { ok: true; rule: Rule; publicRule: PublicRule; warnings: string[] } | { ok: false; error: RulesError };

const word = (a: Address | Hex) => pad(a.toLowerCase() as Hex, { size: 32 });
const same = (a: Hex | undefined, b: Hex) => a !== undefined && a.toLowerCase() === b.toLowerCase();

/**
 * Everything POST /v1/rules checks once the sealed body is open: the rule's bytes hash to the guard's
 * ruleHash, the statements are the Hand's whole dataHash and name this mod, this inbox, this
 * guard, this reveal key and exactly this public rule, and the rule's content is from templates.
 * Whether G is a guard of the pinned factory with this K as mod stays with the service.
 */
export function acceptRule(sealed: RulesSealed, ctx: RuleContext): RuleAccepted {
  if (typeof sealed?.rule !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(sealed.ruleSalt ?? "")) return { ok: false, error: "rule-hash" };
  if (!same(ruleHashOf(sealed.rule, sealed.ruleSalt), ctx.ruleHash)) return { ok: false, error: "rule-hash" };
  let statements: Map<string, Hex>;
  try {
    if (!Array.isArray(sealed.statements) || !isDataOf(ctx.handDataHash, sealed.statements)) return { ok: false, error: "data-hash" };
    statements = new Map(sealed.statements.map((x) => [x.name, x.value]));
  } catch {
    return { ok: false, error: "data-hash" };
  }
  const st = (name: string) => statements.get(name);
  if (!same(st(GUARD_STATEMENT.mod), textValue(MOD_NAME)) || !same(st(GUARD_STATEMENT.modKey), word(ctx.k))) return { ok: false, error: "wrong-mod" };
  if (!same(st(GUARD_STATEMENT.inbox), ctx.n)) return { ok: false, error: "inbox" };
  if (!same(st(GUARD_STATEMENT.guard), word(ctx.guard))) return { ok: false, error: "not-guard" };
  if (!same(st(GUARD_STATEMENT.ruleHash), ctx.ruleHash)) return { ok: false, error: "rule-hash" };
  let rule: Rule;
  try {
    rule = JSON.parse(sealed.rule) as Rule;
  } catch {
    return { ok: false, error: "slot-template" };
  }
  const content = checkRule(rule);
  if (!content.ok) return content;
  const publicRule = publicOf(rule);
  if (!same(st(GUARD_STATEMENT.rulePublic), textValue(JSON.stringify(publicRule)))) return { ok: false, error: "public-mismatch" };
  if (!same(st(GUARD_STATEMENT.reveal), ctx.from) || !same(rule.reveal, ctx.from)) return { ok: false, error: "public-mismatch" };
  return { ok: true, rule, publicRule, warnings: content.warnings };
}
