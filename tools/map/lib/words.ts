/**
 * An entry in another language: its pictures and pages again, every word found by its English one in a
 * catalogue (`docs/map/ru.ts`). A sentence is its own key, so one that changes in English has no
 * translation until it is written anew, and the check says which.
 */
import { type Export, text } from "./export.ts";
import type { Config, Entry, Item, Strings } from "./render.ts";

/** English words, their blanks collapsed → the same in another language. */
export type Catalogue = Record<string, string>;

/** The page's own words that an entry without `details` shows. */
const SHOWN = ["boxes", "steps", "ways", "arrows", "docs", "swipe", "contents", "prev", "next", "legend", "arrow", "skip", "language"] as const satisfies readonly (keyof Strings)[];

export interface Translation {
  entry: Entry;
  items: Item[];
  /** A sentence with no translation, one that nothing says any more, and one whose links are others. */
  problems: string[];
}

const plain = (words: string) => words.replace(/\s+/g, " ").trim();
const links = (words: string) => [...words.matchAll(/\]\(([^)]*)\)/g)].map(([, to]) => to).sort().join(" ");

export function translated(from: Entry, lang: string, catalogue: Catalogue, all: readonly Item[], model: Export, config: Config): Translation {
  const problems = new Set<string>();
  const used = new Set<string>();
  const say = (words: string): string => {
    const key = plain(words);
    if (!key) return words;
    used.add(key);
    const said = catalogue[key];
    if (said === undefined) problems.add(`no words for "${key}"`);
    else if (links(said) !== links(key)) problems.add(`other links than in "${key}"`);
    return said ?? words;
  };
  /** Markdown, piece by piece: a paragraph, an item of a list, a row of a table. */
  const prose = (markdown: string): string =>
    markdown
      .split(/\n\s*\n/)
      .map((block) => {
        if (block.startsWith("|")) return block.split("\n").map((row) => (/^[|\s:-]+$/.test(row) ? row : say(row))).join("\n");
        if (block.startsWith("- ")) return block.split(/\n(?=- )/).map((item) => `- ${say(item.slice(2))}`).join("\n");
        return say(block);
      })
      .join("\n\n");

  const id = `${from.id}-${lang}`;
  const own = all.filter((item) => item.entry === from.id);
  const items = own.map((item): Item => {
    const same = { id: `${item.id}-${lang}`, entry: id, of: item.id, group: item.group && say(item.group), title: say(item.title) };
    if ("page" in item) return { ...same, page: { ...item.page, id: same.id, entry: id, title: same.title, body: prose(item.page.body) } };
    const { view } = item;
    return {
      ...same,
      view: {
        ...view,
        id: same.id,
        title: same.group ? `${same.group} / ${same.title}` : same.title,
        description: { md: prose(text(view.description)) },
        links: (view.links ?? []).map((link) => ({ ...link, title: say(link.title ?? link.url) })),
        nodes: view.nodes.map((node) => {
          // A frame round one box is not drawn, and round several it shows its name only.
          if (node.children.length === 1) return node;
          const title = say(node.title);
          if (node.children.length > 1) return { ...node, title };
          return { ...node, title, description: { txt: say(text(node.description) || text(model.elements[node.modelRef ?? node.id]?.summary)) } };
        }),
        edges: view.edges.map((edge) => ({ ...edge, label: say(edge.label ?? "") })),
      },
    };
  });

  const boxes = own.flatMap((item) => ("view" in item ? item.view.nodes.filter((node) => node.children.length === 0) : []));
  const elements = boxes.map((node) => model.elements[node.modelRef ?? node.id]);
  const kinds = new Set(boxes.map((node, at) => elements[at]?.kind ?? node.kind));
  const tags = new Set(elements.flatMap((element) => element?.tags ?? []).filter((tag) => config.tags[tag]));
  // The key names what holds money by its tag, the rest by their kind.
  const meant = new Set(boxes.flatMap((node, at) => (elements[at]?.tags?.includes("money") ? [] : [elements[at]?.kind ?? node.kind])));
  const means = (kind: string) => from.means?.[kind] ?? config.kinds[kind]?.means;
  const entry: Entry = {
    id,
    lang,
    of: from.id,
    title: say(from.title),
    lead: say(from.lead),
    read: Object.fromEntries(Object.entries(from.read ?? {}).map(([name, url]) => [say(name), url])),
    kinds: Object.fromEntries([...kinds].map((kind) => [kind, say(from.kinds?.[kind] ?? config.kinds[kind]?.name ?? kind)])),
    means: Object.fromEntries([...meant].filter(means).map((kind) => [kind, say(means(kind)!)])),
    tags: Object.fromEntries([...tags].map((tag) => [tag, say(from.tags?.[tag] ?? config.tags[tag]!)])),
    strings: Object.fromEntries(SHOWN.map((key) => [key, say(from.strings?.[key] ?? config.strings[key])])),
  };
  for (const key of Object.keys(catalogue)) if (!used.has(key)) problems.add(`nothing says "${key}"`);
  return { entry, items, problems: [...problems] };
}
