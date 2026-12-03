import { Marked, type Tokens } from "marked";
import temml from "temml";

import { themedName } from "./themed";

/**
 * The whitepaper, from its Markdown (docs/whitepaper/whitepaper.<lang>.md) to HTML. One function
 * serves the page (`/paper`, through the generated content.<lang>.ts) and the PDF (build.ts), so
 * both say the same words.
 *
 * Formulas become MathML here, at build time (temml): no font, no script and no style reaches the
 * reader for them, which the site's Content Security Policy wants. `$…$` is inline TeX, `$$…$$`
 * on lines of its own a displayed formula, and `\$` a dollar sign, as GitHub reads the same file.
 * A figure is an image alone in its paragraph: it becomes a figure whose caption is its alt text.
 */

export interface PaperMeta {
  title: string;
  subtitle: string;
  version: string;
  date: string;
  status: string;
  authors: string;
  license: string;
  abstract: string;
}

export interface PaperHeading {
  id: string;
  text: string;
}

export interface Paper {
  meta: PaperMeta;
  toc: PaperHeading[];
  html: string;
}

const KEYS: (keyof PaperMeta)[] = ["title", "subtitle", "version", "date", "status", "authors", "license", "abstract"];

/** The front matter: `key: "value"` lines between two `---`. Every key is required. */
export function readFront(source: string): { meta: PaperMeta; body: string } {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(source);
  if (!match) throw new Error("whitepaper: no front matter");
  const fields: Record<string, string> = {};
  for (const line of match[1].split("\n")) {
    const pair = /^([a-z]+): "(.*)"$/.exec(line);
    if (!pair) throw new Error(`whitepaper: front matter line not read: ${line}`);
    fields[pair[1]] = pair[2].replace(/\\"/g, '"');
  }
  for (const key of KEYS) if (!fields[key]) throw new Error(`whitepaper: front matter lacks ${key}`);
  return { meta: fields as unknown as PaperMeta, body: source.slice(match[0].length) };
}

/**
 * An id for a section heading, the same in both languages, so a link to a section survives a
 * switch of language: its number ("s-4-2"), its appendix letter ("appendix-b"), or its role.
 */
function headingId(text: string, fallback: number): string {
  const number = /^(\d+(?:\.\d+)*)\.?\s/.exec(text)?.[1];
  if (number) return `s-${number.replace(/\./g, "-")}`;
  const appendix = /^(?:Appendix|Приложение) ([A-ZА-Я])\./.exec(text)?.[1];
  if (appendix) return `appendix-${({ А: "a", Б: "b", В: "c" } as Record<string, string>)[appendix] ?? appendix.toLowerCase()}`;
  if (/^(?:Legal notice|Правовая оговорка)$/.test(text)) return "legal";
  if (/^(?:How to cite|Как ссылаться)$/.test(text)) return "cite";
  return `h-${fallback}`;
}

/** Plain text of rendered inline HTML: tags dropped, the entities marked writes read back. */
function plainText(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** The first words an evidence label may start with, in both languages (the paper's "How to read the labels"). */
const EVIDENCE_WORDS = [
  "study", "proved", "measured", "simulation", "judgement", "conclusion", "web", "secondary", "our analysis", "names from", "from the", "from secondary", "Core's code", "Signals' code",
  "исследование", "доказано", "замер", "симуляция", "суждение", "вывод", "веб", "по аннотации", "по сводке", "по пересказу", "по пересказам", "наш разбор", "названия по", "код Core", "код Signals",
];
const EVIDENCE_ALT = EVIDENCE_WORDS.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
const EVIDENCE = new RegExp(`^\\[((?:${EVIDENCE_ALT})[^\\]\\n]{0,80})\\](?!\\()`);
const EVIDENCE_START = new RegExp(`\\[(?:${EVIDENCE_ALT})`);

function math(tex: string, displayMode: boolean): string {
  return temml.renderToString(tex, { displayMode, throwOnError: true, annotate: false });
}

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Renders one language. `figures` is where the figures' files are read from by whoever opens the
 * HTML: the site's `/paper/figures` for the page, a file URL for the PDF.
 */
export function renderPaper(source: string, figures: string): Paper {
  const { meta, body } = readFront(source);
  const toc: PaperHeading[] = [];
  let headings = 0;
  const marked = new Marked({ gfm: true, async: false });
  marked.use({
    extensions: [
      {
        name: "mathBlock",
        level: "block",
        start: (src: string) => src.match(/^\$\$/m)?.index,
        tokenizer(src: string) {
          const match = /^\$\$\n([\s\S]+?)\n\$\$(?:\n|$)/.exec(src);
          return match ? { type: "mathBlock", raw: match[0], text: match[1].trim() } : undefined;
        },
        renderer: (token) => `<div class="paper-formula">${math((token as Tokens.Generic).text, true)}</div>\n`,
      },
      {
        // An evidence label, "[measured]" or "[доказано, 1 024 прогона]": a quiet tag beside the
        // claim, so a reader sees at a glance how far each claim is shown.
        name: "evidence",
        level: "inline",
        start: (src: string) => {
          const at = src.search(EVIDENCE_START);
          return at < 0 ? undefined : at;
        },
        tokenizer(src: string) {
          const match = EVIDENCE.exec(src);
          return match ? { type: "evidence", raw: match[0], text: match[1] } : undefined;
        },
        renderer: (token) => `<span class="paper-tag">${escapeHtml((token as Tokens.Generic).text)}</span>`,
      },
      {
        name: "mathInline",
        level: "inline",
        start: (src: string) => {
          const at = src.search(/(?<!\\)\$/);
          return at < 0 ? undefined : at;
        },
        tokenizer(src: string) {
          const match = /^\$(?=\S)((?:\\.|[^$\\])+?)(?<=\S)\$(?!\d)/.exec(src);
          return match ? { type: "mathInline", raw: match[0], text: match[1] } : undefined;
        },
        renderer: (token) => math((token as Tokens.Generic).text, false),
      },
    ],
    renderer: {
      heading({ tokens, depth }) {
        const text = this.parser.parseInline(tokens);
        const plain = plainText(text);
        const id = headingId(plain, ++headings);
        if (depth === 2) toc.push({ id, text: plain });
        return `<h${depth} id="${id}">${text}</h${depth}>\n`;
      },
      paragraph({ tokens }) {
        if (tokens.length === 1 && tokens[0].type === "image") {
          const image = tokens[0] as Tokens.Image;
          const src = image.href.replace(/^figures\//, `${figures}/`);
          // The image opens whole in a tab of its own, where a phone can zoom into it. It comes in two
          // copies, light and dark (themed.ts): the page's style shows the one the site's theme asks for.
          const light = escapeHtml(themedName(src, "light"));
          const dark = escapeHtml(themedName(src, "dark"));
          return `<figure class="paper-figure"><a href="${escapeHtml(src)}" target="_blank" rel="noopener"><img class="paper-figure__light" src="${light}" alt="${escapeHtml(image.text)}" loading="lazy"><img class="paper-figure__dark" src="${dark}" alt="" loading="lazy"></a><figcaption>${escapeHtml(image.text)}</figcaption></figure>\n`;
        }
        return `<p>${this.parser.parseInline(tokens)}</p>\n`;
      },
      table(token) {
        const head = token.header.map((cell) => `<th>${this.parser.parseInline(cell.tokens)}</th>`).join("");
        const rows = token.rows.map((row) => `<tr>${row.map((cell) => `<td>${this.parser.parseInline(cell.tokens)}</td>`).join("")}</tr>`).join("\n");
        return `<div class="paper-table"><table><thead><tr>${head}</tr></thead><tbody>\n${rows}\n</tbody></table></div>\n`;
      },
    },
  });
  // A figure's caption is one: its title (the image's alt text) and, when the paragraph right after
  // it is the italic "Figure N. …" that explains it, that text too, without repeating "Figure N.".
  const html = (marked.parse(body) as string).replace(
    /<figcaption>([^<]*)<\/figcaption><\/figure>\n<p><em>(?:Figure|Рисунок|Diagram|Схема) \d+\. ([\s\S]*?)<\/em><\/p>\n/g,
    (_all, title: string, text: string) => `<figcaption><strong>${title}.</strong> ${text}</figcaption></figure>\n`,
  ).replace(/<figcaption>([^<]*)<\/figcaption>/g, "<figcaption><strong>$1</strong></figcaption>");
  return { meta, toc, html };
}
