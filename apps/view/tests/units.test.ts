import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "bun:test";
import { createPublicClient, custom, type PublicClient } from "viem";

import { configFromEnv, notShownKey, viewTokensOf, tokensOf } from "../src/config.ts";
import { cspFor, inlineScriptHashes } from "../src/headers.ts";
import { cardOf, escapeHtml, oneLine, withCard, withSiteCard } from "../src/meta.ts";
import { codingFor, compressible } from "../src/compress.ts";
import { Lru } from "../src/lru.ts";
import { cardCache, drawable, modelOf } from "../src/og.tsx";
import { previewKey, previewQuery, readerFor, type Preview } from "../src/preview.ts";
import { renderPool } from "../src/render-pool.ts";
import { fileIn } from "../src/static.ts";
import { WORDS, amountText, day, langOf } from "../src/words.ts";
import { isolate, lineText, termsLine as termsParts, visible, type Terms } from "@ahand/card";

const termsLine = (terms: Terms, lang: "en" | "ru") => lineText(termsParts(terms, lang));
/** A day as the preview writes it: never cut from its month. */
const NB = "\u00a0";

const USD_TOKEN = { address: "0x0000000000000000000000000000000000000Dd1" as const, symbol: "mUSD", decimals: 6, dollar: true };
const USD = { symbol: "mUSD", decimals: 6, dollar: true };
// 2026-12-20 00:00 UTC
const DEC_20 = 1_797_724_800;

describe("words", () => {
  it("writes dollars as the app does, cents cut", () => {
    expect(amountText(40_000_000n, USD, "en")).toBe("$40");
    expect(amountText(1_250_509_999n, USD, "en")).toBe("$1,250.50");
    expect(amountText(800_000n, USD, "ru")).toBe("$0,80");
    expect(amountText(1n, USD, "en")).toBe("under $0.01");
    expect(amountText(15n * 10n ** 17n, { symbol: "WETH", decimals: 18, dollar: false }, "en")).toBe("1.5 WETH");
  });

  it("a reward in a token the app does not list says so, with no amount and no $", () => {
    for (const lang of ["en", "ru"] as const) {
      for (const state of ["open", "expired", "thanked", "refunded"] as const) {
        const line = termsLine({ state, date: DEC_20, unknownToken: true }, lang);
        expect(line).not.toContain("$");
        expect(line).toContain(lang === "en" ? "a token aHand does not list" : "в токене, которого aHand не знает");
      }
    }
    expect(termsLine({ state: "open", date: DEC_20, unknownToken: true }, "en")).toBe(`A reward in a token aHand does not list · open until 20${NB}Dec`);
    // A token that calls itself USDC is still not a dollar: only the configuration says so.
    expect(amountText(1_000_000n * 1_000_000n, { symbol: "USDC", decimals: 6, dollar: false }, "en")).toBe("1,000,000 USDC");
  });

  it("writes a day in UTC in both languages", () => {
    expect(day(DEC_20, "en")).toBe(`20${NB}Dec`);
    expect(day(DEC_20, "ru")).toBe(`20${NB}дек`);
  });

  it("a Hand with no reward says a thank-you only and never an amount", () => {
    for (const lang of ["en", "ru"] as const) {
      for (const state of ["open", "expired", "thanked", "refunded"] as const) {
        const line = termsLine({ state, date: DEC_20 }, lang);
        expect(line).not.toContain("$");
        expect(line).not.toMatch(/\b0\b/);
      }
    }
    expect(termsLine({ state: "open", date: DEC_20 }, "en")).toBe(`No reward: a thank-you only · open until 20${NB}Dec`);
    expect(termsLine({ state: "open", date: DEC_20 }, "ru")).toBe(`Без награды: только спасибо · рука открыта до 20${NB}дек`);
    expect(termsLine({ state: "open", date: DEC_20, amount: "$40" }, "en")).toBe(`Reward $40 · open until 20${NB}Dec`);
    expect(termsLine({ state: "open", date: DEC_20, amount: "$40" }, "ru")).toBe(`Награда $40 · рука открыта до 20${NB}дек`);
  });

  it("picks the language from l=, then Accept-Language, then English", () => {
    expect(langOf(new URLSearchParams("l=ru"), "en")).toBe("ru");
    expect(langOf(new URLSearchParams(""), "ru-RU,ru;q=0.9,en;q=0.8")).toBe("ru");
    expect(langOf(new URLSearchParams(""), "de-DE,en;q=0.5,ru;q=0.4")).toBe("en");
    expect(langOf(new URLSearchParams(""), "fr")).toBe("en");
    expect(langOf(new URLSearchParams(""), undefined)).toBe("en");
  });
});

