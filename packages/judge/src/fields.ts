// S7: hidden facts are separate one-value fields, checked by code (READER §7.4, §12 decision 2 = A).
// The model never sees a hidden value and never decides a field.
import { fold, LIMITS } from "./sieve.ts";

export type SlotKind = "name" | "number";
export type FieldState = "all_right" | "wrong" | "not_given";
/** All slots right, any wrong, some right and the rest empty (H3: a fail), or none given. */
export type FieldsOutcome = "all_right" | "wrong" | "partial" | "not_given";

/** A slot as the enclave holds it: only compact folded forms of the accepted spellings. */
export type CompiledSlot = { id: string; kind: SlotKind; accept: ReadonlySet<string> };

/** One comparable form: folded, spaces and hyphens gone; a number keeps its digits without leading zeros. */
export function compact(kind: SlotKind, raw: string): string {
  const f = fold(raw).replace(/ /g, "");
  if (kind === "name") return f;
  // "№41", "кв. 41", "kv41", "041" -> "41"; "41a" stays "41a"
  const m = /^[a-z]*?0*(\d+[a-z]?)$/.exec(f);
  return m ? m[1]! : f;
}

export function compileSlot(id: string, kind: SlotKind, accepted: readonly string[]): CompiledSlot {
  const accept = new Set(accepted.map((v) => compact(kind, v)).filter((v) => v !== ""));
  if (accept.size === 0) throw new Error("E_SLOT_EMPTY");
  return { id, kind, accept };
}

export function checkField(slot: CompiledSlot, given: string | undefined): FieldState {
  if (given === undefined || given.trim() === "") return "not_given";
  if ([...given].length > LIMITS.fieldChars) return "wrong";
  const c = compact(slot.kind, given);
  if (c === "") return "not_given";
  return slot.accept.has(c) ? "all_right" : "wrong";
}

export type FieldsCheck = { perSlot: Record<string, FieldState>; outcome: FieldsOutcome };

export function checkFields(slots: readonly CompiledSlot[], fields: Readonly<Partial<Record<string, string>>>): FieldsCheck {
  const perSlot: Record<string, FieldState> = {};
  for (const s of slots) perSlot[s.id] = checkField(s, fields[s.id]);
  const v = Object.values(perSlot);
  const outcome: FieldsOutcome = v.some((x) => x === "wrong")
    ? "wrong"
    : v.every((x) => x === "all_right")
      ? "all_right"
      : v.every((x) => x === "not_given")
        ? "not_given"
        : "partial";
  return { perSlot, outcome };
}

/**
 * Distinct wrong values per Hand, in arrival order. Feeds the asker's card ("12 wrong guesses before
 * this one", api.ts `Card.wrongGuessesBefore`) and the autoAward switch (more than `limit` distinct
 * wrong values on one slot). Private to the asker.
 */
export class GuessLedger {
  private wrong = new Map<string, Set<string>>();
  constructor(
    private readonly slots: readonly CompiledSlot[],
    readonly limit = 10,
  ) {}

  /** Record one checked answer; returns the distinct wrong values, all slots, seen before it. */
  record(check: FieldsCheck, fields: Readonly<Partial<Record<string, string>>>): number {
    const before = this.wrongGuesses;
    for (const s of this.slots) {
      if (check.perSlot[s.id] !== "wrong") continue;
      const set = this.wrong.get(s.id) ?? new Set<string>();
      set.add(compact(s.kind, fields[s.id] ?? ""));
      this.wrong.set(s.id, set);
    }
    return before;
  }

  /** Distinct wrong values so far, all slots. */
  get wrongGuesses(): number {
    let n = 0;
    for (const s of this.wrong.values()) n += s.size;
    return n;
  }

  distinctWrong(slotId: string): number {
    return this.wrong.get(slotId)?.size ?? 0;
  }

  /** autoAward stays on only while no slot has seen more than `limit` distinct wrong values. */
  get autoAwardOk(): boolean {
    for (const s of this.wrong.values()) if (s.size > this.limit) return false;
    return true;
  }
}
