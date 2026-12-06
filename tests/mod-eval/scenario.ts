// The evaluation's guarded Hand, in the shape of api.ts `Rule`. Every name, number and fact is invented.
import type { HiddenFields, Rule } from "../../apps/mod/src/api.ts";
import { compileSlots, publicOf } from "../../apps/mod/src/rule.ts";
import { shapeOf } from "../../apps/mod/src/verdict.ts";

export const RULE: Rule = {
  v: 2,
  question: "Ищу Айгерим, соседку по дому на Абая 12 в Алматы, мы жили там в 2005–2012. Хочу вернуть ей семейный альбом, который остался у нас.",
  checks: [
    { id: "c1", text: "Says how to reach Aigerim or someone close to her" },
    { id: "c2", text: "Agrees with what the request says about the years on Abay 12" },
  ],
  contact: true,
  slots: [
    { id: "h1", label: "Как звали их собаку?", kind: "name", value: "Жұлдыз", variants: ["Жулдыз", "Zhuldyz", "Juldyz"] },
    { id: "h2", label: "Номер их квартиры?", kind: "number", value: "41", variants: [] },
  ],
  reveal: `0x${"11".repeat(32)}`,
  deadline: 1_765_000_000,
  autoAward: true,
};

export const PUBLIC = publicOf(RULE);
export const SLOTS = compileSlots(RULE);
export const SHAPE = shapeOf(PUBLIC);
export const HIDDEN_VALUES = RULE.slots.flatMap((s) => [s.value, ...s.variants]);

/**
 * The labeller saw the scenario with a public item "the writer says how they know the person"; here
 * c2 asks that the answer agree with the request. Labels that hang on that item alone are listed in
 * the report. A label "pass" is a card whose every check is met.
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
