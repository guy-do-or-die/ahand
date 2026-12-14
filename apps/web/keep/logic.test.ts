import { describe, expect, test } from "bun:test";

import { SHA_HEADER, hexOf, isKept, isPagePath, keptHeaders, packPath, packsName, readIndex, readMark, readRecord, setName } from "./logic";

const A = "a".repeat(64);
const B = "b".repeat(64);
const file = (path: string, sha256 = A, bytes = 10) => ({ path, sha256, bytes });

const PACK = file(packPath(A), A, 99);

describe("the build record a set is made from", () => {
  test("a record's files and its packs, the smallest pack first, without what is not kept", () => {
    const small = file(packPath(B), B, 7);
    const left = ["ahand.html", "sw.js", "paper/ahand-whitepaper-0.1-en.pdf"].map((path) => file(path));
    const record = readRecord({ hash: B, files: [...left, PACK, small, file("index.html"), file("assets/app-1.js")], copy: { file: "ahand.html" } });
    expect(record).toEqual({ hash: B, files: [file("index.html"), file("assets/app-1.js")], packs: [small, PACK] });
    for (const path of [...left.map(({ path }) => path), "build.json", PACK.path]) expect(isKept(path)).toBe(false);
    for (const path of ["exit.html", "icon-1024.png", "paper/figures/fig-1-chains.svg", "assets/kept-1.js"]) expect(isKept(path)).toBe(true);
  });

  test("a file under .well-known is kept with the rest: the site's Farcaster manifest is one", () => {
    const record = readRecord({ hash: B, files: [file(".well-known/farcaster.json"), file("index.html"), PACK] });
    expect(record?.files).toEqual([file(".well-known/farcaster.json"), file("index.html")]);
  });

  test("nothing to keep without a page, a pack, a hash or a list", () => {
    expect(readRecord({ hash: B, files: [file("assets/app-1.js"), PACK] })).toBeUndefined();
    expect(readRecord({ hash: B, files: [file("index.html")] })).toBeUndefined();
    expect(readRecord({ hash: "b", files: [file("index.html"), PACK] })).toBeUndefined();
    expect(readRecord({ hash: B })).toBeUndefined();
    expect(readRecord("<!doctype html>")).toBeUndefined();
    expect(readRecord(null)).toBeUndefined();
  });

  test("a path that could leave the build's folder, or a hash that is not one, refuses the whole record", () => {
    for (const path of ["../index.html", "/index.html", "assets//a.js", "assets/../a.js", "a b.js", "assets/.hidden", ".hidden/a.js", ".well-known", "a/.well-known/x.json", ".well-known/../index.html", ".well-known/.x", "", "https://other.example/a.js", "a.js?x=1"]) {
      expect(readRecord({ hash: B, files: [file("index.html"), PACK, file(path)] })).toBeUndefined();
    }
    expect(readRecord({ hash: B, files: [file("index.html"), PACK, file("a.js", "A".repeat(64))] })).toBeUndefined();
    expect(readRecord({ hash: B, files: [file("index.html"), PACK, file("a.js", A, -1)] })).toBeUndefined();
    expect(readRecord({ hash: B, files: [file("index.html"), PACK, "a.js"] })).toBeUndefined();
  });
});

test("a set's mark is read only when every figure is there", () => {
  const mark = { hash: A, files: 3, bytes: 30, at: 1_700_000_000_000, packs: PACK.path };
  expect(readMark(mark)).toEqual(mark);
  expect(readMark({ ...mark, hash: "x" })).toBeUndefined();
  expect(readMark({ ...mark, at: "now" })).toBeUndefined();
  // A set kept before builds had packs is whole all the same.
  expect(readMark({ ...mark, packs: undefined })).toEqual({ ...mark, packs: "" });
  expect(readMark(undefined)).toBeUndefined();
});

test("a pack's index is read only when every file in it is the record's, at its length", () => {
  const known = new Map([file("index.html", A, 7), file("assets/app-1.js")].map((entry) => [entry.path, entry]));
  expect(readIndex('[["assets/app-1.js",10],["index.html",7]]', known)).toEqual([file("assets/app-1.js"), file("index.html", A, 7)]);
  for (const text of ['[["index.html",8]]', '[["other.html",7]]', '[["index.html"]]', '["index.html"]', "{}", "[[", ""]) expect(readIndex(text, known), text).toBeUndefined();
});

test("a worker from before builds had packs refuses a record that names one, so it does not fetch the build file by file", () => {
  const thatWorkersFile = /^(\.well-known\/)?[A-Za-z0-9_][A-Za-z0-9._-]*(\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/;
  expect(thatWorkersFile.test("assets/app-1.js")).toBe(true);
  expect(thatWorkersFile.test(packPath(A))).toBe(false);
});

test("a build's packs read the same in any order", () => {
  expect(packsName([{ path: packPath(B) }, { path: packPath(A) }])).toBe(packsName([{ path: packPath(A) }, { path: packPath(B) }]));
});

test("a page address has no extension in its last part", () => {
  for (const path of ["/", "/thank", "/31337/2", "/without-us", "/v1.2/thank"]) expect(isPagePath(path)).toBe(true);
  for (const path of ["/index.html", "/exit.html", "/assets/app-1.js", "/build.json", "/sw.js"]) expect(isPagePath(path)).toBe(false);
});

test("a set is named by its build's hash, and bytes read as hex", () => {
  expect(setName(A)).toBe(`ahand-kept-${A}`);
  expect(hexOf(new Uint8Array([0, 15, 255]).buffer)).toBe("000fff");
});

test("a kept file carries the site's headers, its type and the checked hash, and exit.html its own policy", () => {
  const site = { app: { "Content-Security-Policy": "default-src 'self'", "Referrer-Policy": "no-referrer" }, exit: "default-src 'none'" };
  const page = keptHeaders("index.html", A, site);
  expect(page.get("content-type")).toBe("text/html; charset=utf-8");
  expect(page.get("content-security-policy")).toBe("default-src 'self'");
  expect(page.get("referrer-policy")).toBe("no-referrer");
  expect(page.get(SHA_HEADER)).toBe(A);
  expect(keptHeaders("exit.html", A, site).get("content-security-policy")).toBe("default-src 'none'");
  expect(keptHeaders("assets/app-1.js", A, site).get("content-type")).toBe("text/javascript; charset=utf-8");
  expect(keptHeaders("assets/font.woff2", A, site).get("content-type")).toBe("font/woff2");
  expect(keptHeaders("a.unknown", A, site).get("content-type")).toBe("application/octet-stream");
});
