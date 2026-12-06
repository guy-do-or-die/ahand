import { describe, expect, test } from "bun:test";
import { disclosureBits, DISCLOSURE_CAP_BITS } from "@ahand/sdk";
import { awardCard, awardsAs, cardsHash, conflictingIdentity, cardsPlain, makeCard, MAX_CARDS, renderCard, type Card } from "../src/cards.ts";
import { assertCardSafe, checkCard, contentBits } from "../src/leak.ts";
import { rankCards } from "../src/rank.ts";
import type { CardShape, Decision } from "../src/verdict.ts";
import { GIVE, SHAPE } from "./fixture.ts";

type Over = Partial<Omit<Decision, "verdict">>;
const vec = (c1: string, c2: string) => ({ c1, c2 }) as Decision["checks"];
/** A checked card's decision; the count met follows the checks. */
const checked = (over: Over = {}): Decision => {
  const d: Decision = { verdict: "checked", checks: vec("met", "met"), contact: true, facts: true, speaker: "the_person", reasons: [], mode: "model", ...over };
  return { ...d, met: Object.values(d.checks!).filter((x) => x === "met").length };
};
/** Every check met. */
const pass = (over: Over = {}): Decision => checked(over);
/** A check not met. */
const partial = (over: Over = {}): Decision => checked({ checks: vec("met", "not_met"), ...over });
const cant = (reason: Decision["reasons"][number]): Decision => ({ verdict: "cant_verify", contact: true, facts: reason !== "facts_not_given", reasons: [reason], mode: "model" });
const fail = (reason: Decision["reasons"][number]): Decision => ({ verdict: "fail", reasons: [reason], mode: "model" });
const card = (order: number, d: Decision, wrongGuessesBefore = 0): Card => makeCard({ giveHash: GIVE, decision: d, hops: 2, copies: 1, wrongGuessesBefore, order });

describe("cards", () => {
  test("keys in the Card type's order, checks by id", () => {
    const c = card(1, { ...pass(), checks: { c2: "met", c1: "met" } });
    expect(Object.keys(c)).toEqual(["giveHash", "verdict", "checks", "met", "contact", "facts", "speaker", "reasons", "hops", "copies", "wrongGuessesBefore", "order", "mode"]);
    expect(Object.keys(c.checks!)).toEqual(["c1", "c2"]);
  });
  test("render from the table only", () => {
    const c = makeCard({ giveHash: GIVE, decision: partial(), hops: 2, copies: 3, wrongGuessesBefore: 12, order: 5 });
    expect(renderCard(c, "ru")).toBe(
      "проверен · выполнено проверок: 1 из 2 · проверка 1 выполнена · проверка 2 не выполнена · контрольные вопросы: верно · есть контакт · говорит от себя · через 2 передающих · пришёл 5-м · до него 12 неверных догадок · копий: 3 · проверяли код и модель",
    );
    expect(renderCard(card(1, pass()))).toContain("checked · 2 of 2 checks met · check 1 met · check 2 met");
  });
  test("ranking: checked first, then more checks met, the contact, who speaks, arrival", () => {
    const cs = [
      card(1, fail("facts_wrong")),
      card(2, pass({ speaker: "named_relation" })),
      card(3, partial({ checks: vec("unclear", "not_met") })),
      card(4, pass()),
      card(5, cant("facts_not_given")),
      card(6, partial({ checks: vec("met", "met"), contact: false })),
      card(7, partial({ checks: vec("met", "unclear") })),
      card(8, partial({ checks: vec("met", "unclear"), speaker: "named_relation" })),
      card(9, partial({ checks: vec("met", "unclear"), contact: false })),
    ];
    expect(rankCards(cs).map((c) => c.order)).toEqual([4, 2, 6, 7, 8, 9, 3, 5, 1]);
  });
  test("the view: every card in one ranked list, hashed as sent, the counts kept", () => {
    const cs = [card(1, fail("facts_wrong")), card(2, pass()), card(3, cant("facts_not_given")), card(4, partial()), card(5, fail("no_commit"))];
    const v = cardsPlain(cs, { wrongGuesses: 1, mode: "model" });
    expect(v.cards.map((c) => [c.order, c.verdict])).toEqual([[2, "checked"], [4, "checked"], [3, "cant_verify"], [1, "fail"], [5, "fail"]]);
    expect([v.failed, v.cantVerify, v.more, v.wrongGuesses]).toEqual([2, 1, 0, 1]);
    expect(v.cardsHash).toBe(cardsHash(v.cards));
    expect(v.cantVerifyCards).toBeUndefined();
  });
  test("a failed answer is in the list with its reason and nothing of the answer", () => {
    const v = cardsPlain([card(1, fail("facts_wrong")), card(2, { ...fail("facts_partial"), facts: false })], { wrongGuesses: 1, mode: "model" });
    expect(v.cards.map((c) => [c.verdict, c.reasons])).toEqual([["fail", ["facts_wrong"]], ["fail", ["facts_partial"]]]);
    for (const c of v.cards) expect(checkCard(c, { text: "It is me, Martina. The flat is 47, call +55 11 5555 1234", fields: { h1: "Bandit", h2: "47" } })).toEqual([]);
    expect(JSON.stringify(v)).not.toMatch(/bandit|martina|5555/i);
  });
  test("a card that would leak stops the whole list, a fail too", () => {
    const bad = { ...card(1, fail("facts_wrong")), reasons: ["bandit"] } as unknown as Card;
    expect(() => cardsPlain([card(2, pass()), bad], { wrongGuesses: 0, mode: "model" })).toThrow(/E_CARD_LEAK/);
  });
  test("capped by count and by bytes: the best cards stay, `more` counts the rest, the hash is the list's", () => {
    const cs = Array.from({ length: 50 }, (_, i) => card(i + 1, i % 3 === 0 ? fail("facts_wrong") : i % 3 === 1 ? cant("commands_mod") : pass()));
    const v = cardsPlain(cs, { wrongGuesses: 0, mode: "model" });
    expect(v.cards.length).toBe(MAX_CARDS);
    expect(v.more).toBe(50 - MAX_CARDS);
    expect(v.cards.map((c) => c.order)).toEqual(rankCards(cs).slice(0, MAX_CARDS).map((c) => c.order));
    expect(v.cardsHash).toBe(cardsHash(v.cards));
    expect([v.failed, v.cantVerify]).toEqual([17, 17]);
    const small = cardsPlain(cs, { wrongGuesses: 0, mode: "model", bytes: 2_000 });
    expect(new TextEncoder().encode(JSON.stringify(small)).length).toBeLessThanOrEqual(2_000);
    expect(small.cards.length + small.more!).toBe(50);
    expect(small.cards.length).toBeGreaterThan(0);
    expect(small.cardsHash).toBe(cardsHash(small.cards));
  });
  test("a new answer of any verdict changes the hash: every hash published stays accepted (H7)", () => {
    const cs = [card(2, pass())];
    const h = cardsPlain(cs, { wrongGuesses: 0, mode: "model" }).cardsHash;
    for (const more of [card(9, cant("facts_not_given")), card(10, fail("facts_wrong"))]) expect(cardsPlain([...cs, more], { wrongGuesses: 1, mode: "model" }).cardsHash).not.toBe(h);
  });
});

