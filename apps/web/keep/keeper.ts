/**
 * The site keeps itself: what the worker does, with the browser handed in (so tests run it with
 * stand-ins).
 *
 * The server is always asked first. While it answers, a visitor gets exactly what they get with no
 * worker: the newest build, never an older one from the store. The store answers only when the
 * server does not: the request fails, takes longer than `limitMs`, or comes back as an error
 * (a host that is gone, parked or broken). Then a page address gets the kept index.html and a
 * file gets its kept copy.
 *
 * Keeping: after a page was served, or when the page asks for it, the worker reads /build.json and, for a build it does not
 * hold whole yet, fetches every file the record names, hashes it and stores it only when the hash
 * is the record's. One wrong file and the set stays unfinished: it answers no page. The record
 * is stored beside them as it was read. A file an
 * earlier set already holds under the same hash is taken from there, not fetched again. The set
 * before the newest stays too, so a tab that still runs the build before finds its files. A build
 * held whole that the server serves again after a later one (a rollback) is the current set
 * again: the store answers with it, and the later one is the set before.
 *
 * What the worker sees: same-site GET requests, their paths and query strings. A link's fragment
 * never leaves the page, so it never reaches the worker. It stores build files alone, under their
 * paths: no address a person opened, nothing they typed.
 */
import { MARK_PATH, SHA_HEADER, hexOf, isPagePath, isSet, keptHeaders, readMark, readRecord, setName, type KeptMark } from "./logic";

export interface KeepDeps {
  caches: CacheStorage;
  fetch: (input: Request | string, init?: RequestInit) => Promise<Response>;
  /** SHA-256 of the bytes. */
  digest: (bytes: ArrayBuffer) => Promise<ArrayBuffer>;
  now: () => number;
  /** The device asks sites to use less data. */
  savingData: () => boolean;
  /** Until when the server is taken as gone, so files skip the wait: set and cleared by `answer`. */
  gone: { until: number };
}

export type KeepOutcome = "kept" | "already" | "saving-data" | "no-record" | "mismatch" | "failed";

/** How long a request waits for the server before the store answers. */
export const LIMIT_MS = 6_000;
/** After the server failed to answer, how long files are taken from the store first. */
export const GONE_MS = 30_000;

interface KeptSet {
  name: string;
  cache: Cache;
  mark: KeptMark | undefined;
}

const LOOK = { ignoreSearch: true, ignoreVary: true } as const;

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Every set in the store: whole ones first, newest first, then unfinished ones. */
async function keptSets(caches: CacheStorage): Promise<KeptSet[]> {
  const sets: KeptSet[] = [];
  for (const name of (await caches.keys()).filter(isSet)) {
    const cache = await caches.open(name);
    const entry = await cache.match(MARK_PATH, LOOK);
    const mark = entry ? readMark(await entry.json().catch(() => undefined)) : undefined;
    sets.push({ name, cache, mark: mark && setName(mark.hash) === name ? mark : undefined });
  }
  return sets.sort((a, b) => (b.mark?.at ?? -1) - (a.mark?.at ?? -1));
}

/** The newest whole set's own account of itself; undefined when nothing whole is kept. */
export async function newestKept(caches: CacheStorage): Promise<KeptMark | undefined> {
  return (await keptSets(caches))[0]?.mark;
}

/** The kept answer for a path: a page address gets index.html of the newest whole set; a file comes from any set that has it. */
export async function fromKept(caches: CacheStorage, pathname: string, page: boolean): Promise<Response | undefined> {
  const sets = await keptSets(caches);
  if (page && isPagePath(pathname)) {
    const newest = sets[0];
    return newest?.mark ? newest.cache.match("/index.html", LOOK) : undefined;
  }
  for (const set of sets) {
    const kept = await set.cache.match(pathname, LOOK);
    if (kept) return kept;
  }
  return undefined;
}

const markEntry = (mark: KeptMark): Response => new Response(JSON.stringify(mark), { headers: { "content-type": "application/json" } });

/** The current set and the whole one before it stay; everything older, and anything unfinished, goes. */
async function keepOnly(caches: CacheStorage, sets: KeptSet[], current: string, before: string | undefined): Promise<void> {
  for (const old of sets) if (old.name !== current && old.name !== before) await caches.delete(old.name);
}

