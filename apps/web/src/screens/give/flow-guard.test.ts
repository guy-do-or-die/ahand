import { describe, expect, test } from "bun:test";
import { checkEnvelope, newChatKey } from "@ahand/deliver";
import { answerData, endpointAllowed, isAnswerOf } from "@ahand/sdk";

import { filledFields, fromAsker, guardedEnvelope, replyTarget, sealedWords } from "./flow";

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

describe("the verifier's address", () => {
  const patterns = ["https://*.dstack-prod5.phala.network", "http://127.0.0.1:18788"];
  test.each([
    ["a CVM under a listed gateway", "https://abc-8080.dstack-prod5.phala.network/", true],
    ["the stand's own verifier", "http://127.0.0.1:18788", true],
    ["another gateway", "https://abc.dstack-evil.phala.network", false],
    ["the gateway over http", "http://abc.dstack-prod5.phala.network", false],
    ["a look-alike host", "https://dstack-prod5.phala.network.evil.com", false],
    ["another port on the stand", "http://127.0.0.1:18789", false],
    ["not a URL", "judge", false],
  ])("%s", (_what, url, allowed) => {
    expect(endpointAllowed(url, patterns)).toBe(allowed);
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
