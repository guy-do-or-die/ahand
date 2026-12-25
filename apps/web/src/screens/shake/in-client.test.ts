import { describe, expect, test } from "bun:test";

import { inClient } from "./in-client";

const miniApp = { link: "https://farcaster.xyz/miniapps/abc/ahand" };
const site = "https://ahand.example";

describe("inClient", () => {
  test("an open short link opens in the mini app at its own path", () => {
    expect(inClient("https://ahand.example/P2fiNfemIHeS", miniApp, site)).toBe("https://farcaster.xyz/miniapps/abc/ahand/P2fiNfemIHeS");
  });
  test("a link with a part after # or ? stays as it is", () => {
    expect(inClient("https://ahand.example/h/#k9z", miniApp, site)).toBeUndefined();
    expect(inClient("https://ahand.example/Abc#kz", miniApp, site)).toBeUndefined();
    expect(inClient("https://ahand.example/Abc?th=d", miniApp, site)).toBeUndefined();
  });
  test("another site's link, the bare site and no mini app give nothing", () => {
    expect(inClient("https://other.example/Abc", miniApp, site)).toBeUndefined();
    expect(inClient("https://ahand.example/", miniApp, site)).toBeUndefined();
    expect(inClient("https://ahand.example/Abc", undefined, site)).toBeUndefined();
    expect(inClient("not a link", miniApp, site)).toBeUndefined();
  });
});
