import { plugin } from "bun";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getAddress } from "viem";

const example = readFileSync(join(import.meta.dir, "config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});
const { config, parseConfig } = await import("./config");
const { notShown, notShownBy, SITE_NAME } = await import("./not-shown");

const SITE_CHAIN = config.chain.id;
const MAIN = config.cores.canonical!;
const OTHER = "0x00000000000000000000000000000000000000ab";
const listing = (notShown: string[]) => parseConfig({ ...JSON.parse(example), notShown });

describe("which Hands the site does not show", () => {
  test("a Hand is found by its path, however the screen came to know it: the main contract named or left out, its address in any letter case, the number as a bigint or as text", () => {
    const by = listing(["/12", `/${OTHER}/7`, "/8453/3"]);
    expect(notShownBy(by, { chainId: SITE_CHAIN, handId: 12n })).toBe(true);
    expect(notShownBy(by, { chainId: SITE_CHAIN, core: MAIN, handId: 12n })).toBe(true);
    expect(notShownBy(by, { chainId: SITE_CHAIN, core: MAIN.toLowerCase(), handId: "12" })).toBe(true);
    expect(notShownBy(by, { chainId: SITE_CHAIN, core: getAddress(OTHER), handId: 7n })).toBe(true);
    expect(notShownBy(by, { chainId: 8453, core: MAIN, handId: 3n })).toBe(true);
  });

  test("a Hand of the same number elsewhere is shown: on another contract, on another chain, and the next number", () => {
    const by = listing(["/12", `/${OTHER}/7`]);
    expect(notShownBy(by, { chainId: SITE_CHAIN, core: OTHER, handId: 12n })).toBe(false);
    expect(notShownBy(by, { chainId: 8453, core: MAIN, handId: 12n })).toBe(false);
    expect(notShownBy(by, { chainId: SITE_CHAIN, core: MAIN, handId: 7n })).toBe(false);
    expect(notShownBy(by, { chainId: SITE_CHAIN, handId: 13n })).toBe(false);
    expect(notShownBy(by, { chainId: SITE_CHAIN, handId: 1n })).toBe(false);
  });

  test("no list, or an empty one, shows every Hand; this build's own list is the example's, which has none", () => {
    expect(notShownBy(listing([]), { chainId: SITE_CHAIN, handId: 12n })).toBe(false);
    expect(notShownBy(parseConfig(JSON.parse(example)), { chainId: SITE_CHAIN, handId: 12n })).toBe(false);
    expect(notShown({ chainId: SITE_CHAIN, handId: 1n })).toBe(false);
  });

  test("the refusal names the site by its host", () => {
    expect(SITE_NAME).toBe(new URL(config.site).host);
    expect(SITE_NAME).not.toContain("/");
  });
});
