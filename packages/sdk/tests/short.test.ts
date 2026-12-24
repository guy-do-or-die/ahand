import { describe, expect, it } from "vitest";

import {
  CARD_KEY_CHARS,
  LinkError,
  MAX_STORED_CHARS,
  OPEN_KEY_CHARS,
  SALT_CHARS,
  SHORT_KIND,
  addressFromRest,
  cardKeyIn,
  cardNames,
  cardReader,
  fromText,
  makeShortRecords,
  openKeyIn,
  openPartInCard,
  openPartOf,
  openReader,
  peekLink,
  restInOpenRecord,
  restInRecord,
  restOf,
  seenShort,
  shortAddressOf,
  shortKeyIn,
  shortReader,
  toText,
} from "../src/index.js";

const SITE = "https://ahand.in";
const SALT = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
const UNLISTED = "/12?d=AAAA#BBBB";
const PUBLIC = "/12?d=CCCC#DDDD";
const HIDDEN = "/h/#EEEE";

describe("short link (v3: keys checked against what they point at)", () => {
  it("writes a bare short link as /h/# and a 16-byte key, 43 characters on ahand.in", () => {
    const made = makeShortRecords(HIDDEN, "bare", SALT);
    expect(made.records).toHaveLength(1);
    const { link, qr } = shortAddressOf(SITE, made);
    expect(link).toBe(`${SITE}/h/#${toText(Uint8Array.from([SHORT_KIND, ...made.key!]))}`);
    expect(link).toHaveLength(43);
    const [before, fragment] = qr.split("#");
    expect(before).toBe(`${SITE}/h/`);
    expect(fragment).toMatch(/^[0-9]{41}$/);
    expect(seenShort(before, fragment)).toEqual({ key: made.key });
    expect(seenShort("", link.split("#")[1])).toEqual({ key: made.key });
  });

  it("writes a short link with a card as /<16-character card key>#<key>, 57 characters on ahand.in", () => {
    const made = makeShortRecords(UNLISTED, "card", SALT);
    expect(made.records).toHaveLength(2);
    const { link, qr } = shortAddressOf(SITE, made);
    expect(link).toHaveLength(57);
    const [before, fragment] = link.split("#");
    expect(before.slice(SITE.length + 1)).toHaveLength(CARD_KEY_CHARS);
    expect(seenShort(before, fragment)).toEqual({ key: made.key, cardKey: made.cardKey });
    expect(cardKeyIn(new URL(before).pathname)).toEqual(made.cardKey);
    // The QR code takes the bare form of the same key: it finds the same full record.
    expect(seenShort(...(qr.split("#") as [string, string]))).toEqual({ key: made.key });
  });

  it("writes an open short link as /<12-character open key>, 29 characters on ahand.in, with nothing after #", () => {
    const made = makeShortRecords(PUBLIC, "open", SALT);
    const { link, qr } = shortAddressOf(SITE, made);
    expect(link).toHaveLength(29);
    expect(link).not.toContain("#");
    expect(qr).toBe(link);
    expect(openKeyIn(new URL(link).pathname)).toEqual(made.openKey);
    expect(new URL(link).pathname.slice(1)).toHaveLength(OPEN_KEY_CHARS);
  });

  it("stores the address after its salt and gives it back only to the key it hashes to", () => {
    const made = makeShortRecords(UNLISTED, "card", SALT);
    const [full, card] = made.records;
    expect(full.text.slice(SALT_CHARS)).toBe(UNLISTED);
    expect(restInRecord(made.key!, full.text)).toBe(UNLISTED);
    expect(cardNames(made.cardKey!, full.text)).toBe(true);
    expect(card.text.slice(SALT_CHARS)).toBe("/12?d=AAAA");
    expect(openPartInCard(made.cardKey!, card.text)).toBe("/12?d=AAAA");
    // The card's record says nothing of the full one: another salt, and no link in it.
    expect(card.text.slice(0, SALT_CHARS)).not.toBe(full.text.slice(0, SALT_CHARS));
    expect(card.text).not.toContain("#");
  });

  it("refuses a record that someone holding the link wrote in its place", () => {
    const made = makeShortRecords(UNLISTED, "card", SALT);
    const forged = made.records[0].text.slice(0, SALT_CHARS) + "/12?d=AAAA#XXXX";
    expect(restInRecord(made.key!, forged)).toBeUndefined();
    const otherSalt = makeShortRecords(UNLISTED, "card").records[0].text;
    expect(restInRecord(made.key!, otherSalt)).toBeUndefined();
    expect(openPartInCard(made.cardKey!, made.records[1].text.slice(0, SALT_CHARS) + "/13?d=AAAA")).toBeUndefined();
    // A card that names another address is not this link's.
    const another = makeShortRecords("/13?d=AAAA#BBBB", "card", SALT);
    expect(cardNames(another.cardKey!, made.records[0].text)).toBe(false);
    const open = makeShortRecords(PUBLIC, "open", SALT);
    expect(restInOpenRecord(open.openKey!, open.records[0].text)).toBe(PUBLIC);
    expect(restInOpenRecord(open.openKey!, open.records[0].text.replace("DDDD", "DDDE"))).toBeUndefined();
  });

  it("refuses text that is not a record", () => {
    const made = makeShortRecords(HIDDEN, "bare", SALT);
    for (const text of ["", "/h/#EEEE", "x".repeat(SALT_CHARS) + "/h/#EEEE", made.records[0].text.slice(0, SALT_CHARS) + "h/#EEEE"]) {
      expect(restInRecord(made.key!, text)).toBeUndefined();
    }
  });

  it("sends each record to a secret of its own and seals it with a conversation key of its own, both derived from the key alone", () => {
    const card = makeShortRecords(UNLISTED, "card", SALT);
    const open = makeShortRecords(PUBLIC, "open", SALT);
    expect(card.records[0]).toMatchObject(shortReader(card.key!));
    expect(card.records[1]).toMatchObject(cardReader(card.cardKey!));
    expect(open.records[0]).toMatchObject(openReader(open.openKey!));
    const all = [card.records[0], card.records[1], open.records[0]].flatMap((record) => [record.rcpt, record.conversation]);
    expect(new Set(all).size).toBe(6);
    for (const secret of all) expect(secret).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it("takes each form only for the address it fits", () => {
    expect(() => makeShortRecords(HIDDEN, "card")).toThrow(LinkError);
    expect(() => makeShortRecords(HIDDEN, "open")).toThrow(LinkError);
    expect(() => makeShortRecords(UNLISTED, "bare")).toThrow(LinkError);
    expect(() => makeShortRecords("/1#" + "A".repeat(MAX_STORED_CHARS), "card")).toThrow(LinkError);
  });

  it("never writes a card or open key of digits only, which would read as a Hand's number", () => {
    for (let i = 0; i < 200; i++) {
      const card = makeShortRecords(UNLISTED, "card");
      const open = makeShortRecords(PUBLIC, "open");
      expect(toText(card.cardKey!)).not.toMatch(/^[0-9]+$/);
      expect(toText(open.openKey!)).not.toMatch(/^[0-9]+$/);
    }
    expect(openKeyIn(`/${"1".repeat(OPEN_KEY_CHARS)}`)).toBeUndefined();
    expect(cardKeyIn(`/${"1".repeat(CARD_KEY_CHARS)}`)).toBeUndefined();
  });

  it("reads a fragment as a short link's key only when it is one", () => {
    const key = makeShortRecords(HIDDEN, "bare", SALT).key!;
    const bytes = fromText(toText(Uint8Array.from([SHORT_KIND, ...key])));
    expect(() => peekLink(bytes)).toThrow();
    expect(shortKeyIn("")).toBeUndefined();
    expect(shortKeyIn("not a link!")).toBeUndefined();
    expect(shortKeyIn(toText(Uint8Array.from([0x10, ...key])))).toBeUndefined();
    // Version 2 short links (0x21) and version 1 (0x20) are not read.
    expect(shortKeyIn(toText(Uint8Array.from([0x20, ...key])))).toBeUndefined();
    expect(shortKeyIn(toText(Uint8Array.from([0x21, ...key])))).toBeUndefined();
    expect(shortKeyIn(toText(Uint8Array.from([SHORT_KIND, ...key, 0])))).toBeUndefined();
    expect(seenShort(`${SITE}/8453/1`, "AQ")).toBeUndefined();
  });

  it("refuses a short link's key under a path no short link stands at", () => {
    const fragment = shortAddressOf(SITE, makeShortRecords(HIDDEN, "bare", SALT)).link.split("#")[1];
    expect(() => seenShort(`${SITE}/`, fragment)).toThrow(LinkError);
    expect(() => seenShort(`${SITE}/8453/12`, fragment)).toThrow(LinkError);
    expect(() => seenShort(`${SITE}/?d=AA`, fragment)).toThrow(LinkError);
    expect(() => seenShort(`${SITE}/short`, fragment)).toThrow(LinkError);
    expect(() => seenShort(`${SITE}/${"A".repeat(OPEN_KEY_CHARS)}`, fragment)).toThrow(LinkError);
    expect(() => seenShort(`${SITE}/${"A".repeat(CARD_KEY_CHARS)}?d=AA`, fragment)).toThrow(LinkError);
    expect(() => seenShort(`${SITE}/h/?x=1&d=AA`, fragment)).toThrow(LinkError);
    expect(() => seenShort(`${SITE}/short?x=1`, fragment)).toThrow(LinkError);
  });

  it("skips the query parameters a site it was posted on added, as a long address does", () => {
    const bare = makeShortRecords(HIDDEN, "bare", SALT);
    const card = makeShortRecords(UNLISTED, "card", SALT);
    for (const made of [bare, card]) {
      const [before, fragment] = shortAddressOf(SITE, made).link.split("#");
      expect(seenShort(`${before}?fbclid=IwAR0abc&utm_source=x`, fragment)).toEqual(seenShort(before, fragment));
    }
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
