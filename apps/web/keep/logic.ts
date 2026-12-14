/**
 * The site keeps itself: the plain parts. The worker (worker.ts, built into /sw.js) stores the
 * files a build record names in the browser's own Cache Storage, one set per build, each file
 * checked against the record's sha256 before it is stored. The files arrive in packs, a few files
 * the build makes (packs.ts). The page reads the same sets to say what this device keeps
 * (src/keep.ts). Nothing here touches a network or a store.
 */

/** The copy people download (pack.ts), beside the build. It is the same app again, whole, so it is not kept. */
export const COPY_FILE = "ahand.html";

/** A set's name in Cache Storage: this prefix and the build's hash. */
export const SET_PREFIX = "ahand-kept-";
/** Inside a set, the entry written last: the set is whole once it is there. No build has a file of this name. */
export const MARK_PATH = "/.ahand-kept";
/** What the page posts to the active worker to have the build kept now (src/keep.ts, worker.ts). */
export const KEEP_NOW = "ahand-keep-now";
/** What it posts when the person stops keeping: an unregistered worker still runs while its page is open. */
export const KEEP_STOP = "ahand-keep-stop";
/** On every kept file: the sha256 it was checked against, so a later build takes unchanged files from here. */
export const SHA_HEADER = "x-ahand-sha256";

export interface KeptFile {
  path: string;
  sha256: string;
  bytes: number;
}

/** What a set is made from: a build's hash, its files that are kept, and the packs that carry them, the smallest first. */
export interface KeepRecord {
  hash: string;
  files: KeptFile[];
  packs: KeptFile[];
}

/** What a whole set says about itself. */
export interface KeptMark {
  hash: string;
  files: number;
  bytes: number;
  /** When the last file was stored, in milliseconds. */
  at: number;
  /** The build's packs, as `packsName` writes them. Empty for a set from before builds had packs. */
  packs: string;
}

const HEX64 = /^[0-9a-f]{64}$/;
/**
 * A file of a build: no leading slash, no empty, `.` or `..` part, nothing a URL would rewrite. The
 * one part that may start with a dot is a first `.well-known` (RFC 8615): the site serves its
 * Farcaster manifest there, and a record that names it is still the build to keep.
 */
const FILE_PATH = /^(\.well-known\/)?[A-Za-z0-9_][A-Za-z0-9._-]*(\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/;

const whole = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/**
 * A pack of a build's files (packs.ts): among the hash-named files, so it is cached for good, and
 * named by its own sha256. The `~` is for the workers of builds without packs: they fetch each file
 * of a record by itself, some 250 requests, and refuse a whole record with this sign in a path. So a
 * browser that has one leaves the keeping to this build's worker.
 */
const PACK = /^assets\/kept~[0-9a-f]{64}\.txt$/;
export const isPack = (path: string): boolean => PACK.test(path);
export const packPath = (sha256: string): string => `assets/kept~${sha256}.txt`;

/** A build's packs in one line: what the worker is built with, and what a whole set's mark names. */
export const packsName = (packs: readonly { path: string }[]): string => packs.map((pack) => pack.path).sort().join(" ");

/**
 * Whether a file of the build is kept. Left out: the copy people download, the white paper's PDFs
 * (2.3 MB for a download), the worker (the browser keeps it itself, and asks no worker for it), the
 * record (the worker stores it as it read it) and the packs.
 */
export const isKept = (path: string): boolean => path !== COPY_FILE && path !== "sw.js" && path !== "build.json" && !path.endsWith(".pdf") && !isPack(path);

/** Reads a `/build.json`. Anything that is not a build record with an `index.html` and packs is nothing to keep. */
export function readRecord(value: unknown): KeepRecord | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as { hash?: unknown; files?: unknown };
  if (typeof record.hash !== "string" || !HEX64.test(record.hash) || !Array.isArray(record.files)) return undefined;
  const files: KeptFile[] = [];
  const packs: KeptFile[] = [];
  for (const entry of record.files as unknown[]) {
    if (typeof entry !== "object" || entry === null) return undefined;
    const file = entry as Record<string, unknown>;
    if (typeof file.path !== "string" || !(isPack(file.path) || FILE_PATH.test(file.path))) return undefined;
    if (typeof file.sha256 !== "string" || !HEX64.test(file.sha256) || !whole(file.bytes)) return undefined;
    if (isPack(file.path)) packs.push({ path: file.path, sha256: file.sha256, bytes: file.bytes });
    else if (isKept(file.path)) files.push({ path: file.path, sha256: file.sha256, bytes: file.bytes });
  }
  packs.sort((a, b) => a.bytes - b.bytes);
  return packs.length > 0 && files.some((file) => file.path === "index.html") ? { hash: record.hash, files, packs } : undefined;
}

/**
 * A pack is text and bytes in a row: the length of its index in `INDEX_DIGITS` decimal digits, the
 * index (`[["index.html", 7507], …]`, each file's path and length), then the files' bytes in that
 * order, the small ones first. Nothing in it is compressed: the host compresses it on the wire, and the same build
 * makes the same pack on any machine.
 */
export const INDEX_DIGITS = 8;

/** Reads a pack's index. Undefined unless every file in it is one `known` names, with the same length. */
export function readIndex(text: string, known: ReadonlyMap<string, KeptFile>): KeptFile[] | undefined {
  let list: unknown;
  try {
    list = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!Array.isArray(list)) return undefined;
  const files: KeptFile[] = [];
  for (const entry of list as unknown[]) {
    const [path, bytes] = Array.isArray(entry) ? (entry as unknown[]) : [];
    const file = typeof path === "string" ? known.get(path) : undefined;
    if (!file || file.bytes !== bytes) return undefined;
    files.push(file);
  }
  return files;
}

export function readMark(value: unknown): KeptMark | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const mark = value as Record<string, unknown>;
  if (typeof mark.hash !== "string" || !HEX64.test(mark.hash)) return undefined;
  if (!whole(mark.files) || !whole(mark.bytes) || !whole(mark.at)) return undefined;
  return { hash: mark.hash, files: mark.files, bytes: mark.bytes, at: mark.at, packs: typeof mark.packs === "string" ? mark.packs : "" };
}

export const setName = (hash: string): string => `${SET_PREFIX}${hash}`;
export const isSet = (name: string): boolean => name.startsWith(SET_PREFIX);

/** A page of the app, not a file: the last part of the path has no extension (/, /thank, /31337/2). */
export function isPagePath(pathname: string): boolean {
  return !pathname.slice(pathname.lastIndexOf("/") + 1).includes(".");
}

export function hexOf(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** What the site sends with its pages (csp.ts): the app's headers, and exit.html's own policy. Built into the worker. */
export interface SiteHeaders {
  app: Record<string, string>;
  exit: string;
}

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  woff: "font/woff",
  woff2: "font/woff2",
};

/** The headers a kept file is stored with: the ones the site sends with it, its type and the checked sha256. */
export function keptHeaders(path: string, sha256: string, site: SiteHeaders): Headers {
  const headers = new Headers(site.app);
  if (path === "exit.html") headers.set("content-security-policy", site.exit);
  headers.set("content-type", TYPES[path.slice(path.lastIndexOf(".") + 1)] ?? "application/octet-stream");
  headers.set(SHA_HEADER, sha256);
  return headers;
}
