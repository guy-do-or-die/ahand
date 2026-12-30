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

  test("a short link's card key (16 characters) and open key (12) are paths of their own, never digits only", () => {
    expect(at("/AAECAwQFBgcICQoL")).toMatchObject({ name: "hand", params: { open: "AAECAwQFBgcICQoL" } });
    expect(at("/AAECAwQFBgcI")).toMatchObject({ name: "hand", params: { open: "AAECAwQFBgcI" } });
    expect(at(`/${"1".repeat(16)}`)).toMatchObject({ name: "hand", params: { hand: "1".repeat(16) } });
    expect(at(`/${"1".repeat(12)}`)).toMatchObject({ name: "hand", params: { hand: "1".repeat(12) } });
    expect(at("/raise").name).toBe("raise");
  });
});

describe("an account's own page", () => {
  test("is /p/ and the whole address, in any case; a short or a named one is no route", () => {
    const account = "0x5B38Da6a701c568545dCfcB03FcB875f56beddC4";
    expect(at(`/p/${account}`)).toMatchObject({ name: "person", params: { account } });
    expect(at(`/p/${account.toLowerCase()}`).name).toBe("person");
    expect(at("/p/0x12").name).toBe("not-found");
    expect(at("/p/mila.eth").name).toBe("not-found");
    expect(at(`/p/${account}/1`).name).toBe("not-found");
  });
});
