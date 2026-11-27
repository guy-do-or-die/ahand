/**
 * The copy people keep: a finished build packed as one archive, `ahand-app.zip`, written beside
 * the build it was made from. Unpacked and served by any web server at the root of an address, it
 * is the app itself, and it moves money with no site of ours: thank, send back, take out.
 *
 *   bun apps/web/pack.ts <built folder> <app config.json>
 *
 * The copy holds every file of the build but `build.json` and the archive itself, with two
 * differences, both in index.html:
 *
 * - its Content-Security-Policy lets the page connect to any https address and to this machine
 *   (csp.ts `COPY_CONNECT`), because a copy reads the network at an address its person may type
 *   (src/config/own-rpc.ts). Scripts, styles and frames are held exactly as on the site;
 * - it carries `<meta name="ahand-copy">`, by which the app knows it is a copy.
 *
 * The copy has its own `build.json`, made the way the site's is (tools/manifest.ts `buildRecord`):
 * one hash over its files, and the command that recomputes it with coreutils in the unpacked
 * folder. The site's `build.json` names that hash under `copy`, so a person can hold the folder
 * they unpacked against what the site said it would be.
 *
 * The archive is the same bytes for the same build: entries sorted by path, one fixed date,
 * no extra fields. What is checked is the folder's hash, so a copy repacked by other tools still
 * checks.
 */
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";

import { buildRecord, hashDir, type BuildRecord } from "../../tools/manifest.ts";
import { cspMetaTag, cspSourcesOf, type CspSources } from "./csp.ts";

/** The archive's name beside the build, and the one folder inside it. */
export const COPY_FILE = "ahand-app.zip";
export const COPY_FOLDER = "ahand-app";
/** The mark in a copy's index.html (src/config/own-rpc.ts reads it). */
export const COPY_MARK = '<meta name="ahand-copy" content="1" />';

/** What the site's build.json says of its copy. */
export interface CopyRecord {
  /** The archive's path beside the build. */
  file: string;
  bytes: number;
  /** sha256 of the archive itself. */
  sha256: string;
  /** The hash of the unpacked folder, as the copy's own build.json states it and its command recomputes. */
  hash: string;
  /** How many files the folder's hash covers. */
  files: number;
}

const CSP_META = /<meta http-equiv="Content-Security-Policy" content="[^"]*" \/>/;

/** A build's index.html as its copy carries it: the copy's policy in place of the site's, then the mark. */
export function copyIndexHtml(html: string, sources: CspSources): string {
  if (!CSP_META.test(html)) throw new Error("pack: index.html carries no Content-Security-Policy meta tag to replace (a dev build cannot be packed)");
  if (html.includes('name="ahand-copy"')) throw new Error("pack: this index.html is already a copy's");
  return html.replace(CSP_META, () => `${cspMetaTag({ ...sources, copy: true })}\n    ${COPY_MARK}`);
}

export interface ZipEntry {
  /** The path inside the archive, with `/` between parts. */
  path: string;
  bytes: Uint8Array;
}

/**
 * A zip archive of `entries`, in the order given. Deflate where it is smaller, stored otherwise;
 * every entry dated 1980-01-01 00:00 and marked a plain file (0644), names in UTF-8.
 */
export function zipOf(entries: readonly ZipEntry[]): Buffer {
  const DOS_DATE = 0x0021; // 1980-01-01
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.path, "utf8");
    const raw = Buffer.from(entry.bytes);
    const packed = deflateRawSync(raw, { level: 9 });
    const stored = packed.length >= raw.length;
    const data = stored ? raw : packed;
    const method = stored ? 0 : 8;
    const sum = crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // names are UTF-8
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10); // time
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(sum, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, data);

    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt16LE((3 << 8) | 20, 4); // made on unix
    record.writeUInt16LE(20, 6);
    record.writeUInt16LE(0x0800, 8);
    record.writeUInt16LE(method, 10);
    record.writeUInt16LE(0, 12);
    record.writeUInt16LE(DOS_DATE, 14);
    record.writeUInt32LE(sum, 16);
    record.writeUInt32LE(data.length, 20);
    record.writeUInt32LE(raw.length, 24);
    record.writeUInt16LE(name.length, 28);
    record.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    record.writeUInt32LE(offset, 42);
    central.push(record, name);
    offset += local.length + name.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/**
 * Reads an archive `zipOf` wrote back into its entries, checking each one's checksum. Not a
 * general zip reader: it follows the central directory of an archive with no comment and no
 * extra fields. `packApp` reads its own archive with it before it lets the file stand.
 */
