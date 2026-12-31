/**
 * The map as one page: a start page with the entries, one section per view (the question, the
 * answer, the picture, then every box and connection in words) and per Markdown page, and an index
 * of all parts. The page works without scripts (every section in order) and on a phone (the words
 * read the same, the picture swipes).
 */
import { readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";

import { type Element, type Export, type View, type ViewEdge, type ViewNode, heading, list, text } from "./export.ts";
import type { Page } from "./project.ts";
import { sequence } from "./sequence.ts";

export interface Entry {
  id: string;
  title: string;
  lead: string;
  strings?: Partial<Strings>;
}

export interface Strings {
  home: string;
  boxes: string;
  connections: string;
  steps: string;
  code: string;
  docs: string;
  down: string;
  shownIn: string;
  inside: string;
  parts: string;
  partsLead: string;
  filter: string;
  built: string;
  swipe: string;
  theme: string;
  contents: string;
  prev: string;
  next: string;
  legend: string;
  solid: string;
  dashed: string;
  open: string;
  lost: string;
  part: string;
}

export interface Config {
  title: string;
  lead: string;
  entries: Entry[];
  /** metadata key → base URL of the links it makes, and the folder that resolves its pages. */
  linkBases: Record<string, string>;
  kinds: Record<string, string>;
  /** What each kind of box means, for the start page's key. */
  legend: Record<string, string>;
  tags: Record<string, string>;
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
}

export function esc(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function mergeConfig(base: Config, extra?: Partial<Config>): Config {
  if (!extra) return base;
  return {
    ...base,
    ...extra,
    entries: [...base.entries, ...(extra.entries ?? [])],
    linkBases: { ...base.linkBases, ...(extra.linkBases ?? {}) },
    kinds: { ...base.kinds, ...(extra.kinds ?? {}) },
    legend: { ...base.legend, ...(extra.legend ?? {}) },
    tags: { ...base.tags, ...(extra.tags ?? {}) },
    strings: { ...base.strings, ...(extra.strings ?? {}) },
  };
}

export function readConfig(dir: string, extra?: string): Config {
  const base = JSON.parse(readFileSync(join(dir, "map.json"), "utf8")) as Config;
  if (!extra) return base;
  return mergeConfig(base, JSON.parse(readFileSync(join(extra, "map.json"), "utf8")) as Partial<Config>);
}

/** One thing in an entry's list: a view of the model or a Markdown page. */
export type Item = { id: string; entry: string; group: string; title: string } & ({ view: View } | { page: Page });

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
  for (const page of pages) {
    const after = page.after ? all.findIndex((other) => other.id === page.after) : -1;
    if (page.after && after < 0) throw new Error(`${page.source}: after: ${page.after} names no view or page`);
    const item: Item = { id: page.id, entry: page.entry, group: page.group ?? (after >= 0 ? all[after]!.group : ""), title: page.title, page };
    if (after >= 0) all.splice(after + 1, 0, item);
    else all.push(item);
  }
  const seen = new Map<string, number>();
  for (const item of all) if (!seen.has(`${item.entry}/${item.group}`)) seen.set(`${item.entry}/${item.group}`, seen.size);
  const at = (item: Item) => seen.get(`${item.entry}/${item.group}`)!;
  return all.map((item, index) => ({ item, index })).sort((a, b) => at(a.item) - at(b.item) || a.index - b.index).map(({ item }) => item);
}

/** An entry's items, one list per group, in order. */
function grouped(all: Item[], entry: string): [string, Item[]][] {
  const out = new Map<string, Item[]>();
  for (const item of all) if (item.entry === entry) out.set(item.group, [...(out.get(item.group) ?? []), item]);
  return [...out];
}

/** Ids a box can open: each element's own view, the one of the same entry first. */
function drills(all: Item[]): (element: string, entry: string) => string | undefined {
  const of = new Map<string, Item[]>();
  for (const item of all) {
    if (!("view" in item) || !item.view.viewOf) continue;
    of.set(item.view.viewOf, [...(of.get(item.view.viewOf) ?? []), item]);
  }
  return (element, entry) => {
    const found = of.get(element) ?? [];
    const same = found.find((item) => item.entry === entry);
    if (same) return same.id;
    return entry === "people" ? undefined : found.find((item) => item.entry !== "people")?.id;
  };
}

/** The element a node of a view stands for. */
export function elementOf(node: ViewNode): string {
  return node.modelRef ?? node.id;
}

class Renderer {
  private readonly drill: (element: string, entry: string) => string | undefined;
  private readonly shownIn = new Map<string, Item[]>();

  constructor(
    private readonly model: Export,
    private readonly all: Item[],
    private readonly config: Config,
    private readonly options: Options,
  ) {
    this.drill = drills(all);
    for (const item of all) {
      if (!("view" in item)) continue;
      for (const node of item.view.nodes) {
        const element = elementOf(node);
        const seen = this.shownIn.get(element) ?? [];
        if (!seen.includes(item)) this.shownIn.set(element, [...seen, item]);
      }
    }
  }

  private strings(entry: string): Strings {
    return { ...this.config.strings, ...(this.config.entries.find((e) => e.id === entry)?.strings ?? {}) };
  }

  private kind(kind: string): string {
    return this.config.kinds[kind] ?? kind;
  }

  private markdown(markdown: string, source?: string): string {
    const html = Bun.markdown.html(markdown) as string;
    const from = source === undefined ? undefined : this.options.source(source);
    return html
      .replace(/href="([^"]*)"/g, (_, href: string) => {
        if (/^(https?:|mailto:|#)/.test(href)) return href.startsWith("#") ? `href="${href}"` : `href="${href}" target="_blank" rel="noopener"`;
        if (!from) return `href="${href}"`;
        const path = posix.normalize(posix.join(posix.relative(from.root, dirname(source!)), href));
        return `href="${from.base}${path}" target="_blank" rel="noopener"`;
      })
      .replace(/<table>/g, '<div class="scroll"><table>')
      .replace(/<\/table>/g, "</table></div>");
  }

  private links(element: Element | undefined, key: string): string {
    const base = this.config.linkBases[key];
    const paths = list(element, key);
    if (!paths.length || !base) return "";
    const items = paths.map((path) => `<a href="${esc(base + path)}" target="_blank" rel="noopener"><code>${esc(path)}</code></a>`);
    return items.join(" ");
  }

  private tagBadges(tags: string[] | null | undefined): string {
    return (tags ?? [])
      .filter((tag) => this.config.tags[tag])
      .map((tag) => `<span class="badge t-${esc(tag)}">${esc(this.config.tags[tag]!)}</span>`)
      .join("");
  }

  /** The box of a node in a picture, at its place in the layout. */
  private box(node: ViewNode, entry: string, dx: number, dy: number): string {
    const element = this.model.elements[elementOf(node)];
    const drill = node.navigateTo ?? this.drill(elementOf(node), entry);
    const summary = text(node.description) || text(element?.summary);
    const technology = node.technology ?? element?.technology ?? "";
    const tags = element?.tags ?? node.tags ?? [];
    const style = `left:${node.x + dx}px;top:${node.y + dy}px;width:${node.width}px;height:${node.height}px`;
    const inner =
      `<span class="kind">${esc(this.kind(element?.kind ?? node.kind))}${this.tagBadges(tags)}</span>` +
      `<span class="title">${esc(node.title)}</span>` +
      (summary ? `<span class="summary">${esc(summary)}</span>` : "") +
      (technology ? `<span class="tech">${esc(technology)}</span>` : "");
    const classes = `box k-${esc(element?.kind ?? node.kind)}${tags.map((t) => ` t-${esc(t)}`).join("")}`;
    if (drill) return `<a class="${classes} drill" style="${style}" href="#${esc(drill)}" data-el="${esc(elementOf(node))}">${inner}<span class="inside" aria-hidden="true">⤵</span></a>`;
    return `<button type="button" class="${classes}" style="${style}" data-el="${esc(elementOf(node))}">${inner}</button>`;
  }

  private arrowHead(from: [number, number], to: [number, number]): string {
    const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
    const size = 10;
    const point = (spread: number) => `${(to[0] - size * Math.cos(angle + spread)).toFixed(1)},${(to[1] - size * Math.sin(angle + spread)).toFixed(1)}`;
    return `<polygon points="${to[0]},${to[1]} ${point(0.42)} ${point(-0.42)}"/>`;
  }

  private edgePath(edge: ViewEdge, dx: number, dy: number): string {
    const p = edge.points.map(([x, y]) => [x + dx, y + dy] as [number, number]);
    if (p.length < 2) return "";
    let d = `M${p[0]![0]} ${p[0]![1]}`;
    if ((p.length - 1) % 3 === 0) for (let i = 1; i + 2 < p.length; i += 3) d += ` C${p[i]!.join(" ")} ${p[i + 1]!.join(" ")} ${p[i + 2]!.join(" ")}`;
    else for (const point of p.slice(1)) d += ` L${point.join(" ")}`;
    // LikeC4 draws a "back" edge with its points from the target to the source.
    const back = edge.dir === "back";
    const tip = back ? p[0]! : p[p.length - 1]!;
    const before = back ? p[1]! : p[p.length - 2]!;
    return `<path d="${d}"${back ? ' class="back"' : ""}/>${this.arrowHead(before, tip)}`;
  }

  /** The boxes-and-arrows picture of an element or deployment view. */
  private picture(view: View, entry: string, label: string): string {
    const pad = 14;
    const dx = pad - view.bounds.x;
    const dy = pad - view.bounds.y;
    const width = view.bounds.width + pad * 2;
    const height = view.bounds.height + pad * 2;
    const groups = view.nodes.filter((n) => n.children.length > 0);
    const leaves = view.nodes.filter((n) => n.children.length === 0);
    const edges = view.edges.map((edge) => this.edgePath(edge, dx, dy)).join("");
    const labels = view.edges
      .filter((edge) => edge.label && edge.labelBBox)
      .map((edge) => {
        const b = edge.labelBBox!;
        const w = Math.round(b.width + 18);
        return `<span class="elabel" style="left:${Math.round(b.x + dx + b.width / 2 - w / 2)}px;top:${Math.round(b.y + dy - 2)}px;width:${w}px"><span>${esc(edge.label!)}</span></span>`;
      })
      .join("");
    const compounds = groups
      .map((n) => `<div class="group k-${esc(this.model.elements[elementOf(n)]?.kind ?? n.kind)}" style="left:${n.x + dx}px;top:${n.y + dy}px;width:${n.width}px;height:${n.height}px"><span>${esc(n.title)}</span></div>`)
      .join("");
    return this.stage(
      width,
      height,
      `${compounds}<svg class="edges" width="${width}" height="${height}" aria-hidden="true">${edges}</svg>${labels}${leaves.map((n) => this.box(n, entry, dx, dy)).join("")}`,
      label,
    );
  }

  private stage(width: number, height: number, content: string, label: string): string {
    const size = `width:${width}px;height:${height}px`;
    return `<div class="stage-wrap" role="group" aria-label="${esc(label)}"><div class="sizer" style="${size}"><div class="stage" data-w="${width}" data-h="${height}" style="${size}">${content}</div></div></div>`;
  }

  /** A dynamic view as a sequence diagram. */
  private flow(view: View, entry: string, label: string): string {
    const s = sequence(view);
    const lines = s.lanes.map((lane) => `<line x1="${lane.x}" y1="${s.headHeight}" x2="${lane.x}" y2="${s.height - 2}" class="life"/>`).join("");
    const arrows = s.arrows
      .map((a) => {
        const cls = a.back ? "back" : "";
        if (a.self) {
          const x = a.from;
          return `<path class="${cls}" d="M${x} ${a.y - 12} h34 v24 h-28"/>${this.arrowHead([x + 34, a.y + 12], [x + 6, a.y + 12])}`;
        }
        const end = a.to > a.from ? a.to - 2 : a.to + 2;
        return `<line class="${cls}" x1="${a.from}" y1="${a.y}" x2="${end}" y2="${a.y}"/>${this.arrowHead([a.from, a.y], [end, a.y])}`;
      })
      .join("");
    const heads = s.lanes
      .map((lane) => {
        const element = this.model.elements[elementOf(lane.node)];
        const kind = element?.kind ?? lane.node.kind;
        const drill = this.drill(elementOf(lane.node), entry);
        const w = s.laneWidth - 16;
        const tag = drill ? "a" : "button";
        const attrs = drill ? `href="#${esc(drill)}"` : 'type="button"';
        return `<${tag} class="box lane k-${esc(kind)}" ${attrs} data-el="${esc(elementOf(lane.node))}" style="left:${lane.x - w / 2}px;top:0;width:${w}px;height:${s.headHeight}px"><span class="kind">${esc(this.kind(kind))}</span><span class="title">${esc(lane.node.title)}</span></${tag}>`;
      })
      .join("");
    const labels = s.arrows
      .map((a) => {
        const w = a.labelWidth;
        const cx = a.self ? a.from + 40 + w / 2 : (a.from + a.to) / 2;
        const left = Math.max(2, Math.min(s.width - w - 2, cx - w / 2));
        return `<span class="slabel${a.self ? " self" : ""}" style="left:${left}px;top:${a.labelY}px;width:${w}px"><span><b>${a.step}</b> ${esc(a.edge.label ?? "")}</span></span>`;
      })
      .join("");
    return this.stage(s.width, s.height, `<svg class="edges" width="${s.width}" height="${s.height}" aria-hidden="true">${lines}${arrows}</svg>${heads}${labels}`, label);
  }

  private card(node: ViewNode, item: Item & { view: View }): string {
    const id = elementOf(node);
    const element = this.model.elements[id];
    const s = this.strings(item.entry);
    const summary = text(node.description) || text(element?.summary);
    // The longer text belongs to the model; a view that renames an element keeps only its own words.
    const renamed = element !== undefined && node.title !== element.title;
    const more = renamed ? "" : text(element?.description);
    const technology = node.technology ?? element?.technology ?? "";
    const code = item.entry === "people" ? "" : this.links(element, "code");
    const docs = this.links(element, "docs");
    const other = Object.keys(this.config.linkBases)
      .filter((key) => key !== "code" && key !== "docs")
      .map((key) => [key, this.links(element, key)] as const)
      .filter(([, html]) => html);
    const down = list(element, "down").join(" ");
    // People stay among people's views; a public view never links into the private ones.
    const elsewhere = (this.shownIn.get(id) ?? []).filter((o) => o.id !== item.id && (item.entry === "people" ? o.entry === "people" : item.entry === "ops" || o.entry !== "ops"));
    const drill = node.navigateTo ?? this.drill(id, item.entry);
    return (
      `<li class="card k-${esc(element?.kind ?? node.kind)}" data-card="${esc(id)}">` +
      `<h3>${esc(node.title)} <span class="kind">${esc(this.kind(element?.kind ?? node.kind))}</span>${this.tagBadges(element?.tags)}</h3>` +
      (summary ? `<p>${esc(summary)}</p>` : "") +
      (more && more !== summary ? `<div class="more">${this.markdown(more)}</div>` : "") +
      `<dl>` +
      (technology ? `<div><dt></dt><dd class="tech">${esc(technology)}</dd></div>` : "") +
      (code ? `<div><dt>${esc(s.code)}</dt><dd>${code}</dd></div>` : "") +
      (docs ? `<div><dt>${esc(s.docs)}</dt><dd>${docs}</dd></div>` : "") +
      other.map(([key, html]) => `<div><dt>${esc(key)}</dt><dd>${html}</dd></div>`).join("") +
      (down && item.entry !== "people" ? `<div><dt>${esc(s.down)}</dt><dd>${esc(down)}</dd></div>` : "") +
      (drill ? `<div><dt></dt><dd><a href="#${esc(drill)}">${esc(s.inside)} ⤵</a></dd></div>` : "") +
      (elsewhere.length ? `<div><dt>${esc(s.shownIn)}</dt><dd class="also">${elsewhere.map((o) => `<a href="#${esc(o.id)}">${esc(o.title)}</a>`).join(" · ")}</dd></div>` : "") +
      `</dl></li>`
    );
  }

  private viewSection(item: Item & { view: View }, neighbours: string): string {
    const view = item.view;
    const s = this.strings(item.entry);
    const dynamic = view._type === "dynamic";
    const answer = text(view.description);
    const byId = new Map(view.nodes.map((n) => [n.id, n]));
    const title = (id: string) => esc(byId.get(id)?.title ?? id);
    const lines = view.edges.map((edge, i) => {
      const [from, to] = edge.dir === "back" && !dynamic ? [edge.target, edge.source] : [edge.source, edge.target];
      const note = text(edge.description);
      return `<li${dynamic ? ` value="${i + 1}"` : ""}><span class="who">${title(from)}</span> <span aria-hidden="true">→</span> <span class="who">${title(to)}</span>${edge.label ? `<span class="what">${esc(edge.label)}</span>` : ""}${note ? `<span class="note">${esc(note)}</span>` : ""}</li>`;
    });
    const nodes = view.nodes.filter((n) => n.children.length === 0);
    const sourceLinks = (view.links ?? [])
      .map((link) => {
        const base = this.config.linkBases.docs ?? "";
        const url = /^https?:/.test(link.url) ? link.url : base + (link.relative ?? link.url).replace(/^(\.\.\/)+/, "").replace(/^\.\//, "");
        return `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(link.title ?? link.relative ?? link.url)}</a>`;
      })
      .join(" · ");
    const picture = dynamic ? this.flow(view, item.entry, item.title) : this.picture(view, item.entry, item.title);
    const cards = `<h2>${esc(s.boxes)}</h2><ul class="cards">${nodes.map((n) => this.card(n, item)).join("")}</ul>`;
    const connections = lines.length ? `<h2>${esc(dynamic ? s.steps : s.connections)}</h2><ol class="lines${dynamic ? " steps" : ""}">${lines.join("")}</ol>` : "";
    return (
      `<section class="page" id="p-${esc(item.id)}" data-page="${esc(item.id)}" data-entry="${esc(item.entry)}">` +
      `<h1>${esc(item.title)}</h1>` +
      (answer ? `<div class="answer">${this.markdown(answer)}</div>` : "") +
      `<figure>${picture}<figcaption class="swipe">${esc(s.swipe)}</figcaption></figure>` +
      // A flow reads as its steps; a picture reads as its boxes.
      (dynamic ? connections + cards : cards + connections) +
      (sourceLinks ? `<p class="sources">${esc(s.docs)}: ${sourceLinks}</p>` : "") +
      neighbours +
      `</section>`
    );
  }

  private pageSection(item: Item & { page: Page }, neighbours: string): string {
    return (
      `<section class="page doc" id="p-${esc(item.id)}" data-page="${esc(item.id)}" data-entry="${esc(item.entry)}">` +
      `<h1>${esc(item.title)}</h1>` +
      this.markdown(item.page.body, item.page.source) +
      (item.page.table === "down" ? this.downTable(item.entry) : "") +
      neighbours +
      `</section>`
    );
  }

  /** Every part that says what its loss stops, among those this entry's pictures show. */
  private downTable(entry: string): string {
    const s = this.strings(entry);
    const rows = Object.values(this.model.elements)
      .filter((element) => list(element, "down").length && (this.shownIn.get(element.id) ?? []).some((item) => item.entry === entry))
      .sort((a, b) => a.title.localeCompare(b.title))
      .map((element) => `<tr><td><strong>${esc(element.title)}</strong></td><td>${esc(list(element, "down").join(" "))}</td></tr>`);
    return `<div class="scroll"><table><thead><tr><th>${esc(s.part)}</th><th>${esc(s.lost)}</th></tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
  }

  private neighbours(item: Item): string {
    const s = this.strings(item.entry);
    const same = this.all.filter((o) => o.entry === item.entry);
    const at = same.indexOf(item);
    const link = (o: Item | undefined, label: string, side: string) => (o ? `<a class="${side}" href="#${esc(o.id)}"><small>${esc(label)}</small>${esc(o.title)}</a>` : "<span></span>");
    return `<nav class="neighbours">${link(same[at - 1], s.prev, "prev")}${link(same[at + 1], s.next, "next")}</nav>`;
  }

  private toc(entry: Entry): string {
    const s = this.strings(entry.id);
    const groups = grouped(this.all, entry.id).map(
      ([group, list]) => `${group ? `<h3>${esc(group)}</h3>` : ""}<ol>${list.map((item) => `<li><a href="#${esc(item.id)}" data-link="${esc(item.id)}">${esc(item.title)}</a></li>`).join("")}</ol>`,
    );
    return `<div class="toc-group" data-toc="${esc(entry.id)}"><h2><a href="#${esc(entry.id)}" data-link="${esc(entry.id)}">${esc(entry.title)}</a></h2>${groups.join("")}${entry.id === "dev" ? `<p><a href="#parts" data-link="parts">${esc(s.parts)}</a></p>` : ""}</div>`;
  }

  private questions(entry: Entry): string {
    return grouped(this.all, entry.id)
      .map(([group, list]) => `${group ? `<h3>${esc(group)}</h3>` : ""}<ul class="questions">${list.map((item) => `<li><a href="#${esc(item.id)}">${esc(item.title)}</a></li>`).join("")}</ul>`)
      .join("");
  }

  private entrySection(entry: Entry): string {
    return (
      `<section class="page entry" id="p-${esc(entry.id)}" data-page="${esc(entry.id)}" data-entry="${esc(entry.id)}">` +
      `<h1>${esc(entry.title)}</h1><p class="lead">${esc(entry.lead)}</p>${this.questions(entry)}` +
      `</section>`
    );
  }

  private partsSection(): string {
    const s = this.config.strings;
    const elements = Object.values(this.model.elements)
      .filter((element) => this.shownIn.has(element.id) && (this.shownIn.get(element.id) ?? []).some((item) => item.entry !== "ops"))
      .sort((a, b) => a.title.localeCompare(b.title));
    const rows = elements.map((element) => {
      const views = (this.shownIn.get(element.id) ?? []).filter((item) => item.entry !== "ops" && item.entry !== "people");
      return (
        `<tr data-filter="${esc(`${element.title} ${list(element, "code").join(" ")} ${element.kind}`.toLowerCase())}">` +
        `<td><strong>${esc(element.title)}</strong><br><span class="kind">${esc(this.kind(element.kind))}</span></td>` +
        `<td>${esc(text(element.summary) || text(element.description).split("\n")[0]!)}</td>` +
        `<td>${this.links(element, "code")}</td>` +
        `<td class="also">${views.map((item) => `<a href="#${esc(item.id)}">${esc(item.title)}</a>`).join("<br>")}</td></tr>`
      );
    });
    return (
      `<section class="page doc" id="p-parts" data-page="parts" data-entry="dev"><h1>${esc(s.parts)}</h1><p class="lead">${esc(s.partsLead)}</p>` +
      `<p><input type="search" id="filter" placeholder="${esc(s.filter)}" aria-label="${esc(s.filter)}"></p>` +
      `<div class="scroll"><table class="parts"><tbody>${rows.join("")}</tbody></table></div></section>`
    );
  }

  /** The key to the pictures: a small box of each kind the model uses. */
  private legend(): string {
    const s = this.config.strings;
    const used = new Set([...this.shownIn.keys()].map((id) => this.model.elements[id]?.kind).filter(Boolean) as string[]);
    const kinds = Object.keys(this.config.legend).filter((kind) => used.has(kind));
    const rows = kinds.map((kind) => `<li><span class="sample box k-${esc(kind)}">${esc(this.kind(kind))}</span> ${esc(this.config.legend[kind]!)}</li>`);
    return `<h2>${esc(s.legend)}</h2><ul class="legend">${rows.join("")}<li><span class="sample line"></span> ${esc(s.solid)}</li><li><span class="sample line back"></span> ${esc(s.dashed)}</li><li><span class="sample open">⤵</span> ${esc(s.open)}</li></ul>`;
  }

  private homeSection(): string {
    const cards = this.config.entries
      .filter((entry) => this.all.some((item) => item.entry === entry.id))
      .map((entry) => `<li class="entry-card" data-entry="${esc(entry.id)}"><h2><a href="#${esc(entry.id)}">${esc(entry.title)}</a></h2><p>${esc(entry.lead)}</p>${this.questions(entry)}</li>`);
    return `<section class="page home" id="p-home" data-page="home" data-entry="home"><h1>${esc(this.config.title)}</h1><p class="lead">${esc(this.config.lead)}</p><ul class="entries">${cards.join("")}</ul>${this.legend()}</section>`;
  }

  body(): string {
    const entries = this.config.entries.filter((entry) => this.all.some((item) => item.entry === entry.id));
    const s = this.config.strings;
    const sections = entries.flatMap((entry) => [
      this.entrySection(entry),
      ...this.all
        .filter((item) => item.entry === entry.id)
        .map((item) => ("view" in item ? this.viewSection(item, this.neighbours(item)) : this.pageSection(item, this.neighbours(item)))),
    ]);
    return (
      `<div class="map">` +
      `<header class="top"><a class="brand" href="#" data-link="home">${esc(this.config.title)}</a>` +
      `<nav class="tabs">${entries.map((entry) => `<a href="#${esc(entry.id)}" data-tab="${esc(entry.id)}">${esc(entry.title)}</a>`).join("")}</nav>` +
      `<button type="button" class="theme" aria-label="${esc(s.theme)}" title="${esc(s.theme)}">◐</button></header>` +
      `<div class="layout">` +
      `<nav class="toc" aria-label="${esc(s.contents)}"><details class="toc-box" open><summary>${esc(s.contents)}</summary>${entries.map((entry) => this.toc(entry)).join("")}</details></nav>` +
      `<main>${this.homeSection()}${sections.join("")}${this.partsSection()}</main>` +
      `</div>` +
      `<footer>${esc(s.built)} ${esc(this.options.stamp)}</footer>` +
      `</div>`
    );
  }
}

export interface Built {
  /** A whole document, for a web server or a file. */
  document: string;
  /** The same page as a fragment, for a host that wraps it in its own skeleton. */
  fragment: string;
}

export function render(model: Export, pages: Page[], config: Config, options: Options): Built {
  const all = items(model, pages, config);
  const body = new Renderer(model, all, config, options).body();
  const head = `<title>${esc(config.title)}</title>\n<meta name="claude:search" content="${esc(config.lead)}">`;
  const style = `<style>\n${options.fonts}\n${options.css}\n</style>`;
  const script = `<script>\n${options.js.replace(/<\/script/g, "<\\/script")}\n</script>`;
  const fragment = `${head}\n<meta name="claude:viewport-fit-sides" content="cover">\n${style}\n${body}\n${script}\n`;
  const document = `<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n${head}\n${style}\n</head>\n<body>\n${body}\n${script}\n</body>\n</html>\n`;
  return { document, fragment };
}
