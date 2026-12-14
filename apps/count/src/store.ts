/**
 * Where the counts stand: Redis, one key a day, read and written over REST as Upstash serves it
 * (a command is a JSON array in the body of a POST, the token a bearer). Any server that speaks the
 * same will do. The two values come from the host's environment under the names Upstash gives them:
 * UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN.
 */

/**
 * A day is one sorted set: each member with the times it came, in the order of those numbers and then
 * of the alphabet. So what came first is not kept, as a hash or a list would keep it.
 * A day's counts: a member is `name|detail|place|screen|build`, an empty part where there is none.
 */
export const dayKey = (day: string) => `ahand:count:${day}`;
/** A day's texts sent by hand from the crash screen. */
export const detailsKey = (day: string) => `ahand:details:${day}`;
/** The member every event of a day adds one to, beside its own: how full the day is. */
export const ALL = "all";

export const KEEP_COUNTS_DAYS = 400;
export const KEEP_DETAILS_DAYS = 30;
/**
 * The events a day takes, and so the members it can hold. At three commands an event (the script and
 * two in it) a month of full days stays inside the free plan's 500 000, however a script is billed.
 */
export const MAX_EVENTS = 5_000;
export const MAX_DETAILS = 50;
const STORE_MS = 3_000;

/**
 * Adds one to a member of a day unless the day is full. The key ends at a moment told from the day
 * alone (`endOf`), never counted from now: what is left of its life says nothing of when an event came.
 */
export const ADD = `local n = tonumber(redis.call('ZINCRBY', KEYS[1], 1, '${ALL}'))
if n > tonumber(ARGV[2]) then return 0 end
if n == 1 then redis.call('EXPIREAT', KEYS[1], ARGV[3]) end
redis.call('ZINCRBY', KEYS[1], 1, ARGV[1])
return 1`;

/** The second a day's key ends: so many days after that day's midnight in UTC. */
export const endOf = (day: string, keepDays: number) => Date.parse(`${day}T00:00:00Z`) / 1_000 + keepDays * 86_400;

/** One command, its answer as Redis gives it. Throws when the store refuses or does not answer. */
export type Command = (...args: (string | number)[]) => Promise<unknown>;

export function restCommand(url: string, token: string, fetchFn: typeof fetch = fetch): Command {
  return async (...args) => {
    const answer = await fetchFn(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(STORE_MS),
    });
    const body = (await answer.json()) as { result?: unknown; error?: string };
    if (!answer.ok || body.error !== undefined) throw new Error(`the store answered ${answer.status}: ${body.error ?? ""}`);
    return body.result;
  };
}

/** The store the environment names, or undefined where either value is missing. */
export function commandOf(env: Record<string, string | undefined>): Command | undefined {
  const url = env.UPSTASH_REDIS_REST_URL?.trim();
  const token = env.UPSTASH_REDIS_REST_TOKEN?.trim();
  return url && token ? restCommand(url, token) : undefined;
}

/** Counts one event. False when the day is full. */
export async function addOne(command: Command, day: string, member: string): Promise<boolean> {
  return (await command("EVAL", ADD, 1, dayKey(day), member, MAX_EVENTS, endOf(day, KEEP_COUNTS_DAYS))) === 1;
}

/** Keeps one text. False when the day is full. */
export async function keepDetails(command: Command, day: string, text: string): Promise<boolean> {
  return (await command("EVAL", ADD, 1, detailsKey(day), text, MAX_DETAILS, endOf(day, KEEP_DETAILS_DAYS))) === 1;
}

/** The members of a day with their times, the fullest first, and how many came in all. */
export async function readDay(command: Command, key: string): Promise<{ members: [member: string, times: number][]; all: number }> {
  const flat = (await command("ZRANGE", key, 0, -1, "REV", "WITHSCORES")) as (string | number)[];
  const members = Array.from({ length: flat.length / 2 }, (_, i): [string, number] => [String(flat[2 * i]), Number(flat[2 * i + 1])]);
  return { members: members.filter(([member]) => member !== ALL), all: members.find(([member]) => member === ALL)?.[1] ?? 0 };
}
