// Rules against leakage through the card (READER §7.6): the L4 self-check before a card is issued,
// and the L3 bound on what an answer can steer into its card, counted by enumerating the verdict
// function. A card is a fixed vector: each check three states, the contact two, the facts two, who
// speaks four, and a few reasons; the SDK's `disclosureBits` is the bound the helper is shown.
import { DISCLOSURE_CAP_BITS, disclosureBits } from "@ahand/sdk";
import type { Card, CheckId } from "./api.ts";
import { CHECK_STATES, CONTACTS, INSTRUCTIONS, SPEAKERS, THIRD_PARTY, type CodeFacts, type Observation } from "./observe.ts";
import { REASONS, VERDICTS, vocabulary, type Reason } from "./phrases.ts";
import { LIMITS, canon, fold } from "./sieve.ts";
import { decide, needsModel, type CardShape } from "./verdict.ts";
import type { FieldsOutcome } from "./fields.ts";

export { DISCLOSURE_CAP_BITS, disclosureBits };

/** A card's keys, in this order. No model receipt: a string from the model's gateway, which reads the answer, never rides on a card (it goes with the reveal). */
const KEYS = ["giveHash", "verdict", "checks", "met", "contact", "facts", "speaker", "reasons", "consent", "hops", "copies", "wrongGuessesBefore", "order", "mode"];
const REQUIRED = ["giveHash", "verdict", "reasons", "hops", "copies", "wrongGuessesBefore", "order", "mode"];
const MODES = ["code-only", "model"];
const CONSENTS = ["match", "mismatch", "none"];
const CHECK_IDS = ["c1", "c2", "c3", "c4", "c5"] as const satisfies readonly CheckId[];
const MAX_COUNT = 1_000_000;

const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Words a card may contain: the phrase table, its codes, its keys and the check ids. */
const ALLOWED = (() => {
  const a = vocabulary();
  for (const w of [...KEYS, ...REASONS, ...VERDICTS, ...CHECK_STATES, ...SPEAKERS, ...MODES, ...CONSENTS, ...CHECK_IDS, "true", "false"].flatMap(words)) a.add(w);
  return a;
})();

function answerTokens(text: string, fields: Readonly<Partial<Record<string, string>>>): Set<string> {
  const t = new Set<string>();
  for (const src of [text, ...Object.values(fields).filter((x): x is string => x !== undefined)])
    for (const w of [...words(canon(src)), ...words(fold(src))]) if (w.length >= 4 && !/^\d+$/.test(w)) t.add(w);
  return t;
}

const isOf = (list: readonly string[], x: unknown) => typeof x === "string" && list.includes(x);

/**
 * L4. Returns every violation; an empty list means the card may be issued. With `shape` (the
 * rule's check ids, whether it asks a contact, how many hidden facts) the vector must be exactly
 * the rule's: no check it does not have, no contact or facts it does not ask.
 */
