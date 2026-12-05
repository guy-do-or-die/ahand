import type { Rule } from "../src/api.ts";
import { compileSlots, publicOf } from "../src/rule.ts";

/** An invented guarded rule: h1 a pet's name, h2 a flat number; p1 has a contact (code), p2 no contradiction (model). */
export const RULE: Rule = {
  v: 1,
  question: "Ищу Айгерим, соседку по дому на Абая 12 в Алматы. Хочу вернуть ей альбом.",
  public: [
    { id: "p1", template: "has_contact" },
    { id: "p2", template: "no_contradiction" },
  ],
  slots: [
    { id: "h1", template: "pet_name", value: "Жұлдыз", variants: ["Жулдыз", "Zhuldyz", "Juldyz"] },
    { id: "h2", template: "apartment_number", value: "41", variants: [] },
  ],
  reveal: `0x${"11".repeat(32)}`,
  deadline: 1_765_000_000,
  autoAward: true,
};
export const PUBLIC = publicOf(RULE);
export const SLOTS = compileSlots(RULE);
export const GIVE = `0x${"ab".repeat(32)}` as const;
