// Ranking (READER §7.5): verdict, then the named person's consent (C5a), then who speaks (the person > a relation > others), then a contact,
// then earlier arrival. "Can't verify" and "fail" go by arrival only (H9). Code only, no model scores.
import type { Card, Reason } from "./api.ts";

const VERDICT_RANK = { pass: 0, cant_verify: 1, fail: 2 } as const;

function speakerRank(reasons: readonly Reason[]): number {
  if (reasons.includes("speaker_self")) return 0;
  if (reasons.includes("speaker_relation")) return 1;
  return 2;
}

export function compareCards(a: Card, b: Card): number {
  const v = VERDICT_RANK[a.verdict] - VERDICT_RANK[b.verdict];
  if (v !== 0) return v;
  if (a.verdict === "pass") {
    // C5a: on a rule that names a person, the answer the person signed comes first.
    const m = (a.consent === "match" ? 0 : 1) - (b.consent === "match" ? 0 : 1);
    if (m !== 0) return m;
    const s = speakerRank(a.reasons) - speakerRank(b.reasons);
    if (s !== 0) return s;
    const c = (a.contact === "none" ? 1 : 0) - (b.contact === "none" ? 1 : 0);
    if (c !== 0) return c;
  }
  return a.order - b.order;
}

export function rankCards<T extends Card>(cards: readonly T[]): T[] {
  return [...cards].sort(compareCards);
}
