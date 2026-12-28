import { createHmac, randomUUID } from "node:crypto";

/**
 * The day's bounds and the turn to send, in Redis over REST as Upstash serves it. The store has two
 * names of its own in the environment, not the count server's (apps/count/src/store.ts), though both
 * servers stand in one project: a stranger can use up a store's month through this server, and then
 * nobody can thank for a free Hand. The counts must not go with it.
 *
 * A day is one hash: `spent` in gwei, how many raises each person and each address had, by a mark of
 * that day alone (`markOf`), and a mark of each operation taken. It ends a day after its day. A thanks
 * is counted under its Hand instead, in a key of its own that holds a lasting mark of the operation
 * paid for it: one thanks for one Hand, whatever day it comes on (`HAND_SECONDS`). Beside them, each
 * address that had a raise paid for has a lasting count of its free Hands not yet thanked for: a raise
 * adds one, a thanks takes one, and a thanks with none left is not paid for. So aHand pays no more
 * thanks than it paid raises, whoever raised Hands with no reward at their own cost.
 */
export type Command = (...args: (string | number)[]) => Promise<unknown>;

/** How many Hands aHand pays to raise for a person, and for an address, in a day (UTC): one. */
export const RAISES_PER_DAY = 1;
/** How long a Hand's paid thanks, and an address's free Hands, are remembered: longer than a Hand can stay open (Core's 180 days), so a second is never paid. */
export const HAND_SECONDS = 200 * 86_400;
const STORE_MS = 3_000;

export const dayKey = (day: string) => `ahand:sponsor:${day}`;
export const handKey = (hand: string) => `ahand:sponsor:${hand}`;
/** An address's count of free Hands not yet thanked for, under its lasting mark. */
export const freeKey = (address: string) => `ahand:sponsor:${address}`;
export const LOCK = "ahand:sponsor:turn";
export const NONCE = "ahand:sponsor:nonce";

/**
 * Takes an operation's room in the day whole, or nothing of it: 1 taken, 2 had before, 0 the day is
 * full, -1 the person or the address had their raise, -2 another thanks was paid for the Hand, -3 the
 * address has no free Hand left to thank for.
 * KEYS: the day, the address's count of free Hands, and for a thanks its Hand's key. ARGV: the
 * person's, the address's and the operation's marks, the gwei, how many raises each may have (0 for a
 * thanks, which is not counted by them), the bound, when the day's key ends, the operation's lasting
 * mark and how long the lasting keys stand.
 */
export const TAKE = `local day = KEYS[1]
if redis.call('HEXISTS', day, ARGV[3]) == 1 then return 2 end
local each = tonumber(ARGV[5])
if each > 0 then
  if tonumber(redis.call('HGET', day, ARGV[1]) or '0') >= each then return -1 end
  if tonumber(redis.call('HGET', day, ARGV[2]) or '0') >= each then return -1 end
end
if #KEYS > 2 then
  local paid = redis.call('GET', KEYS[3])
  if paid == ARGV[8] then return 2 end
  if paid then return -2 end
  if tonumber(redis.call('GET', KEYS[2]) or '0') < 1 then return -3 end
end
if tonumber(redis.call('HGET', day, 'spent') or '0') + tonumber(ARGV[4]) > tonumber(ARGV[6]) then return 0 end
redis.call('HINCRBY', day, 'spent', ARGV[4])
if each > 0 then
  redis.call('HINCRBY', day, ARGV[1], 1)
  redis.call('HINCRBY', day, ARGV[2], 1)
  redis.call('INCR', KEYS[2])
  redis.call('EXPIRE', KEYS[2], ARGV[9])
else
  redis.call('DECR', KEYS[2])
end
redis.call('HSET', day, ARGV[3], 1)
redis.call('EXPIREAT', day, ARGV[7])
if #KEYS > 2 then redis.call('SET', KEYS[3], ARGV[8], 'EX', ARGV[9]) end
return 1`;

