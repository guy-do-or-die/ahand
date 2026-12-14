/**
 * Where the counts stand: one Redis hash a day, read and written over REST as Upstash serves it
 * (a command is a JSON array in the body of a POST, the token a bearer). Any server that speaks the
 * same will do. The two values come from the host's environment under the names Upstash gives them:
 * UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN.
 */

/** A day's counts: field → how many. A field is `name|detail|place|screen|build`, an empty part where there is none. */
export const dayKey = (day: string) => `ahand:count:${day}`;
/** A day's texts sent by hand from the crash screen. */
export const detailsKey = (day: string) => `ahand:details:${day}`;

export const KEEP_COUNTS_DAYS = 400;
export const KEEP_DETAILS_DAYS = 30;
/** The places of crashes a day may hold, beside the fields that come from the closed lists alone. */
export const MAX_FIELDS = 4_000;
export const MAX_DETAILS = 50;
const STORE_MS = 3_000;
const DAY_SECONDS = 86_400;

/**
 * Adds one to a field of a day. A field the day does not have yet, when it holds `ARGV[3]` already,
 * gives way to the spare one: a crash is then counted without its place. One step, so no two
 * calls can both be the last to fit.
 */
export const ADD = `local field = ARGV[1]
if redis.call('HEXISTS', KEYS[1], field) == 0 and redis.call('HLEN', KEYS[1]) >= tonumber(ARGV[3]) then field = ARGV[2] end
redis.call('HINCRBY', KEYS[1], field, 1)
return redis.call('EXPIRE', KEYS[1], ARGV[4])`;

/** Keeps a text in a day's list unless the list is full. */
export const KEEP = `if redis.call('LLEN', KEYS[1]) >= tonumber(ARGV[2]) then return 0 end
redis.call('RPUSH', KEYS[1], ARGV[1])
return redis.call('EXPIRE', KEYS[1], ARGV[3])`;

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

export async function addOne(command: Command, day: string, field: string, spare: string): Promise<void> {
  await command("EVAL", ADD, 1, dayKey(day), field, spare, MAX_FIELDS, KEEP_COUNTS_DAYS * DAY_SECONDS);
}

/** False when the day's list is full. */
export async function keepDetails(command: Command, day: string, text: string): Promise<boolean> {
  return (await command("EVAL", KEEP, 1, detailsKey(day), text, MAX_DETAILS, KEEP_DETAILS_DAYS * DAY_SECONDS)) === 1;
}
