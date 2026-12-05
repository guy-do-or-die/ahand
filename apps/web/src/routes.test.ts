import { plugin } from "bun";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const example = readFileSync(join(import.meta.dir, "config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});
const { config } = await import("./config");
const { resolve } = await import("./routes");

const SITE_CHAIN = config.chain.id;
const OTHER_CHAIN = SITE_CHAIN === 8453 ? 84532 : 8453;
const CORE = "0x00000000000000000000000000000000000000ab";
const at = (path: string) => resolve({ path, search: "", state: null });

describe("a Hand's paths leave out what is the site's own, as its address does", () => {
  test("its number alone is a Hand on the site's chain, and the screen is given that chain", () => {
    expect(at("/12")).toMatchObject({ name: "hand", params: { hand: "12", chain: String(SITE_CHAIN) } });
    expect(at("/12/proof")).toMatchObject({ name: "proof", params: { hand: "12", chain: String(SITE_CHAIN) } });
    expect(at(`/${CORE}/12`)).toMatchObject({ name: "hand", params: { core: CORE, hand: "12", chain: String(SITE_CHAIN) } });
    expect(at("/care/12")).toMatchObject({ name: "care", params: { hand: "12", chain: String(SITE_CHAIN) } });
    expect(at("/my/raised/12")).toMatchObject({ name: "my", params: { hand: "12", chain: String(SITE_CHAIN) } });
  });

  test("another chain is named first; the site's own chain named is no route, so each Hand has one path", () => {
    expect(at(`/${OTHER_CHAIN}/12`)).toMatchObject({ name: "hand", params: { chain: String(OTHER_CHAIN), hand: "12" } });
    expect(at(`/${OTHER_CHAIN}/${CORE}/12/proof`)).toMatchObject({ name: "proof", params: { chain: String(OTHER_CHAIN), core: CORE, hand: "12" } });
    expect(at(`/${SITE_CHAIN}/12`).name).toBe("not-found");
    expect(at(`/care/${SITE_CHAIN}/12`).name).toBe("not-found");
  });

  test("a bare link's Hand view is /h/, and the site's root is the start page", () => {
    expect(at("/h/").name).toBe("hand");
    expect(at("/h").name).toBe("hand");
    expect(at("/").name).toBe("landing");
  });

  test("a short link's open key is its own path: 22 characters, never digits only", () => {
    expect(at("/R5xvXBaJ0tHSHinF5R4riw")).toMatchObject({ name: "hand", params: { open: "R5xvXBaJ0tHSHinF5R4riw" } });
    expect(at(`/${"1".repeat(22)}`)).toMatchObject({ name: "hand", params: { hand: "1".repeat(22) } });
    expect(at("/raise").name).toBe("raise");
  });
});

describe("a guarded Hand's asker's page stands under /g/", () => {
  test("alone, it is the live demo Hand", () => {
    expect(at("/g")).toMatchObject({ name: "guarded", params: {} });
  });

  test("by its number on the site's chain, by chain and number on another", () => {
    expect(at("/g/12")).toMatchObject({ name: "guarded", params: { hand: "12", chain: String(SITE_CHAIN) } });
    expect(at(`/g/${OTHER_CHAIN}/12`)).toMatchObject({ name: "guarded", params: { chain: String(OTHER_CHAIN), hand: "12" } });
  });

  test("a printed link that names the site's chain is taken as the site's, and nothing else is", () => {
    expect(at(`/g/${SITE_CHAIN}/12`)).toMatchObject({ name: "guarded", params: { hand: "12", chain: String(SITE_CHAIN) } });
    expect(at(`/g/${CORE}/12`).name).toBe("not-found");
  });
});
