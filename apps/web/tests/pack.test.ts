import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { COPY_CONNECT, appCsp } from "../csp.ts";
import { COPY_FILE, COPY_MARK, copyCsp, copyPage, copyRecordOf } from "../pack.ts";

/**
 * The copy people keep (pack.ts): one file. What its page differs in from the page the build
 * made, that nothing of it is left at an address, and what the site's record says of it.
 */

const SOURCES = { rpcUrls: ["https://rpc.example"], relays: ["wss://relay.example"] };
const CODE = 'const mark = {light:"/ahand-mark-light.svg",dark:`/ahand-mark-dark.svg`}; document.title = "aHand";';
/** A page as the one-file build leaves it: the referrer tag, the icon at the site's root, styles and one script inline. */
const built = (code = CODE) =>
  `<!doctype html>\n<html>\n  <head>\n    <meta name="referrer" content="no-referrer" />\n    <link rel="icon" type="image/svg+xml" href="/ahand-icon.svg" />\n    <title>aHand</title>\n    <script type="module" crossorigin>${code}</script>\n    <style>body{margin:0}</style>\n  </head>\n  <body><div id="root"></div></body>\n</html>\n`;
const ROOT_FILES = { "ahand-icon.svg": Buffer.from("<svg>icon</svg>"), "ahand-mark-light.svg": Buffer.from("<svg>light</svg>"), "ahand-mark-dark.svg": Buffer.from("<svg>dark</svg>") };
const inside = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
const sha = (text: string) => `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;

const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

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

  test("a copy's page: its one script by sha256 and no other, fonts from the page itself, no worker, no Privy", () => {
    const policy = copyCsp({ ...SOURCES, ...{ privy: true, keep: true } }, built());
    expect(policy).toBe(
      appCsp({ ...SOURCES, copy: true }, "meta")
        .replace("script-src 'self'", `script-src 'self' ${sha(CODE)}`)
        .replace("font-src 'self'", "font-src 'self' data:"),
    );
    expect(policy).toContain("worker-src 'none'");
    expect(policy).not.toContain("privy");
    expect(policy).not.toContain("unsafe-eval");
    expect(() => copyCsp(SOURCES, "<!doctype html><title>no code</title>")).toThrow("no code");
    expect(() => copyCsp(SOURCES, '<script src="https://other.example/a.js"></script>')).toThrow("from an address");
  });
});

describe("the copy's page", () => {
  test("the policy and the mark stand right after the referrer tag, before any code", () => {
    const page = copyPage(built(), SOURCES, ROOT_FILES);
    const policy = copyCsp(SOURCES, page).replaceAll("&", "&amp;").replaceAll('"', "&quot;");
    expect(page).toContain(`<meta name="referrer" content="no-referrer" />\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />\n    ${COPY_MARK}`);
    expect(page.indexOf("http-equiv=")).toBeLessThan(page.indexOf("<script"));
    expect(page.match(/ahand-copy/g)).toHaveLength(1);
  });

  test("the files the site serves from its root are written into the page, and the script's hash is taken after that", () => {
    const page = copyPage(built(), SOURCES, ROOT_FILES);
    expect(page).toContain(`href="${inside("<svg>icon</svg>")}"`);
    expect(page).toContain(`light:"${inside("<svg>light</svg>")}"`);
    expect(page).toContain(`dark:\`${inside("<svg>dark</svg>")}\``);
    expect(page).not.toMatch(/["'`]\/ahand-/);
    const code = /<script[^>]*>([\s\S]*?)<\/script>/.exec(page)![1]!;
    expect(page).toContain(sha(code));
    expect(code).not.toBe(CODE);
  });

  test("what makes the site an app of the Home Screen is left out: a file is not one, and its icon is not carried twice", () => {
    const home = built().replace("    <title>", '    <!-- Added to a phone\'s Home Screen, aHand opens as an app of its own. -->\n    <link rel="manifest" href="/manifest.webmanifest" />\n    <link rel="apple-touch-icon" href="/icon.png" />\n    <title>');
    const page = copyPage(home, SOURCES, { ...ROOT_FILES, "manifest.webmanifest": Buffer.from("{}"), "icon.png": Buffer.from("png") });
    expect(page).not.toMatch(/manifest|apple-touch-icon|Home Screen|image\/png/);
    expect(page).toBe(copyPage(built(), SOURCES, ROOT_FILES));
  });

  test("a longer name that only starts the same is left alone", () => {
    const page = copyPage(built('const other = "/ahand-icon.svg.map";'), SOURCES, ROOT_FILES);
    expect(page).toContain('"/ahand-icon.svg.map"');
  });

  test("a page that still asks an address for a file, or is not the build's page, is refused", () => {
    expect(() => copyPage(built().replace("<style>", '<link rel="stylesheet" href="./assets/a.css"><style>'), SOURCES)).toThrow("still asks an address");
    expect(() => copyPage(built('import("/assets/lang-ru.js")'), SOURCES)).toThrow("still asks an address");
    // A library's own words about a tag are not a tag.
    expect(() => copyPage(built('const warning = `valid for a <link rel="modulepreload" as="..." /> tag`;'), SOURCES)).not.toThrow();
    expect(() => copyPage(built().replace('<meta name="referrer" content="no-referrer" />', ""), SOURCES)).toThrow("no referrer");
    expect(() => copyPage(copyPage(built(), SOURCES, ROOT_FILES), SOURCES, ROOT_FILES)).toThrow("already a copy");
    expect(() => copyPage(built(), SOURCES, { "notes.txt": Buffer.from("x") })).toThrow("cannot carry");
  });

  test("the same build's page is the same bytes twice", () => {
    expect(copyPage(built(), SOURCES, ROOT_FILES)).toBe(copyPage(built(), SOURCES, ROOT_FILES));
  });
});

describe("what the site's record says of its copy", () => {
  test("the file's name, its size and its sha256: one number to check", () => {
    const dist = mkdtempSync(join(tmpdir(), "ahand-pack-test-"));
    made.push(dist);
    const page = copyPage(built(), SOURCES, ROOT_FILES);
    writeFileSync(join(dist, COPY_FILE), page);
    expect(copyRecordOf(dist)).toEqual({ file: "ahand.html", bytes: Buffer.byteLength(page), sha256: createHash("sha256").update(page).digest("hex") });
  });

  test("a build with no copy, or with some other page under its name, stops", () => {
    const dist = mkdtempSync(join(tmpdir(), "ahand-pack-test-"));
    made.push(dist);
    expect(() => copyRecordOf(dist)).toThrow("made no ahand.html");
    writeFileSync(join(dist, COPY_FILE), built());
    expect(() => copyRecordOf(dist)).toThrow("not a copy's page");
  });
});
