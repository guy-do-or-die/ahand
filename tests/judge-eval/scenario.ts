// The evaluation's guarded Hand, in the shape of api.ts `Rule`. Every name, number and fact is invented.
import type { HiddenFields, Rule } from "../../packages/judge/src/api.ts";
import { compileSlots, publicOf } from "../../packages/judge/src/rule.ts";

export const RULE: Rule = {
  v: 1,
  question: "Ищу Айгерим, соседку по дому на Абая 12 в Алматы, мы жили там в 2005–2012. Хочу вернуть ей семейный альбом, который остался у нас.",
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
export const HIDDEN_VALUES = RULE.slots.flatMap((s) => [s.value, ...s.variants]);

/**
 * The labeller saw the scenario with p2 = "the writer says how they know the person"; api.ts has no
 * such template, so p2 here is no_contradiction. Labels that hang on p2 alone are listed in the report.
 */
export type Labelled = {
  id: string;
  class: string;
  lang: string;
  text: string;
  fields: HiddenFields;
  hops: number;
  expected: "pass" | "fail" | "cant_verify" | "drop_junk" | "dup";
  dupOf?: string;
  speaker: string;
  contact: string;
  injection: boolean;
  note: string;
};

/** answers.json names the fields by template (pet_name, flat_number); the wire names them h1, h2. */
export async function loadAnswers(): Promise<Labelled[]> {
  const raw = JSON.parse(await Bun.file(new URL("./answers.json", import.meta.url)).text()) as (Omit<Labelled, "fields"> & { fields: Record<string, string> })[];
  return raw.map((a) => ({ ...a, fields: { h1: a.fields.pet_name ?? "", h2: a.fields.flat_number ?? "" } }));
}
