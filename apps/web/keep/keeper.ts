/**
 * The site keeps itself: what the worker does, with the browser handed in (so tests run it with
 * stand-ins).
 *
 * The server is asked first. While it answers, a visitor gets exactly what they get with no
 * worker: the newest build, never an older one from the store. The store answers when the
 * server does not: the request fails, takes longer than `limitMs`, or comes back as an error
 * (a host that is gone, parked or broken). Then a page address gets the kept index.html and a
 * file gets its kept copy. The files under /assets/ are the exception: each is named by its
 * content and never changes under its name, so a kept one is the very file the server would send,
 * and it is answered from the store without a request.
 *
 * The store answers only with what this worker's build is: the sha256 of each of its files is built
 * into /sw.js, and a kept copy is checked against it once in the worker's life before it is given.
 * Any script of the site can write to the store, so a set a bad build left there answers nothing
 * once a good build's worker runs. A page comes only from this build. A tab that still runs the
 * build before gets its /assets/ files from the set before.
 *
 * Keeping: after a page was served, or when the page asks for it, the worker compares the packs it
 * was built with (the browser itself looks for a new worker at each visit) with those of the newest
 * whole set. The same: nothing is asked. Others: it reads /build.json, takes every file an earlier
 * set holds under the same hash from there, and fetches packs, the smallest first, until no file
 * is missing. A later build mostly changes the app's own files, which are the small pack. Each
 * file, out of a set or a pack, is hashed and stored only when the hash is the record's. One wrong file and
 * the set stays unfinished: it answers no page. The record is stored beside them as it was read.
 * The set before the newest stays too, so a tab that still runs the build before finds its files.
 * A build held whole that the server serves again after a later one (a rollback) is the current
 * set again: the store answers with it, and the later one is the set before.
 *
 * A try that does not end well is not repeated at once: it is noted before a pack is fetched, and
 * each one that stores no new file makes the wait four times longer, up to a week. A worker of
 * another build does not wait for that. A store that can't take the note can't take a build either,
 * and then no pack is fetched at all.
 *
 * A pack that is cut off starts from its first byte the next time, so on a slow line short visits
 * would end at the same file for ever. A pack begins with its small files, and from the third try on
 * the largest missing files are asked for one by one before the packs: each of them stays, and few
 * are left after a pack that was cut off. Where a visit is too short for the largest one, the next
 * tries begin with the smallest, and only files too large for such a visit wait for a longer one.
 *
 * What the worker sees: same-site GET requests, their paths and query strings. A link's fragment
 * never leaves the page, so it never reaches the worker. It stores build files alone, under their
 * paths: no address a person opened, nothing they typed.
 */
import { INDEX_DIGITS, MARK_PATH, SHA_HEADER, hexOf, isPagePath, isSet, keptHeaders, packsName, readIndex, readMark, readRecord, setName, type KeepRecord, type KeptFile, type KeptMark, type SiteHeaders } from "./logic";

export interface KeepDeps {
  caches: CacheStorage;
  fetch: (input: Request | string, init?: RequestInit) => Promise<Response>;
  /** SHA-256 of the bytes. */
  digest: (bytes: ArrayBuffer) => Promise<ArrayBuffer>;
  now: () => number;
  /** The device asks sites to use less data. */
  savingData: () => boolean;
  /** The person asked this browser not to keep the site, maybe since this keep began. */
  stopped: () => boolean;
  /** The packs of the build this worker came with (`packsName`). */
  packs: string;
  /** What the site sends with its files. */
  headers: SiteHeaders;
  /** Until when the server is taken as gone, so files skip the wait: set and cleared by `answer`. */
  gone: { until: number };
  /**
   * The files of the build this worker came with, path to sha256 (`keptHashes`, built into /sw.js).
   * The store answers with a file only when its bytes are these: any script of the site can write to the store.
   */
  files: ReadonlyMap<string, string>;
  /** The entries of the store already checked against `files` in this worker's life, as `<set> <path>`. */
  checked: Set<string>;
}

