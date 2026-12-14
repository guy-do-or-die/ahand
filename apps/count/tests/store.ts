import type { Command } from "../src/store.ts";
import { ADD, ALL } from "../src/store.ts";

/**
 * A store in memory that answers the commands this package sends, as Redis does. redis.test.ts
 * runs the same checks on a real Redis, so what this one does is held to it.
 */
export function memoryStore(): { command: Command; days: Map<string, Map<string, number>>; ends: Map<string, number>; kept: (key: string) => Record<string, number> } {
  /** Each key's members and their numbers. */
  const days = new Map<string, Map<string, number>>();
  /** The second each key ends. */
  const ends = new Map<string, number>();
  const one = (key: string, member: string) => {
    const day = days.get(key) ?? new Map<string, number>();
    days.set(key, day.set(member, (day.get(member) ?? 0) + 1));
    return day.get(member)!;
  };
  const command: Command = async (...args) => {
    const [name, ...rest] = args.map(String);
    if (name === "EVAL" && rest[0] === ADD) {
      const [, , key, member, room, end] = rest as [string, string, string, string, string, string];
      const all = one(key, ALL);
      if (all > Number(room)) return 0;
      if (all === 1) ends.set(key, Number(end));
      one(key, member);
      return 1;
    }
    if (name === "ZRANGE" && rest.slice(1).join(" ") === "0 -1 REV WITHSCORES") {
      const members = [...(days.get(rest[0]!) ?? [])].sort(([a, m], [b, n]) => n - m || (a < b ? 1 : -1));
      return members.flatMap(([member, times]) => [member, String(times)]);
    }
    throw new Error(`the store in memory knows no ${name}`);
  };
  /** What a key holds but for the number of all. */
  const kept = (key: string) => Object.fromEntries([...(days.get(key) ?? [])].filter(([member]) => member !== ALL));
  return { command, days, ends, kept };
}