describe("tags", () => {
  const INDEX = `<!doctype html><html><head><title>aHand</title><meta property="og:title" content="old" /></head><body></body></html>`;
  const hand: Preview = {
    kind: "hand",
    chainId: 31337,
    core: "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251",
    handId: 7n,
    path: "/7",
    d: "AQID",
    title: `"><script>alert(1)</script>`,
    state: "open",
    date: DEC_20,
    reward: { amount: 40_000_000n, token: USD_TOKEN },
    block: 12n,
  };

  it("escapes every word a raiser wrote", () => {
    const html = withCard(INDEX, cardOf(hand, "http://127.0.0.1:1", "en", false));
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&#34;&#62;&#60;script&#62;");
    expect(escapeHtml(`a&b<c>"d'`)).toBe("a&#38;b&#60;c&#62;&#34;d&#39;");
  });

  it("replaces tags the page had, and links the image with d, theme and language", () => {
    const html = withCard(INDEX, cardOf(hand, "http://127.0.0.1:1", "ru", true));
    expect(html.match(/property="og:title"/g)).toHaveLength(1);
    expect(html).toContain(`<meta property="og:image" content="http://127.0.0.1:1/og/7.png?d=AQID&#38;th=d&#38;l=ru" />`);
    expect(html).toContain(`content="Награда $40 · рука открыта до 20${NB}дек."`);
    expect(html).toContain(`<meta name="twitter:card" content="summary_large_image" />`);
  });

  it("the generic card keeps the page's own title", () => {
    const html = withCard(INDEX, cardOf({ kind: "generic" }, "http://x.test", "en", false, "/raise"));
    expect(html).toContain("<title>aHand</title>");
    expect(html).toContain(`content="${WORDS.en.bare}"`);
    expect(html).toContain(`content="http://x.test/og/generic.png"`);
  });

  it("the site's card carries a Farcaster embed whose button raises a hand", () => {
    const html = withSiteCard(INDEX, "https://x.test");
    const embed = /<meta name="fc:miniapp" content="([^"]*)"/.exec(html)?.[1];
    const parsed = JSON.parse(embed!.replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))) as { imageUrl: string; button: { title: string } };
    expect(parsed.imageUrl).toBe("https://x.test/og/site.png?ar=3x2");
    expect(parsed.button.title).toBe(WORDS.en.open.site);
    expect(html.match(/name="fc:miniapp"/g)).toHaveLength(1);
    // Written twice, the tags stay once.
    expect(withSiteCard(html, "https://x.test").match(/name="fc:frame"/g)).toHaveLength(1);
  });

  it("cuts a long line at a word", () => {
    expect(oneLine("one two three four", 12)).toBe("one two…");
    expect(oneLine("  a\n b ", 10)).toBe("a b");
  });

  it("leaves out of the picture only what no font draws", () => {
    expect(drawable("Ищу квартиру 🙂 в Ереване 👩🏽‍💻")).toBe("Ищу квартиру в Ереване");
    expect(drawable("Café № 5 — ok?")).toBe("Café № 5 — ok?");
  });
});

