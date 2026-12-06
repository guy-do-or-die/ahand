import { describe, expect, test } from "bun:test";
import { HandSieve, canon, exactKey, fold, foldMap, gate, isJunk, withinLimits } from "../src/sieve.ts";

describe("fold", () => {
  test("Kazakh and Russian spellings meet the Latin one", () => {
    expect(fold("Жұлдыз")).toBe("zhuldyz");
    expect(fold("ЖУЛДЫЗ")).toBe("zhuldyz");
    expect(fold("Zhuldyz")).toBe("zhuldyz");
    expect(fold("Ёлка, Йогурт!")).toBe("elka iogurt");
  });
  test("Juldyz is not folded into Zhuldyz: the asker's variants cover it", () => {
    expect(fold("Juldyz")).not.toBe(fold("Жұлдыз"));
  });
  test("every folded character points back into the input", () => {
    const t = "Сә​лем,  Ж-у!";
    const m = foldMap(t);
    expect(m.s).toBe(fold(t));
    expect(m.at.length).toBe(m.s.length);
    for (const i of m.at) expect(i).toBeLessThan(t.length);
  });
});

describe("exact duplicates", () => {
  test("case, spaces and invisible marks do not make a new answer", () => {
    const a = exactKey("Сәлем! Это я.", { pet_name: "Жұлдыз" });
    const b = exactKey("  сәлем!​ это   Я. ", { pet_name: "жұлдыз " });
    expect(a).toBe(b);
    expect(canon("A‮B")).toBe("ab");
  });
  test("the same text with another field value is another answer", () => {
    expect(exactKey("hi", { pet_name: "Rex" })).not.toBe(exactKey("hi", { pet_name: "Max" }));
  });
  test("the sieve folds a copy into the first and counts it", () => {
    const s = new HandSieve();
    expect(s.admit("k1")).toEqual({ seq: 1 });
    expect(s.admit("k2")).toEqual({ seq: 2 });
    expect(s.admit("k1")).toEqual({ seq: 1, dupOf: 1 });
    expect(s.copiesOf(1)).toBe(2);
    expect(s.copiesOf(2)).toBe(1);
    expect(s.counts.dropped.dup).toBe(1);
  });
});

describe("limits and gate", () => {
  const ok = { wrapBytes: 3000, kind: 1059, text: "hello", fields: { a: "x" }, hops: 2 };
  test("within limits", () => expect(withinLimits(ok)).toBe(true));
  test("a 33-character field is refused", () => expect(withinLimits({ ...ok, fields: { a: "x".repeat(33) } })).toBe(false));
  test("text over 4 KB is refused", () => expect(withinLimits({ ...ok, text: "ж".repeat(2049) })).toBe(false));
  test("nine hops are refused", () => expect(withinLimits({ ...ok, hops: 9 })).toBe(false));
  test("another kind is refused", () => expect(withinLimits({ ...ok, kind: 14 })).toBe(false));
  test("gate", () => {
    const g = { linkHand: 5n, envelopeHand: 5n, ruleAccepted: true, block: 10n, deadline: 11n };
    expect(gate(g)).toBe("ok");
    expect(gate({ ...g, envelopeHand: 6n })).toBe("route");
    expect(gate({ ...g, ruleAccepted: false })).toBe("route");
    expect(gate({ ...g, block: 11n })).toBe("late");
  });
});

describe("junk", () => {
  test("keyboard mash and random tokens are junk", () => {
    expect(isJunk("asdf " + "0.k2j3h4xq9z".repeat(3))).toBe(true);
    expect(isJunk("qwrtpsdf zxcvbnm hjklmnb wrtpsdfg")).toBe(true);
  });
  test("honest answers in three languages are not", () => {
    expect(isJunk("Сәлем! Это я, Мартина. Мы жили на Руа Аугуста 12, кв. 41. Мой номер +55 11 5555 1234.")).toBe(false);
    expect(isJunk("Мен Мартинамын, Аугуста 12 үйінде тұрдық. Хабарласыңыз: +55 11 5555 0000")).toBe(false);
    expect(isJunk("I'm her cousin Dana, reach her via @martina_d on Telegram.")).toBe(false);
  });
  test("a short answer is fine: the facts are in the fields", () => {
    expect(isJunk("Это я")).toBe(false);
    expect(isJunk("")).toBe(false);
  });
  test("other scripts count as words", () => expect(isJunk("我是她的邻居 我们住在一起")).toBe(false));
});

describe("junk, more", () => {
  test("Cyrillic keyboard mash, one letter repeated, punctuation only", () => {
    expect(isJunk("фывапролд ыв фыв фывфыв ячсмить")).toBe(true);
    expect(isJunk("аааааааааааааааааааа")).toBe(true);
    expect(isJunk("?? ... !!! ,,, ;;; ???", { pet_name: "?" })).toBe(true);
  });
  test("punctuation with a real field, or words with keyboard-like pieces, are not junk", () => {
    expect(isJunk("...", { pet_name: "Жұлдыз" })).toBe(false);
    expect(isJunk("Liberty and property, пролив и кормить собаку, мы жили рядом")).toBe(false);
    expect(isJunk("Ааа, это я! Привет из Сан-Паулу.")).toBe(false);
  });
});