describe("the award's choice", () => {
  test("the earliest card with every check met, never one with fewer or a can't verify, whatever ranks first", () => {
    const cs = [card(1, pass({ contact: false })), card(2, cant("commands_mod")), card(3, pass({ speaker: "unnamed_source" })), card(4, pass())];
    expect(rankCards(cs)[0]!.order).toBe(4);
    expect(awardCard(cs)?.order).toBe(3);
  });
  test("one check not met or unclear, or the contact missing, and the card is shown but not awarded", () => {
    expect(awardCard([card(1, partial()), card(2, partial({ checks: vec("unclear", "met") })), card(3, pass({ contact: false })), card(4, cant("code_only"))])).toBeUndefined();
    expect(awardsAs(card(1, pass()))).toBe(true);
  });
  test("a model's card alone never moves money: no hidden facts checked by code, no award", () => {
    const { facts: _f, ...noFacts } = pass();
    expect(awardsAs(card(1, noFacts))).toBe(false);
    expect(awardsAs(card(1, pass({ facts: false })))).toBe(false);
  });
  test("two cards the award would take, both by the person: a conflict; one of them not qualifying, none", () => {
    expect(conflictingIdentity([card(1, pass()), card(2, pass())])).toBe(true);
    expect(conflictingIdentity([card(1, pass()), card(2, pass({ speaker: "named_relation" })), card(3, pass())])).toBe(true);
    expect(conflictingIdentity([card(1, pass()), card(2, partial())])).toBe(false);
    expect(conflictingIdentity([card(1, pass()), card(2, pass({ speaker: "named_relation" }))])).toBe(false);
    expect(conflictingIdentity([card(1, pass()), card(2, cant("code_only"))])).toBe(false);
  });
});

