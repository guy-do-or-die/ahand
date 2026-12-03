import { plugin } from "bun";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getAddress } from "viem";

/**
 * Which tokens' amounts are dollars: the ones the build lists, by address. A token anyone makes
 * and calls "USDC" at another address is not one of them, whatever its symbol and decimals say.
 */

const example = readFileSync(join(import.meta.dir, "../../config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});
const { config } = await import("../../config");
const { isListed, knownToken } = await import("./useHeld");

describe("a Hand's token", () => {
  test("listed by its address, in any letter case; any other address is not, and nothing is guessed for it", () => {
    const usdc = config.tokens[0]!.address;
    expect(isListed(usdc)).toBe(true);
    expect(isListed(usdc.toLowerCase() as typeof usdc)).toBe(true);
    expect(isListed(getAddress("0x00000000000000000000000000000000000000aa"))).toBe(false);
    expect(knownToken(getAddress("0x00000000000000000000000000000000000000aa"))).toBeUndefined();
    expect(isListed(undefined)).toBe(false);
  });
});
