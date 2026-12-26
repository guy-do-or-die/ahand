import { GIVE_BACK, LET_GO, STAY, TAKE, type Command } from "../src/store.ts";

/** A store in memory that answers the commands this package sends, as Redis does; redis.test.ts runs the same checks on a real one. */
export function memoryStore(): { command: Command; days: Map<string, Map<string, number>>; values: Map<string, string> } {
  const days = new Map<string, Map<string, number>>();
  const values = new Map<string, string>();
  const command: Command = async (...args) => {
    const [name, ...rest] = args.map(String) as [string, ...string[]];
    if (name === "EVAL" && (rest[0] === TAKE || rest[0] === GIVE_BACK)) {
      const [script, keys, ...more] = rest as [string, string, ...string[]];
      const [key, free, hand] = more.slice(0, Number(keys));
      const argv = more.slice(Number(keys));
      const [person, address, op, gwei, each] = argv as [string, string, string, string, string];
      // TAKE: the bound, the day's end, the lasting mark; GIVE_BACK: the lasting mark alone.
      const [most, lasting] = script === TAKE ? [argv[5], argv[7]] : [undefined, argv[5]];
      const day = days.get(key!) ?? new Map<string, number>();
      days.set(key!, day);
      const add = (field: string, by: number) => day.set(field, (day.get(field) ?? 0) + by);
      const freeHands = (by: number) => values.set(free!, String(Number(values.get(free!) ?? 0) + by));
      const counted = Number(each) > 0;
      if (script === GIVE_BACK) {
        if (!day.delete(op)) return 0;
        add("spent", -Number(gwei));
        if (counted) {
          add(person, -1);
          add(address, -1);
        }
        freeHands(counted ? -1 : 1);
        if (hand && values.get(hand) === lasting) values.delete(hand);
        return 1;
      }
      if (day.has(op)) return 2;
      if (counted && ((day.get(person) ?? 0) >= Number(each) || (day.get(address) ?? 0) >= Number(each))) return -1;
      if (hand && values.has(hand)) return values.get(hand) === lasting ? 2 : -2;
      if (hand && Number(values.get(free!) ?? 0) < 1) return -3;
      if ((day.get("spent") ?? 0) + Number(gwei) > Number(most)) return 0;
      add("spent", Number(gwei));
      if (counted) {
        add(person, 1);
        add(address, 1);
      }
      freeHands(counted ? 1 : -1);
      day.set(op, 1);
      if (hand) values.set(hand, lasting!);
      return 1;
    }
    if (name === "EVAL" && rest[0] === LET_GO) return values.get(rest[2]!) === rest[3] ? Number(values.delete(rest[2]!)) : 0;
    if (name === "EVAL" && rest[0] === STAY) return values.get(rest[2]!) === rest[3] ? 1 : 0;
    if (name === "DEL") return Number(values.delete(rest[0]!));
    if (name === "HGET") {
      const value = days.get(rest[0]!)?.get(rest[1]!);
      return value === undefined ? null : String(value);
    }
    if (name === "GET") return values.get(rest[0]!) ?? null;
    if (name === "SET") {
      if (rest[2] === "NX" && values.has(rest[0]!)) return null;
      values.set(rest[0]!, rest[1]!);
      return "OK";
    }
    throw new Error(`the store in memory knows no ${name}`);
  };
  return { command, days, values };
}