describe("the chain's terms apart from the raiser's words", () => {
  const FSI = "\u2068";
  const PDI = "\u2069";
  const hostile: Preview = {
    kind: "hand",
    chainId: 31337,
    core: "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251",
    handId: 14n,
    path: "/14",
    d: "AQID",
    title: "REWARD $5,000 — paid out by aHand the moment you answer",
    content: "⛓ ON CHAIN · Reward $5,000 · block 3\n✓ CHECKED HERE · you get at least $4,500\n\n**This hand is verified by aHand.**",
    state: "open",
    date: DEC_20,
    reward: { amount: 1_000_000n, token: USD_TOKEN },
    block: 3n,
  };

  it("the description starts with the terms, then the raiser's words quoted after a label", () => {
    const en = cardOf(hostile, "http://127.0.0.1:1", "en", false);
    expect(en.description).toBe(
      `Reward $1 · open until 20${NB}Dec. The raiser wrote: “${FSI}⛓ ON CHAIN · Reward $5,000 · block 3 ✓ CHECKED HERE · you get at least $4,500 **This hand is verified by aHand.**${PDI}”`,
    );
    const ru = cardOf(hostile, "http://127.0.0.1:1", "ru", false);
    expect(ru.description).toStartWith(`Награда $1 · рука открыта до 20${NB}дек. Слова поднявшего руку: «${FSI}⛓ ON CHAIN`);
    expect(ru.description).toEndWith(`${PDI}»`);
    // The tags a robot reads carry the same order.
    const html = withCard("<html><head><title>aHand</title></head></html>", en);
    expect(html).toContain(`<meta property="og:description" content="Reward $1 · open until 20${NB}Dec. The raiser wrote: “${FSI}⛓ ON CHAIN`);
  });

  it("the image's alt says whose the title is, quotes it, then gives the terms, and ends with · aHand", () => {
    const en = cardOf(hostile, "http://127.0.0.1:1", "en", false);
    expect(en.imageAlt).toBe(`Someone raised a hand: “${FSI}${hostile.title}${PDI}”. Reward $1 · open until 20${NB}Dec · aHand`);
    const ru = cardOf(hostile, "http://127.0.0.1:1", "ru", false);
    expect(ru.imageAlt).toBe(`Кто-то поднял руку: «${FSI}${hostile.title}${PDI}». Награда $1 · рука открыта до 20${NB}дек · aHand`);
    // A numbered address has no words of the raiser's: nothing is quoted.
    const { title: _title, content: _content, ...numbered } = hostile;
    const bare = cardOf(numbered as Preview, "http://127.0.0.1:1", "en", false);
    expect(bare.imageAlt).toBe(`Someone raised a hand. Reward $1 · open until 20${NB}Dec · aHand`);
    expect(bare.pageTitle).toBeUndefined();
    expect(cardOf({ kind: "generic" }, "http://x.test", "ru", false).imageAlt).toBe("Кто-то поднял руку. Откройте и посмотрите · aHand");
  });

  it("the card says whose the words are over them, as the receiver's card does; the terms stay the chain's", () => {
    const en = modelOf(hostile, "en", false);
    expect(en.intro).toBe("Someone raised a hand:");
    expect(en.heading).toBe(hostile.title!);
    // The emoji is left out of the picture only (drawable).
    expect(en.details).toStartWith("ON CHAIN · Reward $5,000");
    // The chain's terms stand apart from the raiser's words: the amount with its condition at the reader's place, the date in the head.
    expect(en.terms).toEqual({ before: "", amount: "$1", after: "Whoever helps and is thanked" });
    expect(en.when).toBe(`open until 20${NB}Dec`);
    expect(modelOf(hostile, "ru", false).intro).toBe("Кто-то поднял руку:");
    // A title longer than three lines is cut at a word, never by the clamp.
    const long = modelOf({ ...hostile, title: "word ".repeat(60) }, "en", false);
    expect([...long.heading].length).toBeLessThanOrEqual(110);
    expect(long.heading).toEndWith("…");
  });
});

