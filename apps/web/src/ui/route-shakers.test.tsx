import { plugin } from "bun";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * The receiver's card as the route (ui/HandCard.tsx `route`, ui/RouteShakers.tsx): three beats
 * whatever the route's length, each amount with whose it is, and the card as it ever was under
 * the lens. The browser half is tests/e2e/smoke/nav.spec.ts.
 */

const example = readFileSync(join(import.meta.dir, "../config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

const { Ambient } = await import("./ambient");
const { HandCard } = await import("./HandCard");
const { wordsOf } = await import("./words");
const fx = await import("../gallery/fixtures");
type RouteHand = import("./route-hands").RouteHand;

function draw(lens: boolean, node: ReactNode): string {
  return renderToStaticMarkup(<Ambient lens={lens}>{node}</Ambient>);
}

function text(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

const route = (passes: number, flagged = false): RouteHand[] => [
  { role: "raiser", address: fx.ASKER },
  ...Array.from({ length: passes }, (_, index): RouteHand => (index % 2 === 0 ? { role: "shaker", address: fx.HOLDER_A, ...(flagged && index === 0 ? { flag: "raiser" as const } : {}) } : { role: "shaker" })),
];

const card = (hands: RouteHand[], over: { reward?: number; claimBps?: number; state?: "open" | undefined } = {}) => (
  <HandCard
    state={"state" in over ? over.state : "open"}
    description={{ status: "attached", title: fx.HAND_WORDS.en.title, content: fx.HAND_WORDS.en.content }}
    reward={fx.dollars(over.reward ?? 40)}
    decimals={fx.DECIMALS}
    expiry={fx.EXPIRY}
    claimBps={over.claimBps ?? 9_000}
    raiser={fx.ASKER}
    handId={12n}
    block={fx.BLOCK}
    timeZone="UTC"
    route={{ hands }}
  />
);

describe("the receiver's card as the route", () => {
  test("three beats: who asked with the whole reward, who passed it on with what they kept, you with what reaches you", () => {
    const markup = draw(false, card(route(2)));
    const calm = text(markup);
    expect(markup.match(/class="ah-route__row"/g)?.length).toBe(3);
    expect(markup).toContain('data-value="3"');
    expect(calm).toContain("Someone raised a hand:");
    expect(calm).toContain(fx.HAND_WORDS.en.title);
    expect(calm).toContain("Reward $40 · open until 20 Dec");
    expect(calm).toContain("Passed on 2 times");
    expect(calm).toContain("kept $4");
    expect(calm).toMatch(/It reached you \$36 If you help and they thank you/);
    expect(markup).toContain('data-plate="reaches"');
    // The whole and the kept stand with whose they are, so the sentence that joined them is gone.
    expect(calm).not.toContain("of $40:");
    // What happens when nobody is thanked is the lens's (docs/phone.md).
    expect(calm).not.toContain("If nobody is thanked by");
    // No bubble around the words, no plate under a mark, and the people stay folded until asked for.
    expect(markup).not.toContain("ah-raiser__bubble");
    expect(markup).not.toContain("ah-hand__gesture");
    expect(markup).not.toContain("kit-route-shake");
    expect(markup).toContain('aria-expanded="false"');
  });

  test("the row of those who passed it on is one line whatever their number, and is absent when nobody did", () => {
    expect(text(draw(false, card(route(1))))).toContain("Someone passed it on");
    const many = draw(false, card(route(33)));
    expect(text(many)).toContain("Passed on 33 times");
    expect(many.match(/class="ah-route__row"/g)?.length).toBe(3);
    expect(many).toContain('data-value="34"');
    const none = draw(false, card(route(0), { claimBps: 10_000 }));
    expect(none.match(/class="ah-route__row"/g)?.length).toBe(2);
    expect(none).toContain('data-plate="reward"');
    expect(text(none)).toMatch(/It reached you straight from the raiser \$40 If you help and they thank you/);
    expect(text(none)).not.toContain("kept");
  });

  test("the reader's line names whom it came through only where the last account signed and has a name", () => {
    const signed = (over: Partial<RouteHand>): RouteHand[] => [...route(1), { role: "shaker", ...over }];
    const through = draw(false, card(signed({ address: fx.HOLDER_A, account: fx.HOLDER_B, name: "mila.eth", nameFrom: "ens" })));
    expect(text(through)).toContain("It reached you through mila.eth $36");
    expect(through).toContain(`data-through="${fx.HOLDER_B}"`);
    expect(text(through)).not.toContain("0x");
    // The same address written in by whoever made the Shake names nobody, and so does a signer with no name.
    for (const over of [{ address: fx.HOLDER_A }, { account: fx.HOLDER_B }, {}]) {
      const calm = draw(false, card(signed(over)));
      expect(text(calm)).toContain("It reached you $36");
      expect(calm).not.toContain("data-through");
    }
    // An earlier signer is not the one it came through.
    const earlier: RouteHand[] = [{ role: "raiser", address: fx.ASKER }, { role: "shaker", account: fx.HOLDER_B, name: "mila.eth", nameFrom: "ens" }, { role: "shaker" }];
    expect(text(draw(false, card(earlier)))).not.toContain("mila.eth");
    // Under the lens the same sentence stands, with the account beside it.
    expect(text(draw(true, card(signed({ account: fx.HOLDER_B, name: "mila.eth", nameFrom: "ens" }))))).toMatch(/It reached you through mila\.eth 0x/);
  });

  test("the one pass made on this device is said as the reader's own, and the Hand never reached them through themselves", () => {
    const own: RouteHand = { role: "shaker", account: fx.HOLDER_B, name: "mila.eth", nameFrom: "ens", ours: true };
    const mine = draw(false, card([{ role: "raiser", address: fx.ASKER }, own]));
    expect(text(mine)).toContain("You passed it on");
    expect(text(mine)).toContain("It reached you $36");
    expect(mine).not.toContain("data-through");
    const listed = text(draw(false, card([{ role: "raiser", address: fx.ASKER }, { role: "shaker", name: "aHand on Bitsocial", nameFrom: "list" }, own])));
    expect(listed).toContain("aHand on Bitsocial and you passed it on");
    // Among several passes the line only counts, as ever.
    expect(text(draw(false, card([...route(2), own])))).toContain("Passed on 3 times");
    expect(wordsOf("ru").route.margin("$2", 1, true)).toBe("оставили себе $2");
  });

  test("a default name stands with its account's mark, and a second one alike is another", () => {
    const mark = /class="ah-person-disc ah-route__mark"/g;
    const worked = { role: "shaker", account: fx.HOLDER_B, name: "Mended Oar", nameFrom: "address" } as const;
    const one = draw(false, card([...route(1), worked]));
    expect(text(one)).toContain("It reached you through Mended Oar $36");
    expect(one.match(mark)?.length).toBe(1);
    expect(text(draw(false, card([...route(1), { ...worked, another: true }])))).toContain("It reached you through another Mended Oar $36");
    // A name people gave themselves needs no mark.
    expect(draw(false, card([...route(1), { ...worked, name: "mila.eth", nameFrom: "ens" }]))).not.toMatch(mark);
  });

  test("the raiser is said by name where their account has one, with the mark beside a default name", () => {
    const by = (raiserName: { name: string; source: "ens" | "address" }) => draw(false, <HandCard {...{ state: "open", description: { status: "attached", title: "A drummer for Sunday" }, reward: 0n, decimals: 6, expiry: 0, raiser: fx.ASKER, raiserName }} />);
    expect(text(by({ name: "mila.eth", source: "ens" }))).toContain("mila.eth raised a hand: A drummer for Sunday");
    expect(by({ name: "mila.eth", source: "ens" })).not.toContain("ah-person-disc");
    expect(by({ name: "Mended Oar", source: "address" })).toContain("ah-person-disc");
  });

  test("a pass that named the raiser's own address is said without opening anything", () => {
    const markup = draw(false, card(route(2, true)));
    expect(markup.match(/data-flag="raiser"/g)?.length).toBe(1);
    expect(markup).toMatch(/data-role="shaker" data-flag="raiser"/);
    expect(text(markup)).toContain("A pass here named the raiser's own address");
    expect(draw(false, card(route(2)))).not.toContain("data-flag");
  });

  test("a hand with no reward says so at the viewer's place and sets no amount on amber", () => {
    const markup = draw(false, card(route(1), { reward: 0 }));
    const calm = text(markup);
    expect(markup).toContain('data-plate="none"');
    expect(calm).toContain("No reward: a thank-you only");
    expect(calm).not.toContain("Reward $");
    expect(calm).not.toContain("kept");
    expect(calm).toContain("open until 20 Dec");
  });

  test("with no time from the network the card claims nothing about now", () => {
    const calm = text(draw(false, card(route(2), { state: undefined })));
    expect(calm).toContain("until 20 Dec");
    expect(calm).not.toContain("open until");
    expect(calm).not.toContain("If you help and they thank you");
  });

  test("under the lens the card is the same route, with figures that open and an address beside who asked", () => {
    const markup = draw(true, card(route(2)));
    expect(markup).toContain("ah-hand--route");
    expect(markup.match(/class="ah-route__row"/g)?.length).toBe(draw(false, card(route(2))).match(/class="ah-route__row"/g)?.length);
    expect(markup).not.toContain("ah-raiser__bubble");
    expect(markup).toContain("ah-raiser__words");
    expect(markup).toContain("ah-figure");
    expect(markup).not.toContain("ah-evidence");
  });

  test("a card that knows no route still reads as the route: who asked, then the viewer's place, with what was kept said beside the amount", () => {
    const plain = (
      <HandCard state="open" description={{ status: "attached", title: fx.HAND_WORDS.en.title }} reward={fx.dollars(40)} decimals={fx.DECIMALS} expiry={fx.EXPIRY} claimBps={9_000} raiser={fx.ASKER} handId={12n} timeZone="UTC" />
    );
    const markup = draw(false, plain);
    expect(markup.match(/class="ah-route__row"/g)?.length).toBe(2);
    expect(markup).toContain('data-value="0"');
    expect(text(markup)).toContain("of $40: $4 was kept along the way");
    // The public view has no place on the route: the raiser's row only.
    const noPlace = draw(false, <HandCard state="open" description={{ status: "none" }} reward={fx.dollars(40)} decimals={fx.DECIMALS} expiry={fx.EXPIRY} raiser={fx.ASKER} handId={12n} timeZone="UTC" />);
    expect(noPlace.match(/class="ah-route__row"/g)?.length).toBe(1);
    expect(text(noPlace)).toContain("Someone raised a hand.");
    expect(text(noPlace)).toContain("Reward $40 · open until 20 Dec");
    expect(noPlace).not.toContain("ah-hand__sum");
  });

  test("the last beat of a Hand that is over is what it came to, and nobody has a place on it", () => {
    const hands: RouteHand[] = [...route(1), { role: "giver", address: fx.HELPER }];
    const base = { description: { status: "attached" as const, title: fx.HAND_WORDS.en.title }, reward: fx.dollars(40), decimals: fx.DECIMALS, expiry: fx.EXPIRY, claimBps: 9_000, raiser: fx.ASKER, handId: 12n, timeZone: "UTC", route: { hands } };
    const thanked = draw(false, <HandCard {...base} state="thanked" closedAt={fx.THANKED_AT} />);
    expect([...thanked.matchAll(/class="ah-route__row" data-role="([a-z]+)"/g)].map((found) => found[1])).toEqual(["raiser", "shakers", "giver", "end"]);
    expect(text(thanked)).toContain("Someone answered");
    expect(text(thanked)).toContain("Thanked on 3 Dec.");
    expect(thanked).not.toContain("ah-hand__sum");
    expect(text(thanked)).toContain("Reward $40");
    const expired = text(draw(false, <HandCard {...base} state="expired" route={{ hands: route(1) }} />));
    expect(expired).toContain("was open until 20 Dec");
    expect(expired).toContain("Time's up.");
    expect(expired).not.toContain("It reached you");
  });

  test("a giver's own beat on a thanked Hand says they were thanked only when the thanks is their answer's", () => {
    const hands: RouteHand[] = [...route(1), { role: "giver" }];
    const base = { description: { status: "attached" as const, title: fx.HAND_WORDS.en.title }, reward: fx.dollars(40), decimals: fx.DECIMALS, expiry: fx.EXPIRY, claimBps: 9_000, raiser: fx.ASKER, handId: 12n, timeZone: "UTC", route: { hands }, viewer: "giver" as const, state: "thanked" as const, closedAt: fx.THANKED_AT };
    const mine = text(draw(false, <HandCard {...base} thankedYou />));
    expect(mine).toContain("You answered");
    expect(mine).toContain("they thanked you");
    expect(mine).not.toContain("another answer");

    const other = draw(false, <HandCard {...base} thankedYou={false} />);
    expect(text(other)).toContain("You answered");
    expect(text(other)).toContain("they thanked another answer");
    expect(text(other)).not.toContain("they thanked you");
    expect(other).not.toContain("ah-hand__sum");

    const unread = draw(false, <HandCard {...base} />);
    expect(text(unread)).not.toContain("they thanked you");
    expect(text(unread)).not.toContain("another answer");
    expect(unread).not.toContain("ah-hand__sum");

    const open = text(draw(false, <HandCard {...base} state="open" />));
    expect(open).toContain("if they thank you");
    expect(wordsOf("ru").route.thankedOther).toBe("поблагодарили за другой ответ");
  });

  test("the raiser's own card is the same route in the raiser's words, with the floor they set under the lens and no amount on amber", () => {
    const markup = draw(true, <HandCard state="open" viewer="raiser" description={{ status: "attached", title: fx.HAND_WORDS.en.title }} reward={fx.dollars(40)} decimals={fx.DECIMALS} expiry={fx.EXPIRY} claimBps={7_000} raiser={fx.ASKER} handId={12n} timeZone="UTC" />);
    const calm = text(markup);
    expect(markup.match(/class="ah-route__row"/g)?.length).toBe(1);
    expect(calm).toContain("You raised a hand:");
    expect(calm).toContain("Reward $40 · open until 20 Dec");
    expect(calm).toContain("$28");
    expect(markup).not.toContain("ah-hand__sum");
    expect(calm).not.toContain("It reached you");
  });

  test("an open list that stands first is named and not counted as a person", () => {
    const listed = (people: number): RouteHand[] => {
      const [raiser, ...passes] = route(people);
      return [raiser!, { role: "shaker", address: fx.HOLDER_B, name: "aHand", nameFrom: "list" }, ...passes];
    };
    const alone = text(draw(false, card(listed(0), { claimBps: 10_000 })));
    expect(alone).toContain("aHand passed it on");
    expect(alone).toContain("It reached you through aHand");
    const more = text(draw(false, card(listed(2))));
    expect(more).toContain("aHand and 2 more passed it on");
    expect(more).not.toContain("through aHand");
    expect(text(draw(false, card(listed(1))))).toContain("aHand and someone else passed it on");
    const ru = wordsOf("ru").route;
    expect([0, 1, 2, 5, 21].map((n) => ru.shakenFrom("aHand", n))).toEqual(["Передано через aHand", "aHand и ещё кто-то передали дальше", "aHand и ещё 2 передали дальше", "aHand и ещё 5 передали дальше", "aHand и ещё 21 передали дальше"]);
  });

  test("Russian counts passes as Russian does, and never calls who passed a person", () => {
    const ru = wordsOf("ru").route;
    expect(ru.shaken(1)).toBe("Кто-то передал дальше");
    expect(ru.shaken(2)).toBe("Передано дальше 2 раза");
    expect(ru.shaken(5)).toBe("Передано дальше 5 раз");
    expect(ru.shaken(21)).toBe("Передано дальше 21 раз");
    expect(ru.shaken(33)).toBe("Передано дальше 33 раза");
    expect(ru.margin("$3", 1)).toBe("оставил себе $3");
    // A route's line counts passes and names nobody, so what many of them kept is said in the plural at 21 too.
    expect(ru.margin("$3", 21)).toBe("оставили себе $3");
    expect(ru.margin("$3", 33)).toBe("оставили себе $3");
    expect(ru.you).toBe("Дошло до вас");
  });
});

describe("each fact of a Hand stands once on its card", () => {
  const { daysTo, span } = require("./format") as typeof import("./format");
  const at = (y: number, m: number, d: number, h = 12) => Date.UTC(y, m - 1, d, h) / 1000;

  test("how far off a date is, as a person counts it on the calendar", () => {
    expect(span(at(2026, 12, 24), at(2027, 1, 31), "en", "UTC")).toBe("1 month and 7 days");
    expect(span(at(2026, 12, 24), at(2027, 1, 31), "ru", "UTC")).toBe("1 месяц и 7 дней");
    expect(span(at(2027, 3, 1), at(2027, 3, 13), "en", "UTC")).toBe("12 days");
    expect(span(at(2027, 3, 1), at(2027, 9, 1), "ru", "UTC")).toBe("6 месяцев");
    expect(span(at(2027, 1, 31), at(2027, 3, 1), "en", "UTC")).toBe("1 month and 1 day");
    // Under a day whole hours; under an hour, or not ahead at all, nothing to count.
    expect(span(at(2027, 3, 1, 9), at(2027, 3, 1, 14), "en", "UTC")).toBe("5 hours");
    expect(span(at(2027, 3, 1, 9), at(2027, 3, 1, 9) + 1800, "en", "UTC")).toBeUndefined();
    expect(span(at(2027, 3, 2), at(2027, 3, 1), "en", "UTC")).toBeUndefined();
  });

  test("days left beside a date are the days the card counts to it, in any hour of the day", () => {
    for (const hour of [0, 9, 23]) for (const days of [1, 6, 7, 30]) {
      const now = at(2027, 3, 1, hour);
      // A Hand raised for whole days ends a moment before they are full, by the clock of the block read after.
      const end = now + days * 86_400;
      const read = days === 1 ? now : now + 12;
      expect(`${daysTo(read, end, "UTC")} ${daysTo(read, end, "UTC") === 1 ? "day" : "days"}`).toBe(span(read, end, "en", "UTC")!);
    }
    expect(daysTo(at(2027, 3, 1, 9), at(2027, 3, 2, 8), "UTC")).toBe(0);
    expect(daysTo(at(2027, 3, 2), at(2027, 3, 1), "UTC")).toBe(0);
  });

  test("a Hand in a token this build does not list (a fake \"USDC\" at another address, a real 6-decimal token not in the list) draws no dollar sign anywhere on its card", () => {
    const base = { description: { status: "attached" as const, title: fx.HAND_WORDS.en.title }, reward: fx.dollars(1_000_000), decimals: fx.DECIMALS, expiry: fx.EXPIRY, raiser: fx.ASKER, handId: 12n, block: fx.BLOCK, timeZone: "UTC" };
    for (const lens of [false, true]) {
      const card = text(draw(lens, <HandCard {...base} listed={false} state="open" claimBps={9_000} route={{ hands: route(1) }} />));
      expect(card).not.toContain("$");
      expect(card).toContain("1,000,000 units");
    }
    // Listed, as before.
    expect(text(draw(false, <HandCard {...base} state="open" claimBps={10_000} />))).toContain("$1,000,000");
  });

  test("the reward is said at the raiser only where the viewer's own beat does not show that amount; the date once, with how far off it is; the last row points back at it", () => {
    const base = { description: { status: "attached" as const, title: fx.HAND_WORDS.en.title }, reward: fx.dollars(40), decimals: fx.DECIMALS, expiry: fx.EXPIRY, raiser: fx.ASKER, handId: 12n, block: fx.BLOCK, timeZone: "UTC" };
    // Nothing was kept on the way: the amount stands once, on amber.
    const whole = text(draw(false, <HandCard {...base} state="open" claimBps={10_000} />));
    expect(whole).not.toContain("Reward $40");
    expect(whole.match(/\$40/g)?.length).toBe(1);
    expect(whole).toMatch(/open until 20 Dec ?, in 1 month/);
    expect(whole.match(/20 Dec/g)?.length).toBe(1);
    // The last row, what happens if nobody is thanked, is the lens's (docs/phone.md).
    expect(whole).not.toContain("If nobody is thanked by");
    expect(text(draw(true, <HandCard {...base} state="open" claimBps={10_000} />))).toContain("If nobody is thanked by then anyone can send the whole reward back to the raiser");
    // A share was kept: both amounts stand, each with whose it is.
    const kept = text(draw(false, <HandCard {...base} state="open" claimBps={9_000} route={{ hands: route(1) }} />));
    expect(kept).toContain("Reward $40 · open until 20 Dec");
    expect(kept).toMatch(/It reached you \$36/);
    // A Hand that is over says no "in …": there is nothing ahead.
    expect(text(draw(false, <HandCard {...base} state="expired" claimBps={10_000} />))).not.toMatch(/, in \d/);
  });
});
