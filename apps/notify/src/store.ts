/**
 * Where the notify server keeps what it must remember between calls: four operations on string
 * keys with a lifetime, nothing more. Two stores: this process's memory (tests, the local server)
 * and Upstash Redis over its REST API (the Vercel Function; one HTTPS request per operation, no
 * client library and no open connection).
 *
 * What the server writes is in notify.ts: sealed watches under a hash, and the ids of what it has
 * already told someone about. Nothing here knows what a value means.
 */

export interface Store {
  get(key: string): Promise<string | undefined>;
  /** Sets the value for `ttlSeconds`, replacing any. */
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  /** Sets "1" for `ttlSeconds` only when the key is absent: true when this call set it. */
  claim(key: string, ttlSeconds: number): Promise<boolean>;
  del(key: string): Promise<void>;
}

/** A store in this process's memory; `now` in milliseconds. */
export function memoryStore(now: () => number = Date.now): Store & { size(): number } {
  const kept = new Map<string, { value: string; until: number }>();
  const live = (key: string) => {
    const entry = kept.get(key);
    if (entry && entry.until <= now()) kept.delete(key);
    return kept.get(key);
  };
  return {
    async get(key) {
      return live(key)?.value;
    },
    async set(key, value, ttlSeconds) {
      kept.set(key, { value, until: now() + ttlSeconds * 1000 });
    },
    async claim(key, ttlSeconds) {
      if (live(key)) return false;
      kept.set(key, { value: "1", until: now() + ttlSeconds * 1000 });
      return true;
    },
    async del(key) {
      kept.delete(key);
    },
    size() {
      for (const key of [...kept.keys()]) live(key);
      return kept.size;
    },
  };
}

export interface UpstashOptions {
  /** The database's REST URL (https://….upstash.io). */
  url: string;
  /** Its REST token, read and write. */
  token: string;
  fetch?: typeof fetch;
  /** One request's time limit, ms. Default 3 000. */
  timeoutMs?: number;
}

/**
 * Upstash Redis through its REST API: each operation is one POST of the Redis command as a JSON
 * array, answered `{ result }` or `{ error }`. GET, SET … EX, SET … NX EX, DEL.
 */
export function upstashStore(options: UpstashOptions): Store {
  const call = options.fetch ?? fetch;
  const url = options.url.replace(/\/+$/, "");
  if (!/^https:\/\//.test(url)) throw new Error("upstash: the REST URL must be https");
  const run = async (command: (string | number)[]): Promise<unknown> => {
    const answer = await call(url, {
      method: "POST",
      headers: { authorization: `Bearer ${options.token}`, "content-type": "application/json" },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(options.timeoutMs ?? 3000),
    });
    const body = (await answer.json().catch(() => undefined)) as { result?: unknown; error?: string } | undefined;
    if (!answer.ok || !body || body.error !== undefined) throw new Error(`upstash: ${command[0]} failed (${answer.status}${body?.error ? `: ${body.error}` : ""})`);
    return body.result;
  };
  return {
    async get(key) {
      const result = await run(["GET", key]);
      return typeof result === "string" ? result : undefined;
    },
    async set(key, value, ttlSeconds) {
      await run(["SET", key, value, "EX", Math.max(1, Math.ceil(ttlSeconds))]);
    },
    async claim(key, ttlSeconds) {
      return (await run(["SET", key, "1", "NX", "EX", Math.max(1, Math.ceil(ttlSeconds))])) === "OK";
    },
    async del(key) {
      await run(["DEL", key]);
    },
  };
}

/**
 * The store a deployment names in its environment: Upstash's own names, or the names Vercel's
 * Upstash integration writes (KV_REST_API_*). Undefined when neither pair is there.
 */
export function storeFromEnv(env: Record<string, string | undefined>, fetchFn?: typeof fetch): Store | undefined {
  const url = env.UPSTASH_REDIS_REST_URL ?? env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN ?? env.KV_REST_API_TOKEN;
  if (!url || !token) return undefined;
  return upstashStore({ url, token, ...(fetchFn ? { fetch: fetchFn } : {}) });
}
