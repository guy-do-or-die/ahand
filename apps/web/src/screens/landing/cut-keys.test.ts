import { describe, expect, test } from "bun:test";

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
