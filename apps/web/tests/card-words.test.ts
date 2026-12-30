import { describe, expect, test } from "bun:test";

import { WORDS as CARD } from "@ahand/card";

import { WORDS as APP } from "../src/ui/words";
import LANDING_EN from "../src/screens/landing/en";
import LANDING_RU from "../src/screens/landing/ru";

/**
 * The link's preview speaks with the receiver's card's own sentences (packages/card/src/words.ts
 * names them), so a person reads the same words in the chat and on the page. When one side is
 * reworded, this fails until the other follows.
 */
describe("the preview card and the receiver's card say the same sentences", () => {
  for (const lang of ["en", "ru"] as const) {
    test(lang, () => {
      const card = CARD[lang];
      const app = APP[lang];
      const date = "20 Dec";
      expect(card.intro).toBe(app.hand.intro);
      expect(card.bare).toBe(app.hand.bare);
      expect(card.noReward).toBe(app.hand.noReward);
      expect(card.ifHelp).toBe(app.hand.raiser.ifHelp);
      expect(card.openUntil(date)).toBe(app.hand.openUntil(date));
      expect(card.wasOpenUntil(date)).toBe(app.hand.wasOpenUntil(date));
      expect(card.expired).toBe(app.hand.expired);
      expect(card.thanked(date)).toBe(app.hand.thanked(date));
      expect(card.refunded(date)).toBe(app.hand.refunded(date));
      expect(card.closed(date)).toBe(app.hand.closed(date));
      const reward = card.reward("$40");
      expect(`${reward.before}${reward.amount}${reward.after}`).toBe(app.route.reward("$40"));
      for (const n of [1, 2, 3, 4, 5, 11, 21, 22, 25, 101, 1_000]) expect(card.shaken(n)).toBe(app.route.shaken(n));
    });
  }
});

/**
 * The site's own card (its start page and every page that is not a Hand's) says what the start
 * page says first: its lead and its line, and the paragraph under them. The landing marks a word
 * to stand out with asterisks; a card draws no marks.
 */
describe("the site's card and the start page say the same sentences", () => {
  const plain = (text: string) => text.replace(/\*/g, "");
  for (const [lang, landing] of [["en", LANDING_EN], ["ru", LANDING_RU]] as const) {
    test(lang, () => {
      const site = CARD[lang].site;
      expect(site.heading).toBe(plain(landing["landing.hero.lead"]!));
      expect(site.line).toBe(plain(landing["landing.hero.line"]!));
      expect(site.about).toBe(plain(landing["landing.lead"]!));
    });
  }
});
