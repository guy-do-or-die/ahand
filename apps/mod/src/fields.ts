// S7: hidden facts are separate one-value fields, checked by code (READER §7.4, §12 decision 2 = A).
// The model never sees a hidden value and never decides a field.
import type { SlotKind } from "./api.ts";
import { fold, LIMITS } from "./sieve.ts";

export type { SlotKind };
export type FieldState = "all_right" | "wrong" | "not_given";
/** All slots right, any wrong, some right and the rest empty (H3: a fail), or none given. */
export type FieldsOutcome = "all_right" | "wrong" | "partial" | "not_given";

/** A slot as the enclave holds it: only compact folded forms of the accepted spellings. */
export type CompiledSlot = { id: string; kind: SlotKind; accept: ReadonlySet<string> };

/**
 * One comparable form: folded (NFKC, case, marks, Cyrillic and Kazakh to Latin), spaces and
 * punctuation gone; a number keeps its digits without leading zeros. A word compares as a name
 * does: the kind tells the helper what is asked, not how to spell it.
 */
export function compact(kind: SlotKind, raw: string): string {
  const f = fold(raw).replace(/ /g, "");
  if (kind !== "number") return f;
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
 * Wrong answers per Hand, in arrival order: an answer with any slot wrong counts once, whether or
 * not its value was guessed before. Feeds the asker's card ("12 wrong guesses before this one",
 * api.ts `Card.wrongGuessesBefore`), and through it the award at the deadline (cards.ts
 * `AWARD_WRONG_BEFORE`). Counts only: no wrong value is kept. Private to the asker.
 */
export class GuessLedger {
  private wrong = 0;
  private bySlot = new Map<string, number>();
  constructor(private readonly slots: readonly CompiledSlot[]) {}

  /** The slots each wrong answer had wrong, by the key `record` was given: what `forget` takes back. */
  private byKey = new Map<string, string[]>();

  /** Record one checked answer; returns the wrong answers that came before it. `key`: the answer's, for `forget`. */
  record(check: FieldsCheck, _fields?: Readonly<Partial<Record<string, string>>>, key?: string): number {
    const before = this.wrong;
    const wrong: string[] = [];
    for (const s of this.slots) {
      if (check.perSlot[s.id] !== "wrong") continue;
      this.bySlot.set(s.id, (this.bySlot.get(s.id) ?? 0) + 1);
      wrong.push(s.id);
    }
    if (wrong.length) {
      this.wrong++;
      if (key !== undefined) this.byKey.set(key, wrong);
    }
    return before;
  }

  /** Takes back the wrong answer recorded under `key` (one a revision replaced); whether there was one. */
  forget(key: string): boolean {
    const wrong = this.byKey.get(key);
    if (!wrong) return false;
    this.byKey.delete(key);
    this.wrong--;
    for (const id of wrong) this.bySlot.set(id, (this.bySlot.get(id) ?? 1) - 1);
    return true;
  }

  /** Wrong answers so far, all slots. */
  get wrongGuesses(): number {
    return this.wrong;
  }

  /** Wrong answers so far with this slot wrong. */
  wrongOn(slotId: string): number {
    return this.bySlot.get(slotId) ?? 0;
  }
}
