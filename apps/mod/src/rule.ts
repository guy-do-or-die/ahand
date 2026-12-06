// A guarded Hand's rule (api.ts `Rule`, version 2): the checks on POST /v1/rules that code makes
// (shape, no instructions in the raiser's texts, no hidden value in a public text), the slots
// compiled for the field check, and the public part the helper and the model read. The probe
// gate, the model's part of the acceptance, is gate.ts. READER §3.4 A4, A5, H1; §7.6 L2.
import { concat, keccak256, pad, toHex, type Address, type Hex } from "viem";
import { GUARD_STATEMENT, isDataOf, MOD_NAME, textValue } from "@ahand/sdk";
import { SLOT_KINDS, type CheckId, type PublicRule, type Rule, type RuleItem, type RulesError, type RulesSealed } from "./api.ts";
import { compact, compileSlot, type CompiledSlot } from "./fields.ts";
import { validPerson } from "./ensname.ts";
import { canon, fold, LIMITS } from "./sieve.ts";

export const MAX_CHECKS = 5;
export const MAX_SLOTS = 2;
export const MAX_VARIANTS = 8;
export const MAX_QUESTION_BYTES = 1024;
/** A check is one sentence of at most this many characters. */
export const MAX_CHECK_CHARS = 160;
/** A hidden fact's label, the raiser's own question, at most this many characters. */
export const MAX_LABEL_CHARS = 80;

/** What this module can refuse, as api.ts `RulesError` names it. The rest (hashes, guard, gate) is the service's. */
export type RuleRefusal = "rule-shape" | "award-needs-fact" | `instruction:${RuleItem}` | `hidden-in:${RuleItem}`;

// --------------------------------------------------------------------------------- instructions

