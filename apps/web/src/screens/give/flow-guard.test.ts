import { describe, expect, test } from "bun:test";
import { checkEnvelope, newChatKey } from "@ahand/deliver";
import { answerData, isAnswerOf } from "@ahand/sdk";

import { filledFields, guardedEnvelope, sealedWords } from "./flow";

const HAND = { chainId: 84532, core: "0x62B2000000000000000000000000000000008251" as const, handId: "7" };

describe("a guarded answer on /give", () => {
  test("waits until every slot holds one value, and cleans each", () => {
    expect(filledFields(["h1", "h2"], { h1: " Barsik " })).toBeUndefined();
    expect(filledFields(["h1"], { h1: "  " })).toBeUndefined();
    expect(filledFields(["h1"], { h1: "x".repeat(33) })).toBeUndefined();
    expect(filledFields(["h1", "h2"], { h1: " Barsik ", h2: "Zhul\ndyz" })).toEqual({ h1: "Barsik", h2: "Zhul dyz" });
  });

  test("commits to the text and the slot lines, which the verifier checks with the envelope's salt", () => {
    const fields = { h1: "Barsik" };
    const answer = answerData(sealedWords("He lives by the lake.", fields));
    const envelope = checkEnvelope({ ...guardedEnvelope(HAND, "http://x/#a", "He lives by the lake.", fields, answer.salt), replyTo: newChatKey().pub });
    expect(envelope.fields).toEqual(fields);
    expect(isAnswerOf(answer.dataHash, sealedWords(envelope.text ?? "", envelope.fields ?? {}), envelope.salt as `0x${string}`)).toBe(true);
    expect(sealedWords("He lives by the lake.", fields)).toBe("He lives by the lake.\n\n[h1] Barsik");
  });
});