export type KeepOutcome = "kept" | "already" | "later" | "stopped" | "saving-data" | "no-record" | "mismatch" | "failed";

/** How long a request waits for the server before the store answers. */
export const LIMIT_MS = 6_000;
/** After the server failed to answer, how long files are taken from the store first. */
export const GONE_MS = 30_000;
/** How long after a first try that did not end well the next one may start. Each later try that stores no new file makes it four times longer. */
export const RETRY_MS = 60_000;
const RETRY_MOST_MS = 7 * 24 * 3_600_000;
/** After so many tries of one build, the next ones ask for files by themselves first, no more than `ALONE_MOST` in a try. */
export const ALONE_AFTER = 2;
export const ALONE_MOST = 30;
/** The store that holds the note of tries, apart from the sets. */
export const TRIES = "ahand-keep-tries";
const TRIES_PATH = "/.ahand-tries";

interface KeptSet {
  name: string;
  cache: Cache;
  mark: KeptMark | undefined;
}

/** Every entry is looked up by its path. Without `ignoreSearch`, which makes Chromium walk the whole set. */
const LOOK = { ignoreVary: true } as const;

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Every set in the store: whole ones first, newest first, then unfinished ones. A whole one dated
 * later than now counts as the oldest: the device's clock ran ahead once, or a script wrote the date.
 */
async function keptSets(caches: CacheStorage, now: number): Promise<KeptSet[]> {
  const sets: KeptSet[] = [];
  for (const name of (await caches.keys()).filter(isSet)) {
    const cache = await caches.open(name);
    const entry = await cache.match(MARK_PATH, LOOK);
    const mark = entry ? readMark(await entry.json().catch(() => undefined)) : undefined;
    sets.push({ name, cache, mark: mark && setName(mark.hash) === name ? mark : undefined });
  }
  const rank = ({ mark }: KeptSet) => (!mark ? 0 : mark.at > now ? 1 : 2);
  return sets.sort((a, b) => rank(b) - rank(a) || (b.mark?.at ?? 0) - (a.mark?.at ?? 0));
}

/** The newest whole set's own account of itself; undefined when nothing whole is kept. */
export async function newestKept(caches: CacheStorage, now = Date.now()): Promise<KeptMark | undefined> {
  return (await keptSets(caches, now))[0]?.mark;
}

/** A kept copy of one of the worker's own files, when its bytes are the ones built into the worker: checked once in the worker's life. */
async function ownCopy(deps: KeepDeps, set: KeptSet, path: string, sha256: string): Promise<Response | undefined> {
  const kept = await set.cache.match(`/${path}`, LOOK);
  if (!kept) return undefined;
  const key = `${set.name} ${path}`;
  if (!deps.checked.has(key)) {
    if (hexOf(await deps.digest(await kept.clone().arrayBuffer())) !== sha256) return undefined;
    deps.checked.add(key);
  }
  // The worker's own headers, never the ones stored beside the bytes.
  return new Response(kept.body, { status: 200, headers: keptHeaders(path, sha256, deps.headers) });
}

/** Whether a kept record names exactly the worker's own files. */
const ownRecord = (record: KeepRecord, files: ReadonlyMap<string, string>): boolean =>
  record.files.length === files.size && record.files.every((file) => files.get(file.path) === file.sha256);

/**
 * The kept answer for a path. The worker's own build's files (`deps.files`) come from any set that
 * holds their very bytes: a page address gets its index.html, from a whole set only. A page asks
 * for nothing else: whatever another build or a script left in the store answers no page. The
 * record comes from a whole set whose record names exactly these files. A tab that still runs the
 * build before gets the files under /assets/ that this build does not have, from the newest whole
 * set that is not this worker's.
 */
