/**
 * The map as one page: a start page with the entries, a digest of each entry, and one section per
 * view (the question, the answer, the picture) and per Markdown page.
 *
 * On a wide window the picture says everything, and a press on a box opens its code and docs. On a
 * phone the same boxes and steps stand as a list, and the picture swipes. Without scripts every
 * section is there, in order.
 */
import { readFileSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";

import { type Element, type Export, type View, type ViewNode, heading, list, text } from "./export.ts";
import type { Uses } from "./imports.ts";
import { SCALE, picture } from "./picture.ts";
import type { Page } from "./project.ts";
import { type Catalogue, translated } from "./words.ts";

export interface Strings {
  boxes: string;
  steps: string;
  ways: string;
  arrows: string;
  code: string;
  docs: string;
  down: string;
  also: string;
  inside: string;
  up: string;
  more: string;
  part: string;
  does: string;
  lost: string;
  package: string;
  usedBy: string;
  inTests: string;
  outside: string;
  picture: string;
  filter: string;
  nothing: string;
  built: string;
  swipe: string;
  theme: string;
  contents: string;
  prev: string;
  next: string;
  legend: string;
  arrow: string;
  press: string;
  /** Goes past the contents, for the keyboard. */
  skip: string;
  /** The name of the language these words are in. */
  language: string;
}

export interface Entry {
  id: string;
  title: string;
  lead: string;
  /** The language of its words, when it is not the page's. */
  lang?: string;
  /** The entry it says again in that language. */
  of?: string;
  /** What to read beside it, by name: addresses. */
  read?: Record<string, string>;
  /** Boxes that open their code, docs and what their loss stops. */
  details?: boolean;
  strings?: Partial<Strings>;
  kinds?: Record<string, string>;
  /** What each kind of box means, where the entry says it in its own words. */
  means?: Record<string, string>;
  tags?: Record<string, string>;
  levels?: Record<string, string>;
}

export interface Config {
  title: string;
  lead: string;
  /** Where aHand itself opens. */
  site: string;
  entries: Entry[];
  /** metadata key → base URL of the links it makes; `docs` also resolves the pages' own links. */
  linkBases: Record<string, string>;
  /** What each kind of box is called, and what it means in the key to an entry's pictures. */
  kinds: Record<string, { name: string; means?: string }>;
  tags: Record<string, string>;
  /** A view's C4 level: by tag, or by its type (`dynamic`, `deployment`). */
  levels: Record<string, string>;
  strings: Strings;
}

export interface Source {
  /** Folder of the repository a page came from: its relative links resolve from there. */
  root: string;
  base: string;
}

export interface Options {
  stamp: string;
  fonts: string;
  css: string;
  js: string;
  /** Page path → the repository it belongs to (for relative links in its Markdown). */
  source: (path: string) => Source;
  /** The file a view stands in, from its `sourcePath`. */
  viewFile: (sourcePath: string) => string;
  /** Who asks for each shared package, for the page with that table. */
  uses: Uses[];
  /** The people's part in Russian. */
  russian: Catalogue;
}

export function esc(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function readConfig(dir: string, extra?: string): Config {
  const base = JSON.parse(readFileSync(join(dir, "map.json"), "utf8")) as Config;
  if (!extra) return base;
  const more = JSON.parse(readFileSync(join(extra, "map.json"), "utf8")) as Partial<Config>;
  return {
    title: more.title ?? base.title,
    lead: more.lead ?? base.lead,
    site: base.site,
    entries: [...base.entries, ...(more.entries ?? [])],
    linkBases: { ...base.linkBases, ...more.linkBases },
    kinds: { ...base.kinds, ...more.kinds },
    tags: { ...base.tags, ...more.tags },
    levels: { ...base.levels, ...more.levels },
    strings: { ...base.strings, ...more.strings },
  };
}

/** One thing in an entry's list: a view of the model or a Markdown page; `of` is the one it says in another language. */
export type Item = { id: string; entry: string; group: string; title: string; of?: string } & ({ view: View } | { page: Page });

/** The entry a view belongs to: the tag that names one (`#people`, `#dev`, …). */
export function entryOf(view: View, config: Config): string | undefined {
  return config.entries.find((entry) => view.tags?.includes(entry.id))?.id;
}

/**
 * Views in the order of their sources, pages placed after the item they name; then each entry's
 * items are gathered by group, groups in the order they first appear.
 */
export function items(model: Export, pages: Page[], config: Config): Item[] {
  const all: Item[] = Object.values(model.views)
    .map((view, index) => ({ view, index }))
    .filter(({ view }) => entryOf(view, config) !== undefined)
    .sort((a, b) => (a.view.sourcePath ?? "").localeCompare(b.view.sourcePath ?? "") || a.index - b.index)
    .map(({ view }): Item => ({ id: view.id, entry: entryOf(view, config)!, ...heading(view), view }));
  // A page may follow one whose file comes later: it waits until that one has its place.
  let waiting = pages;
  while (waiting.length > 0) {
    const late: Page[] = [];
    for (const page of waiting) {
      const after = page.after ? all.findIndex((other) => other.id === page.after) : -1;
      if (page.after && after < 0) {
        late.push(page);
        continue;
      }
      const item: Item = { id: page.id, entry: page.entry, group: page.group ?? (after >= 0 ? all[after]!.group : ""), title: page.title, page };
      if (after >= 0) all.splice(after + 1, 0, item);
      else all.push(item);
    }
    if (late.length === waiting.length) throw new Error(`${late[0]!.source}: after: ${late[0]!.after} names no view or page`);
    waiting = late;
  }
  const seen = new Map<string, number>();
  for (const item of all) if (!seen.has(`${item.entry}/${item.group}`)) seen.set(`${item.entry}/${item.group}`, seen.size);
  const at = (item: Item) => seen.get(`${item.entry}/${item.group}`)!;
  return all.map((item, index) => ({ item, index })).sort((a, b) => at(a.item) - at(b.item) || a.index - b.index).map(({ item }) => item);
}

/** The element a node of a view stands for. */
export function elementOf(node: ViewNode): string {
  return node.modelRef ?? node.id;
}

/** The written page a link in `source` names by its file, so the same link works in the repository and on the map. */
export function pageAt(link: string, source: string, pages: readonly Page[]): Page | undefined {
  return pages.find((page) => resolve(page.source) === resolve(dirname(source), link));
}

/** The files a step names in its `notes`. */
export function stepFiles(notes: string): string[] {
  return notes.split(/\s+/).filter(Boolean);
}

/** Letters of a path that fit on a box. */
const ON_A_BOX = 27;

/** A path as a box has room for it: whole, or its last names. */
export function ending(path: string): string {
  if (path.length <= ON_A_BOX) return path;
  const names = path.split("/");
  let said = names.pop()!;
  while (names.length && names.at(-1)!.length + said.length + 3 <= ON_A_BOX) said = `${names.pop()}/${said}`;
  return `…/${said}`;
}

/** The last names of a path: enough to know the file, short enough for a picture. */
function short(path: string): string {
  const names = path.split("/");
  const said = names.slice(names.at(-2) === "src" ? -3 : -2).join("/");
  return path.endsWith(".sol") || said.length > 26 ? names.at(-1)! : said;
}

const PERSON = '<svg class="who" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="6.2" r="3.7"/><path d="M2.8 18.2c.5-4.4 3.3-6.6 7.2-6.6s6.7 2.2 7.2 6.6"/></svg>';

class Renderer {
  private readonly shownIn = new Map<string, Item[]>();

  constructor(
    private readonly model: Export,
    private readonly all: Item[],
    private readonly config: Config,
    private readonly options: Options,
  ) {
    for (const item of all) {
      if (!("view" in item)) continue;
      for (const element of new Set(item.view.nodes.map(elementOf))) this.shownIn.set(element, [...(this.shownIn.get(element) ?? []), item]);
    }
  }

  private entry(id: string): Entry {
    return this.config.entries.find((entry) => entry.id === id)!;
  }

  private strings(entry: string): Strings {
    return { ...this.config.strings, ...this.entry(entry).strings };
  }

  private kind(kind: string, entry: string): string {
    return this.entry(entry).kinds?.[kind] ?? this.config.kinds[kind]?.name ?? kind;
  }

  private of(entry: string): Item[] {
    return this.all.filter((item) => item.entry === entry);
  }

  private groups(entry: string): [string, Item[]][] {
    const out = new Map<string, Item[]>();
    for (const item of this.of(entry)) out.set(item.group, [...(out.get(item.group) ?? []), item]);
    return [...out];
  }

  /** The views that show the inside of an element: those of the same entry. */
  private insides(element: string, item: Item): Item[] {
    return this.of(item.entry).filter((other) => "view" in other && other.view.viewOf === element && other.id !== item.id);
  }

  /** The view one step up: the first of the entry that shows this view's subject as a box. */
  private up(item: Item & { view: View }): Item | undefined {
    const subject = item.view.viewOf;
    if (!subject) return undefined;
    return this.of(item.entry).find((other) => "view" in other && other.view._type === "element" && other.view.nodes.some((node) => node.children.length === 0 && elementOf(node) === subject));
  }

  // ---- Words and links ----

  /** A link written in `source` as the page has it: a relative one leads to that file in its repository. */
  private href(link: string, source?: string): string {
    if (/^(https?:|mailto:)/.test(link) || source === undefined) return link;
    const from = this.options.source(source);
    return from.base + posix.normalize(posix.join(posix.relative(from.root, dirname(source)), link));
  }

  /** Markdown of an entry: a link to another section of the map leads to it in the entry's own language. */
  private markdown(markdown: string, entry: string, source?: string): string {
    const html = Bun.markdown.html(markdown) as string;
    const pages = this.all.flatMap((item) => ("page" in item && !item.of ? [item.page] : []));
    const led = html.replace(/href="([^"]*)"/g, (_, href: string) => {
      const id = href.startsWith("#") ? href.slice(1) : source === undefined ? undefined : pageAt(href, source, pages)?.id;
      if (id === undefined) return `href="${this.href(href, source)}" target="_blank" rel="noopener"`;
      return `href="#${this.all.find((item) => item.of === id && item.entry === entry)?.id ?? id}"`;
    });
    // An address written out as a link's own words keeps to one line, when a phone has room for it there.
    return labelled(led.replace(/<a (?=href="https:\/\/([^"]{1,30})"[^>]*>\1<\/a>)/g, '<a class="address" '));
  }

  /** The same section in the map's other language. */
  private other(id: string): string {
    const sections = [...this.config.entries.map((entry) => ({ ...entry, entry: entry.id })), ...this.all];
    const of = sections.find((one) => one.id === id)?.of;
    const other = sections.find((one) => (of === undefined ? one.of === id : one.id === of));
    if (!other) return "";
    const lang = this.entry(other.entry).lang ?? "en";
    return `<a class="other" href="#${esc(other.id)}" lang="${esc(lang)}" hreflang="${esc(lang)}">${esc(this.strings(other.entry).language)}</a>`;
  }

  private file(path: string, key = "code", label = path): string {
    return `<a href="${esc((this.config.linkBases[key] ?? "") + path)}" target="_blank" rel="noopener" title="${esc(path)}"><code>${esc(label)}</code></a>`;
  }

  private files(element: Element | undefined, key: string): string {
    return this.config.linkBases[key] ? list(element, key).map((path) => this.file(path, key)).join(" ") : "";
  }

  private link(item: Item): string {
    return `<a href="#${esc(item.id)}">${esc(item.title)}</a>`;
  }

  /** Tags worth reading on a box; an amber fill already says `money`. */
  private badges(tags: readonly string[], entry: string): string {
    const words = { ...this.config.tags, ...this.entry(entry).tags };
    return tags.filter((tag) => tag !== "money" && words[tag]).map((tag) => `<span class="badge">${esc(words[tag]!)}</span>`).join("");
  }

  // ---- Boxes ----

  /** A box: what it is, its name, what it does, where its code is. */
  private box(node: ViewNode, item: Item, style: string, extra = ""): string {
    const element = this.model.elements[elementOf(node)];
    const kind = element?.kind ?? node.kind;
    const tags = element?.tags ?? node.tags ?? [];
    const details = this.entry(item.entry).details ?? false;
    const code = details ? list(element, "code")[0] : undefined;
    const technology = details ? (node.technology ?? element?.technology ?? "") : "";
    const inside = this.insides(elementOf(node), item)[0];
    const s = this.strings(item.entry);
    return (
      `<div class="box k-${esc(kind)}${tags.map((tag) => ` t-${esc(tag)}`).join("")}${extra}" style="${style}" data-el="${esc(node.id)}">` +
      `<span class="kind">${esc(this.kind(kind, item.entry))}${this.badges(tags, item.entry)}${technology ? ` <i>${esc(technology)}</i>` : ""}</span>` +
      `<span class="name">${esc(node.title)}</span>` +
      `<span class="sum">${esc(text(node.description) || text(element?.summary))}</span>` +
      (kind === "person" ? PERSON : "") +
      (details ? `<button type="button" class="open" aria-haspopup="dialog" aria-label="${esc(`${s.more}: ${node.title}`)}"></button>` : "") +
      (code ? `<span class="path">${this.file(code, "code", ending(code))}</span>` : "") +
      (inside ? `<a class="in" href="#${esc(inside.id)}" title="${esc(`${s.inside}: ${inside.title}`)}" aria-label="${esc(`${s.inside}: ${inside.title}`)}">⤵</a>` : "") +
      `</div>`
    );
  }

  /** The same box in words: a phone's list, and what a press on the box opens. */
  private row(node: ViewNode, item: Item): string {
    const id = elementOf(node);
    const element = this.model.elements[id];
    const s = this.strings(item.entry);
    const kind = element?.kind ?? node.kind;
    const details = this.entry(item.entry).details ?? false;
    const technology = node.technology ?? element?.technology ?? "";
    const facts: [string, string, string?][] = [];
    if (details) {
      for (const key of Object.keys(this.config.linkBases)) facts.push([key === "code" ? s.code : key === "docs" ? s.docs : key, this.files(element, key)]);
      facts.push([s.down, esc(list(element, "down").join(" "))]);
      const insides = this.insides(id, item);
      facts.push([s.inside, insides.map((other) => this.link(other)).join("<br>")]);
      facts.push([s.also, this.of(item.entry).filter((other) => other.id !== item.id && !insides.includes(other) && (this.shownIn.get(id) ?? []).includes(other)).map((other) => this.link(other)).join("<br>"), "also"]);
    }
    return (
      `<li data-row="${esc(node.id)}"><h3>${esc(node.title)} <small>${esc(this.kind(kind, item.entry))}${technology && details ? ` · ${esc(technology)}` : ""}</small>${this.badges(element?.tags ?? [], item.entry)}</h3>` +
      `<p>${esc(text(node.description) || text(element?.summary))}</p>` +
      // The longer text belongs to the model; a view that renames an element keeps its own words.
      (details && element && node.title === element.title && text(element.description) ? this.markdown(text(element.description), item.entry) : "") +
      facts.filter(([, value]) => value).map(([name, value, style]) => `<div class="fact${style ? ` ${style}` : ""}"><b>${esc(name)}</b><span>${value}</span></div>`).join("") +
      `</li>`
    );
  }

  // ---- Pictures ----

  /** Where a picture stands, and scrolls when it is wider than the page. */
  private room(item: Item): string {
    return `<div class="room" role="group" aria-label="${esc(item.title)}">`;
  }

  private boxes(item: Item & { view: View }): string {
    const drawn = picture(item.view);
    const at = (box: { x: number; y: number; width: number; height: number }) => `left:${box.x.toFixed(1)}px;top:${box.y.toFixed(1)}px;width:${box.width.toFixed(1)}px;height:${box.height.toFixed(1)}px`;
    const groups = drawn.groups.map(({ node, box }) => `<div class="group k-${esc(this.model.elements[elementOf(node)]?.kind ?? node.kind)}" style="${at(box)}"><span>${esc(node.title)}</span></div>`);
    const lines = drawn.arrows.map((arrow) => `<path d="${arrow.path}"/><polygon points="${arrow.head}"/>`);
    const words = drawn.arrows.filter((arrow) => arrow.label).map((arrow) => `<span class="says" style="left:${arrow.label!.x.toFixed(1)}px;top:${arrow.label!.y.toFixed(1)}px">${esc(arrow.edge.label ?? "")}</span>`);
    const size = `width:${drawn.width}px;height:${drawn.height}px`;
    return (
      `${this.room(item)}<div class="sizer" style="${size}"><div class="stage" data-w="${drawn.width}" data-h="${drawn.height}" style="${size}">` +
      `${groups.join("")}<svg width="${drawn.width}" height="${drawn.height}" aria-hidden="true">${lines.join("")}</svg>` +
      `${drawn.boxes.map(({ node, box }) => this.box(node, item, at(box))).join("")}${words.join("")}</div></div></div>`
    );
  }

  /** A flow: a lane for each who acts, in the order they first do, and a row for each step. */
  private flow(item: Item & { view: View }): string {
    const lanes = this.lanes(item.view);
    const at = new Map(lanes.map((node, index) => [node.id, index]));
    const numbered = inTurn(item.view);
    const heads = lanes.map((node, index) => this.box(node, item, `grid-column:${index * 2 + 1}/span 2`, " lane"));
    const lives = lanes.map((_, index) => `<i class="life" style="grid-column:${index * 2 + 2};grid-row:2/${item.view.edges.length + 2}"></i>`);
    const steps = item.view.edges.map((edge, index) => {
      const from = at.get(edge.source) ?? 0;
      const to = at.get(edge.target) ?? 0;
      const way = from === to ? "self" : from < to ? "right" : "left";
      const column = from === to ? `${from * 2 + 2}/span ${from === lanes.length - 1 ? 1 : 2}` : `${Math.min(from, to) * 2 + 2}/${Math.max(from, to) * 2 + 2}`;
      const files = this.entry(item.entry).details ? stepFiles(text(edge.notes)).map((path) => this.file(path, "code", short(path))).join(" ") : "";
      return (
        `<div class="step ${way}" style="grid-column:${column};grid-row:${index + 2}"><span class="say">${numbered ? `<b>${index + 1}</b> ` : ""}` +
        `<span class="sr">${esc(`${lanes[from]?.title} → ${lanes[to]?.title}: `)}</span>${esc(edge.label ?? "")}</span>${files ? `<span class="files">${files}</span>` : ""}<i class="line"></i></div>`
      );
    });
    return `${this.room(item)}<div class="flow" style="grid-template-columns:repeat(${lanes.length * 2},minmax(0,1fr));min-width:${lanes.length * 118}px">${heads.join("")}${lives.join("")}${steps.join("")}</div></div>`;
  }

  private lanes(view: View): ViewNode[] {
    const byId = new Map(view.nodes.map((node) => [node.id, node]));
    return [...new Set(view.edges.flatMap((edge) => [edge.source, edge.target]))].map((id) => byId.get(id)!).filter(Boolean);
  }

  /** A deployment view: a card for each place, with what runs there. */
  private places(item: Item & { view: View }): string {
    const { nodes } = item.view;
    const places = nodes.filter((node) => node.children.length > 0 && nodes.some((other) => other.parent === node.id && other.children.length === 0));
    return `<div class="places">${places
      .map((place) => {
        const inside = nodes.filter((node) => node.parent === place.id && node.children.length === 0);
        return (
          `<section class="place"><h2>${esc(place.title)}</h2>${place.technology ? `<p class="tech">${esc(place.technology)}</p>` : ""}${text(place.description) ? `<p>${esc(text(place.description))}</p>` : ""}` +
          `<div class="holds">${inside.map((node) => this.box(node, item, "")).join("")}</div></section>`
        );
      })
      .join("")}</div>`;
  }

  // ---- Sections ----

  private section(item: { id: string; entry: string }, kind: string, content: string): string {
    const lang = this.config.entries.find((entry) => entry.id === item.entry)?.lang;
    // Links find a section by its name with no script too. With one, the script turns to it, and an id
    // of that name would send the browser there as well.
    const name = `<noscript><a id="${esc(item.id)}"></a></noscript>`;
    return `<section class="page ${kind}" data-page="${esc(item.id)}" data-entry="${esc(item.entry)}"${lang ? ` lang="${esc(lang)}"` : ""}>${name}${this.other(item.id)}${content}</section>`;
  }

  /** A section's heading: a link followed to it takes the keyboard here. */
  private heading(title: string): string {
    return `<h1 tabindex="-1">${esc(title)}</h1>`;
  }

  private crumb(item: Item): string {
    if (!this.entry(item.entry).details) return "";
    const s = this.strings(item.entry);
    const levels = { ...this.config.levels, ...this.entry(item.entry).levels };
    const level = "view" in item ? (Object.entries(levels).find(([tag]) => item.view.tags?.includes(tag))?.[1] ?? levels[item.view._type]) : undefined;
    const up = "view" in item ? this.up(item) : undefined;
    return `<p class="crumb">${[item.group && esc(item.group), level && esc(level), up && `<a href="#${esc(up.id)}" title="${esc(s.up)}">↑ ${esc(up.title)}</a>`].filter(Boolean).join(" <span>·</span> ")}</p>`;
  }

  private neighbours(item: Item): string {
    const s = this.strings(item.entry);
    const same = this.of(item.entry);
    const at = same.indexOf(item);
    const link = (other: Item | undefined, label: string, side: string) => (other ? `<a class="${side}" href="#${esc(other.id)}"><small>${esc(label)}</small>${esc(other.title)}</a>` : "<span></span>");
    return `<nav class="neighbours">${link(same[at - 1], s.prev, "prev")}${link(same[at + 1], s.next, "next")}</nav>`;
  }

  /** "Read more": what is written elsewhere, by name. */
  private sources(links: [title: string, url: string][], entry: string): string {
    if (!links.length) return "";
    return `<p class="sources">${esc(this.strings(entry).docs)}: ${links.map(([title, url]) => `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(title)}</a>`).join(" · ")}</p>`;
  }

  private viewSection(item: Item & { view: View }): string {
    const { view } = item;
    const s = this.strings(item.entry);
    const title = new Map(view.nodes.map((node) => [node.id, node.title]));
    const ends = (edge: View["edges"][number]) => (edge.source === edge.target ? [edge.source] : [edge.source, edge.target]).map((id) => title.get(id) ?? id).join(" → ");
    const said = (edge: View["edges"][number]) => `<b>${esc(ends(edge))}</b> ${esc(edge.label ?? "")}`;
    const details = this.entry(item.entry).details ?? false;
    const drawing = view._type === "dynamic" ? this.flow(item) : view._type === "deployment" ? this.places(item) : this.boxes(item);
    const steps = view.edges.map((edge) => {
      const files = details ? stepFiles(text(edge.notes)).map((path) => this.file(path, "code", short(path))).join(" ") : "";
      return `<li>${said(edge)}${files ? `<span class="files">${files}</span>` : ""}</li>`;
    });
    const rows = view.nodes.filter((node) => node.children.length === 0).map((node) => this.row(node, item));
    const written = view.sourcePath === undefined ? undefined : this.options.viewFile(view.sourcePath);
    const sources = (view.links ?? []).map((link): [string, string] => [link.title ?? link.url, this.href(link.url, written)]);
    return this.section(
      item,
      `view v-${view._type}`,
      `${this.crumb(item)}${this.heading(item.title)}<div class="answer">${this.markdown(text(view.description), item.entry)}</div>` +
        `<figure>${drawing}<figcaption>${esc(s.swipe)}</figcaption></figure>` +
        (view._type === "dynamic" ? `<div class="words"><h2>${esc(inTurn(view) ? s.steps : s.ways)}</h2>${inTurn(view) ? `<ol class="steps">${steps.join("")}</ol>` : `<ul class="steps ways">${steps.join("")}</ul>`}</div>` : "") +
        `<div class="words"><h2>${esc(s.boxes)}</h2><ul class="rows">${rows.join("")}</ul></div>` +
        (view._type === "element" && view.edges.length ? `<details class="arrows"><summary>${esc(s.arrows)}</summary><ul>${view.edges.map((edge) => `<li>${said(edge)}</li>`).join("")}</ul></details>` : "") +
        this.sources(sources, item.entry) +
        this.neighbours(item),
    );
  }

  private pageSection(item: Item & { page: Page }): string {
    const tables: Record<string, () => string> = { parts: () => this.partsTable(item), down: () => this.downTable(item), packages: () => this.packagesTable(item) };
    const table = item.page.table === undefined ? "" : tables[item.page.table]!();
    return this.section(item, "doc", `${this.crumb(item)}${this.heading(item.title)}${this.markdown(item.page.body, item.entry, item.page.source)}${table}${this.neighbours(item)}`);
  }

  // ---- Tables made from the model ----

  private table(heads: string[], rows: string[][], attrs: (row: number) => string = () => ""): string {
    const cell = (html: string, at: number) => `<td${at ? ` data-label="${esc(heads[at]!)}"` : ""}>${html}</td>`;
    return `<div class="scroll"><table class="cols-${heads.length}"><thead><tr>${heads.map((head) => `<th>${esc(head)}</th>`).join("")}</tr></thead><tbody>${rows.map((cells, i) => `<tr${attrs(i)}>${cells.map(cell).join("")}</tr>`).join("")}</tbody></table></div>`;
  }

  private name(element: Element, entry: string): string {
    return `<strong>${esc(element.title)}</strong> <small>${esc(this.kind(element.kind, entry))}</small>${this.badges(element.tags ?? [], entry)}`;
  }

  /** Every part this entry shows that says what its loss stops. */
  private downTable(item: Item): string {
    const s = this.strings(item.entry);
    const parts = Object.values(this.model.elements)
      .filter((element) => list(element, "down").length && (this.shownIn.get(element.id) ?? []).some((other) => other.entry === item.entry))
      .sort((a, b) => a.title.localeCompare(b.title));
    return this.table([s.part, s.lost], parts.map((element) => [this.name(element, item.entry), esc(list(element, "down").join(" "))]));
  }

  private packagesTable(item: Item): string {
    const s = this.strings(item.entry);
    const at = (folder: string) => Object.values(this.model.elements).find((element) => list(element, "code").includes(folder));
    const rows = this.options.uses.map(({ name, users }) => {
      const element = at(`packages/${name.slice("@ahand/".length)}`);
      return [`<code>${esc(name)}</code>`, esc(text(element?.summary)), users.map(({ folder, tests }) => `${esc(at(folder)?.title ?? folder)} ${this.file(folder)}${tests ? ` <small>${esc(s.inTests)}</small>` : ""}`).join("<br>")];
    });
    return this.table([s.package, s.does, s.usedBy], rows);
  }

  /** Every part with its code, folder by folder; then what is outside the repository. */
  private partsTable(item: Item): string {
    const s = this.strings(item.entry);
    const mine = Object.values(this.model.elements).filter((element) => element.kind !== "person" && (list(element, "code").length > 0 || (this.shownIn.get(element.id) ?? []).some((other) => other.entry === item.entry)));
    const folder = (element: Element) => list(element, "code")[0]?.split("/")[0] ?? "";
    const folders = [...new Set(mine.map(folder))].filter(Boolean).sort((a, b) => FOLDERS.indexOf(a) - FOLDERS.indexOf(b));
    const block = (title: string, elements: Element[]) => {
      const sorted = elements.sort((a, b) => (list(a, "code")[0] ?? a.title).localeCompare(list(b, "code")[0] ?? b.title));
      const rows = sorted.map((element) => {
        const owns = list(element, "owns");
        // The picture of its inside, or the first one it stands in: one is enough to find it.
        const views = this.insides(element.id, item);
        if (!views.length) views.push(...(this.shownIn.get(element.id) ?? []).filter((other) => other.entry === item.entry).slice(0, 1));
        return [
          this.name(element, item.entry),
          esc(text(element.summary)),
          this.files(element, "code") + (owns.length ? `<br><small>+ ${owns.map((path) => esc(short(path))).join(", ")}</small>` : ""),
          views.map((other) => this.link(other)).join("<br>"),
        ];
      });
      const words = (element: Element) => [element.title, element.id, text(element.summary), ...list(element, "code"), ...list(element, "owns")].join(" ").toLowerCase();
      return `<div data-filtered><h2>${esc(title)}</h2>${this.table([s.part, s.does, s.code, s.picture], rows, (i) => ` data-filter="${esc(words(sorted[i]!))}"`)}</div>`;
    };
    return (
      `<p><input type="search" class="filter" placeholder="${esc(s.filter)}" aria-label="${esc(s.filter)}"></p><p class="none" role="status" hidden>${esc(s.nothing)}</p>` +
      folders.map((name) => block(`${name}/`, mine.filter((element) => folder(element) === name))).join("") +
      block(s.outside, mine.filter((element) => folder(element) === "" && element.kind === "external"))
    );
  }

  // ---- The frame ----

  /** An entry's questions; with their first sentence of answer, a digest of it. */
  private questions(entry: Entry, answers: boolean): string {
    const first = (item: Item) => {
      const words = ("view" in item ? text(item.view.description) : item.page.body).split(/\n\s*\n/)[0]!.replace(/:\s*$/, ".");
      return words.replace(/\s+/g, " ").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/`/g, "").match(/^.*?[.!?](?=\s|$)/)?.[0] ?? "";
    };
    return this.groups(entry.id)
      .map(([group, found]) => `${group ? `<h3>${esc(group)}</h3>` : ""}<ul class="questions">${found.map((item) => `<li>${this.link(item)}${answers ? `<span>${esc(first(item))}</span>` : ""}</li>`).join("")}</ul>`)
      .join("");
  }

  private contents(entry: Entry): string {
    const groups = this.groups(entry.id).map(([group, found]) => `${group ? `<h3>${esc(group)}</h3>` : ""}<ol>${found.map((item) => `<li><a href="#${esc(item.id)}" data-link="${esc(item.id)}">${esc(item.title)}</a></li>`).join("")}</ol>`);
    return `<div data-toc="${esc(entry.id)}"${entry.lang ? ` lang="${esc(entry.lang)}"` : ""}>${groups.join("")}</div>`;
  }

  /** The key to an entry's pictures: a small box of each kind in them, in its words, and how to press one. */
  private legend(entry: Entry): string {
    const s = this.strings(entry.id);
    // A frame round several boxes is no box.
    const shown = this.of(entry.id).flatMap((item) => ("view" in item ? item.view.nodes.filter((node) => node.children.length === 0).map((node) => this.model.elements[elementOf(node)]) : []));
    if (!shown.length) return "";
    const money = (element: Element | undefined) => element?.tags?.includes("money") ?? false;
    const kinds = new Set(shown.filter((element) => !money(element)).map((element) => element?.kind));
    const line = (kind: string, means: string, more = "") => `<li><span class="box k-${esc(kind)}${more}">${esc(this.kind(kind, entry.id))}</span> ${esc(means)}</li>`;
    return (
      `<h2>${esc(s.legend)}</h2><ul class="legend">` +
      Object.entries(this.config.kinds).filter(([kind, { means }]) => means && kinds.has(kind)).map(([kind, { means }]) => line(kind, entry.means?.[kind] ?? means!)).join("") +
      (shown.some(money) ? line("contract", entry.tags?.money ?? this.config.tags.money ?? "", " t-money") : "") +
      `<li><svg width="92" height="12" aria-hidden="true"><path d="M2 6h80"/><polygon points="90,6 81,2 81,10"/></svg> ${esc(s.arrow)}</li>` +
      (entry.details ? `<li><span class="in">⤵</span> ${esc(s.press)}</li>` : "") +
      `</ul>`
    );
  }

  body(): string {
    const s = this.config.strings;
    const entries = this.config.entries.filter((entry) => this.of(entry.id).length > 0);
    const home = this.section(
      { id: "home", entry: "home" },
      "home",
      `${this.heading(this.config.title)}<p class="lead">${esc(this.config.lead)}</p><div class="entries">${entries
        .filter((entry) => !entry.of)
        .map((entry) => `<div class="entry"${entry.lang ? ` lang="${esc(entry.lang)}"` : ""}>${this.other(entry.id)}<h2><a href="#${esc(entry.id)}">${esc(entry.title)}</a></h2><p>${esc(entry.lead)}</p>${this.questions(entry, false)}</div>`)
        .join("")}</div>`,
    );
    const sections = entries.flatMap((entry) => [
      this.section({ id: entry.id, entry: entry.id }, "digest", `${this.heading(entry.title)}<p class="lead">${esc(entry.lead)}</p>${this.questions(entry, true)}${this.sources(Object.entries(entry.read ?? {}), entry.id)}${this.legend(entry)}`),
      ...this.of(entry.id).map((item) => ("view" in item ? this.viewSection(item) : this.pageSection(item))),
    ]);
    // One for each language: the script shows the one of the section on screen.
    const skips = [...new Set(entries.map((entry) => entry.lang))].map((lang) => `<a class="skip" href="#home"${lang ? ` lang="${esc(lang)}" hidden` : ""}>${esc(this.strings(entries.find((entry) => entry.lang === lang)!.id).skip)}</a>`);
    return (
      `<header>${skips.join("")}<a class="brand" href="#">${esc(this.config.title)}</a><nav class="tabs">${entries.map((entry) => `<a href="#${esc(entry.id)}" data-tab="${esc(entry.id)}"${entry.of ? ` data-of="${esc(entry.of)}"` : ""}${entry.lang ? ` lang="${esc(entry.lang)}"` : ""}>${esc(entry.title)}</a>`).join("")}</nav>` +
      `<a class="site" href="${esc(this.config.site)}" target="_blank" rel="noopener">${esc(new URL(this.config.site).host)}</a><button type="button" class="theme" aria-label="${esc(s.theme)}" title="${esc(s.theme)}">◐</button></header>` +
      `<div class="layout"><nav class="toc" aria-label="${esc(s.contents)}"><details open><summary>${entries.map((entry) => `<span data-toc="${esc(entry.id)}"${entry.lang ? ` lang="${esc(entry.lang)}"` : ""}>${esc(this.strings(entry.id).contents)}</span>`).join("")}</summary>${entries.map((entry) => this.contents(entry)).join("")}</details></nav>` +
      `<main>${home}${sections.join("")}</main></div><footer>${esc(s.built)} ${esc(this.options.stamp)}</footer><div class="pop" popover="auto" role="dialog" tabindex="-1"></div>`
    );
  }
}

/** A number keeps its "%" on its line, and a word the emoji after it: in every text of the page, but in no code and in no tag. */
export function joined(html: string): string {
  return html.replace(/<code\b[\s\S]*?<\/code>|<[^>]*>|[^<]+/g, (part) => (part.startsWith("<") ? part : part.replace(/(\d) (?=%)|(\p{L}) (?=\p{Extended_Pictographic})/gu, "$1$2\u00a0")));
}

/** A written page's tables: every cell after the first says its column, for a phone, where a row stands as a card. */
export function labelled(html: string): string {
  return html.replace(/<table>([\s\S]*?)<\/table>/g, (_, table: string) => {
    const heads = [...table.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map(([, head]) => head!.replace(/<[^>]*>/g, "").replaceAll('"', "&quot;"));
    const rows = table.replace(/<tr>[\s\S]*?<\/tr>/g, (row) => {
      let at = 0;
      return row.replace(/<td\b/g, (cell) => (at++ ? `${cell} data-label="${heads[at - 1] ?? ""}"` : cell));
    });
    return `<div class="scroll"><table${heads.length === 2 ? ' class="cols-2"' : ""}>${rows}</table></div>`;
  });
}

/** The repository's folders, in the order the table of parts lists them. */
const FOLDERS = ["apps", "packages", "contracts", "infra", ".github", "tools", "tests", "docs"];

/** Whether a flow's steps follow each other; one tagged `#ways` holds ways to choose from, and numbers would say otherwise. */
const inTurn = (view: View) => !view.tags?.includes("ways");

/** The site's own icon, as apps/web/index.html has it. */
const ICON = "data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 100 100%22><text y=%22.9em%22 font-size=%2290%22>🙌</text></svg>";

/** The whole document. */
export function render(model: Export, pages: Page[], config: Config, options: Options): string {
  const own = items(model, pages, config);
  const russian = translated(config.entries.find((entry) => entry.id === "people")!, "ru", options.russian, own, model, config);
  const entries = config.entries.flatMap((entry) => (entry.id === russian.entry.of ? [entry, russian.entry] : [entry]));
  const body = joined(new Renderer(model, [...own, ...russian.items], { ...config, entries }, options).body());
  return (
    `<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${esc(config.title)}</title>\n` +
    `<meta name="description" content="${esc(config.lead)}">\n<meta name="claude:search" content="${esc(config.lead)}">\n` +
    `<meta property="og:type" content="website">\n<meta property="og:title" content="${esc(config.title)}">\n<meta property="og:description" content="${esc(config.lead)}">\n<meta property="og:image" content="${esc(config.site)}/og/site.png">\n<meta name="twitter:card" content="summary_large_image">\n` +
    `<link rel="icon" type="image/svg+xml" href="${ICON}">\n` +
    `<style>\n:root{--scale:${SCALE}}\n${options.fonts}\n${options.css}\n</style>\n</head>\n<body>\n${body}\n<script>\n${options.js.replace(/<\/script/g, "<\\/script")}\n</script>\n</body>\n</html>\n`
  );
}
