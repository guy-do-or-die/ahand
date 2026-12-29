import { describe, expect, test } from "bun:test";

import { conversation, msOf, placeOf, type HeardLine, type OwnLine } from "./conversation";

/**
 * The order and the marks of a conversation when the two machines' clocks disagree: the reader's
 * clock stands at noon (T), the other person's is `skew` seconds off.
 */

const T = 1_800_000_000_000;
const own = (id: string, afterMs: number, waiting = false): OwnLine => ({ id, text: id, ms: T + afterMs, waiting });
/** A message of the other person written `afterMs` after noon by a clock `skew` seconds off, and how it reached here. */
function heard(id: string, afterMs: number, skew: number, arrival: { live: true } | { live: false; readAfterMs: number }): HeardLine {
  const at = Math.floor((T + afterMs) / 1000) + skew;
  const now = arrival.live ? T + afterMs + 300 : T + arrival.readAfterMs;
  return { id, text: id, at, pos: placeOf({ at, live: arrival.live }, now) };
}
const order = (lines: { id: string }[]) => lines.map((line) => line.id);
const marks = (lines: { id: string; state?: string }[]) => Object.fromEntries(lines.filter((line) => line.state).map((line) => [line.id, line.state]));

describe("where the other person's message stands", () => {
  test("seen arriving: at the moment it arrived, whatever its writer's clock says", () => {
    expect(placeOf({ at: 1_800_000_600, live: true }, T + 5_000)).toBe(T + 5_000);
    expect(placeOf({ at: 1_799_999_400, live: true }, T + 5_000)).toBe(T + 5_000);
  });

  test("kept by a relay from before: at its writer's time, never later than it was first read here", () => {
    expect(placeOf({ at: 1_799_999_400, live: false }, T)).toBe(1_799_999_400_999);
    expect(placeOf({ at: 1_800_000_600, live: false }, T)).toBe(T);
  });

  test("an outbox entry of an older build has no milliseconds: its time stands for them", () => {
    expect(msOf({ at: 1_800_000_000 })).toBe(T);
    expect(msOf({ at: 1_800_000_000, ms: T + 250 })).toBe(T + 250);
  });
});

describe("a conversation seen as it happens", () => {
  for (const skew of [0, 600, -600, 86_400, -86_400]) {
    test(`the other clock ${skew} s off: question, answer, question, answer stand in that order`, () => {
      const lines = conversation([own("q1", 1_000), own("q2", 9_000)], [heard("a1", 5_000, skew, { live: true }), heard("a2", 12_000, skew, { live: true })]);
      expect(order(lines)).toEqual(["q1", "a1", "q2", "a2"]);
      expect(marks(lines)).toEqual({ q1: "seen", q2: "seen" });
    });
  }

  test("a message written after the other person's last is sent, not seen, however far ahead their clock runs", () => {
    const lines = conversation([own("q1", 1_000), own("q2", 9_000)], [heard("a1", 5_000, 600, { live: true })]);
    expect(order(lines)).toEqual(["q1", "a1", "q2"]);
    expect(marks(lines)).toEqual({ q1: "seen", q2: "sent" });
  });

  test("a message still being delivered is waiting, even with a message after it", () => {
    const lines = conversation([own("q1", 1_000, true)], [heard("a1", 5_000, 0, { live: true })]);
    expect(marks(lines)).toEqual({ q1: "waiting" });
  });

  test("messages written within one second keep the order they were written and came in", () => {
    const lines = conversation([own("q1", 100), own("q2", 700)], [heard("a1", 200, 0, { live: true }), heard("a2", 250, 0, { live: true })]);
    // a1 and a2 carry the same second and arrived at 500 and 550 ms.
    expect(order(lines)).toEqual(["q1", "a1", "a2", "q2"]);
  });

  test("the other person's messages keep their writer's order when two arrive the other way round", () => {
    const first: HeardLine = { id: "a1", text: "a1", at: 100, pos: T + 900 };
    const second: HeardLine = { id: "a2", text: "a2", at: 101, pos: T + 400 };
    expect(order(conversation([own("q", 600)], [second, first]))).toEqual(["q", "a1", "a2"]);
  });

  test("the time shown is the place it stands at: the reader's clock for what the reader saw arrive", () => {
    const [line] = conversation([], [heard("a1", 5_000, 600, { live: true })]);
    expect(line!.at).toBe(Math.floor((T + 5_300) / 1000));
  });
});

describe("a conversation read later from what a relay kept", () => {
  test("clocks that agree: each message stands where it was written", () => {
    const later = { live: false as const, readAfterMs: 3_600_000 };
    const lines = conversation([own("q1", 1_000), own("q2", 9_000)], [heard("a1", 5_000, 0, later), heard("a2", 12_000, 0, later)]);
    expect(order(lines)).toEqual(["q1", "a1", "q2", "a2"]);
  });

  test("a clock far ahead: its messages stand no later than they were first read here", () => {
    const lines = conversation([own("q1", 1_000), own("q2", 3_700_000)], [heard("a1", 5_000, 86_400, { live: false, readAfterMs: 3_600_000 })]);
    expect(order(lines)).toEqual(["q1", "a1", "q2"]);
  });

  test("written in the same second as the reader's own message, while the reader was away: it stands after it", () => {
    // The reader wrote at 800 ms of a second and left; the other person wrote at 950 ms of that second.
    const lines = conversation([own("q", 800)], [heard("a", 950, 0, { live: false, readAfterMs: 60_000 })]);
    expect(order(lines)).toEqual(["q", "a"]);
    expect(marks(lines)).toEqual({ q: "seen" });
  });

  test("nothing stands before the conversation's first message", () => {
    // The giver's give went out at T; the raiser's clock is ten minutes behind, and its reply was read from a relay later.
    const lines = conversation([own("give", 0)], [heard("reply", 5_000, -600, { live: false, readAfterMs: 60_000 })], T);
    expect(order(lines)).toEqual(["give", "reply"]);
    expect(marks(lines)).toEqual({ give: "seen" });
  });
});

describe("a tip among the messages", () => {
  const tip = (id: string, afterMs: number) => ({ id, at: Math.floor((T + afterMs) / 1000), event: "tip" as const, words: id });
  test("stands by its time, after what was there at its second, never before the answer, and marks nothing as seen", () => {
    const lines = conversation([own("answer", 0), own("later", 60_000)], [heard("reply", 30_000, 0, { live: true })], T, [tip("early", -5_000), tip("first", 30_000), tip("second", 45_000), tip("last", 90_000)]);
    expect(order(lines)).toEqual(["answer", "early", "reply", "first", "second", "later", "last"]);
    expect(marks(lines)).toEqual({ answer: "seen", later: "sent" });
    expect(lines.filter((line) => line.event).every((line) => !line.mine && line.text === "")).toBe(true);
  });
});
