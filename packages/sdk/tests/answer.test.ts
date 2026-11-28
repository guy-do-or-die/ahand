import { concat, keccak256, stringToBytes, stringToHex, zeroHash, type Hex } from "viem";
import { describe, expect, it } from "vitest";

import { ANSWER_STATEMENT, answerData, answerSalt, answerValue, isAnswerOf } from "../src/answer.js";
import { dataHashOf } from "../src/data.js";

const salt: Hex = keccak256(stringToBytes("salt of the answer tests"));
const words = "Call Amina at the market, stall 14: +254 712 345 678";

describe("answer under the Give's dataHash", () => {
  it("hashes the salt and then the words' bytes, under one statement of aHand.data/1", () => {
    const value = keccak256(concat([salt, stringToHex(words)]));
    expect(answerValue(words, salt)).toBe(value);
    const data = answerData(words, salt);
    expect(data.statements).toEqual([{ name: ANSWER_STATEMENT, value }]);
    expect(data.dataHash).toBe(dataHashOf([{ name: "answer", value }]));
    expect(data.salt).toBe(salt);
    expect(data.words).toBe(words);
  });

  it("never shows the bare hash of the words: a guess without the salt finds nothing", () => {
    const short = "+254 712 345 678";
    const data = answerData(short, salt);
    const bare = keccak256(stringToBytes(short));
    expect(data.statements[0].value).not.toBe(bare);
    expect(data.dataHash).not.toBe(dataHashOf([{ name: "answer", value: bare }]));
  });

  it("the same words on two Gives make two unrelated hashes", () => {
    const a = answerData("yes");
    const b = answerData("yes");
    expect(a.salt).not.toBe(b.salt);
    expect(a.dataHash).not.toBe(b.dataHash);
  });

  it("empty words are an answer too: the dataHash is never zero", () => {
    const data = answerData("", salt);
    expect(data.dataHash).not.toBe(zeroHash);
    expect(isAnswerOf(data.dataHash, "", salt)).toBe(true);
    expect(isAnswerOf(data.dataHash, " ", salt)).toBe(false);
  });

  it("checks the words: other words, another salt or a broken salt are not the answer", () => {
    const { dataHash } = answerData(words, salt);
    expect(isAnswerOf(dataHash, words, salt)).toBe(true);
    expect(isAnswerOf(dataHash.toUpperCase().replace("0X", "0x") as Hex, words, salt)).toBe(true);
    expect(isAnswerOf(dataHash, `${words}.`, salt)).toBe(false);
    expect(isAnswerOf(dataHash, words, answerSalt())).toBe(false);
    expect(isAnswerOf(dataHash, words, "0x1234")).toBe(false);
    expect(isAnswerOf(dataHash, words, "not hex" as Hex)).toBe(false);
  });

  it("hashes the words as everyone sees them: NFC and LF, whatever the device typed", () => {
    const typed = "Café on the corner\r\nask for João";
    const seen = "Café on the corner\nask for João";
    const data = answerData(typed, salt);
    expect(data.words).toBe(seen);
    expect(data.dataHash).toBe(answerData(seen, salt).dataHash);
    expect(isAnswerOf(data.dataHash, seen, salt)).toBe(true);
  });

  it("refuses a salt that is not 32 bytes when writing", () => {
    expect(() => answerData(words, "0x00")).toThrow(/32 bytes/);
    expect(() => answerValue(words, `${salt}00` as Hex)).toThrow(/32 bytes/);
  });
});