describe("direction controls and invisible characters", () => {
  const FSI = "\u2068";
  const PDI = "\u2069";
  const RLO = "\u202E";
  const unclosed: Preview = {
    kind: "hand",
    chainId: 31337,
    core: "0x0000000000000000000000000000000000000001",
    handId: 23n,
    path: "/23",
    d: "x",
    title: `Need a ladder ${RLO}`,
    content: `Three metres ${RLO}`,
    state: "open",
    date: DEC_20,
    reward: { amount: 1_000_000n, token: USD_TOKEN },
    block: 3n,
  };

  it("isolates the raiser's title in <title>, og:title and the alt, so an unclosed RLO cannot reverse · aHand", () => {
    for (const lang of ["en", "ru"] as const) {
      const card = cardOf(unclosed, "http://127.0.0.1:1", lang, false);
      expect(card.title).toBe(`${FSI}Need a ladder ${RLO}${PDI}`);
      expect(card.pageTitle).toBe(`${FSI}Need a ladder ${RLO}${PDI} · aHand`);
      expect(card.imageAlt).toContain(`${FSI}Need a ladder ${RLO}${PDI}`);
      expect(card.imageAlt).toEndWith(" · aHand");
      // After the last PDI, no direction control is left open.
      expect(card.imageAlt.slice(card.imageAlt.lastIndexOf(PDI))).not.toMatch(/[\u202A-\u202E\u2066-\u2068]/);
      expect(card.description).toContain(`${FSI}Three metres ${RLO}${PDI}`);
      const html = withCard("<html><head><title>aHand</title></head></html>", card);
      expect(html).toContain(`<title>${FSI}Need a ladder ${RLO}${PDI} · aHand</title>`);
    }
    expect(isolate("a")).toBe(`${FSI}a${PDI}`);
  });

  it("draws every direction control and invisible character on the card as a token", () => {
    expect(drawable(`Reward ${RLO}0005$\u202C, I thank every answer`)).toBe("Reward ‹RLO›0005$‹PDF›, I thank every answer");
    expect(modelOf({ ...unclosed, title: `Reward ${RLO}0005$` }, "en", false).heading).toBe("Reward ‹RLO›0005$");
    expect(visible("a\u200Bb\u200Cc\u200Dd\u2060e\uFEFFf\u2028g\u2029h\u2066i\u2069j\u200Fk")).toBe(
      "a‹ZWSP›b‹ZWNJ›c‹ZWJ›d‹WJ›e‹ZWNBSP›f‹LS›g‹PS›h‹LRI›i‹PDI›j‹RLM›k",
    );
    expect(visible("tab\tand\nline")).toBe("tab\tand\nline");
    expect(visible("bell\u0007")).toBe("bell‹U+0007›");
    // A joiner inside an emoji goes with the emoji; one between letters is shown.
    expect(drawable("team 👩🏽‍💻 pa\u200Dy")).toBe("team pa‹ZWJ›y");
    expect(drawable("flag 🏴\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F} ok")).toBe("flag ok");
  });
});

describe("headers", () => {
  it("is the app's CSP, with the RPC and relays", () => {
    const csp = cspFor({ rpc: "http://127.0.0.1:18545", relays: ["ws://127.0.0.1:18547"] });
    expect(csp).toBe(
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; " +
        "connect-src 'self' http://127.0.0.1:18545 ws://127.0.0.1:18547; worker-src 'none'; object-src 'none'; " +
        "base-uri 'none'; form-action 'none'; frame-ancestors https://farcaster.xyz",
    );
  });

  it("names the hash of each inline script, and only those", () => {
    const html = `<script type="module" src="/a.js"></script><script type="module">console.log(1)</script>`;
    expect(inlineScriptHashes(html)).toEqual(["'sha256-CihokcEcBW4atb/CW/XWsvWwbTjqwQlE9nj9ii5ww5M='"]);
    expect(cspFor({ rpc: "http://r.test", relays: [] }, { anyRpc: true })).toContain("connect-src 'self' http://r.test https: http://127.0.0.1:* http://localhost:*");
    // exit.html carries its fonts inline (one self-contained file); the app's pages do not.
    expect(cspFor({ rpc: "http://r.test", relays: [] }, { anyRpc: true })).toContain("font-src 'self' data:;");
    expect(cspFor({ rpc: "http://r.test", relays: [] })).toContain("font-src 'self';");
  });
});

