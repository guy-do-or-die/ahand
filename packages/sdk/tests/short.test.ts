import { describe, expect, it } from "vitest";

import {
  LinkError,
  OPEN_KEY_CHARS,
  SHORT_KIND,
  addressFromRest,
  blobSecretsOf,
  fromText,
  newShortKey,
  openKeyIn,
  openKeyOf,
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

describe("short link", () => {
  it("is 43 characters on a short site, with only /h/ before #", () => {
    const address = toShortAddress({ site: SITE, key: K });
    expect(address).toBe(`${SITE}/h/#${toText(Uint8Array.from([SHORT_KIND, ...K]))}`);
    expect(address.length).toBe(43);
  });

  it("carries the open key before # when a card is wanted, and it reads back", () => {
    const address = toShortAddress({ site: SITE, key: K, card: true });
    expect(address.length).toBe(63);
    const [before, fragment] = address.split("#");
    expect(before.slice(SITE.length + 1)).toHaveLength(OPEN_KEY_CHARS);
    expect(seenShort(before, fragment)).toEqual({ key: K, card: true });
    expect(openKeyIn(new URL(before).pathname)).toEqual(openKeyOf(K));
  });

  it("reads the digits form a QR code takes", () => {
    const address = toShortAddress({ site: SITE, key: K, form: "digits" });
    const fragment = address.split("#")[1];
    expect(fragment).toMatch(/^[0-9]+$/);
    expect(shortKeyIn(fragment)).toEqual(K);
  });

  it("is not a version 1 link: the link reader refuses it", () => {
    const bytes = fromText(toText(Uint8Array.from([SHORT_KIND, ...K])));
    expect(() => peekLink(bytes)).toThrow(LinkError);
  });

  it("is not taken for anything else", () => {
    expect(shortKeyIn("")).toBeUndefined();
    expect(shortKeyIn("not a link!")).toBeUndefined();
    expect(shortKeyIn(toText(Uint8Array.from([0x10, ...K])))).toBeUndefined();
    expect(shortKeyIn(toText(Uint8Array.from([SHORT_KIND, ...K, 0])))).toBeUndefined();
    expect(seenShort(`${SITE}/8453/1`, "AQ")).toBeUndefined();
  });

  it("refuses another link's open key before #", () => {
    const other = toShortAddress({ site: SITE, key: newShortKey(), card: true }).split("#")[0];
    const fragment = toShortAddress({ site: SITE, key: K }).split("#")[1];
    expect(() => seenShort(other, fragment)).toThrow(/open key/);
  });

  it("stands only under /h/ or under its open key", () => {
    const fragment = toShortAddress({ site: SITE, key: K }).split("#")[1];
    expect(seenShort(`${SITE}/h/`, fragment)?.card).toBe(false);
    // The site's root is the site: a short link does not stand there.
    expect(() => seenShort(`${SITE}/`, fragment)).toThrow(LinkError);
    expect(seenShort("", fragment)?.card).toBe(false);
    expect(() => seenShort(`${SITE}/8453/12`, fragment)).toThrow(LinkError);
    expect(() => seenShort(`${SITE}/?d=AA`, fragment)).toThrow(LinkError);
    expect(() => seenShort(`${SITE}/short`, fragment)).toThrow(LinkError);
    // An open key of digits only would read as a Hand's number: it is never a card's path.
    expect(openKeyIn(`/${"1".repeat(OPEN_KEY_CHARS)}`)).toBeUndefined();
  });

  it("derives keys that differ by use and by key, and are valid secrets", () => {
    const a = blobSecretsOf(K);
    const b = blobSecretsOf(openKeyOf(K));
    expect(new Set([a.sign, a.rcpt, b.sign, b.rcpt]).size).toBe(4);
    for (const secret of [a.sign, a.rcpt]) expect(secret).toMatch(/^0x[0-9a-f]{64}$/);
    expect(blobSecretsOf(K)).toEqual(a);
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

describe("a fresh short key", () => {
  it("never has an open key of digits only", () => {
    for (let i = 0; i < 200; ++i) expect(toText(openKeyOf(newShortKey()))).not.toMatch(/^[0-9]+$/);
  });
});
