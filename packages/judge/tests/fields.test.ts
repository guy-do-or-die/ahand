import { describe, expect, test } from "bun:test";
import { GuessLedger, checkField, checkFields, compact, compileSlot } from "../src/fields.ts";

const pet = compileSlot("pet_name", "name", ["Жұлдыз", "Жулдыз", "Zhuldyz", "Juldyz"]);
const flat = compileSlot("flat_number", "number", ["41"]);

describe("one field", () => {
  test("spellings the asker accepts", () => {
    for (const v of ["Жұлдыз", "ЖУЛДЫЗ", "zhuldyz", " Zhul-dyz ", "Juldyz", "Жулдыз"]) expect(checkField(pet, v)).toBe("all_right");
  });
  test("a close spelling not on the list is wrong", () => expect(checkField(pet, "Djuldyz")).toBe("wrong"));
  test("a list in one field is wrong", () => {
    expect(checkField(pet, "Rex/Zhuldyz")).toBe("wrong");
    expect(checkField(pet, "Zhuldyz or Rex")).toBe("wrong");
  });
  test("empty and punctuation-only are not given", () => {
    expect(checkField(pet, "")).toBe("not_given");
    expect(checkField(pet, "   ")).toBe("not_given");
    expect(checkField(pet, "—")).toBe("not_given");
  });
  test("numbers keep digits only", () => {
    for (const v of ["41", "№41", " 41 ", "кв. 41", "041"]) expect(checkField(flat, v)).toBe("all_right");
    expect(checkField(flat, "42")).toBe("wrong");
    expect(checkField(flat, "141")).toBe("wrong");
    expect(compact("number", "41a")).toBe("41a");
  });
  test("too long is wrong", () => expect(checkField(pet, "Zhuldyz".padEnd(40, "z"))).toBe("wrong"));
  test("a slot with no usable value is refused", () => expect(() => compileSlot("x", "name", ["", "!"])).toThrow());
});

describe("all fields", () => {
  const slots = [pet, flat];
  test("outcomes", () => {
    expect(checkFields(slots, { pet_name: "Zhuldyz", flat_number: "41" }).outcome).toBe("all_right");
    expect(checkFields(slots, { pet_name: "Rex", flat_number: "41" }).outcome).toBe("wrong");
    expect(checkFields(slots, { pet_name: "Rex", flat_number: "" }).outcome).toBe("wrong");
    expect(checkFields(slots, { pet_name: "Zhuldyz", flat_number: "" }).outcome).toBe("partial");
    expect(checkFields(slots, { pet_name: "", flat_number: "" }).outcome).toBe("not_given");
    expect(checkFields(slots, {}).outcome).toBe("not_given");
  });
});

describe("guess ledger", () => {
  test("counts distinct wrong values before each answer and turns autoAward off past the limit", () => {
    const slots = [pet, flat];
    const l = new GuessLedger(slots, 3);
    const add = (p: string, f: string) => l.record(checkFields(slots, { pet_name: p, flat_number: f }), { pet_name: p, flat_number: f });
    expect(add("Rex", "41")).toBe(0);
    expect(add("Max", "")).toBe(1);
    expect(add("Zhuldyz", "41")).toBe(2);
    expect(add("rex", "41")).toBe(2); // the same wrong value again adds nothing
    expect(add("Zhuldyz", "42")).toBe(2);
    expect(l.wrongGuesses).toBe(3);
    expect(l.distinctWrong("pet_name")).toBe(2);
    expect(l.autoAwardOk).toBe(true);
    add("Bobik", "41");
    add("Sharik", "41");
    expect(l.distinctWrong("pet_name")).toBe(4);
    expect(l.autoAwardOk).toBe(false);
  });
});