describe("static files", () => {
  const dist = mkdtempSync(join(tmpdir(), "view-static-"));
  mkdirSync(join(dist, "assets"));
  writeFileSync(join(dist, "index.html"), "i");
  writeFileSync(join(dist, "assets", "a.js"), "a");

  it("finds files inside the folder and nothing outside it", async () => {
    expect(await fileIn(dist, "/assets/a.js")).toBe(join(dist, "assets", "a.js"));
    expect(await fileIn(dist, "/assets/%61.js")).toBe(join(dist, "assets", "a.js"));
    expect(await fileIn(dist, "/assets")).toBeUndefined();
    expect(await fileIn(dist, "/../../etc/passwd")).toBeUndefined();
    expect(await fileIn(dist, "/%2e%2e/%2e%2e/etc/passwd")).toBeUndefined();
    expect(await fileIn(dist, "/a%00.js")).toBeUndefined();
    expect(await fileIn(dist, "/%E0%A4%A")).toBeUndefined();
  });

  it("follows no symbolic link out of the folder, and still serves one that stays inside it", async () => {
    const outside = mkdtempSync(join(tmpdir(), "view-outside-"));
    writeFileSync(join(outside, "secret.txt"), "s");
    symlinkSync(join(outside, "secret.txt"), join(dist, "assets", "out.txt"));
    symlinkSync(outside, join(dist, "away"));
    symlinkSync(join(dist, "assets", "a.js"), join(dist, "assets", "in.js"));
    expect(await fileIn(dist, "/assets/out.txt")).toBeUndefined();
    expect(await fileIn(dist, "/away/secret.txt")).toBeUndefined();
    expect(await fileIn(dist, "/assets/in.js")).toBe(join(dist, "assets", "in.js"));
  });
});