export function readZip(archive: Uint8Array): ZipEntry[] {
  const bytes = Buffer.from(archive);
  const end = bytes.length - 22;
  if (end < 0 || bytes.readUInt32LE(end) !== 0x06054b50) throw new Error("pack: not an archive this packer wrote");
  const count = bytes.readUInt16LE(end + 10);
  let at = bytes.readUInt32LE(end + 16);
  const entries: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (bytes.readUInt32LE(at) !== 0x02014b50) throw new Error("pack: the archive's list of files is broken");
    const method = bytes.readUInt16LE(at + 10);
    const sum = bytes.readUInt32LE(at + 16);
    const packed = bytes.readUInt32LE(at + 20);
    const size = bytes.readUInt32LE(at + 24);
    const nameLength = bytes.readUInt16LE(at + 28);
    const local = bytes.readUInt32LE(at + 42);
    const path = bytes.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const data = bytes.subarray(start, start + packed);
    const raw = method === 0 ? Buffer.from(data) : inflateRawSync(data);
    if (raw.length !== size || crc32(raw) !== sum) throw new Error(`pack: ${path} does not read back as it was packed`);
    entries.push({ path, bytes: raw });
    at += 46 + nameLength + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
  }
  return entries;
}

/**
 * Packs the build in `dist` (made with the configuration in `configFile`) into `dist/ahand-app.zip`
 * and returns what the site's build.json says of it. `tree` is the commit the build came from,
 * written into the copy's own build.json as into the site's.
 */
export function packApp(dist: string, configFile: string, tree?: Parameters<typeof buildRecord>[1]): CopyRecord {
  const root = resolve(dist);
  const index = join(root, "index.html");
  if (!existsSync(index)) throw new Error(`pack: no index.html in ${root}`);
  const sources = cspSourcesOf(JSON.parse(readFileSync(configFile, "utf8")));
  const out = join(root, COPY_FILE);
  rmSync(out, { force: true });

  const stage = mkdtempSync(join(tmpdir(), "ahand-pack-"));
  try {
    const folder = join(stage, COPY_FOLDER);
    for (const file of hashDir(root, ["build.json", COPY_FILE]).files) cpSync(join(root, file.path), join(folder, file.path));
    writeFileSync(join(folder, "index.html"), copyIndexHtml(readFileSync(index, "utf8"), sources));
    const record: BuildRecord = tree ? buildRecord(folder, tree) : buildRecord(folder);
    writeFileSync(join(folder, "build.json"), `${JSON.stringify(record, null, 2)}\n`);

    const paths = [...record.files.map((file) => file.path), "build.json"].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    const archive = zipOf(paths.map((path) => ({ path: `${COPY_FOLDER}/${path}`, bytes: readFileSync(join(folder, path)) })));
    if (readZip(archive).length !== paths.length) throw new Error("pack: the archive does not hold every file of the copy");
    writeFileSync(out, archive);
    return { file: COPY_FILE, bytes: archive.length, sha256: createHash("sha256").update(archive).digest("hex"), hash: record.hash, files: record.files.length };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const [dist, configFile] = process.argv.slice(2);
  if (!dist || !configFile) {
    console.error("usage: bun apps/web/pack.ts <built folder> <app config.json>");
    process.exit(2);
  }
  try {
    const copy = packApp(dist, configFile);
    console.log(`pack: ${join(dirname(join(resolve(dist), copy.file)), copy.file)}, ${copy.bytes} bytes, sha256 ${copy.sha256}; the unpacked folder's hash is ${copy.hash} over ${copy.files} files`);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
