import { COUNT_PATH, DETAILS_PATH, readDetails, readEvent, type CountEvent } from "./shape.ts";
import { addOne, keepDetails, type Command } from "./store.ts";

/**
 * The count server as one web-standard handler, `(Request) => Promise<Response>` (docs/count.md):
 *
 *   POST /api/count           one event of the closed lists (shape.ts): one is added to its counter of
 *                             the day, by this server's clock in UTC
 *   POST /api/count/details   the text a person read and sent from the crash screen: kept as it is
 *
 * It keeps nothing of the request but that: no time finer than the day, no address, no user agent,
 * and no log line. What the host itself records of a request is the host's (docs/count.md).
 * Anybody can call it, so what it can be made to keep and to ask of the store is bounded: a day takes
 * `MAX_EVENTS` events and `MAX_DETAILS` texts, then it answers 429, and once told that the day is full
 * this function asks the store no more that day. Without a store it answers 503. After either the app
 * sends nothing more on that visit.
 */

export const MAX_BODY = 4 * 1024;

/** The build this server was made with, as the build writes it into count.json. */
export interface CountedBuild {
  /** Twelve characters of its commit, as its page carries them; empty when it could not be told. */
  build: string;
  /** Its scripts, "assets/….js". */
  scripts: readonly string[];
}

export interface CountConfig extends CountedBuild {
  /** Undefined where the host names no store. */
  store: Command | undefined;
  /** Milliseconds. */
  now?: () => number;
}

/** What stands for a build in a counter when it is not this server's own: a tab left open, a copy the browser kept. */
export const OLDER = "older";

/**
 * The counter an event adds to. It names no more than is read of it, so that on a day with few people
 * the counters say as little as they can of one of them: the build only for a crash, and no screen for a login.
 */
export function memberOf(event: CountEvent, own: CountedBuild): string {
  const mine = event.build === own.build;
  const place = mine && event.place && own.scripts.includes(event.place.split(":")[0]!) ? event.place : "";
  const build = event.name !== "crash" ? "" : mine ? event.build : OLDER;
  return [event.name, event.detail ?? "", place, event.name === "logged-in" ? "" : event.screen, build].join("|");
}

const answer = (status: number, headers: Record<string, string> = {}) => new Response(null, { status, headers: { "cache-control": "no-store", ...headers } });

export function countFunction(config: CountConfig): (request: Request) => Promise<Response> {
  const now = config.now ?? Date.now;
  /** The last day each address was told to be full. */
  const full = new Map<string, string>();
  return async (request) => {
    const path = new URL(request.url).pathname;
    if (path !== COUNT_PATH && path !== DETAILS_PATH) return answer(404);
    if (request.method !== "POST") return answer(405, { allow: "POST" });
    const { store } = config;
    if (!store) return answer(503);
    const body = await request.text();
    if (body.length > MAX_BODY) return answer(413);
    const day = new Date(now()).toISOString().slice(0, 10);
    let add: () => Promise<boolean>;
    if (path === DETAILS_PATH) {
      if (!readDetails(body)) return answer(400);
      add = () => keepDetails(store, day, body);
    } else {
      const event = readEvent(parsed(body));
      if (!event) return answer(400);
      add = () => addOne(store, day, memberOf(event, config));
    }
    if (full.get(path) === day) return answer(429);
    try {
      if (await add()) return answer(204);
      full.set(path, day);
      return answer(429);
    } catch {
      return answer(502);
    }
  };
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
