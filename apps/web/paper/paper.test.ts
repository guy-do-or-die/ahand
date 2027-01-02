import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { CONTENT, contentModule, DOCS, figureNames, LANGS, PUBLIC } from "./build";
import { pdfName } from "./name";
import { readFront, renderPaper } from "./render";
import { themed, themedName } from "./themed";

const source = (lang: string) => readFileSync(join(DOCS, `whitepaper.${lang}.md`), "utf8");
const paper = (lang: string) => renderPaper(source(lang), "/paper/figures");

describe("whitepaper: what the site serves is what the Markdown says", () => {
  test("each language's page content is built from its Markdown (run `bun apps/web/paper/build.ts`)", () => {
    for (const lang of LANGS) expect(readFileSync(CONTENT(lang), "utf8"), lang).toBe(contentModule(lang));
  });

  test("the site's figures are the paper's figures, byte for byte, and every figure the text shows is one of them", () => {
    for (const name of figureNames()) {
      const svg = readFileSync(join(DOCS, "figures", name), "utf8");
      expect(readFileSync(join(PUBLIC, "figures", name), "utf8"), name).toBe(svg);
      for (const theme of ["light", "dark"] as const) expect(readFileSync(join(PUBLIC, "figures", themedName(name, theme)), "utf8"), `${name} ${theme}`).toBe(themed(svg, theme));
    }
    for (const lang of LANGS) {
      for (const [, name] of paper(lang).html.matchAll(/src="\/paper\/figures\/([^"]+)\.(?:light|dark)\.svg"/g)) expect(figureNames(), `${lang}: ${name}`).toContain(`${name}.svg`);
    }
  });

  test("a figure's light copy has no dark rules and its dark copy no media query, so the site's theme decides", () => {
    for (const name of figureNames()) {
      const svg = readFileSync(join(DOCS, "figures", name), "utf8");
      expect(themed(svg, "light"), name).not.toContain("prefers-color-scheme");
      expect(themed(svg, "dark"), name).not.toContain("prefers-color-scheme");
      expect(themed(svg, "dark").length, name).toBeGreaterThan(themed(svg, "light").length);
    }
  });

  test("this version's PDF is there in every language", () => {
    for (const lang of LANGS) {
      const file = join(PUBLIC, pdfName(readFront(source(lang)).meta.version, lang));
      expect(existsSync(file), file).toBe(true);
      expect(readFileSync(file).subarray(0, 5).toString(), file).toBe("%PDF-");
    }
  });

  test("no PDF of an earlier version is served beside it", () => {
    const now = LANGS.map((lang) => pdfName(readFront(source(lang)).meta.version, lang));
    expect(readdirSync(PUBLIC).filter((name) => name.endsWith(".pdf")).sort()).toEqual(now.sort());
  });
});

describe("whitepaper: the two languages are one paper", () => {
  test("the same version, date, sections and figures", () => {
    const [en, ru] = LANGS.map(paper);
    expect(ru.meta.version).toBe(en.meta.version);
    expect(ru.meta.date).toBe(en.meta.date);
    expect(ru.toc.map((h) => h.id)).toEqual(en.toc.map((h) => h.id));
    const figures = (html: string) => [...html.matchAll(/figures\/([a-z0-9-]+?)(?:-en)?\.svg/g)].map((m) => m[1]);
    expect(figures(ru.html)).toEqual(figures(en.html));
  });

  test("the draft is marked, and the legal notice and the citation stand at the end", () => {
    for (const lang of LANGS) {
      const { meta, toc } = paper(lang);
      expect(meta.status, lang).toMatch(/^(?:Draft|Черновик)$/);
      expect(toc.slice(-2).map((h) => h.id), lang).toEqual(["legal", "cite"]);
      expect(meta.license, lang).toBe("CC BY 4.0");
    }
  });

  test("a dollar sign is money unless it opens a formula, and every formula became MathML", () => {
    for (const lang of LANGS) {
      const html = paper(lang).html;
      expect(html, lang).not.toMatch(/\$[a-zA-Z\\{]/); // TeX left unrendered
      expect((html.match(/<math/g) ?? []).length, lang).toBeGreaterThan(90);
    }
  });

  test("a route is paid if the raiser thanks, Circle can freeze what Core holds, and no 👍 is given on", () => {
    const say = { en: ["if the raiser decides to thank", "can freeze any address"], ru: ["если raiser решит поблагодарить", "может заморозить любой адрес"] };
    const promise = /once a giver is found|when the giver is found|nobody can take it, change the split or stop it|to another account is the next step|models? of the next step|👍 are given to others|когда giver найден|никто не может их забрать|другому аккаунту — следующий шаг|модел[ьи] следующего шага|👍 отдают другим/;
    for (const lang of LANGS) {
      expect(paper(lang).meta.abstract, lang).toContain(say[lang][0]);
      expect(source(lang), lang).toContain(say[lang][1]);
      expect(source(lang), lang).not.toMatch(promise);
    }
  });

  test("a fresh address is free wherever the paper says what it takes to have one", () => {
    const free = { en: /fresh address(?:\*\*)? is free/gi, ru: /свежий адрес(?:\*\*)? бесплатен/gi };
    const paid = { en: /fresh address(?:\*\*)? costs/i, ru: /свежий адрес(?:\*\*)? стоит/i };
    for (const lang of LANGS) {
      expect(source(lang).match(free[lang]), lang).toHaveLength(2);
      expect(source(lang), lang).not.toMatch(paid[lang]);
    }
  });

  test("the public text names no private record, path or person's chat", () => {
    for (const lang of LANGS) expect(source(lang), lang).not.toMatch(/\/home\/|IDEA-|CONFLICT-|\bIN-\d|\bР-\d|knowledge\/|scratchpad|INBOX/);
  });
});
