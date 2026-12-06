import { describe, expect, test } from "bun:test";
import { checkEnvelope, newChatKey } from "@ahand/deliver";
import { answerData, endpointAllowed, isAnswerOf, type CheckLine } from "@ahand/sdk";

import { cardFields, type PublicRule } from "@ahand/sdk";
import { filledFields, fromAsker, guardedEnvelope, learnedFields, pinnedLine, replyTarget, sealedWords, shownLines } from "./flow";
import en from "./en";
import ru from "./ru";

const HAND = { chainId: 84532, core: "0x62B2000000000000000000000000000000008251" as const, handId: "7" };

describe("a guarded answer on /give", () => {
  test("waits until every slot holds one value, and cleans each", () => {
    expect(filledFields(["h1", "h2"], { h1: " Barsik " })).toBeUndefined();
    expect(filledFields(["h1"], { h1: "  " })).toBeUndefined();
    expect(filledFields(["h1"], { h1: "x".repeat(33) })).toBeUndefined();
    expect(filledFields(["h1", "h2"], { h1: " Barsik ", h2: "Zhul\ndyz" })).toEqual({ h1: "Barsik", h2: "Zhul dyz" });
  });

  test("commits to the text and the slot lines, which the mod checks with the envelope's salt", () => {
    const fields = { h1: "Barsik" };
    const answer = answerData(sealedWords("He lives by the lake.", fields));
    const envelope = checkEnvelope({ ...guardedEnvelope(HAND, "http://x/#a", "He lives by the lake.", fields, answer.salt), replyTo: newChatKey().pub });
    expect(envelope.fields).toEqual(fields);
    expect(isAnswerOf(answer.dataHash, sealedWords(envelope.text ?? "", envelope.fields ?? {}), envelope.salt as `0x${string}`)).toBe(true);
    expect(sealedWords("He lives by the lake.", fields)).toBe("He lives by the lake.\n\n[h1] Barsik");
  });

  test("a Hand with no control question: the envelope carries no fields, which the transport would refuse empty", () => {
    const answer = answerData(sealedWords("He lives by the lake.", {}));
    const envelope = checkEnvelope({ ...guardedEnvelope(HAND, "http://x/#a", "He lives by the lake.", {}, answer.salt), replyTo: newChatKey().pub });
    expect(envelope.fields).toBeUndefined();
    expect(isAnswerOf(answer.dataHash, sealedWords(envelope.text ?? "", envelope.fields ?? {}), envelope.salt as `0x${string}`)).toBe(true);
  });
});

describe("what the raiser learns before the thanks, as the helper reads it", () => {
  test("every line the mod's card can carry has its words in both languages, the whereabouts one included", () => {
    const rule: PublicRule = { v: 2, question: "q", checks: [{ id: "c1", text: "a" }], contact: true, slots: [{ id: "h1", label: "l", kind: "name" }], deadline: 1, autoAward: true };
    const keys = cardFields(rule).filter((field): field is Exclude<typeof field, { check: unknown }> => typeof field === "string").map((field) => `give.guard.card.${field}`);
    expect(keys).toContain("give.guard.card.whereabouts");
    for (const key of keys) {
      expect((en as Record<string, string>)[key]).toBeString();
      expect((ru as Record<string, string>)[key]).toBeString();
    }
    expect(en["give.guard.card.whereabouts"]).toBe("whether it says where someone else is now. Such an answer is never thanked. Pass the hand on to that person instead");
    expect(ru["give.guard.card.whereabouts"]).toBe("говорит ли он, где сейчас другой человек. За такой ответ спасибо не сказать. Лучше передайте руку дальше, этому человеку");
  });

  test("another person's whereabouts are listed unless the mod's status, in the seal check, says the rule seeks no person", () => {
    const rule: PublicRule = { v: 2, question: "q", checks: [{ id: "c1", text: "a" }], contact: true, slots: [], deadline: 1, autoAward: false };
    const checked = (seeksPerson: boolean) => ({ target: { seeksPerson } }) as unknown as Parameters<typeof learnedFields>[1];
    expect(learnedFields(rule, undefined)).toContain("whereabouts");
    expect(learnedFields(rule, { target: undefined } as Parameters<typeof learnedFields>[1])).toContain("whereabouts");
    expect(learnedFields(rule, checked(true))).toContain("whereabouts");
    expect(learnedFields(rule, checked(false))).not.toContain("whereabouts");
    expect(learnedFields({ ...rule, seeksPerson: true }, checked(false))).toContain("whereabouts");
    expect(learnedFields(rule, checked(false))).toEqual(cardFields(rule).filter((field) => field !== "whereabouts"));
  });
});

