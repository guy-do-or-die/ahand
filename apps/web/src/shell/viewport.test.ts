import { describe, expect, test } from "bun:test";

import { viewportFor } from "./viewport";

const LINE = "width=device-width, initial-scale=1, viewport-fit=cover";

describe("the viewport line", () => {
  test("an iPhone is asked not to zoom on focus", () => {
    expect(viewportFor(LINE, { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0_3 like Mac OS X)", platform: "iPhone", touchPoints: 5 })).toBe(`${LINE}, maximum-scale=1`);
  });
  test("an iPad that says it is a Mac is an iPad", () => {
    expect(viewportFor(LINE, { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", platform: "MacIntel", touchPoints: 5 })).toBe(`${LINE}, maximum-scale=1`);
  });
  test("a Mac, an Android phone and a line that already says it are left alone", () => {
    expect(viewportFor(LINE, { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", platform: "MacIntel", touchPoints: 0 })).toBe(LINE);
    expect(viewportFor(LINE, { userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8)", platform: "Linux armv81", touchPoints: 5 })).toBe(LINE);
    expect(viewportFor(`${LINE}, maximum-scale=1`, { userAgent: "iPhone", platform: "iPhone", touchPoints: 5 })).toBe(`${LINE}, maximum-scale=1`);
  });
});
