import { describe, expect, test } from "bun:test";
import { encodeLive, toText, type Hand } from "@ahand/sdk";

import { liveLink, ownDomain, ownHand, ownOptions, rootSeed } from "../../../../../packages/sdk/tests/link-fixtures";
import { cutKeys, KEY_REMOVED } from "./paste";

// A link as it travels: base64url of a few dozen bytes, or the digits a QR code carries.
const KEY = "AQEcO0p8sV2x9mK3RzWq7TnY4bH1cDfGhJkLmNpQrStUvWxYz0123456789_-Ab";
const DIGITS = "1029384756102938475610293847561029384756102938475610293847561029";
const CUT = KEY_REMOVED;

describe("cutKeys: a link's key never leaves in words", () => {
  test("an address with its scheme, in any case", () => {
    expect(cutKeys(`look https://ahand.in/84532/7#${KEY} please`)).toBe(`look https://ahand.in/84532/7#${CUT} please`);
    expect(cutKeys(`HTTPS://AHAND.IN/#${KEY}`)).toBe(`HTTPS://AHAND.IN/#${CUT}`);
    expect(cutKeys(`http://localhost:5173/#${KEY}`)).toBe(`http://localhost:5173/#${CUT}`);
  });

  test("an address without its scheme, as messengers show it", () => {
    expect(cutKeys(`ahand.in/#${KEY}`)).toBe(`ahand.in/#${CUT}`);
    expect(cutKeys(`(next.ahand.in/84532/7#${KEY}).`)).toBe(`(next.ahand.in/84532/7#${CUT}).`);
  });

  test("a lone # before a key, and a bare key, base64url or digits", () => {
    expect(cutKeys(`the key is #${KEY}`)).toBe(`the key is #${CUT}`);
    expect(cutKeys(`what is ${KEY}?`)).toBe(`what is ${CUT}?`);
    expect(cutKeys(`«${DIGITS}»`)).toBe(`«${CUT}»`);
  });

  test("a # a message app escaped as %23, inside a share address", () => {
    const shared = `https://t.me/share/url?url=https%3A%2F%2Fahand.in%2F84532%2F7%23${KEY}&text=hi`;
    const out = cutKeys(shared);
    expect(out).not.toContain(KEY);
    expect(out).toContain(`#${CUT}&text=hi`);
  });

  test("words, hashtags, accounts and hashes stay as written", () => {
    const words = "Who sees my question? #aHand on Base, account 0x5FbDB2315678afecb367f032d93F642f64180aa3, hash 0x1f2e3d4c5b6a79881f2e3d4c5b6a79881f2e3d4c5b6a79881f2e3d4c5b6a7988.";
    expect(cutKeys(words)).toBe(words);
    expect(cutKeys("https://ahand.in/84532/7 is public")).toBe("https://ahand.in/84532/7 is public");
    expect(cutKeys("line one\n\nline two")).toBe("line one\n\nline two");
  });

  test("cutting twice changes nothing", () => {
    const once = cutKeys(`ahand.in/#${KEY} and ${KEY} and #${KEY}`);
    expect(once).not.toContain(KEY);
    expect(cutKeys(once)).toBe(once);
  });
});

// Real links from the SDK: a live link carries its seed, and after a Shake the seed ends it.
const PATH = "https://ahand.in/8453/123456";
const hand: Hand = ownHand();
const fresh = async () => toText(await encodeLive({ domain: ownDomain, hand, signedShakes: [], seed: rootSeed }, ownOptions));
const shaken = async () => toText((await liveLink(hand, 1)).link);

