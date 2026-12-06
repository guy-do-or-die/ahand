// Ranking (READER §7.5): verdict (pass, partial, can't verify, fail), then the named person's consent
// (C5a), then more checks met, then the code's contact, then who speaks (the person > a relation >
// others), then earlier arrival. "Can't verify" and "fail" go by arrival only (H9). Code only, no model scores.
import type { Card, Speaker } from "./api.ts";

const VERDICT_RANK = { pass: 0, partial: 1, cant_verify: 2, fail: 3 } as const;
const SPEAKER_RANK: Record<Speaker, number> = { the_person: 0, named_relation: 1, unnamed_source: 2, no_claim: 2 };

const met = (c: Card) => Object.values(c.checks ?? {}).filter((s) => s === "met").length;

export function compareCards(a: Card, b: Card): number {
  const v = VERDICT_RANK[a.verdict] - VERDICT_RANK[b.verdict];
  if (v !== 0) return v;
  if (a.verdict === "pass" || a.verdict === "partial") {
    // C5a: on a rule that names a person, the answer the person signed comes first.
    const m = (a.consent === "match" ? 0 : 1) - (b.consent === "match" ? 0 : 1);
    if (m !== 0) return m;
    const k = met(b) - met(a);
    if (k !== 0) return k;
    const c = (a.contact === false ? 1 : 0) - (b.contact === false ? 1 : 0);
    if (c !== 0) return c;
    const s = SPEAKER_RANK[a.speaker ?? "no_claim"] - SPEAKER_RANK[b.speaker ?? "no_claim"];
    if (s !== 0) return s;
  }
  return a.order - b.order;
}

export function rankCards<T extends Card>(cards: readonly T[]): T[] {
  return [...cards].sort(compareCards);
}
