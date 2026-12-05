import { describe, expect, test } from "bun:test";
import { cardsHash, cardsView, makeCard, renderCard, type Card } from "../src/cards.ts";
import { assertCardSafe, checkCard, contentBits } from "../src/leak.ts";
import { rankCards } from "../src/rank.ts";
import type { Decision } from "../src/verdict.ts";

const dec = (verdict: Decision["verdict"], reasons: Decision["reasons"], mode: Decision["mode"] = "model"): Decision => ({ verdict, reasons, mode });
const card = (order: number, d: Decision, contact: Card["contact"] = "phone"): Card =>
  makeCard({ decision: d, contact, hops: 2, copies: 1, wrongGuessesBefore: 0, order });

describe("cards", () => {
  test("render from the table only", () => {
    const c = makeCard({ decision: dec("pass", ["facts_right", "speaks_self"]), contact: "phone", hops: 2, copies: 3, wrongGuessesBefore: 12, order: 5 });
    expect(renderCard(c, "ru")).toBe(
      "прошёл · скрытые факты названы верно · говорит от себя · есть телефон · через 2 передающих · пришёл 5-м · до него 12 неверных догадок · копий: 3 · проверяли код и модель",
    );
    expect(renderCard(c)).toContain("passed · hidden facts named right");
  });
  test("ranking: verdict, speaker, contact, arrival", () => {
    const cs = [
      card(1, dec("fail", ["fact_wrong"])),
      card(2, dec("pass", ["facts_right", "speaks_relation"])),
      card(3, dec("pass", ["facts_right", "speaks_self"]), "none"),
      card(4, dec("pass", ["facts_right", "speaks_self"])),
      card(5, dec("cant_verify", ["facts_not_given"])),
      card(6, dec("pass", ["facts_right"], "code-only")),
    ];
    expect(rankCards(cs).map((c) => c.order)).toEqual([4, 3, 2, 6, 5, 1]);
  });
  test("the view: top passes hashed, the rest counted, show-all on request", () => {
    const cs = [card(1, dec("fail", ["fact_wrong"])), card(2, dec("pass", ["facts_right", "speaks_self"])), card(3, dec("cant_verify", ["facts_not_given"]))];
    const v = cardsView(cs, { wrongGuesses: 1, mode: "model" });
    expect(v.cards.map((c) => c.order)).toEqual([2]);
    expect([v.failed, v.cantVerify]).toEqual([1, 1]);
    expect(v.cardsHash).toBe(cardsHash(v.cards));
    expect(v.all).toBeUndefined();
    expect(cardsView(cs, { wrongGuesses: 1, mode: "model", showAll: true }).all?.cards.map((c) => c.order)).toEqual([3]);
  });
  test("a new can't-verify or fail does not change the hash of the top (H7)", () => {
    const cs = [card(2, dec("pass", ["facts_right", "speaks_self"]))];
    const h = cardsView(cs, { wrongGuesses: 0, mode: "model" }).cardsHash;
    const more = [...cs, card(9, dec("cant_verify", ["facts_not_given"])), card(10, dec("fail", ["fact_wrong"]))];
    expect(cardsView(more, { wrongGuesses: 1, mode: "model" }).cardsHash).toBe(h);
  });
});

describe("L4 self-check", () => {
  const good = card(5, dec("pass", ["facts_right", "speaks_self"]));
  const answer = { text: "Сәлем! Это я, Айгерим. Собаку звали Жұлдыз. +7 700 000 12 34", fields: { pet_name: "Жұлдыз" } };
  test("a clean card passes", () => expect(checkCard(good, answer)).toEqual([]));
  test("an answer word in the card is caught", () => {
    const bad = { ...good, reasons: ["facts_right", "жұлдыз"] } as unknown as Card;
    expect(() => assertCardSafe(bad, answer)).toThrow(/E_CARD_LEAK/);
    expect(checkCard(bad, answer)).toContain("answer-token:жұлдыз");
  });
  test("an extra field, a bad enum, an out-of-range counter are caught", () => {
    expect(checkCard({ ...good, note: "x" } as unknown as Card)).toContain("key:note");
    expect(checkCard({ ...good, contact: "+77000001234" } as unknown as Card)).toContain("contact");
    expect(checkCard({ ...good, hops: 77000 })).toContain("count:hops");
    expect(checkCard({ ...good, order: 77000001234 })).toContain("count:order");
    expect(checkCard({ ...good, receipt: "a b" })).toContain("receipt");
    expect(checkCard({ ...good, reasons: ["facts_right", "fact_wrong"] })).toContain("reasons-verdict");
  });
  test("an answer that uses table words is no false alarm", () => {
    expect(checkCard(good, { text: "I speak as myself, the facts are right, phone below: contact me" })).toEqual([]);
  });
  test("L3: bits an answer can steer, counted over the verdict function", () => {
    const b = contentBits(1, 1);
    expect(b.bits).toBeGreaterThan(4);
    expect(b.bits).toBeLessThan(11);
    expect(contentBits(1, 4).bits).toBeLessThan(16);
  });
});
