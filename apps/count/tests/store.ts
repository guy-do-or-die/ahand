import type { Command } from "../src/store.ts";
import { ADD, KEEP } from "../src/store.ts";

/**
 * A store in memory that answers the commands this package sends, as Redis does. redis.test.ts
 * runs the same checks on a real Redis, so what this one does is held to it.
 */
export function memoryStore(): { command: Command; hashes: Map<string, Map<string, number>>; lists: Map<string, string[]>; lives: Map<string, number> } {
  const hashes = new Map<string, Map<string, number>>();
  const lists = new Map<string, string[]>();
  const lives = new Map<string, number>();
  const command: Command = async (...args) => {
    const [name, ...rest] = args.map(String);
    if (name === "EVAL" && rest[0] === ADD) {
      const [, , key, field, spare, room, life] = rest as [string, string, string, string, string, string, string];
      const hash = hashes.get(key) ?? new Map<string, number>();
      hashes.set(key, hash);
      const to = hash.has(field) || hash.size < Number(room) ? field : spare;
      hash.set(to, (hash.get(to) ?? 0) + 1);
      lives.set(key, Number(life));
      return 1;
    }
    if (name === "EVAL" && rest[0] === KEEP) {
      const [, , key, text, room, life] = rest as [string, string, string, string, string, string];
      const list = lists.get(key) ?? [];
      if (list.length >= Number(room)) return 0;
      lists.set(key, [...list, text]);
      lives.set(key, Number(life));
      return 1;
    }
    if (name === "HGETALL") return [...(hashes.get(rest[0]!) ?? [])].flatMap(([field, count]) => [field, String(count)]);
    if (name === "LRANGE") return lists.get(rest[0]!) ?? [];
    throw new Error(`the store in memory knows no ${name}`);
  };
  return { command, hashes, lists, lives };
}
