import { describe, expect, test } from "bun:test";
import { verifyEvent } from "nostr-tools/pure";

import { httpAuth, newChatKey } from "../src/index.ts";

describe("a NIP-98 header signed by a chat key", () => {
  test("names the URL and the method and is the key's", async () => {
    const key = newChatKey();
    const header = await httpAuth("https://mod.example/v1/hands/84532/7/cards", "GET", key.secret);
    expect(header.startsWith("Nostr ")).toBe(true);
    const event = JSON.parse(Buffer.from(header.slice(6), "base64").toString("utf8"));
    expect(event.kind).toBe(27235);
    expect(event.pubkey).toBe(key.pub.slice(2));
    expect(event.tags).toEqual([["u", "https://mod.example/v1/hands/84532/7/cards"], ["method", "GET"]]);
    expect(verifyEvent(event)).toBe(true);
    expect(Math.abs(event.created_at - Date.now() / 1000)).toBeLessThan(5);
  });
});
