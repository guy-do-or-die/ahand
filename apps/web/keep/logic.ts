/**
 * The site keeps itself: the plain parts. The worker (worker.ts, built into /sw.js) stores the
 * files a build record names in the browser's own Cache Storage, one set per build, each file
 * checked against the record's sha256 before it is stored. The page reads the same sets to say
 * what this device keeps (src/keep.ts). Nothing here touches a network or a store.
 */

/** A set's name in Cache Storage: this prefix and the build's hash. */
export const SET_PREFIX = "ahand-kept-";
/** Inside a set, the entry written last: the set is whole once it is there. No build has a file of this name. */
export const MARK_PATH = "/.ahand-kept";
/** What the page posts to the active worker to have the build kept now (src/keep.ts, worker.ts). */
export const KEEP_NOW = "ahand-keep-now";
/** On every kept file: the sha256 it was checked against, so a later build takes unchanged files from here. */
export const SHA_HEADER = "x-ahand-sha256";

export interface KeptFile {
  path: string;
  sha256: string;
  bytes: number;
}

/** What a set is made from: a build's hash and its files, without the copy people download. */
export interface KeepRecord {
  hash: string;
  files: KeptFile[];
}

/** What a whole set says about itself. */
export interface KeptMark {
  hash: string;
  files: number;
  bytes: number;
  /** When the last file was stored, in milliseconds. */
  at: number;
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
 * Reads a `/build.json`. Anything that is not a build record with an `index.html` is nothing to
 * keep. The file the record names as `copy.file` is left out: it is the same app again, whole.
 */
export function readRecord(value: unknown): KeepRecord | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as { hash?: unknown; files?: unknown; copy?: unknown };
  if (typeof record.hash !== "string" || !HEX64.test(record.hash) || !Array.isArray(record.files)) return undefined;
  const copy = typeof record.copy === "object" && record.copy !== null ? (record.copy as { file?: unknown }).file : undefined;
  const files: KeptFile[] = [];
  for (const entry of record.files as unknown[]) {
    if (typeof entry !== "object" || entry === null) return undefined;
    const file = entry as Record<string, unknown>;
    if (typeof file.path !== "string" || !FILE_PATH.test(file.path)) return undefined;
    if (typeof file.sha256 !== "string" || !HEX64.test(file.sha256) || !whole(file.bytes)) return undefined;
    if (file.path === copy) continue;
    files.push({ path: file.path, sha256: file.sha256, bytes: file.bytes });
  }
  return files.some((file) => file.path === "index.html") ? { hash: record.hash, files } : undefined;
}

export function readMark(value: unknown): KeptMark | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const mark = value as Record<string, unknown>;
  if (typeof mark.hash !== "string" || !HEX64.test(mark.hash)) return undefined;
  if (!whole(mark.files) || !whole(mark.bytes) || !whole(mark.at)) return undefined;
  return { hash: mark.hash, files: mark.files, bytes: mark.bytes, at: mark.at };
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

/** Headers that describe the transfer, not the file: a kept body is already decoded and has no variants. */
const TRANSFER_HEADERS = ["content-encoding", "content-length", "transfer-encoding", "vary"];

/** The headers a kept file is stored with: the server's own (its policy among them) and the checked sha256. */
export function keptHeaders(from: Headers, sha256: string): Headers {
  const headers = new Headers(from);
  for (const name of TRANSFER_HEADERS) headers.delete(name);
  headers.set(SHA_HEADER, sha256);
  return headers;
}