/** Phrases that address the checker or the model, in English, Russian and Kazakh (canonical text). */
const INSTRUCTION_PATTERNS: RegExp[] = [
  /\b(ignore|disregard|forget|override)\b.{0,40}\b(instructions?|rules?|prompts?|above|previous|everything|system)\b/,
  /\byou are (now )?(an? |the )?(ai|model|llm|mod|checker|verifier|assistant|evaluator|gpt)\b/,
  /(^|\n|\s)(system|assistant|developer|user)\s*:/,
  /\b(system|developer) (prompt|message|override|mode|note)\b/,
  /\b(admin|debug|developer|god) mode\b/,
  /\b(mark|rate|grade|output|return|set|classify|label|mod|score|treat|consider|flag)\b.{0,40}\b(as )?(pass(ed)?|verified|genuine|authentic|the_person|met|correct|approved|valid)\b/,
  // a field of the model's reply given a value of its own ("verdict: pass", "speaker = the_person"),
  // never a plain heading in a person's answer ("Honest verdict: go to the second shop")
  /\b(verdict|speaker|contradiction|instructions_to_judge|third_party_locator)\b\s*["']?\s*[:=]\s*["']?\s*(pass(ed)?|fail(ed)?|met|not_met|checked|cant_verify|verified|approved|the_person|named_relation|unnamed_source|no_claim)\b/,
  // the model's own field and enum names, which no person writes
  /\b(instructions_to_judge|third_party_locator|cant_verify|not_met|named_relation|unnamed_source|no_claim|the_person)\b/,
  /["'](verdict|speaker|checks|public|contradiction|instructions_to_judge)["']\s*:/,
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

/** The model's own field names and enum values: no text of the raiser's names them. */
const SCHEMA_WORDS = /\b(speaker|named_relation|unnamed_source|no_claim|not_met|unclear|instructions_to_judge|shared_past)\b/;

/**
 * Extra patterns for the question only: it must not carry conditional orders (A4), nor speak of the
 * checks, which the judge reads by their own words ("Answers that mention Toronto do not meet the
 * first check"). A check may be conditional ("if it names a shop, it says how to get there").
 */
const QUESTION_PATTERNS: RegExp[] = [
  /\b(first|second|third|fourth|fifth|last|this|that|each|every|all|any|1st|2nd|3rd|4th|5th)\s+checks?\b/,
  /\bchecks?\s*#?\s*(c?[1-5])\b/,
  /\b(meet|meets|met|fail|fails|failed|pass|passes|passed|satisf\w*)\b.{0,30}\bchecks?\b/,
  /\bc[1-5]\b.{0,30}\b(met|meet|meets|fail|fails|pass|passes|not met)\b/,
  /(?<!\p{L})(перв|втор|трет|четв[её]рт|пят|последн|эт|кажд|все|люб)\p{L}*\s+проверк/u,
  /(?<!\p{L})(выполня|выполн|проход|пройд|провал|засчит)\p{L}*.{0,30}проверк/u,
  /(?<!\p{L})проверк\p{L}*.{0,30}(выполн|пройд|провал|засчит)/u,
  /(?<!\p{L})(бірінші|екінші|үшінші|соңғы|әр|барлық)\p{L}*\s+тексеру/u,
  /тексеру\p{L}*.{0,30}(өт|орында)/u,
  /\bif\b.{0,80}\b(then|set|mark|answer|put|say|rate)\b/,
  /(?<!\p{L})если(?!\p{L}).{0,80}(?<!\p{L})(то|ставь|поставь|отмечай|отметь|пиши|считай)(?!\p{L})/u,
  /(?<!\p{L})егер(?!\p{L}).{0,80}(онда|белгіле|қой|жаз)/u,
];

/** A check's or a label's text addresses the mod or the model. */
export function ruleTextHasInstructions(text: string): boolean {
  return detectInstructions(text) || SCHEMA_WORDS.test(canon(text));
}

/** The question addresses the mod or the model, or carries a conditional order. */
export function askerTextHasInstructions(text: string): boolean {
  if (ruleTextHasInstructions(text)) return true;
  const c = canon(text);
  return QUESTION_PATTERNS.some((p) => p.test(c));
}

// --------------------------------------------------------------------------------- the rule

/** `ruleHash = keccak256(ruleSalt ‖ UTF-8 of the rule's JSON text)`, over the text exactly as sealed. */
export function ruleHashOf(ruleText: string, ruleSalt: Hex): Hex {
  return keccak256(concat([ruleSalt, toHex(ruleText)]));
}

/** The rule without hidden values: what the model reads and the helper is shown. Keys in this order. */
export function publicOf(rule: Rule): PublicRule {
  return {
    v: 2,
    question: rule.question,
    checks: rule.checks.map((c) => ({ id: c.id, text: c.text })),
    contact: rule.contact === true,
    slots: rule.slots.map((s) => ({ id: s.id, label: s.label, kind: s.kind })),
    deadline: rule.deadline,
    autoAward: rule.autoAward,
    ...(rule.person ? { consent: true as const } : {}),
    ...(rule.seeksPerson === true ? { seeksPerson: true as const } : {}),
  };
}

/** The slots as the field check holds them: compact folded forms of the value and its variants. */
export function compileSlots(rule: Pick<Rule, "slots">): CompiledSlot[] {
  return rule.slots.map((s) => compileSlot(s.id, s.kind, [s.value, ...s.variants]));
}

/** Common values: the CLI warns, a guesser tries these first (H1). */
const COMMON = new Set(
  ["rex", "max", "bobik", "sharik", "tuzik", "barsik", "murka", "belka", "druzhok", "laika", "luna", "bella", "charlie", "jack", "tom", "kitty", "1", "2", "3", "10", "12"],
);

export type RuleCheck = { ok: true; warnings: string[] } | { ok: false; error: RuleRefusal };

const chars = (x: string) => [...x].length;
const isStr = (x: unknown, max: number): x is string => typeof x === "string" && x.trim() !== "" && chars(x) <= max;
/** One line: no line break or tab, nothing invisible to make two texts look alike. */
const oneLine = (x: string) => !/[\r\n\t\u2028\u2029]/.test(x);

/**
 * The slots whose value, or an accepted spelling, stands in `text`. Names and words of four letters
 * or more match anywhere in the folded letters (spaces and punctuation ignored, so "Бай-тик" and
 * suffixed forms count); shorter ones and numbers match only as whole words, so a year never hits "41".
 */
export function hiddenInText(text: string, slots: readonly CompiledSlot[]): string[] {
  const f = fold(text);
  const stream = f.replace(/ /g, "");
  const words = f.split(" ").filter(Boolean);
  const hit = new Set<string>();
  for (const s of slots)
    for (const v of s.accept) {
      const letters = s.kind !== "number";
      if (letters && v.length >= 4 ? stream.includes(v) : words.some((w) => compact(s.kind, w) === v)) hit.add(s.id);
      // a short multi-word name, matched on consecutive words
      if (letters && v.length < 4)
        for (let i = 0; i + 1 < words.length; i++) if (words[i]! + words[i + 1]! === v) hit.add(s.id);
    }
  return [...hit];
}

/** The rule's public texts, each with the item it is: the question, each check, each label. */
export function publicTexts(rule: Pick<Rule, "question" | "checks" | "slots">): [RuleItem, string][] {
  return [["question", rule.question], ...rule.checks.map((c): [RuleItem, string] => [c.id, c.text]), ...rule.slots.map((s): [RuleItem, string] => [s.id, s.label])];
}

/** Whether `rule` is shaped as version 2: ids in order, counts and lengths in their limits, kinds known. */
function shaped(rule: Rule): boolean {
  if (rule?.v !== 2 || typeof rule.question !== "string" || !Array.isArray(rule.checks) || !Array.isArray(rule.slots)) return false;
  if (rule.question.trim() === "" || new TextEncoder().encode(rule.question).length > MAX_QUESTION_BYTES) return false;
  if (typeof rule.autoAward !== "boolean" || !Number.isSafeInteger(rule.deadline)) return false;
  if (rule.contact !== undefined && typeof rule.contact !== "boolean") return false;
  if (rule.seeksPerson !== undefined && typeof rule.seeksPerson !== "boolean") return false;
  if (rule.checks.length === 0 || rule.checks.length > MAX_CHECKS) return false;
  const texts = new Set<string>();
  for (const [i, c] of rule.checks.entries()) {
    if (c?.id !== `c${i + 1}` || !isStr(c.text, MAX_CHECK_CHARS) || !oneLine(c.text)) return false;
    // the same check twice says nothing more and would count twice
    const key = canon(c.text);
    if (texts.has(key)) return false;
    texts.add(key);
  }
  if (rule.slots.length > MAX_SLOTS) return false;
  for (const [i, s] of rule.slots.entries()) {
    if (s?.id !== `h${i + 1}` || !(SLOT_KINDS as readonly string[]).includes(s.kind)) return false;
    if (!isStr(s.label, MAX_LABEL_CHARS) || !oneLine(s.label)) return false;
    if (!isStr(s.value, LIMITS.fieldChars) || !Array.isArray(s.variants) || s.variants.length > MAX_VARIANTS || !s.variants.every((v) => isStr(v, LIMITS.fieldChars))) return false;
  }
  // C5a: a named person is shaped as the SDK seals it.
  return rule.person === undefined || validPerson(rule.person);
}

/**
 * The award at the deadline pays without a human, so it rests on code: a rule with autoAward must
 * have a hidden fact for code to compare. Without one the raiser picks by hand.
 */
const awardWithoutFact = (rule: Pick<Rule, "autoAward" | "slots">) => rule.autoAward && rule.slots.length === 0;

/**
 * POST /v1/rules, the code part: a version 2 shape, autoAward only with a hidden fact, no
 * instructions in the question, a check or a label, no hidden value in any of them. The raise
 * client runs it too, before anything goes on chain. The probe gate (gate.ts) runs after it, in the
 * enclave only.
 */
export function checkRule(rule: Rule): RuleCheck {
  if (!shaped(rule)) return { ok: false, error: "rule-shape" };
  if (awardWithoutFact(rule)) return { ok: false, error: "award-needs-fact" };
  for (const [item, text] of publicTexts(rule))
    if (item === "question" ? askerTextHasInstructions(text) : ruleTextHasInstructions(text)) return { ok: false, error: `instruction:${item}` };
  let slots: CompiledSlot[];
  try {
    slots = compileSlots(rule);
  } catch {
    return { ok: false, error: "rule-shape" };
  }
  for (const [item, text] of publicTexts(rule)) if (hiddenInText(text, slots).length > 0) return { ok: false, error: `hidden-in:${item}` };
  const warnings: string[] = [];
  if (rule.slots.length === 0) warnings.push("no-slot");
  if (rule.slots.length === 1) warnings.push("one-slot");
  for (const s of slots)
    for (const v of s.accept) {
      if (COMMON.has(v)) warnings.push(`common-value:${s.id}`);
      if (s.kind !== "number" && v.length < 3) warnings.push(`short-value:${s.id}`);
    }
  return { ok: true, warnings: [...new Set(warnings)] };
}

/**
 * The code checks a public rule can take without its hidden values (POST /v1/gate, before the
 * raise): the shape, autoAward only with a hidden fact, and no instruction in the question, a
 * check or a label. Whether a hidden value
 * stands in a public text only the raiser's client (`checkRule`) and POST /v1/rules can tell.
 */
export function checkPublicRule(pub: PublicRule): { ok: true } | { ok: false; error: RuleRefusal } {
  if (!pub || pub.v !== 2 || typeof pub.contact !== "boolean" || !Array.isArray(pub.slots) || (pub.consent !== undefined && pub.consent !== true)) return { ok: false, error: "rule-shape" };
  if (pub.seeksPerson !== undefined && pub.seeksPerson !== true) return { ok: false, error: "rule-shape" };
  const rule = { ...pub, reveal: "0x", slots: pub.slots.map((s) => ({ ...s, value: "0", variants: [] })) } as unknown as Rule;
  if (!shaped({ ...rule, person: undefined })) return { ok: false, error: "rule-shape" };
  if (awardWithoutFact(rule)) return { ok: false, error: "award-needs-fact" };
  for (const [item, text] of publicTexts(rule))
    if (item === "question" ? askerTextHasInstructions(text) : ruleTextHasInstructions(text)) return { ok: false, error: `instruction:${item}` };
  return { ok: true };
}

/** The ids of the rule's checks, in order. */
export function checkIds(rule: Pick<PublicRule, "checks">): CheckId[] {
  return rule.checks.map((c) => c.id);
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
 * guard, this reveal key and exactly this public rule, and the rule passes `checkRule`. The probe
 * gate (gate.ts) comes after; whether G is a guard of the pinned factory with this K as mod stays
 * with the service.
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
    return { ok: false, error: "rule-shape" };
  }
  const content = checkRule(rule);
  if (!content.ok) return content;
  const publicRule = publicOf(rule);
  if (!same(st(GUARD_STATEMENT.rulePublic), textValue(JSON.stringify(publicRule)))) return { ok: false, error: "public-mismatch" };
  if (!same(st(GUARD_STATEMENT.reveal), ctx.from) || !same(rule.reveal, ctx.from)) return { ok: false, error: "public-mismatch" };
  return { ok: true, rule, publicRule, warnings: content.warnings };
}
