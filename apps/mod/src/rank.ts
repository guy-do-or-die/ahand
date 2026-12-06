// Ranking (READER §7.5): checked cards first, then can't verify, then fail. Among checked cards the
// named person's consent (C5a), then more checks met, then the code's contact, then who speaks (the
// person > a relation > others), then earlier arrival. "Can't verify" and "fail" go by arrival only
// (H9). Code only, no model scores.
import type { Card, Speaker } from "./api.ts";

const VERDICT_RANK = { checked: 0, cant_verify: 1, fail: 2 } as const;
const SPEAKER_RANK: Record<Speaker, number> = { the_person: 0, named_relation: 1, unnamed_source: 2, no_claim: 2 };

const met = (c: Card) => c.met ?? 0;

export function compareCards(a: Card, b: Card): number {
  const v = VERDICT_RANK[a.verdict] - VERDICT_RANK[b.verdict];
  if (v !== 0) return v;
  if (a.verdict === "checked") {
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