describe("the mod's address", () => {
  const patterns = ["https://*.dstack-pha1-prod5.phala.network", "https://*.dstack-prod5.phala.network", "http://127.0.0.1:18788"];
  // A CVM's address as Phala's prod5 node gives it: <app id>-<port>.dstack-pha1-prod5.phala.network.
  const cvm = "https://0123456789abcdef0123456789abcdef01234567-8080.dstack-pha1-prod5.phala.network";
  test.each([
    ["a CVM under a listed gateway", "https://abc-8080.dstack-prod5.phala.network/", true],
    ["a CVM under prod5's pha1 gateway", cvm, true],
    ["a look-alike of the pha1 gateway", `${cvm}.evil.com`, false],
    ["the stand's own mod", "http://127.0.0.1:18788", true],
    ["another gateway", "https://abc.dstack-evil.phala.network", false],
    ["the gateway over http", "http://abc.dstack-prod5.phala.network", false],
    ["a look-alike host", "https://dstack-prod5.phala.network.evil.com", false],
    ["another port on the stand", "http://127.0.0.1:18789", false],
    ["not a URL", "mod", false],
  ])("%s", (_what, url, allowed) => {
    expect(endpointAllowed(url, patterns)).toBe(allowed);
  });

  test("the pha1 gateway is its own: a list with dstack-prod5 alone refuses its CVM", () => {
    expect(endpointAllowed(cvm, ["https://*.dstack-prod5.phala.network"])).toBe(false);
  });
});

describe("the asker's notes on a guarded Hand", () => {
  const n = `0x${"4e".repeat(32)}` as const;
  const r = `0x${"52".repeat(32)}` as const;
  const stranger = `0x${"99".repeat(32)}` as const;

  test("come from the inbox key, or after the reveal from the reveal key R; a stranger's never", () => {
    expect(fromAsker(n, n, r)).toBe(true);
    expect(fromAsker(r, n, r)).toBe(true);
    expect(fromAsker(r.toUpperCase().replace("0X", "0x") as `0x${string}`, n, r)).toBe(true);
    expect(fromAsker(stranger, n, r)).toBe(false);
    // an ordinary Hand: only its inbox
    expect(fromAsker(r, n, undefined)).toBe(false);
  });

  test("the helper writes to R only once the asker wrote from it; an ordinary Hand to its inbox", () => {
    expect(replyTarget(n, r, 0)).toBeUndefined();
    expect(replyTarget(n, r, 1)).toBe(r);
    expect(replyTarget(n, undefined, 0)).toBe(n);
  });
});

describe("the check's lines under the lens", () => {
  const line = (n: number, name: CheckLine["name"], state: CheckLine["state"], more: Partial<CheckLine> = {}): CheckLine => ({ n, name, state, facts: {}, ...more });

  test("a line the build never runs (not-run with a why) is not drawn; one the check stopped before is", () => {
    const pinned = [line(1, "hand", "pass"), line(2, "ens", "pass", { facts: { source: "pinned" } }), line(5, "rule", "pass"), line(6, "name", "not-run", { why: "names-off" }), line(7, "learns", "pass")];
    expect(shownLines(pinned).map((each) => each.n)).toEqual([1, 2, 5, 7]);
    const stopped = [line(1, "hand", "fail", { why: "not-a-clone" }), line(2, "ens", "not-run"), line(6, "name", "not-run")];
    expect(shownLines(stopped)).toEqual(stopped);
    // A waiting line 6 (names on, no spawner yet) is drawn as before.
    expect(shownLines([line(6, "name", "wait", { why: "no-spawner" })]).length).toBe(1);
  });

  test("line 2 over pinned records is titled as the build's, over ENS or a stand's fixture as names", () => {
    expect(pinnedLine(line(2, "ens", "pass", { facts: { source: "pinned" } }))).toBe(true);
    expect(pinnedLine(line(2, "ens", "fail", { facts: { source: "pinned" }, why: "token-mismatch" }))).toBe(true);
    expect(pinnedLine(line(2, "ens", "pass", { facts: { source: "sepolia" } }))).toBe(false);
    expect(pinnedLine(line(2, "ens", "pass", { facts: { source: "fixture" } }))).toBe(false);
    expect(pinnedLine(line(6, "name", "not-run", { facts: { source: "pinned" } }))).toBe(false);
  });
});
