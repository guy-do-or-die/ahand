import { CORE_ABI } from "@ahand/sdk";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import en from "./en";
import ru from "./ru";

describe("without-us: the explorer's forms are Core's own", () => {
  const source = readFileSync(join(import.meta.dir, "index.tsx"), "utf8");

  test.each(["refund", "withdraw", "thank"])("%s is shown with every field the contract asks for, in its order", (name) => {
    const form = source.split("<Form").find((part) => part.includes(`fn="${name}"`))!;
    const shown = [...form.slice(0, form.indexOf("/>")).matchAll(/\["(\w+ \([^)]+\))"/g)].map((field) => field[1]!);
    const asked = CORE_ABI.filter((entry) => entry.type === "function").find((entry) => entry.name === name)!.inputs;
    expect(shown).toEqual(asked.map((input) => `${input.name} (${input.type})`));
  });
});

describe("without-us: the explorer's lines read whole in both languages", () => {
  test("the refund line is one sentence a person can read", () => {
    expect(en["without-us.explorer.refund"]).toBe("Send it back. Anyone may, from the second the hand's end date passes.");
    expect(ru["without-us.explorer.refund"]).toBe("Вернуть. Может кто угодно, начиная с секунды, когда наступил срок руки.");
  });

  test("the Russian prose names no field of the contract in English, except where a field is meant", () => {
    // `hands(handId)`, `expiry` in the line that reads that field, and `payee` as a form field are Core's own names.
    const prose = Object.entries(ru).filter(([key]) => key.startsWith("without-us.explorer.") && key !== "without-us.explorer.body");
    for (const [key, text] of prose) expect(text, key).not.toMatch(/\bexpiry\b/);
    expect(en["without-us.explorer.refund"]).not.toContain("expiry is reached");
  });
});

describe("without-us: the calm view is one action and one line", () => {
  test("the line under the button is two short sentences, and names nothing of the network", () => {
    for (const words of [en, ru]) {
      expect(words["without-us.keep"].split(". ")).toHaveLength(2);
      expect(words["without-us.keep"].length).toBeLessThan(110);
      for (const key of ["without-us.get", "without-us.keep", "without-us.email", "without-us.own"] as const) expect(words[key], key).not.toMatch(/RPC|https?:|0x|zip|hash|хеш/i);
    }
  });
});