describe("cutKeys: a broken-up key is still cut", () => {
  test("a character nobody sees right after # or inside the key", async () => {
    const text = await fresh();
    expect(cutKeys(`is this safe? ${PATH}#​${text}`)).toBe(`is this safe? ${PATH}#${CUT}`);
    for (const mark of ["​", "⁠", "­", "﻿", "‍"]) {
      expect(cutKeys(`${PATH}#${text.slice(0, 4)}${mark}${text.slice(4)}`)).toBe(`${PATH}#${CUT}`);
      expect(cutKeys(`${text.slice(0, 4)}${mark}${text.slice(4)}`)).toBe(CUT);
    }
  });

  test("a link wrapped across lines, at any place, before and after a Shake", async () => {
    for (const text of [await fresh(), await shaken()]) {
      for (let at = 1; at < text.length; at++) {
        const sent = cutKeys(`is this link safe?\n${PATH}#${text.slice(0, at)}\n${text.slice(at)}`);
        expect(sent).toBe(`is this link safe?\n${PATH}#${CUT}\n${CUT}`);
      }
      expect(cutKeys(`${PATH}#\r\n${text.slice(0, 5)}\r\n${text.slice(5, 30)}\n${text.slice(30)}`)).toBe(`${PATH}#\r\n${CUT}\r\n${CUT}\n${CUT}`);
    }
  });

  test("a share address escaped twice or more", async () => {
    const text = await fresh();
    for (const escaped of ["%2523", "%252523"]) {
      const sent = cutKeys(`https://t.me/share/url?url=https%253A%252F%252Fahand.in%252F8453%252F123456${escaped}${text}&text=hi`);
      expect(sent).not.toContain(text.slice(0, 8));
      expect(sent).toEndWith(`#${CUT}&text=hi`);
    }
  });

  test("words with invisible characters and lines after words stay as written", () => {
    const words = "a family 👨‍👩‍👧 in Lagos\nwho fixes a­Vespa?\nthanks";
    expect(cutKeys(words)).toBe(words);
  });

  test("the other characters nobody sees, a full-width #, and anything that stands inside an address's key", async () => {
    const text = await fresh();
    for (const mark of ["\u034F", "\uFE0F", "\u3164", "\u115F", "\uFFA0"]) {
      expect(cutKeys(`${PATH}#${mark}${text}`)).toBe(`${PATH}#${CUT}`);
      expect(cutKeys(`${text.slice(0, 4)}${mark}${text.slice(4)}`)).toBe(CUT);
    }
    expect(cutKeys(`${PATH}\uFF03${text}`)).toBe(`${PATH}#${CUT}`);
    for (const inside of ["%E2%80%8B", "%2B", "#", '"', "\u2800"]) {
      const sent = cutKeys(`${PATH}#${text.slice(0, 6)}${inside}${text.slice(6)} ok`);
      expect(sent).toBe(`${PATH}#${CUT} ok`);
      expect(cutKeys(sent)).toBe(sent);
    }
    expect(cutKeys(`https://t.me/share/url?url=https%3A%2F%2Fahand.in%2F8453%2F123456%23%E2%80%8B${text}&text=hi`)).toEndWith(`#${CUT}&text=hi`);
    // U+0085 breaks a line, as \n does.
    expect(cutKeys(`${PATH}#${text.slice(0, 6)}\u0085${text.slice(6)}`)).toBe(`${PATH}#${CUT}\u0085${CUT}`);
  });

  test("an address after a bracket or a label, whole or wrapped", async () => {
    const text = await fresh();
    expect(cutKeys(`[link](${PATH}#${text})`)).toBe(`[link](${PATH}#${CUT})`);
    expect(cutKeys(`[link](${PATH}#${text.slice(0, 12)}\n${text.slice(12)})`)).toBe(`[link](${PATH}#${CUT}\n${CUT})`);
    expect(cutKeys(`link:ahand.in/8453/123456#${text.slice(0, 12)}`)).toBe(`link:ahand.in/8453/123456#${CUT}`);
  });

  test("cutting a wrapped link twice changes nothing", async () => {
    const text = await shaken();
    const once = cutKeys(`${PATH}#\n${text.slice(0, 4)}\n${text.slice(4)}\nok`);
    expect(once).not.toContain(text.slice(4, 12));
    expect(cutKeys(once)).toBe(once);
  });
});
