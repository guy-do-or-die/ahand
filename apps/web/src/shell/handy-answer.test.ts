import { describe, expect, test } from "bun:test";

import { readAnswer } from "./handy-answer";

describe("Handy's answer, read as it streams in", () => {
  test("a calm answer: its words, no exact facts", () => {
    expect(readAnswer("CALM\nSomeone raises a hand with a reward.\n• It goes by link.")).toEqual({ layer: "calm", words: "Someone raises a hand with a reward.\n• It goes by link.", exact: [] });
  });

  test("a lens answer: the calm words, then the exact facts one a line", () => {
    const answer = readAnswer("LENS\nThe helper's answer is checked before thanks.\nEXACT\n• Core.checkGive(handId, route, give)\n• thank pays every share in one call");
    expect(answer.layer).toBe("lens");
    expect(answer.words).toBe("The helper's answer is checked before thanks.");
    expect(answer.exact).toEqual(["Core.checkGive(handId, route, give)", "thank pays every share in one call"]);
  });

  test("while the first line arrives nothing shows; then the words grow", () => {
    expect(readAnswer("")).toEqual({ words: "", exact: [] });
    expect(readAnswer("LE")).toEqual({ words: "", exact: [] });
    expect(readAnswer("LENS")).toEqual({ layer: "lens", words: "", exact: [] });
    expect(readAnswer("LENS\nThe he").words).toBe("The he");
    expect(readAnswer("LENS\nWords.\nEXA").words).toBe("Words.\nEXA");
    expect(readAnswer("LENS\nWords.\nEXACT\n• Co").exact).toEqual(["Co"]);
  });

  test("a model that forgets the first line still reads, and leftover Markdown becomes plain", () => {
    expect(readAnswer("aHand is **simple**.\n- one\n- two")).toEqual({ layer: undefined, words: "aHand is simple.\n• one\n• two", exact: [] });
    expect(readAnswer("No mark here.\nEXACT\n- raise()").layer).toBe("lens");
    expect(readAnswer("LENS\nCore's `checkGive` checks it.\nEXACT\n• `checkGive(handId)` → `giveHash`")).toEqual({ layer: "lens", words: "Core's checkGive checks it.", exact: ["checkGive(handId) → giveHash"] });
  });
});