export function checkCard(card: Card, answer?: { text: string; fields?: Readonly<Partial<Record<string, string>>> }, shape?: CardShape): string[] {
  const v: string[] = [];
  const c = card as unknown as Record<string, unknown>;
  const keys = Object.keys(c);
  for (const k of keys) if (!KEYS.includes(k)) v.push(`key:${k}`);
  for (const k of REQUIRED) if (!(k in c)) v.push(`missing:${k}`);
  const known = keys.filter((k) => KEYS.includes(k));
  if (known.some((k, i) => i > 0 && KEYS.indexOf(k) < KEYS.indexOf(known[i - 1]!))) v.push("key-order");
  if (!(typeof c.giveHash === "string" && /^0x[0-9a-f]{64}$/.test(c.giveHash))) v.push("giveHash");
  if (!isOf(VERDICTS, c.verdict)) v.push("verdict");
  const shown = c.verdict === "checked";
  // the reasons: none on a shown vector, one on a fail or can't verify
  if (!Array.isArray(c.reasons) || c.reasons.some((r) => !isOf(REASONS, r))) v.push("reasons");
  else if (shown ? c.reasons.length !== 0 : c.reasons.length > 1 || (c.verdict === "cant_verify" && c.reasons.length !== 1)) v.push("reasons-verdict");
  // the checks: every one a state, ids in order, with the count met; only on a checked card (or one a consent turned to fail)
  if ("checks" in c) {
    const ch = c.checks as Record<string, unknown>;
    const ids = ch && typeof ch === "object" && !Array.isArray(ch) ? Object.keys(ch) : null;
    if (!ids || ids.length === 0 || ids.some((id, i) => id !== CHECK_IDS[i]) || ids.some((id) => !isOf(CHECK_STATES, ch[id]))) v.push("checks");
    else if (shape && (ids.length !== shape.checks.length || ids.some((id, i) => id !== shape.checks[i]))) v.push("checks-rule");
    if (c.verdict === "cant_verify") v.push("checks-verdict");
    if (ids && c.met !== ids.filter((id) => ch[id] === "met").length) v.push("met");
  } else if (shown) v.push("missing:checks");
  else if ("met" in c) v.push("met");
  for (const k of ["contact", "facts"] as const) if (k in c && typeof c[k] !== "boolean") v.push(k);
  // a checked card is read by the model only with every hidden fact right
  if (shown && c.facts === false) v.push("facts-verdict");
  if (shape && c.verdict !== "fail") {
    if ("contact" in c !== shape.contact) v.push("contact-rule");
    if ("facts" in c !== shape.slots > 0) v.push("facts-rule");
  }
  if ("speaker" in c ? !isOf(SPEAKERS, c.speaker) || c.verdict === "cant_verify" : shown) v.push("speaker");
  if ("consent" in c && !isOf(CONSENTS, c.consent)) v.push("consent");
  if (!isOf(MODES, c.mode)) v.push("mode");
  const count = (k: string, lo: number, hi: number) => {
    const n = c[k];
    if (!(typeof n === "number" && Number.isSafeInteger(n) && n >= lo && n <= hi)) v.push(`count:${k}`);
  };
  count("hops", 0, LIMITS.routeHops);
  count("copies", 1, MAX_COUNT);
  count("wrongGuessesBefore", 0, MAX_COUNT);
  count("order", 1, MAX_COUNT);
  // every word is from the table; digits only as counters
  const { giveHash: _g, ...rest } = c;
  const cw = words(JSON.stringify(rest));
  for (const w of cw) if (!ALLOWED.has(w) && !/^\d{1,7}$/.test(w)) v.push(`word:${w}`);
  if (answer) {
    const toks = answerTokens(answer.text, answer.fields ?? {});
    const all = new Set(cw);
    for (const t of toks) if (!ALLOWED.has(t) && all.has(t)) v.push(`answer-token:${t}`);
  }
  return [...new Set(v)];
}

/** Throws E_CARD_LEAK: nothing is issued and the service raises its alarm. */
export function assertCardSafe(card: Card, answer?: { text: string; fields?: Readonly<Partial<Record<string, string>>> }, shape?: CardShape): void {
  const v = checkCard(card, answer, shape);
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
 * L3, counted rather than estimated: log2 of the number of distinct card contents (verdict, the
 * checks' vector, contact, facts, who speaks, reasons, and the consent on a rule that names a
 * person) an answer can produce, over every input the verdict function takes, for a rule of this
 * shape. Counters (order, hops, copies, wrong guesses) are reported apart: they do not come from
 * the answer's content. The SDK's `disclosureBits` must bound it.
 */
export function contentBits(shape: CardShape, consent = false): { bits: number; outcomes: number } {
  const seen = new Set<string>();
  const obsAll: Observation[] = [];
  for (const [speaker, instr, third, ...states] of product<string>([[...SPEAKERS], [...INSTRUCTIONS], [...THIRD_PARTY], ...shape.checks.map(() => [...CHECK_STATES])]))
    obsAll.push({
      speaker: speaker as Observation["speaker"],
      instructions_to_judge: instr as Observation["instructions_to_judge"],
      third_party_locator: third as Observation["third_party_locator"],
      checks: Object.fromEntries(shape.checks.map((id, i) => [id, states[i] as Observation["checks"][CheckId]])),
    });
  const fieldsAll: FieldsOutcome[] = shape.slots > 0 ? ["all_right", "wrong", "partial", "not_given"] : ["all_right"];
  const key = (d: ReturnType<typeof decide>, cs: string) =>
    JSON.stringify([d.verdict, d.checks ?? null, d.met ?? null, d.contact ?? null, d.facts ?? null, d.speaker ?? null, d.reasons, cs]);
  for (const committed of [true, false])
    for (const fields of fieldsAll)
      for (const instructions of [true, false])
        for (const thirdParty of [true, false])
          for (const contact of CONTACTS) {
            const code: CodeFacts = { contact, instructions, thirdParty };
            const base = { committed, fields, code, shape };
            const runs: (Observation[] | null)[] = needsModel(base) ? [null, ...obsAll.map((o) => [o]), [obsAll[0]!, obsAll[obsAll.length - 1]!]] : [null];
            for (const observations of runs) {
              const d = decide({ ...base, observations });
              for (const cs of consent ? CONSENTS : [""]) seen.add(key(d, cs));
            }
            seen.add(key(decide({ ...base, observations: null, modelFailed: true }), ""));
          }
  return { bits: Math.log2(seen.size), outcomes: seen.size };
}

export type { Reason };
