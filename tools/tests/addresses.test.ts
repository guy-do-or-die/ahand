import { expect, test } from "bun:test";

import { renewed, replacements, stale } from "../addresses.ts";

const last = { core: "0xAb00000000000000000000000000000000000001", tip: "0xAb00000000000000000000000000000000000002", initcodeHash: `0x${"a1".repeat(32)}` };
const record = { core: "0xCd00000000000000000000000000000000000001", tip: "0xCd00000000000000000000000000000000000002", initcodeHash: `0x${"c1".repeat(32)}` };

test("a replaced Core, its Tip and its hash are found in any case of their letters, and become the record's", () => {
  const pairs = replacements(record, last);
  const text = `core ${last.core.toLowerCase()}\nnothing\ntip ${last.tip} hash ${last.initcodeHash}`;
  expect(stale(text, pairs)).toEqual([1, 3]);
  expect(renewed(text, pairs)).toBe(`core ${record.core}\nnothing\ntip ${record.tip} hash ${record.initcodeHash}`);
  expect(stale(renewed(text, pairs), pairs)).toEqual([]);
});

test("a value that did not change is not a replaced one, and a Tip that is missing replaces nothing", () => {
  expect(replacements(last, last)).toEqual([]);
  expect(replacements(record, { ...last, tip: null })).toHaveLength(2);
  expect(replacements({ ...record, tip: null }, last)).toHaveLength(2);
});