describe("L4 self-check", () => {
  const good = card(5, pass());
  const answer = { text: "Привет! Это я, Мартина. Собаку звали Бандит. +55 11 5555 1234", fields: { h1: "Бандит" } };
  test("clean cards pass, with the rule's shape too", () => {
    for (const c of [good, card(1, partial()), card(2, cant("commands_mod")), card(3, cant("facts_not_given"))]) {
      expect(checkCard(c, answer)).toEqual([]);
      expect(checkCard(c, answer, SHAPE)).toEqual([]);
    }
  });
  test("a card never carries text: an answer word, or any word outside the table, is caught", () => {
    const bad = { ...good, speaker: "бандит" } as unknown as Card;
    expect(() => assertCardSafe(bad, answer)).toThrow(/E_CARD_LEAK/);
    expect(checkCard(bad, answer)).toContain("answer-token:бандит");
    expect(checkCard({ ...good, checks: { c1: "met", c2: "saopaulo" } } as unknown as Card)).toContain("word:saopaulo");
    expect(checkCard({ ...good, reasons: ["augusta"] } as unknown as Card)).toContain("reasons");
  });
  test("the vector must be the rule's", () => {
    expect(checkCard({ ...good, checks: { c1: "met" } }, undefined, SHAPE)).toContain("checks-rule");
    expect(checkCard({ ...good, checks: { c1: "met", c3: "met" } } as unknown as Card)).toContain("checks");
    const { contact: _c, ...noContact } = good;
    expect(checkCard(noContact as Card, undefined, SHAPE)).toContain("contact-rule");
    const shape: CardShape = { checks: ["c1", "c2"], contact: false, slots: 0, seeksPerson: false };
    expect(checkCard(good, undefined, shape)).toEqual(expect.arrayContaining(["contact-rule", "facts-rule"]));
  });
  test("the count met is the vector's; a checked card has right facts and no reason, a can't verify one", () => {
    expect(checkCard({ ...good, checks: { c1: "met", c2: "unclear" } })).toContain("met");
    expect(checkCard({ ...good, met: 5 })).toContain("met");
    const { met: _m, ...noMet } = good;
    expect(checkCard(noMet as Card)).toContain("met");
    expect(checkCard({ ...card(1, cant("commands_mod")), met: 0 } as Card)).toContain("met");
    expect(checkCard({ ...good, facts: false })).toContain("facts-verdict");
    expect(checkCard({ ...good, contact: false })).toEqual([]);
    expect(checkCard({ ...good, reasons: ["code_only"] })).toContain("reasons-verdict");
    expect(checkCard({ ...card(1, cant("commands_mod")), reasons: [] })).toContain("reasons-verdict");
    expect(checkCard({ ...card(1, cant("commands_mod")), speaker: "the_person" })).toContain("speaker");
    expect(checkCard({ ...card(1, cant("commands_mod")), checks: { c1: "met" } })).toContain("checks-verdict");
  });
  test("an extra field, a bad enum, an out-of-range counter, keys out of order are caught", () => {
    expect(checkCard({ ...good, note: "x" } as unknown as Card)).toContain("key:note");
    expect(checkCard({ ...good, contact: "+15550001234" } as unknown as Card)).toContain("contact");
    expect(checkCard({ ...good, hops: 77000 })).toContain("count:hops");
    expect(checkCard({ ...good, order: 77000001234 })).toContain("count:order");
    // a model receipt is no key of a card, however clean it looks: it goes with the reveal only
    expect(checkCard({ ...good, receipt: "rcpt_1" } as unknown as Card)).toContain("key:receipt");
    expect(checkCard({ ...good, receipt: "martina-14165550134-saopaulo-augusta12" } as unknown as Card, answer)).toContain("key:receipt");
    expect(checkCard({ ...good, giveHash: "0x41" as `0x${string}` })).toContain("giveHash");
    const { giveHash, ...rest } = good;
    expect(checkCard({ ...rest, giveHash } as Card)).toContain("key-order");
  });
  test("an answer that uses table words is no false alarm", () => {
    expect(checkCard(good, { text: "I speak as myself, the check is met, contact me, control questions answered" })).toEqual([]);
  });
});

describe("L3: what a card can disclose, counted", () => {
  const shapes: CardShape[] = [];
  for (let n = 1; n <= 5; n++) for (const contact of [false, true]) for (const slots of [0, 1, 2]) shapes.push({ checks: (["c1", "c2", "c3", "c4", "c5"] as const).slice(0, n), contact, slots, seeksPerson: true });
  test("each check three states, contact two, facts two, speaker four: the count stays under the SDK's bound", () => {
    for (const s of shapes) {
      const counted = contentBits(s);
      const bound = disclosureBits({ checks: s.checks.map((id) => ({ id, text: "x" })), contact: s.contact, slots: Array(s.slots).fill({ id: "h1", label: "x", kind: "name" }) });
      expect(counted.bits).toBeLessThanOrEqual(bound);
    }
  });
  test("the vector is all of it: one check, no contact, no facts is 3 × 4 cards and a few reasons", () => {
    const c = contentBits({ checks: ["c1"], contact: false, slots: 0, seeksPerson: true });
    // 12 vectors (checked); can't verify: commands, model split, code only, another person's
    // whereabouts; fail: no commit (without hidden facts every answer has them "right", so
    // instructions are never a fail)
    expect(c.outcomes).toBe(12 + 4 + 1);
    // a rule that seeks no person has no card for another person's whereabouts
    expect(contentBits({ checks: ["c1"], contact: false, slots: 0, seeksPerson: false }).outcomes).toBe(12 + 3 + 1);
  });
  test("the hard cap holds for the largest rule, with a named person too", () => {
    const largest = { checks: (["c1", "c2", "c3", "c4", "c5"] as const).map((id) => ({ id, text: "x" })), contact: true, slots: [{ id: "h1" as const, label: "x", kind: "name" as const }, { id: "h2" as const, label: "x", kind: "number" as const }], consent: true as const };
    expect(disclosureBits(largest)).toBeLessThanOrEqual(DISCLOSURE_CAP_BITS);
    expect(contentBits({ checks: ["c1", "c2", "c3", "c4", "c5"], contact: true, slots: 2, seeksPerson: true }, true).bits).toBeLessThanOrEqual(disclosureBits(largest));
  });
});