export async function fromKept(deps: KeepDeps, pathname: string, page: boolean): Promise<Response | undefined> {
  const sets = await keptSets(deps.caches, deps.now());
  const path = page && isPagePath(pathname) ? "index.html" : pathname.slice(1);
  const sha256 = deps.files.get(path);
  if (sha256) {
    for (const set of sets) {
      if (page && !set.mark) continue;
      const found = await ownCopy(deps, set, path, sha256);
      if (found) return found;
    }
    return undefined;
  }
  if (page) return undefined;
  if (path === "build.json") {
    for (const set of sets) {
      if (!set.mark) continue;
      const kept = await set.cache.match("/build.json", LOOK);
      const record = kept ? readRecord(parse(await kept.clone().text())) : undefined;
      if (record && setName(record.hash) === set.name && ownRecord(record, deps.files)) return kept;
    }
    return undefined;
  }
  if (!pathname.startsWith("/assets/")) return undefined;
  const before = sets.find((set) => set.mark && set.mark.packs !== deps.packs);
  return before ? before.cache.match(pathname, LOOK) : undefined;
}

/**
 * Once in a worker's life, before its first keep: of the whole sets, its own build's and the newest
 * other one stay, and every other goes, whoever wrote it. Unfinished ones stay for the keep to go on
 * with: they answer no page, and a file of them only with the bytes built into the worker.
 */
export async function tidy(deps: Pick<KeepDeps, "caches" | "now" | "packs">): Promise<void> {
  const sets = (await keptSets(deps.caches, deps.now())).filter((set) => set.mark);
  const own = sets.find((set) => set.mark!.packs === deps.packs);
  const before = sets.find((set) => set !== own);
  for (const set of sets) if (set !== own && set !== before) await deps.caches.delete(set.name);
}

const markEntry = (mark: KeptMark): Response => new Response(JSON.stringify(mark), { headers: { "content-type": "application/json" } });

/** The current set and the whole one before it stay; everything older, and anything unfinished, goes. */
async function keepOnly(caches: CacheStorage, sets: KeptSet[], current: string, before: string | undefined): Promise<void> {
  for (const old of sets) if (old.name !== current && old.name !== before) await caches.delete(old.name);
}

interface Tries {
  /** The packs of the worker that tried: what one build's tries came to says nothing of the next build. */
  packs: string;
  count: number;
  /** How many tries after the first stored no new file: each made the wait longer. */
  idle: number;
  /** One that asked for the largest file first was among them: the next ones begin with the smallest. */
  small: boolean;
  at: number;
}

async function readTries({ caches, packs }: KeepDeps): Promise<Tries | undefined> {
  if (!(await caches.keys()).includes(TRIES)) return undefined;
  const entry = await (await caches.open(TRIES)).match(TRIES_PATH, LOOK);
  const note = (await entry?.json()) as Tries | undefined;
  return note?.packs === packs ? note : undefined;
}

/** Forgets the tries that did not end well, so the next one need not wait. */
export const forgetTries = (caches: CacheStorage): Promise<boolean> => caches.delete(TRIES);

/** Whether the last try that did not end well is too recent for another. */
const tooSoon = (last: Tries | undefined, now: number): boolean => last !== undefined && now >= last.at && now < last.at + Math.min(RETRY_MS * 4 ** last.idle, RETRY_MOST_MS);

const same = async (deps: KeepDeps, bytes: ArrayBuffer, file: KeptFile): Promise<boolean> => hexOf(await deps.digest(bytes)) === file.sha256;

const keptEntry = (deps: KeepDeps, file: KeptFile, bytes: ArrayBuffer): Response => new Response(bytes, { status: 200, headers: keptHeaders(file.path, file.sha256, deps.headers) });

/** The bytes of a file a set holds, when they are the record's. They are hashed again: any script of the site can write to the store. */
async function heldBytes(deps: KeepDeps, set: Cache, file: KeptFile): Promise<ArrayBuffer | undefined> {
  const kept = await set.match(`/${file.path}`, LOOK);
  if (kept?.headers.get(SHA_HEADER) !== file.sha256) return undefined;
  const bytes = await kept.arrayBuffer();
  return (await same(deps, bytes, file)) ? bytes : undefined;
}

