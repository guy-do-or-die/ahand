import { createHmac, randomUUID } from "node:crypto";

/**
 * The day's bounds and the turn to send, in Redis over REST as Upstash serves it: the same store and
 * the same two names in the environment as the count server's (apps/count/src/store.ts).
 *
 * A day is one hash: `spent` in gwei, how many operations each person and each address had, by a mark
 * of that day alone (`markOf`), and the hashes of the operations taken. It ends a day after its day.
 */
export type Command = (...args: (string | number)[]) => Promise<unknown>;

/** How many operations a person, and an address, has in a day: a few Hands with their thanks. */
export const PER_DAY = 6;
const STORE_MS = 3_000;

export const dayKey = (day: string) => `ahand:sponsor:${day}`;
export const LOCK = "ahand:sponsor:turn";
export const NONCE = "ahand:sponsor:nonce";

/** Takes an operation's room in the day whole, or nothing of it: 1 taken, 2 had before, 0 the day is full, -1 the person or the address had theirs. */
export const TAKE = `local day = KEYS[1]
if redis.call('HEXISTS', day, ARGV[3]) == 1 then return 2 end
local each = tonumber(ARGV[5])
if tonumber(redis.call('HGET', day, ARGV[1]) or '0') >= each then return -1 end
if tonumber(redis.call('HGET', day, ARGV[2]) or '0') >= each then return -1 end
if tonumber(redis.call('HGET', day, 'spent') or '0') + tonumber(ARGV[4]) > tonumber(ARGV[6]) then return 0 end
redis.call('HINCRBY', day, 'spent', ARGV[4])
redis.call('HINCRBY', day, ARGV[1], 1)
redis.call('HINCRBY', day, ARGV[2], 1)
redis.call('HSET', day, ARGV[3], 1)
redis.call('EXPIREAT', day, ARGV[7])
return 1`;

/** Gives the room back, for an operation that was certainly not sent. */
export const GIVE_BACK = `local day = KEYS[1]
if redis.call('HDEL', day, ARGV[3]) == 0 then return 0 end
redis.call('HINCRBY', day, 'spent', -tonumber(ARGV[4]))
redis.call('HINCRBY', day, ARGV[1], -1)
redis.call('HINCRBY', day, ARGV[2], -1)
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
  const url = env.UPSTASH_REDIS_REST_URL?.trim();
  const token = env.UPSTASH_REDIS_REST_TOKEN?.trim();
  return url && token ? restCommand(url, token) : undefined;
}

export const dayOf = (now: number) => new Date(now).toISOString().slice(0, 10);

/** A mark of someone for one day: it cannot be read back, nor told to be the same person's on another day. */
export function markOf(secret: string, day: string, kind: "person" | "address", who: string): string {
  return `${kind}:${createHmac("sha256", secret).update(`${day}|${kind}|${who}`).digest("hex").slice(0, 32)}`;
}

export interface Room {
  day: string;
  person: string;
  address: string;
  opHash: string;
  /** The most the transaction may cost. */
  gwei: number;
}

const roomArgs = (room: Room) => [1, dayKey(room.day), room.person, room.address, `op:${room.opHash}`, room.gwei] as const;

export async function take(command: Command, room: Room, dayGwei: number): Promise<"taken" | "again" | "day" | "person"> {
  const ends = Date.parse(`${room.day}T00:00:00Z`) / 1_000 + 2 * 86_400;
  const answer = Number(await command("EVAL", TAKE, ...roomArgs(room), PER_DAY, dayGwei, ends));
  if (answer === 1) return "taken";
  if (answer === 2) return "again";
  if (answer === -1) return "person";
  if (answer === 0) return "day";
  throw new Error("the store gave no answer that is known");
}

/** Whether the operation was taken on this day or the one before: its key outlives its day by one. */
export async function hadBefore(command: Command, now: number, opHash: string): Promise<boolean> {
  const days = [now, now - 86_400_000].map((at) => command("HGET", dayKey(dayOf(at)), `op:${opHash}`));
  return (await Promise.all(days)).some((value) => value !== null && value !== undefined);
}

export async function giveBack(command: Command, room: Room): Promise<void> {
  await command("EVAL", GIVE_BACK, ...roomArgs(room));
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
 * keeps it when `send` says it went. Undefined when no turn came in time.
 */
export async function inTurn<T>(command: Command, nonceNow: () => Promise<number>, send: (nonce: number) => Promise<{ went: boolean; value: T }>, pauseMs = TURN_PAUSE_MS): Promise<T | undefined> {
  const own = randomUUID();
  let mine = false;
  for (let i = 0; i < TURN_TRIES && !mine; i++) {
    if (i > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
    mine = (await command("SET", LOCK, own, "NX", "PX", TURN_MS)) === "OK";
  }
  if (!mine) return undefined;
  try {
    const [chain, last] = await Promise.all([nonceNow(), command("GET", NONCE)]);
    const nonce = last === null || last === undefined ? chain : Math.max(chain, Number(last) + 1);
    const { went, value } = await send(nonce);
    // Not kept when it did not go: the last one that went still stands, so no nonce is ever used over a transaction on its way.
    if (went) await command("SET", NONCE, nonce, "PX", NONCE_MS).catch(() => undefined);
    return value;
  } finally {
    await command("EVAL", LET_GO, 1, LOCK, own).catch(() => undefined);
  }
}
