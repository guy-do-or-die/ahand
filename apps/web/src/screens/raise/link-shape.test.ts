import { describe, expect, test } from "bun:test";

import { linkShape } from "./link-shape";

describe("the link as a chat's message shows it", () => {
  const key = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde";

  test("is the link's own start, and nothing of what stands after #", () => {
    expect(linkShape("ahand.in", `https://ahand.in/${key}#SeCrEt`)).toBe("ahand.in/AbCd…#…");
    expect(linkShape("ahand.in", "https://ahand.in/16?d=AgFPaBc#SeCrEt")).toBe("ahand.in/16?d=…#…");
    expect(linkShape("ahand.in", "https://ahand.in/h/#SeCrEt")).toBe("ahand.in/h/#…");
    expect(linkShape("ahand.in", "https://ahand.in/0x1234567890123456789012345678901234567890/7#SeCrEt")).toBe("ahand.in/0x12…/7#…");
  });

  test("is the site's name alone while there is no link", () => {
    expect(linkShape("ahand.in")).toBe("ahand.in/…");
  });
});