/** Keeps the turn a while longer, only if it is still this one's: asked right before something is sent. */
export const STAY = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('PEXPIRE', KEYS[1], ARGV[2]) end
return 0`;

/** Gives the room back, for an operation that was certainly not sent: the address's free Hand too, and the Hand's key, if it is this operation's. */
export const GIVE_BACK = `local day = KEYS[1]
if redis.call('HDEL', day, ARGV[3]) == 0 then return 0 end
redis.call('HINCRBY', day, 'spent', -tonumber(ARGV[4]))
if tonumber(ARGV[5]) > 0 then
  redis.call('HINCRBY', day, ARGV[1], -1)
  redis.call('HINCRBY', day, ARGV[2], -1)
  redis.call('DECR', KEYS[2])
else
  redis.call('INCR', KEYS[2])
  redis.call('EXPIRE', KEYS[2], ARGV[7])
end
if #KEYS > 2 and redis.call('GET', KEYS[3]) == ARGV[6] then redis.call('DEL', KEYS[3]) end
return 1`;

/** Lets the turn go, only if it is still this one's. */
export const LET_GO = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0`;

export function restCommand(url: string, token: string, fetchFn: typeof fetch = fetch): Command {
  return async (...args) => {
    const answer = await fetchFn(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(STORE_MS),
    });
    const body = (await answer.json()) as { result?: unknown; error?: string };
    if (!answer.ok || body.error !== undefined) throw new Error(`the store answered ${answer.status}`);
    return body.result;
  };
}

/** The store the environment names, or undefined where either value is missing. */
export function commandOf(env: Record<string, string | undefined>): Command | undefined {
  const url = env.SPONSOR_REDIS_REST_URL?.trim();
  const token = env.SPONSOR_REDIS_REST_TOKEN?.trim();
  return url && token ? restCommand(url, token) : undefined;
}

export const dayOf = (now: number) => new Date(now).toISOString().slice(0, 10);

/**
 * A mark of someone, of an operation or of a Hand, for one day. Without the server's key it cannot be
 * read back, matched to what stands on the chain, nor told to be the same one's on another day.
 */
export function markOf(secret: string, day: string, kind: "person" | "address" | "op" | "hand", who: string): string {
  return `${kind}:${createHmac("sha256", secret).update(`${day}|${kind}|${who}`).digest("hex").slice(0, 32)}`;
}

/** The same for every day: a Hand, the operation paid for its thanks, and an address's free Hands. */
export const lastingMarkOf = (secret: string, kind: "op" | "hand" | "address", who: string) => markOf(secret, "lasting", kind, who);

export interface Room {
  day: string;
  person: string;
  address: string;
  op: string;
  /** The address's lasting mark: its count of free Hands not yet thanked for. */
  free: string;
  /** The most the transaction may cost. */
  gwei: number;
  /** A thanks: its Hand's lasting mark and the operation's. A raise has none, and is counted under the person and the address. */
  thanks?: { hand: string; op: string };
}

const keysOf = (room: Room) => (room.thanks ? [3, dayKey(room.day), freeKey(room.free), handKey(room.thanks.hand)] : [2, dayKey(room.day), freeKey(room.free)]);
const roomArgs = (room: Room) => [room.person, room.address, room.op, room.gwei, room.thanks ? 0 : RAISES_PER_DAY] as const;

export async function take(command: Command, room: Room, dayGwei: number): Promise<"taken" | "again" | "day" | "person" | "hand" | "none"> {
  const ends = Date.parse(`${room.day}T00:00:00Z`) / 1_000 + 2 * 86_400;
  const answer = Number(await command("EVAL", TAKE, ...keysOf(room), ...roomArgs(room), dayGwei, ends, room.thanks?.op ?? "", HAND_SECONDS));
  if (answer === 1) return "taken";
  if (answer === 2) return "again";
  if (answer === -1) return "person";
  if (answer === -2) return "hand";
  if (answer === -3) return "none";
  if (answer === 0) return "day";
  throw new Error("the store gave no answer that is known");
}