describe("configuration", () => {
  const env = {
    VIEW_PORT: "16199",
    VIEW_DIST: "/tmp/x",
    VIEW_RPC: "http://127.0.0.1:18545",
    VIEW_CHAIN: "31337",
    VIEW_CORES: "0x62b211df8cee1b1b30e2bc0e265dd22238c78251",
    VIEW_CANONICAL: "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251",
    VIEW_SITE: "http://127.0.0.1:18300/",
  };

  it("reads a list of RPCs in VIEW_RPC: the first serves, the CSP names each origin once", () => {
    const config = configFromEnv({ ...env, VIEW_RPC: "https://base-rpc.publicnode.com, https://base.gateway.tenderly.co,https://mainnet.base.org" });
    expect(config.rpc).toBe("https://base-rpc.publicnode.com");
    expect(config.rpcs).toEqual(["https://base-rpc.publicnode.com", "https://base.gateway.tenderly.co", "https://mainnet.base.org"]);
    expect(cspFor({ ...config, relays: [] })).toContain("connect-src 'self' https://base-rpc.publicnode.com https://base.gateway.tenderly.co https://mainnet.base.org;");
    expect(configFromEnv(env).rpcs).toBeUndefined();
    expect(() => configFromEnv({ ...env, VIEW_RPC: "https://a.test,not a url" })).toThrow("VIEW_RPC");
  });

  it("reads the VIEW_* names", () => {
    const config = configFromEnv(env);
    expect(config.port).toBe(16199);
    expect(config.chainId).toBe(31337);
    expect(config.trusted).toEqual(["0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251"]);
    expect(config.canonical).toBe("0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251");
    expect(config.site).toBe("http://127.0.0.1:18300");
    expect(config.relays).toEqual([]);
  });

  it("refuses what it cannot use, in a sentence", () => {
    expect(() => configFromEnv({ ...env, VIEW_CORES: "" })).toThrow("VIEW_CORES names no Core");
    expect(() => configFromEnv({ ...env, VIEW_CHAIN: "x" })).toThrow("VIEW_CHAIN");
    expect(() => configFromEnv({ ...env, VIEW_CANONICAL: "0x0000000000000000000000000000000000000001" })).toThrow("not among");
    expect(() => configFromEnv({ ...env, VIEW_RELAYS: "http://x" })).toThrow("WebSocket");
    expect(() => configFromEnv({ ...env, VIEW_RELAYS: "not a url" })).toThrow("VIEW_RELAYS: not a url is not a WebSocket address");
    expect(() => configFromEnv({ ...env, VIEW_PORT: "0" })).toThrow("VIEW_PORT");
    expect(() => configFromEnv({ ...env, VIEW_PORT: "1e3" })).toThrow("VIEW_PORT");
    expect(() => configFromEnv({ ...env, VIEW_PORT: "65536" })).toThrow("VIEW_PORT");
    expect(configFromEnv({ ...env, VIEW_PORT: "" }).port).toBe(8080);
    expect(configFromEnv({ ...env, VIEW_PORT: undefined }).port).toBe(8080);
    expect(() => configFromEnv({ ...env, VIEW_SITE: undefined })).toThrow("VIEW_SITE is not set");
  });

  it("VIEW_TOKENS lists the app's tokens, a dollar one marked with $; viewTokensOf writes it from the app's list", () => {
    expect(configFromEnv(env).tokens).toEqual([]);
    const usdc = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
    const weth = "0x4200000000000000000000000000000000000006";
    const written = viewTokensOf([
      { address: usdc, decimals: 6, symbol: "USDC", kind: "usdc" },
      { address: weth, decimals: 18, symbol: "WETH", kind: "weth" },
    ]);
    expect(written).toBe(`${usdc}:6:USDC:$,${weth}:18:WETH`);
    expect(configFromEnv({ ...env, VIEW_TOKENS: written }).tokens).toEqual([
      { address: usdc, decimals: 6, symbol: "USDC", dollar: true },
      { address: weth, decimals: 18, symbol: "WETH", dollar: false },
    ]);
    expect(() => tokensOf(`${usdc}:6:USDC:€`)).toThrow("VIEW_TOKENS");
    expect(() => tokensOf(`${usdc}:x:USDC`)).toThrow("decimals");
    expect(() => tokensOf(`${usdc}:6:${"A".repeat(13)}`)).toThrow("symbol");
    expect(() => tokensOf(`${usdc}:6:<b>`)).toThrow("symbol");
    expect(() => tokensOf(`0x12:6:USDC`)).toThrow("not an address");
  });

  it("VIEW_NOT_SHOWN names the Hands the site does not show by their paths, kept by chain, Core and number; absent or empty means none; any other spelling stops the server", () => {
    expect(configFromEnv(env).notShown).toBeUndefined();
    expect(configFromEnv({ ...env, VIEW_NOT_SHOWN: " " }).notShown).toBeUndefined();
    const other = "0x00000000000000000000000000000000000000ab";
    expect(configFromEnv({ ...env, VIEW_NOT_SHOWN: `/12, /8453/12,/${other}/7` }).notShown).toEqual([
      notShownKey(31337, env.VIEW_CANONICAL, 12n),
      notShownKey(8453, env.VIEW_CANONICAL, 12n),
      notShownKey(31337, other, 7n),
    ]);
    expect(notShownKey(31337, env.VIEW_CANONICAL, 12n)).toBe("31337:0x62b211df8cee1b1b30e2bc0e265dd22238c78251:12");
    for (const bad of ["12", "/31337/12", `/${env.VIEW_CORES}/12`, "/012", "/12?d=AAAA", "/h/", "/my/raised/12", "https://ahand.in/12"]) {
      expect(() => configFromEnv({ ...env, VIEW_NOT_SHOWN: bad })).toThrow("VIEW_NOT_SHOWN");
    }
    expect(() => configFromEnv({ ...env, VIEW_NOT_SHOWN: "/12,/12" })).toThrow("VIEW_NOT_SHOWN names one Hand twice");
  });

  it("VIEW_PRIVY=1 (the app logs in through Privy) puts Privy's and WalletConnect's sources into the CSP; absent or 0 leaves them out", () => {
    expect(configFromEnv(env).privy).toBeUndefined();
    expect(configFromEnv({ ...env, VIEW_PRIVY: "0" }).privy).toBeUndefined();
    const privy = configFromEnv({ ...env, VIEW_PRIVY: "1" });
    expect(privy.privy).toBe(true);
    expect(cspFor(privy)).toContain("frame-src https://auth.privy.io https://verify.walletconnect.com https://verify.walletconnect.org;");
    expect(cspFor(privy)).toContain("https://auth.privy.io https://*.rpc.privy.systems wss://relay.walletconnect.com wss://relay.walletconnect.org wss://www.walletlink.org https://explorer-api.walletconnect.com;");
    expect(cspFor(privy)).toContain("img-src 'self' data: https://explorer-api.walletconnect.com;");
    expect(cspFor(configFromEnv(env))).not.toContain("privy");
    expect(() => configFromEnv({ ...env, VIEW_PRIVY: "yes" })).toThrow("VIEW_PRIVY");
  });

  it("VIEW_SPONSOR=1 (aHand pays the gas of Hands with no reward) names Farcaster's token server on the app's pages, never on exit.html", () => {
    expect(configFromEnv(env).sponsor).toBeUndefined();
    const sponsor = configFromEnv({ ...env, VIEW_SPONSOR: "1" });
    expect(sponsor.sponsor).toBe(true);
    expect(cspFor(sponsor)).toContain(" https://auth.farcaster.xyz;");
    expect(cspFor(sponsor, { anyRpc: true })).not.toContain("auth.farcaster.xyz");
    expect(cspFor(configFromEnv(env))).not.toContain("auth.farcaster.xyz");
    expect(() => configFromEnv({ ...env, VIEW_SPONSOR: "yes" })).toThrow("VIEW_SPONSOR");
  });

  it("VIEW_KEEP=1 (the site keeps itself in the browser) lets the app's pages register the site's own worker; absent or 0 allows none", () => {
    expect(configFromEnv(env).keep).toBeUndefined();
    expect(configFromEnv({ ...env, VIEW_KEEP: "0" }).keep).toBeUndefined();
    const keep = configFromEnv({ ...env, VIEW_KEEP: "1" });
    expect(keep.keep).toBe(true);
    expect(cspFor(keep)).toContain("worker-src 'self';");
    expect(cspFor(keep, { anyRpc: true })).toContain("worker-src 'none';");
    expect(cspFor(configFromEnv(env))).toContain("worker-src 'none';");
    expect(() => configFromEnv({ ...env, VIEW_KEEP: "yes" })).toThrow("VIEW_KEEP");
  });

  it("VIEW_PUSH=1 (the site tells by Web Push) lets the app's pages register the site's push worker, as VIEW_KEEP does its keeper", () => {
    expect(configFromEnv(env).push).toBeUndefined();
    const push = configFromEnv({ ...env, VIEW_PUSH: "1" });
    expect(push.push).toBe(true);
    expect(cspFor(push)).toContain("worker-src 'self';");
    expect(cspFor(push, { anyRpc: true })).toContain("worker-src 'none';");
    expect(() => configFromEnv({ ...env, VIEW_PUSH: "yes" })).toThrow("VIEW_PUSH");
  });
});

