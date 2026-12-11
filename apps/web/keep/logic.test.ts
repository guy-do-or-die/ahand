import { describe, expect, test } from "bun:test";

import { SHA_HEADER, hexOf, isPagePath, keptHeaders, readMark, readRecord, setName } from "./logic";

const A = "a".repeat(64);
const B = "b".repeat(64);
const file = (path: string, sha256 = A, bytes = 10) => ({ path, sha256, bytes });

describe("the build record a set is made from", () => {
  test("a record's files, without the copy people download that it names", () => {
    const record = readRecord({ hash: B, files: [file("ahand.html"), file("index.html"), file("assets/app-1.js")], copy: { file: "ahand.html" } });
    expect(record).toEqual({ hash: B, files: [file("index.html"), file("assets/app-1.js")] });
  });

  test("a file under .well-known is kept with the rest: the site's Farcaster manifest is one", () => {
    const record = readRecord({ hash: B, files: [file(".well-known/farcaster.json"), file("index.html")] });
    expect(record).toEqual({ hash: B, files: [file(".well-known/farcaster.json"), file("index.html")] });
  });

  test("nothing to keep without a page, a hash or a list", () => {
    expect(readRecord({ hash: B, files: [file("assets/app-1.js")] })).toBeUndefined();
    expect(readRecord({ hash: "b", files: [file("index.html")] })).toBeUndefined();
    expect(readRecord({ hash: B })).toBeUndefined();
    expect(readRecord("<!doctype html>")).toBeUndefined();
    expect(readRecord(null)).toBeUndefined();
  });

  test("a path that could leave the build's folder, or a hash that is not one, refuses the whole record", () => {
    for (const path of ["../index.html", "/index.html", "assets//a.js", "assets/../a.js", "a b.js", "assets/.hidden", ".hidden/a.js", ".well-known", "a/.well-known/x.json", ".well-known/../index.html", ".well-known/.x", "", "https://other.example/a.js", "a.js?x=1"]) {
      expect(readRecord({ hash: B, files: [file("index.html"), file(path)] })).toBeUndefined();
    }
    expect(readRecord({ hash: B, files: [file("index.html"), file("a.js", "A".repeat(64))] })).toBeUndefined();
    expect(readRecord({ hash: B, files: [file("index.html"), file("a.js", A, -1)] })).toBeUndefined();
    expect(readRecord({ hash: B, files: [file("index.html"), "a.js"] })).toBeUndefined();
  });
});

test("a set's mark is read only when every figure is there", () => {
  const mark = { hash: A, files: 3, bytes: 30, at: 1_700_000_000_000 };
  expect(readMark(mark)).toEqual(mark);
  expect(readMark({ ...mark, hash: "x" })).toBeUndefined();
  expect(readMark({ ...mark, at: "now" })).toBeUndefined();
  expect(readMark(undefined)).toBeUndefined();
});

test("a page address has no extension in its last part", () => {
  for (const path of ["/", "/thank", "/31337/2", "/without-us", "/v1.2/thank"]) expect(isPagePath(path)).toBe(true);
  for (const path of ["/index.html", "/exit.html", "/assets/app-1.js", "/build.json", "/sw.js"]) expect(isPagePath(path)).toBe(false);
});

test("a set is named by its build's hash, and bytes read as hex", () => {
  expect(setName(A)).toBe(`ahand-kept-${A}`);
  expect(hexOf(new Uint8Array([0, 15, 255]).buffer)).toBe("000fff");
});

test("a kept file carries the server's headers, without the ones that describe the transfer", () => {
  const headers = keptHeaders(new Headers({ "content-type": "text/html", "content-security-policy": "default-src 'self'", "content-encoding": "gzip", "content-length": "12", vary: "Accept-Encoding" }), A);
  expect(headers.get("content-type")).toBe("text/html");
  expect(headers.get("content-security-policy")).toBe("default-src 'self'");
  expect(headers.get(SHA_HEADER)).toBe(A);
  for (const gone of ["content-encoding", "content-length", "vary"]) expect(headers.has(gone)).toBe(false);
});
