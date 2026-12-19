import { plugin } from "bun";
import { describe, expect, test } from "bun:test";
import { seenIn, type LinkOptions } from "@ahand/sdk";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parseConfig } from "./config/load";
import { linkThere, pathFromThere, placeThere } from "./elsewhere";

const example = readFileSync(join(import.meta.dir, "config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

/** The site on Base, and the test site, as each names the other. */
const BASE = 8453;
const SEPOLIA = 84532;
const TEST = { chainId: SEPOLIA, site: "https://play.example", oldHands: 53 };
const MAIN = { chainId: BASE, site: "https://site.example" };
const OTHER_CORE = `0x${"ab".repeat(20)}`;
const LINK = "AQIDBAUGBwgJCgsMDQ4PEA";

describe("the same address at the other site", () => {
  test("a link written before the site moved keeps its path, its d and its link to the letter", () => {
    for (const place of ["/12", "/12?d=AgFPaBc", `/${OTHER_CORE}/12`, "/h/"]) {
      expect(linkThere(TEST, SEPOLIA, { before: `https://site.example${place}`, fragment: LINK })).toBe(`https://play.example${place}#${LINK}`);
    }
  });

  test("an address that names the other site's chain leaves it out there, where it is the site's own", () => {
    expect(linkThere(TEST, SEPOLIA, { before: "https://site.example/84532/12?d=AA", fragment: LINK })).toBe(`https://play.example/12?d=AA#${LINK}`);
    expect(linkThere(MAIN, BASE, { before: `https://play.example/8453/${OTHER_CORE}/7`, fragment: LINK })).toBe(`https://site.example/${OTHER_CORE}/7#${LINK}`);
    expect(placeThere(TEST, SEPOLIA, "/84532/12/proof")).toBe("https://play.example/12/proof");
    expect(placeThere(TEST, SEPOLIA, "/my/raised/84532/12")).toBe("https://play.example/my/raised/12");
    expect(placeThere(TEST, SEPOLIA, "/care/84532/12")).toBe("https://play.example/care/12");
    // A Hand whose number is the chain's is still that Hand.
    expect(placeThere(TEST, SEPOLIA, "/84532")).toBe("https://play.example/84532");
  });

  test("what it writes is an address the SDK reads at the other site, of the same Hand", () => {
    const there: LinkOptions = { siteChain: SEPOLIA };
    const address = linkThere(TEST, SEPOLIA, { before: "https://site.example/84532/12", fragment: LINK })!;
    expect(seenIn(address.split("#")[0]!, there)).toMatchObject({ chainId: SEPOLIA, handId: 12n });
  });

  test("a link pasted alone, or held by a copy opened from a file, goes as a bare link", () => {
    for (const before of ["", "file:///media/stick/ahand.html", "https://mirror.example/a/ahand.html"]) {
      expect(linkThere(TEST, SEPOLIA, { before, fragment: LINK })).toBe(`https://play.example/h/#${LINK}`);
    }
  });

  test("no other chain has a way there, and neither has a build that names no other site", () => {
    expect(linkThere(TEST, 1, { before: "", fragment: LINK })).toBeUndefined();
    expect(placeThere(undefined, SEPOLIA, "/12")).toBeUndefined();
  });
});

describe("an address of the other site's read here", () => {
  test("a number alone there is that network's Hand, never this one's of the same number", () => {
    expect(pathFromThere(TEST, BASE, "/12")).toBe("/84532/12");
    expect(pathFromThere(TEST, BASE, `/${OTHER_CORE}/12`)).toBe(`/84532/${OTHER_CORE}/12`);
  });
  test("an address with a link is of the network its link names, whichever site wrote it", () => {
    // Written by the site on Base while it still stood on the test network, opened at the test site.
    expect(pathFromThere(MAIN, SEPOLIA, "/12", SEPOLIA)).toBe("/12");
    expect(pathFromThere(MAIN, SEPOLIA, `/${OTHER_CORE}/12`, SEPOLIA)).toBe(`/${OTHER_CORE}/12`);
    expect(pathFromThere(MAIN, SEPOLIA, "/12", BASE)).toBe("/8453/12");
    expect(pathFromThere(TEST, BASE, "/12", SEPOLIA)).toBe("/84532/12");
  });
  test("this site's own chain, named there, is left out here; a bare and a short link name no chain", () => {
    expect(pathFromThere(TEST, BASE, "/8453/12")).toBe("/12");
    expect(pathFromThere(TEST, BASE, "/84532/12")).toBe("/84532/12");
    for (const path of ["/h/", `/${"A".repeat(16)}`, `/${"A".repeat(12)}`]) expect(pathFromThere(TEST, BASE, path)).toBe(path);
  });
});

describe("the other site in the configuration", () => {
  const raw = JSON.parse(example);
  test("it is another chain aHand knows, at another site's origin", () => {
    expect(parseConfig({ ...raw, elsewhere: TEST }).elsewhere).toEqual(TEST);
    expect(parseConfig(raw).elsewhere).toBeUndefined();
    for (const bad of [{ ...TEST, chainId: raw.chain.id }, { ...TEST, chainId: 10 }, { ...TEST, site: raw.site }, { ...TEST, site: "nowhere" }, { ...TEST, oldHands: -1 }]) {
      expect(() => parseConfig({ ...raw, elsewhere: bad })).toThrow(/elsewhere/);
    }
  });
  test("a public site names it over https only", () => {
    const sepolia = JSON.parse(readFileSync(join(import.meta.dir, "config/base-sepolia.json"), "utf8"));
    expect(parseConfig({ ...sepolia, elsewhere: MAIN }).elsewhere).toEqual(MAIN);
    expect(() => parseConfig({ ...sepolia, elsewhere: { ...MAIN, site: "http://site.example" } })).toThrow(/https/);
  });
});

describe("a number alone, from before the site moved (shell/OldNumber.tsx)", async () => {
  const { isOldNumber } = await import("./shell/OldNumber");
  const site = { chain: BASE, oldHands: 53 };
  const at = (path: string) => ({ path });
  const params = (hand: string, more = {}) => ({ chain: String(BASE), hand, ...more });

  test("is told apart up to the number the site had when it moved", () => {
    expect(isOldNumber(at("/12"), params("12"), at("/12"), undefined, site)).toBe(true);
    expect(isOldNumber(at("/12/proof"), params("12"), at("/12/proof"), undefined, site)).toBe(true);
    expect(isOldNumber(at("/53"), params("53"), at("/53"), undefined, site)).toBe(true);
    for (const hand of ["0", "54", "9".repeat(78)]) expect(isOldNumber(at(`/${hand}`), params(hand), at(`/${hand}`), undefined, site)).toBe(false);
  });

  test("never for an address that says which Hand it means: a link, a chain, another contract", () => {
    expect(isOldNumber(at("/12"), params("12"), at("/12"), "https://site.example/12?d=AA", site)).toBe(false);
    expect(isOldNumber(at("/84532/12"), { chain: String(SEPOLIA), hand: "12" }, at("/84532/12"), undefined, site)).toBe(false);
    expect(isOldNumber(at(`/${OTHER_CORE}/12`), params("12", { core: OTHER_CORE }), at(`/${OTHER_CORE}/12`), undefined, site)).toBe(false);
  });

  test("nor for a page the app itself led to, nor on a site that never moved", () => {
    expect(isOldNumber(at("/care/12"), params("12"), at("/my/raised"), undefined, site)).toBe(false);
    expect(isOldNumber(at("/12"), params("12"), at("/12"), undefined, { chain: SEPOLIA })).toBe(false);
  });
});
