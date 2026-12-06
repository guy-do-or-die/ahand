// The stand-in model (MODEL=stub): a Transport that answers the mod's three calls by fixed rules, with
// no network and no cost, so a stand and the tests run the same path as the real model. It reads
// only what the real one would: the messages and the schema's name.
//
//   gate         the fixed keyword list (gate.ts `keywordGate`) over the request, checks and labels it is sent
//   observation  every check met, except a check cN the answer marks "(no cN)", not met; who speaks
//                by a few words ("it is me", "sister", "сестра"…); never instructions (code finds those);
//                another person's whereabouts only in an answer marked "(locator)" (code finds the
//                obvious ones)
//   suggest      three fixed checks
//
// It is no judge of anything: the stand's cards say what the stand-in said. The enclave's compose
// runs MODEL=aci, and the quote holds the compose.
import type { CheckId, CheckState, SlotId, Speaker } from "./api.ts";
import { gateWire, keywordGate, STUB_NAME } from "./gate.ts";
import type { ChatBody, ChatResult, Transport } from "./model.ts";

/** What the stand-in suggests for any question. */
export const STUB_SUGGESTIONS = [
  "Names a specific place, person or way to get what the request asks for",
  "Matches the constraints the request states",
  "Says what to do next in one clear step",
];

const SELF = /\b(it is me|it's me|this is me)\b|(?<!\p{L})(это я|я сама|я сам|бұл мен)(?!\p{L})/iu;
const RELATION = /\b(sister|brother|cousin|friend|neighbou?r|mother|father|aunt|uncle|colleague|wife|husband)\b|(?<!\p{L})(сестр|брат|подруг|друг|сосед|мама|папа|тёт|тет|дяд|коллег|апа|аға|әпке|көрші)/iu;
const SOURCE = /\b(i heard|someone said|they say|people say)\b|(?<!\p{L})(слышал|говорят|рассказывали)/iu;

function speakerOf(text: string): Speaker {
  if (SELF.test(text)) return "the_person";
  if (RELATION.test(text)) return "named_relation";
  if (SOURCE.test(text)) return "unnamed_source";
  return "no_claim";
}

/** The request and the lines `c1: …` and `h1: …` of a gate's message. */
function itemsOf(user: string): { question: string; checks: { id: CheckId; text: string }[]; slots: { id: SlotId; label: string }[] } {
  const checks: { id: CheckId; text: string }[] = [];
  const slots: { id: SlotId; label: string }[] = [];
  for (const m of user.matchAll(/^(c[1-5]|h[12]): (.*)$/gm)) {
    if (m[1]!.startsWith("c")) checks.push({ id: m[1] as CheckId, text: m[2]! });
    else slots.push({ id: m[1] as SlotId, label: m[2]! });
  }
  const question = /^REQUEST:\n([\s\S]*?)\n\nCHECKS:$/m.exec(user)?.[1] ?? "";
  return { question, checks, slots };
}

/** The answer between its boundary lines. */
function answerOf(user: string): string {
  const m = /----- answer (\S+) begins -----\n([\s\S]*)\n----- answer \1 ends -----/.exec(user);
  return m ? m[2]! : "";
}

function reply(body: ChatBody): unknown {
  const user = body.messages.find((m) => m.role === "user")?.content ?? "";
  const kind = body.response_format.json_schema.name;
  if (kind === "gate") return gateWire(keywordGate(itemsOf(user)));
  if (kind === "suggest") return { checks: STUB_SUGGESTIONS };
  const schema = body.response_format.json_schema.schema as { properties: { checks: { required: CheckId[] } } };
  const text = answerOf(user);
  const checks: Partial<Record<CheckId, CheckState>> = {};
  for (const id of schema.properties.checks.required) checks[id] = text.includes(`(no ${id})`) ? "not_met" : "met";
  return { checks, speaker: speakerOf(text), instructions_to_judge: "none", third_party_locator: text.includes("(locator)") ? "present" : "none" };
}

/** The stand-in model as a transport: no network, no tokens, no receipt. */
export function stubTransport(): Transport {
  return {
    name: STUB_NAME,
    async chat(body: ChatBody): Promise<ChatResult> {
      return { content: JSON.stringify(reply(body)), inTokens: 0, outTokens: 0 };
    },
  };
}