/**
 * What the store already says, before any node is asked: the operation was taken (today, the day
 * before, whose key still stands, or for its Hand on any day), the person or the address had their
 * raise of the day, another thanks was paid for the Hand, or the address has no free Hand left to thank for.
 */
export async function before(command: Command, room: Pick<Room, "day" | "person" | "address" | "op" | "free" | "thanks">, yesterday: { day: string; op: string }): Promise<"again" | "person" | "hand" | "none" | undefined> {
  const [op, old, person, address, paid, free] = await Promise.all([
    command("HGET", dayKey(room.day), room.op),
    command("HGET", dayKey(yesterday.day), yesterday.op),
    room.thanks ? null : command("HGET", dayKey(room.day), room.person),
    room.thanks ? null : command("HGET", dayKey(room.day), room.address),
    room.thanks ? command("GET", handKey(room.thanks.hand)) : null,
    room.thanks ? command("GET", freeKey(room.free)) : null,
  ]);
  if (op != null || old != null || (room.thanks && paid === room.thanks.op)) return "again";
  if (paid != null) return "hand";
  if (room.thanks) return Number(free ?? 0) < 1 ? "none" : undefined;
  return Number(person ?? 0) >= RAISES_PER_DAY || Number(address ?? 0) >= RAISES_PER_DAY ? "person" : undefined;
}

export async function giveBack(command: Command, room: Room): Promise<void> {
  await command("EVAL", GIVE_BACK, ...keysOf(room), ...roomArgs(room), room.thanks?.op ?? "", HAND_SECONDS);
}

export async function spentOn(command: Command, day: string): Promise<number> {
  return Number((await command("HGET", dayKey(day), "spent")) ?? 0);
}

/** How long one turn may last: past it another begins, so a function that died holds nobody. */
const TURN_MS = 15_000;
const TURN_TRIES = 25;
const TURN_PAUSE_MS = 200;
/** How long the last nonce used is believed over the chain's own count, which may be a moment behind. */
const NONCE_MS = 20_000;

/**
 * One transaction at a time from the server's one account: runs `send` with the nonce to use, and
 * keeps it when `send` says it went. One that may have gone is not kept: if a node holds it, the
 * chain's own count is past it, and if none does its nonce is used again, so no gap is left before
 * those that come after. `stay` is asked right before the sending: false when the turn is another's by
 * now. The turn is asked for `TURN_TRIES` times, and after that again while `longer` says so, so a
 * caller with time to spare waits behind more people. Undefined when no turn came in time.
 */
export async function inTurn<T>(
  command: Command,
  nonceNow: () => Promise<number>,
  send: (nonce: number, stay: () => Promise<boolean>) => Promise<{ went: boolean; value: T }>,
  pauseMs = TURN_PAUSE_MS,
  longer: () => boolean = () => false,
): Promise<T | undefined> {
  const own = randomUUID();
  try {
    let mine = false;
    for (let i = 0; !mine && (i < TURN_TRIES || longer()); i++) {
      if (i > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
      mine = (await command("SET", LOCK, own, "NX", "PX", TURN_MS)) === "OK";
    }
    if (!mine) return undefined;
    const [chain, last] = await Promise.all([nonceNow(), command("GET", NONCE)]);
    const nonce = last === null || last === undefined ? chain : Math.max(chain, Number(last) + 1);
    const { went, value } = await send(nonce, async () => Number(await command("EVAL", STAY, 1, LOCK, own, TURN_MS)) === 1);
    if (went) await command("SET", NONCE, nonce, "PX", NONCE_MS).catch(() => undefined);
    return value;
  } finally {
    // Also when the answer to taking the turn was lost: it is let go only if it is this one's.
    await command("EVAL", LET_GO, 1, LOCK, own).catch(() => undefined);
  }
}