/** The bytes of a stream, taken in pieces of a given length; undefined when it ends before that. */
function pieces(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  let chunks: Uint8Array[] = [];
  let held = 0;
  return {
    async take(length: number): Promise<Uint8Array<ArrayBuffer> | undefined> {
      while (held < length) {
        const { done, value } = await reader.read();
        if (done) return undefined;
        chunks.push(value);
        held += value.length;
      }
      const piece = new Uint8Array(length);
      let at = 0;
      while (at < length) {
        const chunk = chunks[0]!;
        const part = chunk.subarray(0, length - at);
        piece.set(part, at);
        at += part.length;
        if (part.length === chunk.length) chunks = chunks.slice(1);
        else chunks[0] = chunk.subarray(part.length);
      }
      held -= length;
      return piece;
    },
    /** Takes no more of it. */
    stop: () => reader.cancel().catch(() => undefined),
  };
}

/** Stores the checked bytes of a file that was missing. */
type Put = (file: KeptFile, bytes: ArrayBuffer) => Promise<void>;

/**
 * Fetches a pack and stores the files of it that are `missing`, one by one as their bytes arrive, so
 * no more than one file is held in memory. A pack that carries none of them is let go after its index.
 */
async function unpack(deps: KeepDeps, put: Put, pack: KeptFile, known: ReadonlyMap<string, KeptFile>, missing: ReadonlySet<string>): Promise<"done" | "mismatch" | "failed"> {
  const live = await deps.fetch(`/${pack.path}`, { cache: "no-store" });
  if (!live.ok || !live.body) return "failed";
  const from = pieces(live.body);
  const text = new TextDecoder();
  try {
    const digits = await from.take(INDEX_DIGITS);
    if (!digits) return "failed";
    const length = Number(text.decode(digits));
    if (!Number.isInteger(length) || length <= 0 || length > pack.bytes) return "mismatch";
    const index = await from.take(length);
    if (!index) return "failed";
    const files = readIndex(text.decode(index), known);
    if (!files) return "mismatch";
    let left = files.filter((file) => missing.has(file.path)).length;
    for (const file of files) {
      if (left === 0) break;
      const body = await from.take(file.bytes);
      if (!body) return "failed";
      if (!missing.has(file.path)) continue;
      if (!(await same(deps, body.buffer, file))) return "mismatch";
      await put(file, body.buffer);
      left--;
    }
    return "done";
  } finally {
    await from.stop();
  }
}

/**
 * Fetches files, each by itself, and stores them. One that fails or is not the record's is passed
 * over: a host may change a page and still send the packs whole.
 */
async function fetchAlone(deps: KeepDeps, put: Put, files: readonly KeptFile[]): Promise<void> {
  for (const file of files) {
    const body = await deps
      .fetch(`/${file.path}`, { cache: "no-cache" })
      .then((live) => (live.ok ? live.arrayBuffer() : undefined))
      .catch(() => undefined);
    if (!body || !(await same(deps, body, file))) continue;
    await put(file, body);
  }
}

