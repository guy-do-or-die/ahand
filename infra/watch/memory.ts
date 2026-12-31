/**
 * What one look leaves for the next, in one small JSON file: Core's books (money.ts), the day's
 * flows, and the troubles going on, so that each rings once and its end is told. It is only a
 * saving: without it the books are counted again from the chain, and a trouble already told is
 * known by its open issue. How far money had gone is not known then, so that rings once more.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { Found } from "./found.ts";
import { NO_SPARE, RARE, lastsOf, looksOf } from "./marks.ts";
import type { Books, Flow } from "./money.ts";
import type { Kept } from "./services.ts";

/** A check that does not hold, or has only just begun to hold again. */
export interface Trouble {
  /** When it was first seen. */
  since: string;
  /** Looks in a row at which it did not hold, until it rang; looks in a row at which it held since. */
  bad: number;
  good: number;
  rung: boolean;
  /** The separate troubles going on and how far each had gone when it was last told, or less when it has shrunk since (`Found.marks`). */
  marks: Record<string, number>;
}

export interface Memory {
  version: 1;
  books?: Books;
  flows: Flow[];
  kept?: Kept;
  /** When the last look was told. */
  at?: string;
  troubles: Record<string, Trouble>;
}

export const emptyMemory = (): Memory => ({ version: 1, flows: [], troubles: {} });

/** The memory in `file`; undefined when it is absent or unreadable. */
export function readMemory(file: string): Memory | undefined {
  if (!existsSync(file)) return undefined;
  try {
    const memory = JSON.parse(readFileSync(file, "utf8")) as Memory;
    return memory.version === 1 && Array.isArray(memory.flows) && typeof memory.troubles === "object" ? memory : undefined;
  } catch {
    return undefined;
  }
}

/** Written beside and moved into place, so a run that is cut short leaves the memory before it. */
export function writeMemory(file: string, memory: Memory): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.new`, JSON.stringify(memory));
  renameSync(`${file}.new`, file);
}

export interface Told {
  troubles: Record<string, Trouble>;
  /** What rings now: a check that failed its looks and for its time, or one that rang and has a new separate trouble or an old one gone further. */
  ring: Found[];
  /** What rang and holds again, or is no longer looked at. */
  over: string[];
}

/** A trouble is over after this many good looks, or after as many as it took to ring when that is fewer. */
const GOOD_LOOKS = 2;

/** Minutes from one moment to another; without end when either is not a moment, so that a broken memory delays no ring. */
function minutesBetween(from: string, to: string): number {
  const minutes = (Date.parse(to) - Date.parse(from)) / 60_000;
  return Number.isNaN(minutes) ? Infinity : minutes;
}

/**
 * What failed at this look, did not ring and need not wait for the next one: worth a second look in
 * the same run. `before` is when the last look was, `troubles` what is remembered after this one.
 */
export const inDoubt = (found: readonly Found[], troubles: Record<string, Trouble>, before: string | undefined, now: string): string[] =>
  before !== undefined && minutesBetween(before, now) <= RARE ? [] : found.filter(({ check, holds }) => holds === false && NO_SPARE.has(check) && !troubles[check]?.rung).map(({ check }) => check);

/**
 * What to tell, from what was found, the troubles remembered and the checks whose issue is open.
 * A check that could not be looked at changes nothing: it neither rings nor ends.
 */
export function decide(found: readonly Found[], before: Record<string, Trouble>, open: ReadonlySet<string>, now: string): Told {
  const troubles: Record<string, Trouble> = {};
  const ring: Found[] = [];
  const over: string[] = [];
  for (const each of found) {
    const was = before[each.check] ?? (open.has(each.check) ? { since: now, bad: 0, good: 0, rung: true, marks: {} } : undefined);
    if (each.holds === undefined) {
      if (was) troubles[each.check] = was;
    } else if (each.holds) {
      if (!was?.rung) continue;
      const good = was.good + 1;
      if (good >= Math.min(GOOD_LOOKS, looksOf(each.check))) over.push(each.check);
      else troubles[each.check] = { ...was, good };
    } else {
      const trouble: Trouble = { ...(was ?? { since: now, bad: 0, rung: false, marks: {} }), good: 0 };
      const marks = Object.entries(each.marks ?? {});
      if (!trouble.rung) trouble.bad += 1;
      if (trouble.rung ? marks.some(([mark, far]) => far > (trouble.marks[mark] ?? -1)) : trouble.bad >= (each.looks ?? looksOf(each.check)) && minutesBetween(trouble.since, now) >= lastsOf(each.check)) {
        ring.push(each);
        trouble.rung = true;
      }
      // One that is gone rings anew when it comes back, and one that shrank when it grows again; a single step down may be a wavering.
      trouble.marks = Object.fromEntries(marks.map(([mark, far]) => [mark, far === (trouble.marks[mark] ?? 0) - 1 ? far + 1 : far]));
      troubles[each.check] = trouble;
    }
  }
  const looked = new Set(found.map((each) => each.check));
  // A part that broke made none of its checks: only a run that made them all can say one is gone.
  const broke = found.some((each) => each.check.startsWith("watcher:"));
  for (const [check, was] of Object.entries(before)) {
    if (looked.has(check)) continue;
    if (broke) troubles[check] = was;
    else if (was.rung) over.push(check);
  }
  return { troubles, ring, over };
}
