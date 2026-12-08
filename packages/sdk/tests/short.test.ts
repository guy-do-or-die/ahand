import { describe, expect, it } from "vitest";

import {
  LinkError,
  OPEN_KEY_CHARS,
  SHORT_AUTHOR_BYTES,
  SHORT_KIND,
  addressFromRest,
  fromText,
  fullBlobReader,
  newShortKey,
  openBlobReader,
  openKeyIn,
  openPartOf,
  peekLink,
  restOf,
  seenShort,
  shortKeyIn,
  toShortAddress,
  toText,
} from "../src/index.js";

const SITE = "https://ahand.in";
const K = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
const AUTHOR = Uint8Array.from({ length: SHORT_AUTHOR_BYTES }, (_, i) => i + 0x11);
const OTHER_AUTHOR = Uint8Array.from({ length: SHORT_AUTHOR_BYTES }, (_, i) => i + 0x51);

describe("short link (v2 ephemeral author)", () => {
  it("encodes bare short links with author and K in fragment under /h/", () => {
    const address = toShortAddress({ site: SITE, author: AUTHOR, key: K });
    expect(address).toBe(`${SITE}/h/#${toText(Uint8Array.from([SHORT_KIND, ...AUTHOR, ...K]))}`);
    const [before, fragment] = address.split("#");
    expect(seenShort(before, fragment)).toEqual({ author: AUTHOR, key: K, card: false });
  });

  it("carries the 43-char author before # and 17-byte K after # when a card is wanted", () => {
    const address = toShortAddress({ site: SITE, author: AUTHOR, key: K, card: true });
    const [before, fragment] = address.split("#");
    expect(before.slice(SITE.length + 1)).toHaveLength(OPEN_KEY_CHARS);
    expect(fragment).toHaveLength(23);
    expect(seenShort(before, fragment)).toEqual({ author: AUTHOR, key: K, card: true });
    expect(openKeyIn(new URL(before).pathname)).toEqual(AUTHOR);
  });

  it("reads the digits form a QR code takes", () => {
    const address = toShortAddress({ site: SITE, author: AUTHOR, key: K, form: "digits" });
    const [before, fragment] = address.split("#");
    expect(fragment).toMatch(/^[0-9]+$/);
    expect(shortKeyIn(fragment)).toEqual({ author: AUTHOR, key: K });
    expect(seenShort(before, fragment)).toEqual({ author: AUTHOR, key: K, card: false });
  });

  it("is not a version 1 link: the link reader refuses it", () => {
    const bytes = fromText(toText(Uint8Array.from([SHORT_KIND, ...K])));
    expect(() => peekLink(bytes)).toThrow(LinkError);
  });

  it("refuses v1 short kind (0x20) and non-short fragments", () => {
    expect(shortKeyIn("")).toBeUndefined();
    expect(shortKeyIn("not a link!")).toBeUndefined();
    expect(shortKeyIn(toText(Uint8Array.from([0x10, ...K])))).toBeUndefined();
    expect(shortKeyIn(toText(Uint8Array.from([0x20, ...K])))).toBeUndefined();
    expect(shortKeyIn(toText(Uint8Array.from([SHORT_KIND, ...K, 0])))).toBeUndefined();
    expect(seenShort(`${SITE}/8453/1`, "AQ")).toBeUndefined();
  });

  it("refuses mismatched open key before # when bare fragment carries another author", () => {
    const other = toShortAddress({ site: SITE, author: OTHER_AUTHOR, key: newShortKey(), card: true }).split("#")[0];
    const bareFragment = toShortAddress({ site: SITE, author: AUTHOR, key: K }).split("#")[1];
    expect(() => seenShort(other, bareFragment)).toThrow(/open key/);
  });

  it("produces distinct fullBlobReader rcpt secrets for <author_A>#<key_B>", () => {
    const a = fullBlobReader(AUTHOR, K);
    const b = fullBlobReader(OTHER_AUTHOR, K);
    const c = fullBlobReader(AUTHOR, newShortKey());
    expect(new Set([a.rcpt, b.rcpt, c.rcpt]).size).toBe(3);
  });

  it("stands only under /h/ or under its 43-char open key", () => {
    const bareFragment = toShortAddress({ site: SITE, author: AUTHOR, key: K }).split("#")[1];
    const cardFragment = toShortAddress({ site: SITE, author: AUTHOR, key: K, card: true }).split("#")[1];
    expect(seenShort(`${SITE}/h/`, bareFragment)?.card).toBe(false);
    expect(seenShort("", bareFragment)?.card).toBe(false);
    expect(() => seenShort("", cardFragment)).toThrow(LinkError);
    expect(() => seenShort(`${SITE}/h/`, cardFragment)).toThrow(LinkError);
    expect(() => seenShort(`${SITE}/`, bareFragment)).toThrow(LinkError);
    expect(() => seenShort(`${SITE}/8453/12`, bareFragment)).toThrow(LinkError);
    expect(() => seenShort(`${SITE}/?d=AA`, bareFragment)).toThrow(LinkError);
    expect(() => seenShort(`${SITE}/short`, bareFragment)).toThrow(LinkError);
    expect(openKeyIn(`/${"1".repeat(OPEN_KEY_CHARS)}`)).toBeUndefined();
  });

  it("derives pure reader keys with no signing secret exposed", () => {
    const full = fullBlobReader(AUTHOR, K);
    const open = openBlobReader(AUTHOR);
    expect(full.author).toBe(open.author);
    expect(full.rcpt).not.toBe(open.rcpt);
    expect(full.rcpt).toMatch(/^0x[0-9a-f]{64}$/);
    expect(open.rcpt).toMatch(/^0x[0-9a-f]{64}$/);
    expect(Object.keys(full).sort()).toEqual(["author", "rcpt"]);
    expect(Object.keys(open).sort()).toEqual(["author", "rcpt"]);
  });

  it("stores the address without its site, and puts it back on any site", () => {
    const long = `${SITE}/8453/12?d=AAAA#BBBB`;
    const rest = restOf(long, SITE);
    expect(rest).toBe("/8453/12?d=AAAA#BBBB");
    expect(openPartOf(rest)).toBe("/8453/12?d=AAAA");
    expect(addressFromRest("https://www.ahand.in", rest)).toBe("https://www.ahand.in/8453/12?d=AAAA#BBBB");
    expect(addressFromRest(SITE, "/8453/12?d=AAAA", { withLink: false })).toBe(`${SITE}/8453/12?d=AAAA`);
  });

  it("refuses a stored rest that is not an address path", () => {
    for (const rest of ["8453#x", "//evil.example/#x", "/a b#x", "/#x#y", "/\u0000#x"]) expect(() => addressFromRest(SITE, rest)).toThrow(LinkError);
    expect(() => addressFromRest(SITE, "/8453/1#x", { withLink: false })).toThrow(LinkError);
    expect(() => restOf("https://other.example/#x", SITE)).toThrow(LinkError);
  });
});
