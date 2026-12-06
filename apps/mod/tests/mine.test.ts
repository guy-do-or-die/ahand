/** The helper reads their own card and nobody else's (mine.ts, docs/guard.md). */
import { describe, expect, test } from "bun:test";

import { newChatKey } from "@ahand/deliver";
import type { Hex } from "viem";

import { MINE_PLAIN_BYTES } from "../src/mine.ts";
import { BASE, CHAIN, RIGHT, stand, words } from "./helper-stand.ts";

const NONE: Record<string, string> = {};

describe("GET /v1/mine: the helper's own card", () => {
  test("the answer's own chat key reads its card, signed by K, sealed to that key and padded to one size", async () => {
    const s = await stand({ facts: false });
    const a = newChatKey();
    const give = await s.answer(a, words(1), NONE);
    const res = await s.ask(give, a);
    expect(res.status).toBe(200);
    const plain = await s.open(res, a);
    expect(Buffer.byteLength(plain.raw)).toBe(MINE_PLAIN_BYTES);
    expect(plain.giveHash.toLowerCase()).toBe(give);
    expect(plain.state).toBe("checked");
    expect(plain.revision).toBe("open");
    expect(plain.card).toEqual({ verdict: "checked", checks: { c1: "met", c2: "met" }, met: 2, reasons: [], mode: "model" });
  });

  test("nothing about other answers or who speaks, and never a hidden value", async () => {
    const s = await stand({ facts: false });
    const a = newChatKey();
    await s.answer(newChatKey(), words(1), NONE);
    const give = await s.answer(a, words(2), NONE);
    const plain = await s.open(await s.ask(give, a), a);
    for (const leak of ["order", "copies", "hops", "wrongGuessesBefore", "speaker", "consent"]) expect(plain.card).not.toHaveProperty(leak);
    expect(plain.raw).not.toContain("Barsik");
    expect(plain.raw).not.toContain("Murzik");
  });

  test("no header, a header for another give, or an old one: 401 whatever the give", async () => {
    const s = await stand({ facts: false });
    const a = newChatKey();
    const give = await s.answer(a, words(1), NONE);
    expect((await s.ask(give)).status).toBe(401);
    expect((await s.ask(give, a, `${BASE}/v1/mine/${CHAIN}/7?give=0x${"00".repeat(32)}`)).status).toBe(401);
    expect((await s.ask(give, a, `${BASE}/v1/hands/${CHAIN}/7/cards`)).status).toBe(401);
  });

  test("another key's answer and no answer at all are the same 404: a stranger learns nothing", async () => {
    const s = await stand({ facts: false });
    const a = newChatKey();
    const stranger = newChatKey();
    const give = await s.answer(a, words(1), NONE);
    const theirs = await s.ask(give, stranger);
    const none = await s.ask(`0x${"ab".repeat(32)}`, stranger);
    expect(theirs.status).toBe(404);
    expect(none.status).toBe(404);
    expect(await theirs.text()).toBe(await none.text());
    expect((await s.ask(give, stranger)).headers.get("content-type")).toBe("application/json");
  });

  test("the leak check: across many answers, no key ever reads a card but its own", async () => {
    const s = await stand({ facts: false });
    const chats = Array.from({ length: 5 }, () => newChatKey());
    const gives: Hex[] = [];
    for (const [i, chat] of chats.entries()) gives.push(await s.answer(chat, words(i), NONE));
    for (const [i, chat] of chats.entries()) {
      for (const [j, give] of gives.entries()) {
        const res = await s.ask(give, chat);
        if (i === j) expect((await s.open(res, chat)).giveHash.toLowerCase()).toBe(give);
        else expect(res.status).toBe(404);
      }
    }
  }, 30_000);

  test("a Hand with a control question shows no writer a card: right or wrong, the same 404", async () => {
    const s = await stand();
    const a = newChatKey();
    const b = newChatKey();
    const right = await s.answer(a, words(1), RIGHT);
    const wrong = await s.answer(b, words(2), { h1: "Murzik" });
    const r1 = await s.ask(right, a);
    const r2 = await s.ask(wrong, b);
    expect(r1.status).toBe(404);
    expect(r2.status).toBe(404);
    expect(await r1.text()).toBe(await r2.text());
  });

  test("after the Hand is erased nothing is served", async () => {
    const s = await stand({ facts: false });
    const a = newChatKey();
    const give = await s.answer(a, words(1), NONE);
    s.h.erased = true;
    expect((await s.ask(give, a)).status).toBe(404);
  });

  test("the first's card says a revision came and names it; the revision's says the one revision is used", async () => {
    const s = await stand({ facts: false });
    const a = newChatKey();
    const first = await s.answer(a, words(1), NONE);
    const revision = await s.answer(a, words(2), NONE);
    const old = await s.open(await s.ask(first, a), a);
    expect(old).toMatchObject({ state: "checked", revision: "used" });
    expect(old.revisedBy?.toLowerCase()).toBe(revision);
    expect(await s.open(await s.ask(revision, a), a)).toMatchObject({ state: "checked", revision: "used" });
    // a stranger still gets the plain 404 for either
    expect((await s.ask(first, newChatKey())).status).toBe(404);
  });
});