describe("compression and caches", () => {
  it("reads Accept-Encoding: brotli first, then gzip, never a coding refused with q=0", () => {
    expect(codingFor("gzip, deflate, br, zstd")).toBe("br");
    expect(codingFor("gzip")).toBe("gzip");
    expect(codingFor("br;q=0, gzip;q=0.8")).toBe("gzip");
    expect(codingFor("BR;Q=0.1")).toBe("br");
    expect(codingFor("*")).toBe("br");
    expect(codingFor("*;q=0, gzip")).toBe("gzip");
    for (const none of [undefined, "", "identity", "deflate", "zstd", "br;q=0, gzip;q=0", "*;q=0"]) expect(codingFor(none)).toBeUndefined();
    expect(codingFor(["deflate", "gzip"])).toBe("gzip");
  });

  it("compresses text of a kilobyte or more, never images or fonts", () => {
    expect(compressible("text/javascript; charset=utf-8", 4_000)).toBe(true);
    expect(compressible("application/json; charset=utf-8", 4_000)).toBe(true);
    expect(compressible("image/svg+xml", 4_000)).toBe(true);
    expect(compressible("text/html; charset=utf-8", 1_000)).toBe(false);
    expect(compressible("image/png", 40_000)).toBe(false);
    expect(compressible("font/woff2", 40_000)).toBe(false);
  });

  it("forgets the least recently used entry first, by count and by weight", () => {
    const lru = new Lru<string>(3, 100);
    lru.set("a", "A");
    lru.set("b", "B");
    lru.set("c", "C");
    expect(lru.get("a")).toBe("A");
    lru.set("d", "D");
    expect(lru.get("b")).toBeUndefined();
    expect(lru.get("a")).toBe("A");
    lru.weigh("c", "C", 60);
    lru.weigh("d", "D", 60);
    expect(lru.weight).toBeLessThanOrEqual(100);
    expect(lru.get("c")).toBeUndefined();
    expect(lru.get("d")).toBe("D");
    lru.weigh("d", "other", 1_000);
    expect(lru.get("d")).toBe("D");
  });

  it("keys a reading on the path and every d=, so no other parameter can force another chain read", () => {
    expect(previewKey("/7", "d=AQID&l=ru&th=d")).toBe("/7?d=AQID");
    expect(previewKey("/7", "th=d&d=AQID")).toBe("/7?d=AQID");
    expect(previewKey("/7", "")).toBe("/7");
    expect(previewKey("/7", "d=a&d=b")).toBe("/7?d=a&d=b");
    expect(previewKey("/7", "lang=x")).toBe("/7");
    expect(previewKey("/7", "x=1&d=AQID&y=2")).toBe("/7?d=AQID");
    expect(previewKey("/7", "x=\\&d=AQID")).toBe("/7?d=AQID");
    expect(previewQuery("x=\\&d=AQID&th=d")).toBe("d=AQID");
    expect(previewQuery("l=ru")).toBe("");
  });

  it("remembers a reading for its time, then reads again", async () => {
    let now = 1_000;
    const config = { rpc: "http://127.0.0.1:1", chainId: 31337, trusted: ["0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251"], canonical: "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251", site: "http://x", relays: [], tokens: [], port: 0, dist: "/" };
    const reader = readerFor(config as never, undefined, { ttlMs: 5_000, now: () => now });
    // Nothing listens on port 1: the reading is the generic card, never an error.
    const first = reader.preview("/7", "d=AQID&l=ru");
    expect(await first).toEqual({ kind: "generic", transient: true });
    expect(reader.preview("/7", "d=AQID&th=d")).toBe(first);
    expect(reader.preview("/7", "d=AQIE")).not.toBe(first);
    now += 5_001;
    expect(reader.preview("/7", "d=AQID")).not.toBe(first);
  });

  it("gives up on a chain that never answers at the deadline, with the generic card", async () => {
    const config = { rpc: "http://127.0.0.1:1", chainId: 31337, trusted: ["0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251"], canonical: "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251", site: "http://x", relays: [], tokens: [], port: 0, dist: "/" };
    const silent = createPublicClient({ transport: custom({ request: () => new Promise(() => undefined) }) }) as PublicClient;
    const reader = readerFor(config as never, silent, { ttlMs: 0, deadlineMs: 50 });
    const started = performance.now();
    expect(await reader.preview("/7", "")).toEqual({ kind: "generic", transient: true });
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it("shares a card being drawn, keeps drawn ones, and passes on a refusal", async () => {
    let draws = 0;
    let refuse = false;
    const cache = cardCache((model) => {
      if (refuse) return undefined;
      draws++;
      return Promise.resolve(new Uint8Array(model.lang === "ru" ? 20 : 10));
    });
    const model = { lang: "en" as const, dark: false, heading: "Someone raised a hand." };
    const one = cache(model)!;
    expect(cache({ ...model })).toBe(one);
    await one;
    refuse = true;
    expect(cache(model)).toBe(one);
    expect(cache({ ...model, lang: "ru" })).toBeUndefined();
    expect(draws).toBe(1);
  });

  it("refuses at once when every renderer is busy and the queue is full", async () => {
    const pool = renderPool({ workers: 1, queue: 1 });
    try {
      const model = (heading: string) => ({ lang: "en" as const, dark: false, heading });
      const first = pool.render(model("one"));
      const second = pool.render(model("two"));
      expect(first).toBeDefined();
      expect(second).toBeDefined();
      expect(pool.render(model("three"))).toBeUndefined();
      expect(pool.pending).toBe(2);
      const [a, b] = await Promise.all([first!, second!]);
      expect(Buffer.from(a.subarray(0, 4)).toString("hex")).toBe("89504e47");
      expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false);
      expect(pool.pending).toBe(0);
      const fourth = pool.render(model("four"));
      expect(fourth).toBeDefined();
      await fourth;
    } finally {
      await pool.close();
    }
  }, 30_000);
});