/** Stores the build the server serves now, each file checked against /build.json. */
export async function keepBuild(deps: KeepDeps): Promise<KeepOutcome> {
  if (deps.savingData()) return "saving-data";
  try {
    const answer = await deps.fetch("/build.json", { cache: "no-store" });
    if (!answer.ok) return "no-record";
    const text = await answer.text();
    const record = readRecord(parse(text));
    if (!record) return "no-record";

    const name = setName(record.hash);
    const before = await keptSets(deps.caches);
    const whole = before.filter((set) => set.mark);
    const held = whole.find((set) => set.name === name);
    if (held) {
      // The server went back to a build this device still holds (a rollback, or a revert that
      // builds the same bytes): it is the current one again, and the store answers with it.
      if (whole[0] !== held) {
        await held.cache.put(MARK_PATH, markEntry({ ...held.mark!, at: deps.now() }));
        await keepOnly(deps.caches, before, name, whole[0]!.name);
      }
      return "already";
    }
    const set = await deps.caches.open(name);

    let bytes = 0;
    for (const file of record.files) {
      const key = `/${file.path}`;
      const held = await set.match(key, LOOK);
      if (held?.headers.get(SHA_HEADER) !== file.sha256) {
        let same: Response | undefined;
        for (const earlier of whole) {
          const kept = await earlier.cache.match(key, LOOK);
          if (kept?.headers.get(SHA_HEADER) !== file.sha256) continue;
          same = kept;
          break;
        }
        if (same) await set.put(key, same);
        else {
          const live = await deps.fetch(key, { cache: "no-cache" });
          if (!live.ok) return "failed";
          const body = await live.arrayBuffer();
          if (hexOf(await deps.digest(body)) !== file.sha256) return "mismatch";
          await set.put(key, new Response(body, { status: 200, headers: keptHeaders(live.headers, file.sha256) }));
        }
      }
      bytes += file.bytes;
    }

    // The record itself, as it was read: the one file no record can name. /core reads it from here when the server is gone.
    await set.put("/build.json", new Response(text, { status: 200, headers: keptHeaders(answer.headers, record.hash) }));
    await set.put(MARK_PATH, markEntry({ hash: record.hash, files: record.files.length, bytes, at: deps.now() }));
    await keepOnly(deps.caches, before, name, whole[0]?.name);
    return "kept";
  } catch {
    // No network, no room, a store that refuses: nothing is kept this time.
    return "failed";
  }
}

/** Removes every set. */
export async function forgetAll(caches: CacheStorage): Promise<number> {
  const names = (await caches.keys()).filter(isSet);
  for (const name of names) await caches.delete(name);
  return names.length;
}

/** A server's answer that stands: a file or page, or a redirect the browser follows itself. */
const stands = (answer: Response): boolean => answer.ok || answer.type === "opaqueredirect" || (answer.status >= 300 && answer.status < 400);

/**
 * The answer to a same-site GET: the server's when it stands, else the kept one, else whatever
 * the server said (or its failure).
 */
export async function answer(deps: KeepDeps, request: Request, options: { page: boolean; limitMs?: number }): Promise<Response> {
  const { pathname } = new URL(request.url);
  const kept = () => fromKept(deps.caches, pathname, options.page).catch(() => undefined);

  // A page always asks the server first. Its files skip the wait while the server is taken as gone.
  if (!options.page && deps.now() < deps.gone.until) {
    const first = await kept();
    if (first) return first;
  }

  const live = deps.fetch(request).then(
    (response) => ({ response }),
    () => ({ response: undefined }),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((done) => {
    timer = setTimeout(() => done("late"), options.limitMs ?? LIMIT_MS);
  });
  const first = await Promise.race([live, late]);
  clearTimeout(timer);

  const response = first === "late" ? undefined : first.response;
  if (response && stands(response)) {
    deps.gone.until = 0;
    return response;
  }
  const fallback = await kept();
  if (fallback) {
    // No answer at all (not an error page): the next requests need not wait for it again.
    if (!response) deps.gone.until = deps.now() + GONE_MS;
    return fallback;
  }
  const last = response ?? (await live).response;
  if (last) return last;
  throw new TypeError("the site did not answer and this file is not kept");
}
