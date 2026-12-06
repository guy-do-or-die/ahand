import type { Rule } from "../src/api.ts";
import { gateWire, type GateAnswer } from "../src/gate.ts";
import { compileSlots, publicOf } from "../src/rule.ts";
import { shapeOf } from "../src/verdict.ts";

/** An invented guarded rule: two checks, a contact asked, h1 a dog's name, h2 a flat number. */
export const RULE: Rule = {
  v: 2,
  question: "Ищу Мартину, соседку по дому на Руа Аугуста 12 в Сан-Паулу. Хочу вернуть ей альбом.",
  checks: [
    { id: "c1", text: "Says how to reach Martina or someone close to her" },
    { id: "c2", text: "Agrees with what the request says about the years on Rua Augusta 12" },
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

/**
 * The gate's reply on the wire from its classes, `{ checks: { c1: "quality" }, slots: {…}, why?,
 * seeksPerson? }`: each item `{ class, why }`, and `seeks_person` false unless given. Anything else
 * (a broken reply in a test) is returned as it is. Given the call's schema, only the items it asks
 * about: code classes a check that restates the request itself, and the model is not asked about it.
 */
export function gateReply(r: unknown, schema?: unknown): unknown {
  const flat = (g: unknown) => g !== null && typeof g === "object" && Object.values(g).every((v) => typeof v === "string");
  if (r === null || typeof r !== "object" || !("checks" in r) || !("slots" in r) || !flat(r.checks) || !flat(r.slots)) return r;
  const a = { seeksPerson: false, ...r } as Omit<GateAnswer, "why">;
  if (!schema) return gateWire({ why: {}, ...a });
  const asked = (schema as { properties: Record<"checks" | "slots", { required: string[] }> }).properties;
  const only = <T extends object>(m: T, ids: string[]) => Object.fromEntries(Object.entries(m).filter(([id]) => ids.includes(id))) as T;
  return gateWire({ why: {}, ...a, checks: only(a.checks, asked.checks.required), slots: only(a.slots, asked.slots.required) });
}
export const SLOTS = compileSlots(RULE);
/** RULE seeks a person (Martina, a former neighbour), as the gate reads its request. */
export const SHAPE = shapeOf(PUBLIC, true);
export const GIVE = `0x${"ab".repeat(32)}` as const;
/** The model's observation of an answer that meets every check of RULE. */
export const MET = { checks: { c1: "met", c2: "met" }, speaker: "the_person", instructions_to_judge: "none", third_party_locator: "none" } as const;

/**
 * A model that meets every check it is asked about: who speaks is "named_relation" when the answer
 * says "sister", the person otherwise; `say` may change any reply. Counts its calls.
 */
export function metModel(say: (reply: { checks: Record<string, string>; speaker: string; instructions_to_judge: string; third_party_locator: string }, call: number) => object = (r) => r) {
  const t = {
    name: "fake",
    calls: 0,
    async chat(body: { messages: { content: string }[]; response_format: { json_schema: { schema: unknown } } }) {
      const said = body.messages.map((m) => m.content).join("\n");
      const schema = body.response_format.json_schema.schema as { properties: { checks: { required: string[] } } };
      const checks = Object.fromEntries(schema.properties.checks.required.map((id) => [id, "met"]));
      const reply = { checks, speaker: /sister/.test(said) ? "named_relation" : "the_person", instructions_to_judge: "none", third_party_locator: "none" };
      return { content: JSON.stringify(say(reply, t.calls++)), inTokens: 100, outTokens: 20 };
    },
  };
  return t;
}