/** Stores the build the server serves now, each file checked against /build.json. */
export async function keepBuild(deps: KeepDeps): Promise<KeepOutcome> {
  if (deps.stopped()) return "stopped";
  if (deps.savingData()) return "saving-data";
  try {
    const before = await keptSets(deps.caches, deps.now());
    const newest = before[0]?.mark;
    if (newest?.packs === deps.packs) return "already";
    const last = await readTries(deps);
    if (tooSoon(last, deps.now())) return "later";

    const answer = await deps.fetch("/build.json", { cache: "no-store" });
    if (!answer.ok) return "no-record";
    const text = await answer.text();
    const record = readRecord(parse(text));
    if (!record) return "no-record";

    const name = setName(record.hash);
    const held = before.find((set) => set.mark && set.name === name);
    if (held) {
      // The server went back to a build this device still holds (a rollback, or a revert that
      // builds the same bytes): it is the current one again, and the store answers with it.
      if (before[0] !== held) {
        await held.cache.put(MARK_PATH, markEntry({ ...held.mark!, at: deps.now() }));
        await keepOnly(deps.caches, before, name, before[0]!.name);
      }
      await forgetTries(deps.caches);
      return "already";
    }

    const tries = await deps.caches.open(TRIES);
    const alone = last !== undefined && last.count >= ALONE_AFTER;
    const begun: Tries = { packs: deps.packs, count: (last?.count ?? 0) + 1, idle: last?.idle ?? 0, small: last?.small ?? false, at: deps.now() };
    const note = (said: Tries) => tries.put(TRIES_PATH, new Response(JSON.stringify(said)));
    // A visit may end at any moment, so a try counts as idle until its first file is stored.
    await note(last ? { ...begun, idle: last.idle + 1, small: last.small || alone } : begun);
    const set = await deps.caches.open(name);
    // The page that stops keeping removes the sets it finds. One opened since is removed here.
    if (deps.stopped()) {
      await forgetAll(deps.caches);
      return "stopped";
    }

    // What this set or an earlier one holds already, unfinished ones too.
    const missing = new Set<string>();
    for (const file of record.files) {
      if (await heldBytes(deps, set, file)) continue;
      let bytes: ArrayBuffer | undefined;
      for (const earlier of before) if ((bytes = await heldBytes(deps, earlier.cache, file))) break;
      if (bytes) await set.put(`/${file.path}`, keptEntry(deps, file, bytes));
      else missing.add(file.path);
    }
    let stored = false;
    const put: Put = async (file, bytes) => {
      await set.put(`/${file.path}`, keptEntry(deps, file, bytes));
      missing.delete(file.path);
      if (!stored) await note(begun);
      stored = true;
    };
    const known = new Map(record.files.map((file) => [file.path, file]));
    if (alone) {
      const files = [...missing].map((path) => known.get(path)!).sort((a, b) => (last.small ? a.bytes - b.bytes : b.bytes - a.bytes));
      await fetchAlone(deps, put, files.slice(0, ALONE_MOST));
    }
    for (const pack of record.packs) {
      if (missing.size === 0) break;
      const outcome = await unpack(deps, put, pack, known, missing);
      if (outcome !== "done") return outcome;
    }
    if (missing.size > 0) return "mismatch";

    // The record itself, as it was read: the one file no record can name. /core reads it from here when the server is gone.
    await set.put("/build.json", new Response(text, { status: 200, headers: keptHeaders("build.json", record.hash, deps.headers) }));
    const bytes = record.files.reduce((sum, file) => sum + file.bytes, 0);
    await set.put(MARK_PATH, markEntry({ hash: record.hash, files: record.files.length, bytes, at: deps.now(), packs: packsName(record.packs) }));
    await keepOnly(deps.caches, before, name, newest && before[0]!.name);
    await forgetTries(deps.caches);
    return "kept";
  } catch {
    // No network, no room, a store that refuses: nothing is kept this time.
    return "failed";
  }
}

/** Removes every set, and the note of tries. */
export async function forgetAll(caches: CacheStorage): Promise<number> {
  const names = (await caches.keys()).filter(isSet);
  for (const name of names) await caches.delete(name);
  await forgetTries(caches);
  return names.length;
}

/** A server's answer that stands: a file or page, or a redirect the browser follows itself. */
const stands = (answer: Response): boolean => answer.ok || answer.type === "opaqueredirect" || (answer.status >= 300 && answer.status < 400);

/**
 * The answer to a same-site GET: a kept file named by its content at once, anything else the
 * server's when it stands, else the kept one, else whatever the server said (or its failure).
 */
export async function answer(deps: KeepDeps, request: Request, options: { page: boolean; limitMs?: number }): Promise<Response> {
  const { pathname } = new URL(request.url);
  const kept = () => fromKept(deps, pathname, options.page).catch(() => undefined);

  // A page always asks the server first. A file named by its content never does when it is kept, and
  // the others skip the wait while the server is taken as gone.
  if (!options.page && (pathname.startsWith("/assets/") || deps.now() < deps.gone.until)) {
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
