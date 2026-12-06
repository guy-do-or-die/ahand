/** One revision per helper key, in the first answer's place and by its own arrival (revise.ts). */
import { describe, expect, test } from "bun:test";

import { newChatKey } from "@ahand/deliver";
import { guardDomain, PICK_TYPES } from "@ahand/sdk";

import { pick } from "../src/award.ts";
import { CHAIN, RIGHT, stand, words, WRONG } from "./helper-stand.ts";

describe("one revision", () => {
  test("the same key's second answer takes the first's place: out of the cards, the Pick and the award", async () => {
    const s = await stand();
    const a = newChatKey();
    const first = await s.answer(a, words(1), RIGHT);
    const before = s.h.plain!.cardsHash;
    expect(s.h.plain!.cards.map((c) => c.giveHash.toLowerCase())).toEqual([first]);
    const revision = await s.answer(a, words(2), RIGHT);
    expect(revision).not.toBe(first);
    expect(s.h.answers.has(first)).toBe(false);
    expect(s.mod.held.has(first)).toBe(false);
    expect(s.h.plain!.cards.map((c) => c.giveHash.toLowerCase())).toEqual([revision]);
    expect(s.mod.engine.awardCard(s.h.cards)?.giveHash.toLowerCase()).toBe(revision);
    // the owner picks the first from cards published before the revision: the mod no longer holds it
    const sig = await s.owner.signTypedData({ domain: guardDomain(CHAIN, s.h.guard), types: PICK_TYPES, primaryType: "Pick", message: { handId: 7n, giveHash: first, cardsHash: before } });
    expect(await pick(s.mod, { chainId: CHAIN, handId: "7", giveHash: first, cardsHash: before, sig })).toMatchObject({ refused: "unknown-give" });
  });


  test("a second revision is refused and counted in public as dropped for that reason", async () => {
    const s = await stand();
    const a = newChatKey();
    await s.answer(a, words(1), RIGHT);
    const revision = await s.answer(a, words(2), RIGHT);
    const third = await s.answer(a, words(3), RIGHT);
    expect(third).toBe("0x");
    expect(s.h.counts.dropped.revision).toBe(1);
    expect([...s.h.answers.keys()]).toEqual([revision]);
    expect(s.h.counts.received).toBe(3);
  });

  test("a revision stands in line by its own arrival: it cannot jump the queue", async () => {
    const s = await stand();
    const a = newChatKey();
    await s.answer(a, words(1), RIGHT);
    const other = await s.answer(newChatKey(), words(2), RIGHT);
    const revision = await s.answer(a, words(3), RIGHT);
    const cards = s.h.plain!.cards;
    expect(cards.map((c) => c.giveHash.toLowerCase())).toEqual([other, revision]);
    expect(cards.map((c) => c.order)).toEqual([2, 3]);
    // the award at the deadline takes the earliest: the other helper's
    expect(s.mod.engine.awardCard(s.h.cards)?.giveHash.toLowerCase()).toBe(other);
  });

  test("the replaced answer is no wrong guess: the counter and the cards after it take it back", async () => {
    const s = await stand();
    const a = newChatKey();
    await s.answer(a, words(1), WRONG);
    const other = await s.answer(newChatKey(), words(2), RIGHT);
    expect(s.h.engine.wrongGuesses()).toBe(1);
    expect(s.h.answers.get(other)!.card!.wrongGuessesBefore).toBe(1);
    const revision = await s.answer(a, words(3), RIGHT);
    expect(s.h.engine.wrongGuesses()).toBe(0);
    expect(s.h.plain!.wrongGuesses).toBe(0);
    expect(s.h.answers.get(other)!.card!.wrongGuessesBefore).toBe(0);
    expect(s.h.answers.get(revision)!.card!.wrongGuessesBefore).toBe(0);
  });

  test("the replaced answer is no copy: its words again are an answer of their own, and a revision may repeat them", async () => {
    const s = await stand();
    const a = newChatKey();
    const first = await s.answer(a, words(1), RIGHT);
    const same = await s.answer(a, words(1), RIGHT);
    expect(same).not.toBe("0x");
    expect(s.h.counts.dropped.dup).toBe(0);
    expect(s.h.answers.has(first)).toBe(false);
    // the replaced words folded into nothing: another helper's identical answer folds into the revision
    await s.answer(newChatKey(), words(1), RIGHT);
    expect(s.h.counts.dropped.dup).toBe(1);
    expect(s.h.answers.get(same)!.card!.copies).toBe(2);
  });

  test("another key is another helper: its answer is a first, never a revision", async () => {
    const s = await stand();
    await s.answer(newChatKey(), words(1), RIGHT);
    await s.answer(newChatKey(), words(2), RIGHT);
    await s.answer(newChatKey(), words(3), RIGHT);
    expect(s.h.answers.size).toBe(3);
    expect(s.h.counts.dropped.revision).toBeUndefined();
  });
});
