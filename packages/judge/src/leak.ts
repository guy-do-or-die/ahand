// Rules against leakage through the card (READER §7.6): the L4 self-check before a card is issued,
// and the L3 bound on what an answer can steer into its card, counted by enumerating the verdict function.
import type { Card, PublicItemId } from "./api.ts";
import { CONTACTS, ITEM_STATES, SPEAKERS, CONTRADICTIONS, INSTRUCTIONS, type CodeFacts, type Observation } from "./observe.ts";
import { REASONS, VERDICTS, vocabulary, type Reason } from "./phrases.ts";
import { LIMITS, canon, fold } from "./sieve.ts";
import { decide, needsModel } from "./verdict.ts";
import type { FieldsOutcome } from "./fields.ts";

const KEYS = ["giveHash", "verdict", "reasons", "contact", "consent", "hops", "copies", "wrongGuessesBefore", "order", "mode", "receipt"];
const REQUIRED = ["giveHash", "verdict", "reasons", "contact", "hops", "copies", "wrongGuessesBefore", "order", "mode"];
const MODES = ["code-only", "model"];
const CONSENTS = ["match", "mismatch", "none"];
const MAX_COUNT = 1_000_000;
const PASS_REASONS = new Set<Reason>(["facts_right", "speaker_self", "speaker_relation", "speaker_unnamed", "speaker_none", "code_only"]);

const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Words a card may contain: the phrase table, its codes and its keys. */
const ALLOWED = (() => {
  const a = vocabulary();
  for (const w of [...KEYS, ...REASONS, ...VERDICTS, ...CONTACTS, ...MODES, ...CONSENTS].flatMap(words)) a.add(w);
  return a;
})();

function answerTokens(text: string, fields: Readonly<Partial<Record<string, string>>>): Set<string> {
  const t = new Set<string>();
  for (const src of [text, ...Object.values(fields).filter((x): x is string => x !== undefined)])
    for (const w of [...words(canon(src)), ...words(fold(src))]) if (w.length >= 4 && !/^\d+$/.test(w)) t.add(w);
  return t;
}

/** L4. Returns every violation; an empty list means the card may be issued. */
export function checkCard(card: Card, answer?: { text: string; fields?: Readonly<Partial<Record<string, string>>> }): string[] {
  const v: string[] = [];
  const c = card as unknown as Record<string, unknown>;
  for (const k of Object.keys(c)) if (!KEYS.includes(k)) v.push(`key:${k}`);
  for (const k of REQUIRED) if (!(k in c)) v.push(`missing:${k}`);
  if (!(typeof c.giveHash === "string" && /^0x[0-9a-f]{64}$/.test(c.giveHash))) v.push("giveHash");
  if (!(VERDICTS as readonly string[]).includes(c.verdict as string)) v.push("verdict");
  if (!Array.isArray(c.reasons) || c.reasons.some((r) => !(REASONS as readonly string[]).includes(r))) v.push("reasons");
  else if (new Set(c.reasons).size !== c.reasons.length || c.reasons.length > 4) v.push("reasons-shape");
  else if (c.verdict === "pass" && (c.reasons as Reason[]).some((r) => !PASS_REASONS.has(r))) v.push("reasons-verdict");
  if (!(CONTACTS as readonly string[]).includes(c.contact as string)) v.push("contact");
  if ("consent" in c && !CONSENTS.includes(c.consent as string)) v.push("consent");
  if (!MODES.includes(c.mode as string)) v.push("mode");
  if ("receipt" in c && !(typeof c.receipt === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(c.receipt))) v.push("receipt");
  const count = (k: string, lo: number, hi: number) => {
    const n = c[k];
    if (!(typeof n === "number" && Number.isSafeInteger(n) && n >= lo && n <= hi)) v.push(`count:${k}`);
  };
  count("hops", 0, LIMITS.routeHops);
  count("copies", 1, MAX_COUNT);
  count("wrongGuessesBefore", 0, MAX_COUNT);
  count("order", 1, MAX_COUNT);
  // every word outside the receipt is from the table; digits only as counters
  const { receipt: _r, giveHash: _g, ...rest } = c;
  const cw = words(JSON.stringify(rest));
  for (const w of cw) if (!ALLOWED.has(w) && !/^\d{1,7}$/.test(w)) v.push(`word:${w}`);
  if (answer) {
    const toks = answerTokens(answer.text, answer.fields ?? {});
    const all = new Set(words(JSON.stringify(rest)));
    for (const t of toks) if (!ALLOWED.has(t) && all.has(t)) v.push(`answer-token:${t}`);
  }
  return [...new Set(v)];
}

/** Throws E_CARD_LEAK: nothing is issued and the service raises its alarm. */
export function assertCardSafe(card: Card, answer?: { text: string; fields?: Readonly<Partial<Record<string, string>>> }): void {
  const v = checkCard(card, answer);
  if (v.length) throw new Error("E_CARD_LEAK " + v.join(","));
}

function* product<T>(lists: T[][]): Generator<T[]> {
  if (lists.length === 0) {
    yield [];
    return;
  }
  for (const h of lists[0]!) for (const t of product(lists.slice(1))) yield [h, ...t];
}

/**
 * L3, counted rather than estimated: log2 of the number of distinct (verdict, reasons, contact)
 * an answer can produce, over every input the verdict function takes, for a rule with `codeItems`
 * code-decided and `modelItems` model-decided public items. Counters (order, hops, copies, wrong
 * guesses) are reported apart: they do not come from the answer's content.
 */
export function contentBits(codeItems: number, modelItems: number, consent = false): { bits: number; outcomes: number } {
  const seen = new Set<string>();
  const codeIds = Array.from({ length: codeItems }, (_, i) => `p${i + 1}` as PublicItemId);
  const modelIds = Array.from({ length: modelItems }, (_, i) => `p${codeItems + i + 1}` as PublicItemId);
  const fieldsAll: FieldsOutcome[] = ["all_right", "wrong", "partial", "not_given"];
  const obsAll: Observation[] = [];
  for (const [speaker, contradiction, instr, ...items] of product<string>([
    [...SPEAKERS],
    [...CONTRADICTIONS],
    [...INSTRUCTIONS],
    ...modelIds.map(() => [...ITEM_STATES]),
  ]))
    obsAll.push({
      speaker: speaker as Observation["speaker"],
      contradiction: contradiction as Observation["contradiction"],
      instructions_to_judge: instr as Observation["instructions_to_judge"],
      public: Object.fromEntries(modelIds.map((id, i) => [id, items[i] as "met" | "not_met" | "unclear"])),
    });
  for (const committed of [true, false])
    for (const fields of fieldsAll)
      for (const instructions of [true, false])
        for (const codeStates of product<"met" | "not_met">(codeIds.map(() => ["met", "not_met"])))
          for (const contact of CONTACTS) {
            const code: CodeFacts = { contact, instructions, items: Object.fromEntries(codeIds.map((id, i) => [id, codeStates[i]!])) };
            const base = { committed, fields, code };
            const runs: (Observation[] | null)[] = needsModel(base) ? [null, ...obsAll.map((o) => [o]), [obsAll[0]!, obsAll[obsAll.length - 1]!]] : [null];
            for (const observations of runs) {
              const d = decide({ ...base, observations });
              for (const cs of consent ? CONSENTS : [""]) seen.add(`${d.verdict}|${d.reasons.join(",")}|${contact}|${cs}`);
            }
            const f = decide({ ...base, observations: null, modelFailed: true });
            seen.add(`${f.verdict}|${f.reasons.join(",")}|${contact}|`);
          }
  return { bits: Math.log2(seen.size), outcomes: seen.size };
}
