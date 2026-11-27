import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { hashDir } from "../../../tools/manifest.ts";
import { COPY_CONNECT, appCsp, cspMetaTag } from "../csp.ts";
import { COPY_FILE, COPY_FOLDER, COPY_MARK, copyIndexHtml, packApp, readZip, zipOf } from "../pack.ts";

/**
 * The copy people keep (pack.ts): what differs from the build it is packed from, that the archive
 * reads back whole and is the same bytes twice, and that the hash the site names is the hash of
 * the unpacked folder.
 */

const SOURCES = { rpcUrls: ["https://rpc.example"], relays: ["wss://relay.example"] };
const page = (meta: string) => `<!doctype html>\n<html>\n  <head>\n    <meta name="referrer" content="no-referrer" />\n    ${meta}\n    <title>aHand</title>\n  </head>\n  <body><div id="root"></div></body>\n</html>\n`;

const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** A small built folder: a page with the site's policy, two assets, another page, and a build.json that must stay behind. */
function fakeBuild(): { dist: string; config: string } {
  const root = mkdtempSync(join(tmpdir(), "ahand-pack-test-"));
  made.push(root);
  const dist = join(root, "dist");
  const files: Record<string, string> = {
    "index.html": page(cspMetaTag(SOURCES)),
    "exit.html": "<!doctype html><title>exit</title>",
    "assets/index-abc.js": "export const a = 1;\n".repeat(400),
    "assets/Ж.css": "body{margin:0}",
    "build.json": '{"hash":"stale"}',
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dist, path)), { recursive: true });
    writeFileSync(join(dist, path), text);
  }
  const config = join(root, "config.json");
  writeFileSync(config, JSON.stringify({ chain: { rpcUrls: SOURCES.rpcUrls }, relays: SOURCES.relays }));
  return { dist, config };
}

describe("the copy's policy", () => {
  test("adds any https address and this machine to connect-src, and changes nothing else", () => {
    const site = appCsp(SOURCES, "meta");
    const copy = appCsp({ ...SOURCES, copy: true }, "meta");
    expect(copy).toContain(`connect-src 'self' https://rpc.example wss://relay.example ${COPY_CONNECT.join(" ")}`);
    const rest = (policy: string) => policy.split("; ").filter((directive) => !directive.startsWith("connect-src"));
    expect(rest(copy)).toEqual(rest(site));
    expect(copy).toContain("script-src 'self'");
  });

  test("the site's own policy never names them", () => {
    for (const source of COPY_CONNECT) expect(appCsp(SOURCES).split("; ").find((d) => d.startsWith("connect-src"))!.split(" ")).not.toContain(source);
  });
});

describe("a copy's index.html", () => {
  test("carries the copy's policy in place of the site's, then the mark", () => {
    const html = copyIndexHtml(page(cspMetaTag(SOURCES)), SOURCES);
    expect(html).toContain(`${cspMetaTag({ ...SOURCES, copy: true })}\n    ${COPY_MARK}`);
    expect(html.match(/http-equiv="Content-Security-Policy"/g)).toHaveLength(1);
    expect(html).toContain("<title>aHand</title>");
  });

  test("a page with no policy (a dev build) is refused, and so is a copy packed twice", () => {
    expect(() => copyIndexHtml(page(""), SOURCES)).toThrow("no Content-Security-Policy");
    expect(() => copyIndexHtml(copyIndexHtml(page(cspMetaTag(SOURCES)), SOURCES), SOURCES)).toThrow("already a copy");
  });
});

describe("the archive", () => {
  const entries = [
    { path: "ahand-app/a.txt", bytes: Buffer.from("hello ".repeat(200)) },
    { path: "ahand-app/Ж/b.bin", bytes: Buffer.from([0, 1, 2, 3, 255]) },
    { path: "ahand-app/empty", bytes: Buffer.alloc(0) },
  ];

  test("reads back whole, names in UTF-8, and is the same bytes twice", () => {
    const archive = zipOf(entries);
    expect(Buffer.compare(archive, zipOf(entries))).toBe(0);
    const back = readZip(archive);
    expect(back.map((entry) => entry.path)).toEqual(entries.map((entry) => entry.path));
    for (const [i, entry] of back.entries()) expect(Buffer.compare(Buffer.from(entry.bytes), entries[i]!.bytes)).toBe(0);
    expect(archive.length).toBeLessThan(600); // the repeated text is deflated
  });

  test("a changed byte inside a file is noticed", () => {
    const archive = zipOf([{ path: "ahand-app/Ж/b.bin", bytes: Buffer.from([0, 1, 2, 3, 255]) }]);
    archive[30 + Buffer.byteLength("ahand-app/Ж/b.bin") + 2]! ^= 0xff;
    expect(() => readZip(archive)).toThrow("does not read back");
  });
});

describe("packing a build", () => {
  test("the archive holds every file but build.json and itself, a build.json of its own, and the hash the record names", () => {
    const { dist, config } = fakeBuild();
    const tree = { commit: "0".repeat(40), dirty: false };
    const copy = packApp(dist, config, tree);
    const archive = readFileSync(join(dist, COPY_FILE));
    expect(copy.file).toBe(COPY_FILE);
    expect(copy.bytes).toBe(archive.length);
    expect(copy.sha256).toBe(createHash("sha256").update(archive).digest("hex"));

    const out = join(dirname(dist), "unpacked");
    for (const entry of readZip(archive)) {
      mkdirSync(dirname(join(out, entry.path)), { recursive: true });
      writeFileSync(join(out, entry.path), entry.bytes);
    }
    const folder = join(out, COPY_FOLDER);
    const hashed = hashDir(folder);
    expect(hashed.files.map((file) => file.path)).toEqual(["assets/index-abc.js", "assets/Ж.css", "exit.html", "index.html"]);
    expect(copy.hash).toBe(hashed.hash);
    expect(copy.files).toBe(4);

    const record = JSON.parse(readFileSync(join(folder, "build.json"), "utf8")) as { hash: string; commit: string; copy?: unknown };
    expect(record.hash).toBe(copy.hash);
    expect(record.commit).toBe(tree.commit);
    expect(record.copy).toBeUndefined();
    expect(readFileSync(join(folder, "index.html"), "utf8")).toContain(COPY_MARK);
    // The build itself is left as it was.
    expect(readFileSync(join(dist, "index.html"), "utf8")).not.toContain("ahand-copy");
    expect(readFileSync(join(dist, "build.json"), "utf8")).toBe('{"hash":"stale"}');
  });

  test("packed again, the archive is the same bytes", () => {
    const { dist, config } = fakeBuild();
    const tree = { commit: null, dirty: null };
    const first = packApp(dist, config, tree);
    const second = packApp(dist, config, tree);
    expect(second).toEqual(first);
  });
});
