// The stand-in model (MODEL=stub): a Transport that answers the mod's three calls by fixed rules, with
// no network and no cost, so a stand and the tests run the same path as the real model. It reads
// only what the real one would: the messages and the schema's name.
//
//   gate         the fixed keyword list (gate.ts `keywordGate`) over the request, checks and labels it is sent
//   observation  every check met, except a check cN the answer marks "(no cN)", not met; who speaks
//                by a few words ("it is me", "sister", "сестра"…); never instructions (code finds those);
//                another person's whereabouts only in an answer marked "(locator)" (code finds the
//                obvious ones)
//   suggest      three short checks in the request's language (Russian where it has Cyrillic, else
//                English), the first quoting a few of its words
//
// It is no judge of anything: the stand's cards say what the stand-in said. The enclave's compose
// runs MODEL=aci, and the quote holds the compose.
import type { CheckId, CheckState, SlotId, Speaker } from "./api.ts";
import { gateWire, keywordGate, STUB_NAME } from "./gate.ts";
import type { ChatBody, ChatResult, Transport } from "./model.ts";
import { ruleTextHasInstructions } from "./rule.ts";

/** The stand-in's checks in each language it writes: the first one quotes the request (`{quote}`), or stands without a quote. */
const SUGGESTED = {
  en: {
    quoted: 'Answers "{quote}" with something specific',
    first: "Names a specific place, person or way to get what the request asks for",
    rest: ["Matches the constraints the request states", "Says what to do next in one clear step"],
  },
  ru: {
    quoted: "Отвечает на «{quote}» по существу",
    first: "Называет конкретное место, человека или способ получить то, о чём просьба",
    rest: ["Соблюдает условия, которые названы в просьбе", "Говорит, что делать дальше, одним понятным шагом"],
  },
} as const;

/** The stand-in's checks for a request without words of its own: the English ones. */
export const STUB_SUGGESTIONS = [SUGGESTED.en.first, ...SUGGESTED.en.rest];

/** The most words and characters the stand-in quotes of a request. */
const QUOTE_WORDS = 5;
const QUOTE_CHARS = 40;

/**
 * A few words from the start of the request's first line, up to the first comma or stop once two
 * are in, none of its own quote marks, no little word last; shortened while the keyword gate would read the check
 * quoting it as naming what an answer holds ("проспект", "street"), or it reads as an order.
 */
function quoted(question: string, check: (quote: string) => string): string | undefined {
  const line = question.trim().split(/\r?\n/)[0] ?? "";
  const words: string[] = [];
  for (const raw of line.split(/\s+/)) {
    const word = raw.replace(/["«»“”„]/g, "");
    if (word === "") continue;
    if (words.length === QUOTE_WORDS || [...words, word].join(" ").length > QUOTE_CHARS) break;
    words.push(word);
    if (words.length >= 2 && /[,.;:!?]$/.test(word)) break;
  }
  // Not ending on a little word ("rent a", "с"): a quote cut there reads as cut.
  while (words.length > 1 && [...words.at(-1)!.replace(/[,.;:!?…-]+$/u, "")].length <= 2) words.pop();
  for (let n = words.length; n > 0; n--) {
    const quote = words.slice(0, n).join(" ").replace(/[\s,.;:!?…-]+$/u, "");
    if (quote === "") continue;
    const text = check(quote);
    if (keywordGate({ checks: [{ id: "c1", text }], slots: [] }).checks.c1 === "quality" && !ruleTextHasInstructions(text)) return text;
  }
  return undefined;
}

/**
 * What the stand-in suggests for a request: three short checks in its language (Russian where it
 * has Cyrillic, English otherwise), the first quoting a few of its words, so a stand's raise reads
 * as the real model's would in the request's own language.
 */
export function stubSuggestions(question: string): string[] {
  const lang = /\p{Script=Cyrillic}/u.test(question) ? SUGGESTED.ru : SUGGESTED.en;
  return [quoted(question, (quote) => lang.quoted.replace("{quote}", quote)) ?? lang.first, ...lang.rest];
}

/** The request between the boundary lines of a suggestion's message (suggest.ts `suggestMessages`). */
function requestOf(user: string): string {
  const m = /----- request (\S+) begins -----\n([\s\S]*)\n----- request \1 ends -----/.exec(user);
  return m ? m[2]! : "";
}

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
  if (kind === "suggest") return { checks: stubSuggestions(requestOf(user)) };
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
