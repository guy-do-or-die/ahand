/**
 * Whether each relay has answered a read of an inbox. "No answers yet" is true only after one.
 * The transport of packages/deliver says it for each key it listens on (`onRelay`): read once a
 * relay sent everything it keeps for the key and no answer of it was cut short by a limit (a full
 * answer is read again page by page, transport.ts), failed when the relay could not be reached,
 * dropped the connection first, or keeps more for the key than its pages carry. A read that
 * happened stays one: a relay that drops the connection later is reconnected by the transport, and
 * has already said what it kept.
 */
import type { RelayRead } from "@ahand/deliver";

export interface ReadMarks {
  /** Relays that answered a read of this inbox in full. */
  read: number;
  /** Relays that could not be reached, dropped the connection before answering in full, or cut their answer. */
  failed: number;
}

export interface ReadBook {
  /** Starts keeping marks for an inbox key (hex, with or without 0x). */
  expect(inbox: string): void;
  /** What the transport said of one relay's read of an inbox key (its `onRelay`). */
  mark(inbox: string, read: RelayRead): void;
  /** Undefined for a key that was never expected. */
  marksOf(inbox: string): ReadMarks | undefined;
  /** Stops keeping marks for an inbox key: a later read of it starts from nothing. */
  forget(inbox: string): void;
}

const bare = (key: string) => key.replace(/^0x/i, "").toLowerCase();

/** A book of reads; `onChange` is called whenever a mark changes. */
export function readBook(onChange: () => void): ReadBook {
  // inbox key → relay → how its read stands.
  const marks = new Map<string, Map<string, "read" | "failed">>();
  return {
    expect(inbox) {
      if (!marks.has(bare(inbox))) marks.set(bare(inbox), new Map());
    },
    mark(inbox, read) {
      const of = marks.get(bare(inbox));
      if (!of || of.get(read.url) === "read" || of.get(read.url) === read.state) return;
      of.set(read.url, read.state);
      onChange();
    },
    forget(inbox) {
      if (marks.delete(bare(inbox))) onChange();
    },
    marksOf(inbox) {
      const of = marks.get(bare(inbox));
      if (!of) return undefined;
      const states = [...of.values()];
      return { read: states.filter((state) => state === "read").length, failed: states.filter((state) => state === "failed").length };
    },
  };
}
