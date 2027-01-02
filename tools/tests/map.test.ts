/**
 * The map's checks (tools/map/lib) on a small made-up repository: each finds what it is there to
 * find. A check that cannot fail says nothing about the real map.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { Element, Export, View, ViewNode } from "../map/lib/export.ts";
import { importEdges, tracked, unbacked } from "../map/lib/imports.ts";
import { picture } from "../map/lib/picture.ts";
import { type Config, ending, type Item, items, labelled, pageAt, readConfig, render } from "../map/lib/render.ts";
import { bannedWords, brokenLinks, brokenTurns, budgets, deadLinks, held, leaks, missingPaths, SECRETS, unknownAddresses, unknownCommands, uncovered } from "../map/lib/rules.ts";
import { translated } from "../map/lib/words.ts";

const BASE = "https://example.org/blob/main/";
const FILES: Record<string, string> = {
  "package.json": '{ "scripts": { "check": "x", "test:web": "x" } }',
  "apps/web/src/screen.ts": 'import { read } from "./chain.js";\nread();\n',
  "apps/web/src/chain.ts": "export const read = () => 0;\n",
  "apps/new/index.ts": "",
  "contracts/deployments/1.json": '{ "core": "0x1111111111111111111111111111111111111111" }',
  "docs/a.md": "# A\n",
  "docs/map/excluded.txt": "docs # the map is in it\ngone # it was here\ntools\n",
  "docs/map/pages/p.md": `Run \`bun run check\`, then \`bun run nothing\`, then \`bun gone.ts\`. [Good](${BASE}docs/a.md) and [bad](${BASE}docs/b.md).\n0x2222222222222222222222222222222222222222 0x1111111111111111111111111111111111111111\n`,
  "docs/map/model/m.c4": "code 'apps/web'\nowns ['apps/web/src/chain.ts', 'apps/web/src/lost.ts']\n// code 'only/said'\nlink ../../a.md 'A'\nlink ../../c.md 'C'\n",
};

let root = "";
let map = "";
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "ahand-map-test-"));
  map = join(root, "docs/map");
  for (const [path, body] of Object.entries(FILES)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const element = (id: string, code: string): Element => ({ id, kind: "component", title: id, metadata: { code } }) as unknown as Element;
const node = (id: string): ViewNode => ({ id, title: id, kind: "component", children: [], x: 0, y: 0, width: 200, height: 100 }) as unknown as ViewNode;
const model = (over: Partial<Export>): Export => ({ elements: {}, relations: {}, views: {}, ...over }) as Export;

describe("the map's checks find", () => {
  test("a path that is gone, and not one that only a comment names", () => {
    expect(missingPaths(root, map)).toEqual(["model/m.c4: owns 'apps/web/src/lost.ts' does not exist"]);
  });

  test("a link that leads nowhere, in a view and in a page", () => {
    expect(brokenLinks(map, [[BASE, root]])).toEqual(["model/m.c4: ../../c.md does not exist", `pages/p.md: ${BASE}docs/b.md does not exist`]);
  });

  test("a link of the built page that leads nowhere", () => {
    const page = `<section data-page="v"></section><a class="x" href="#v"></a><a href="#w"></a><a href="#"></a><a href="${BASE}docs/a.md#there"></a><a href="${BASE}file:///tmp/a.md"></a><a href="file:///a.md"></a><a href="https://example.com"></a>`;
    expect(deadLinks(page, [[BASE, root]])).toEqual(["#w leads nowhere", `${BASE}file:///tmp/a.md leads nowhere`, "file:///a.md leads nowhere"]);
  });

  test("a turn to a picture that is not there", () => {
    const page = { id: "p", entry: "dev", title: "P?", after: "gone", body: "[Here](#v), [there](#w).", source: "p.md" };
    expect(brokenTurns(model({ views: { v: {} as View } }), [page], ["dev"])).toEqual(["p: #w is no picture or page of the map", "p: it comes after gone, which does not exist"]);
  });

  test("a part of the repository on no box, and an exclusion that is gone or gives no reason", () => {
    const found = uncovered(root, map).join("\n");
    expect(found).toContain("apps/new is on no box");
    expect(found).not.toContain("apps/web is on no box");
    expect(found).toContain("excluded.txt: gone does not exist");
    expect(found).toContain("excluded.txt: tools");
  });

  test("a command that is no script and names no file, and an address in no record", () => {
    expect(unknownCommands(root, map)).toEqual(["pages/p.md: `bun run nothing` is no script", "pages/p.md: `bun gone.ts` names no file"]);
    expect(unknownAddresses(root, map)).toEqual(["pages/p.md: 0x2222222222222222222222222222222222222222 is in no deployment record"]);
  });

  test("the page of the map a link names by its file, and no other", () => {
    const page = { id: "b", entry: "dev", title: "B?", body: "", source: "docs/map/pages/b.md" };
    expect(pageAt("b.md", "docs/map/pages/a.md", [page])?.id).toBe("b");
    expect(pageAt("../b.md", "docs/map/pages/a.md", [page])).toBeUndefined();
  });

  test("a cell of a written table says its column, but the first", () => {
    expect(labelled("<table><thead><tr><th>Where</th><th>Who <b>can</b></th><th>For</th></tr></thead><tr><td>a</td><td>b</td><td></td></tr></table>")).toBe(
      '<div class="scroll"><table><thead><tr><th>Where</th><th>Who <b>can</b></th><th>For</th></tr></thead><tr><td>a</td><td data-label="Who can">b</td><td data-label="For"></td></tr></table></div>',
    );
  });

  test("a word people do not see on the screens, as a word", () => {
    expect(bannedWords("Your wallets and a signal, designed for safety")).toEqual(["wallet", "safe"]);
  });

  test("what a page must not hold, and not in a font's letters", () => {
    expect(leaks("on 10.1.2.3")).toEqual(["an IP address: 10.1.2.3"]);
    expect(leaks("open http://127.0.0.1:18331")).toEqual([]);
    expect(leaks(["see ", "home", "someone", "x"].join("/"))).toHaveLength(1);
    expect(leaks("write to a.b@example.com")).toHaveLength(1);
    expect(leaks(`0x${"ab".repeat(32)}`, SECRETS)).toHaveLength(1);
    expect(leaks("https://rpc.example/?apikey=0123456789", SECRETS)).toHaveLength(1);
    expect(leaks("url(data:font/woff2;base64,sk-abcdefghijklmnopqrstuvwx) 1.62.0")).toEqual([]);
  });

  test("a private string on the public page, however its text is written down", () => {
    expect(held("<p>The Bell\u00a0🔔 &amp; the door</p>", ["the bell 🔔", "Bell 🔔 & the", "a window"])).toEqual(["the bell 🔔", "Bell 🔔 & the"]);
  });

  test("a picture over its budget, a title that asks nothing and an arrow with no words", () => {
    const nodes = Array.from({ length: 16 }, (_, i) => node(`n${i}`));
    const view = { id: "v", _type: "element", title: "Group / The parts", tags: ["dev"], description: { txt: "All." }, nodes, edges: [{ source: "n0", target: "n1", label: "[...]" }], bounds: { width: 1300, height: 100 } } as unknown as View;
    const found = budgets(model({ views: { v: view } }), ["dev"]).errors.join("\n");
    for (const words of ["16 boxes", "1300 px wide", 'ending with "?"', "merges several relations"]) expect(found).toContain(words);
  });

  test("an arrow no import stands behind, and one that points the wrong way", () => {
    const elements = { "a.screen": element("a.screen", "apps/web/src/screen.ts"), "a.chain": element("a.chain", "apps/web/src/chain.ts") };
    const files = ["apps/web/src/screen.ts", "apps/web/src/chain.ts"];
    expect([...importEdges(root, model({ elements }), files)]).toEqual(["a.screen -> a.chain"]);
    const relations = { r: { source: { model: "a.chain" }, target: { model: "a.screen" } } } as unknown as Export["relations"];
    expect(unbacked(root, model({ elements, relations }), files)).toEqual(["a.chain → a.screen: no file of the first imports a file of the second; the import goes the other way"]);
  });

  test("that they are not run in a checkout, where every arrow would look wrong", () => {
    expect(() => tracked(root)).toThrow("run them in a checkout");
  });
});

describe("an entry in another language", () => {
  const config = { entries: [{ id: "people", title: "People", lead: "Who." }], kinds: { component: { name: "part" } }, tags: {}, strings: {} } as unknown as Config;
  const strings = ["boxes", "steps", "ways", "arrows", "docs", "swipe", "contents", "prev", "next", "legend", "arrow", "skip", "language"];
  config.strings = Object.fromEntries(strings.map((name) => [name, "Word"])) as unknown as Config["strings"];
  const view = { _type: "dynamic", id: "v", title: "G / What?", description: { md: "One\n  answer.\n\n- a [b](c.md)\n- d" }, nodes: [{ ...node("n"), title: "Box" }], edges: [{ source: "n", target: "n", label: "goes" }] } as unknown as View;
  const elements = { n: { ...element("n", ""), summary: { txt: "Does it" } } };
  const all: Item[] = [{ id: "v", entry: "people", group: "G", title: "What?", view }];
  const book = { People: "Люди", "Who.": "Кто.", part: "часть", Word: "Слово", G: "Г", "What?": "Что?", "One answer.": "Один ответ.", "a [b](c.md)": "а [б](c.md)", d: "д", Box: "Ящик", "Does it": "Делает", goes: "идёт" };
  const read = (words: Record<string, string>) => translated(config.entries[0]!, "ru", words, all, model({ elements }), config);

  test("says every word again, block by block, and nothing is wrong", () => {
    const { entry, items, problems } = read(book);
    expect(problems).toEqual([]);
    expect(entry).toMatchObject({ id: "people-ru", of: "people", lang: "ru", title: "Люди", kinds: { component: "часть" } });
    expect(items[0]).toMatchObject({ id: "v-ru", of: "v", entry: "people-ru", title: "Что?", view: { title: "Г / Что?", description: { md: "Один ответ.\n\n- а [б](c.md)\n- д" }, edges: [{ label: "идёт" }] } });
  });

  test("names a sentence with no words, one that nothing says, and one that lost its link", () => {
    const { goes: _, ...rest } = book;
    expect(read({ ...rest, went: "шёл", "a [b](c.md)": "а б" }).problems).toEqual(['other links than in "a [b](c.md)"', 'no words for "goes"', 'nothing says "went"']);
  });
});

describe("the contents", () => {
  const config = { entries: [{ id: "dev", title: "", lead: "" }] } as unknown as Config;
  const views = { v: { id: "v", title: "G / What?", tags: ["dev"], nodes: [], edges: [] } as unknown as View };
  const page = (id: string, after: string) => ({ id, after, entry: "dev", title: id, source: `${id}.md`, body: "" });

  test("place a page after the one it names, whichever file comes first", () => {
    expect(items(model({ views }), [page("last", "middle"), page("middle", "v")], config).map(({ id, group }) => `${group} ${id}`)).toEqual(["G v", "G middle", "G last"]);
  });

  test("refuse a page that names nothing, or two that name each other", () => {
    expect(() => items(model({ views }), [page("a", "gone")], config)).toThrow("a.md: after: gone names no view or page");
    expect(() => items(model({ views }), [page("a", "b"), page("b", "a")], config)).toThrow("names no view or page");
  });
});

/** A page built of a few made-up boxes with the real map's settings. */
const built = (over: Partial<Export>): string => {
  const options = { stamp: "", fonts: "", css: "", js: "", source: () => ({ root, base: BASE }), viewFile: (path: string) => path, uses: [], russian: {} };
  return render(model(over), [], readConfig(join(import.meta.dir, "../../docs/map")), options);
};

describe("the page", () => {
  const part = (id: string, kind: string, tags: string[] = []) => ({ ...element(id, ""), kind, tags }) as unknown as Element;
  const elements = { who: part("who", "person"), all: part("all", "system"), app: part("app", "app"), core: part("core", "contract", ["money"]) };
  const view = (id: string, entry: string, nodes: ViewNode[]) => ({ id, _type: "element", title: "G / What?", tags: [entry], bounds: { x: 0, y: 0, width: 400, height: 300 }, nodes, edges: [] }) as unknown as View;
  const frame = { ...node("all"), children: ["app", "core"] } as unknown as ViewNode;
  const page = () => built({ elements, views: { v: view("v", "people", [node("who"), frame, node("app"), node("core")]), w: view("w", "dev", [node("app")]) } });

  test("has the name every link inside it goes to, for a browser that runs no script", () => {
    const names = [...new Set([...page().matchAll(/href="#([^"]+)"/g)].map(([, name]) => name!))];
    expect(names).toEqual(expect.arrayContaining(["v", "v-ru", "w", "people", "dev"]));
    for (const name of names) expect(page()).toContain(`<noscript><a id="${name}"></a></noscript>`);
  });

  test("keeps an address written out on one line, but not one too long for a phone, and no other link", () => {
    const long = `a.b/${"far-".repeat(7)}off`;
    const said = { ...view("v", "dev", [node("app")]), description: { md: `[a.b/c-d](https://a.b/c-d), [${long}](https://${long}) or [a word](https://a.b/c-d)` } } as unknown as View;
    const links = built({ elements, views: { v: said } }).match(/<a [^>]*href="https:\/\/a\.b\/[^>]*>[^<]*/g)!;
    expect(links.map((link) => `${link.split(">")[1]} ${link.includes('class="address"')}`)).toEqual(["a.b/c-d true", `${long} false`, "a word false"]);
  });

  test("keeps a number with its percent and a word with the emoji after it, in a box too, and leaves code and tags alone", () => {
    const said = { ...view("v", "dev", [node("app")]), title: "G / A 👎?", description: { md: "Up to 1 % for [a 👎](b.md), or 👍 👎, `1 % 👎 or 👍`." } } as unknown as View;
    const html = built({ elements: { app: { ...elements.app, summary: { txt: "Takes 1 % and 👎" } } as unknown as Element }, views: { v: said } });
    expect(html).toMatch(/Up to 1\u00a0% for <a [^>]*>a\u00a0👎<\/a>, or\u00a0👍 👎, <code>1 % 👎 or 👍<\/code>\./);
    expect(html).toContain('<span class="sum">Takes 1\u00a0% and\u00a0👎</span>');
    expect(html).toContain('aria-label="A 👎?"');
  });

  test("gives each entry a key to the boxes that stand in its pictures, in its own words", () => {
    const key = (entry: string) => {
      const section = page().split(`data-page="${entry}"`)[1]!.split("</section>")[0]!;
      return [...section.split('<ul class="legend">')[1]!.matchAll(/<li>(.*?)<\/li>/g)].map(([, line]) => line!.replace(/<[^>]*>/g, "").trim());
    };
    expect(key("people")).toEqual([
      "person someone who uses aHand, or an agent acting for them",
      "aHand aHand itself, in a browser",
      "the contract holds rewards",
      "what the box at the tail does with the box at the head",
    ]);
    expect(key("dev")).toEqual([
      "web app runs in the browser",
      "what the box at the tail does with the box at the head",
      "⤵ opens the picture of what is inside a box; a press on the box itself shows its code and docs",
    ]);
  });
});

describe("a box", () => {
  test("opens its own words where one part stands in two places", () => {
    const box = (id: string, title: string) => ({ ...node(id), title, parent: "host", modelRef: "x" });
    const nodes = [{ ...node("host"), parent: null, children: ["host.a", "host.b"] }, box("host.a", "First"), box("host.b", "Second")];
    const view = { id: "v", _type: "deployment", title: "G / Where?", tags: ["dev"], nodes, edges: [] } as unknown as View;
    const page = built({ elements: { x: element("x", "") }, views: { v: view } });
    for (const [id, title] of [["host.a", "First"], ["host.b", "Second"]]) {
      expect(page).toContain(`data-el="${id}"`);
      expect(page).toContain(`<li data-row="${id}"><h3>${title} `);
    }
  });

  test("keeps the file's name of a path it has no room for", () => {
    expect(["apps/web", "contracts/src/AHandCore.sol", "contracts/src/AHandSignalsMeta.sol", "packages/sdk/src/bitsocial.ts"].map(ending)).toEqual(["apps/web", "contracts/src/AHandCore.sol", "…/src/AHandSignalsMeta.sol", "…/sdk/src/bitsocial.ts"]);
  });
});

describe("the words of an arrow", () => {
  const view = (length: number, frame?: number): View => {
    const box = (id: string, x: number) => ({ ...node(id), x, y: 0, width: 200, height: 100 });
    const nodes = [box("a", 0), box("b", 200 + length)] as ViewNode[];
    if (frame !== undefined) nodes.push({ ...node("frame"), children: ["b", "c"], x: 200 + frame, y: -50, width: 600, height: 200 } as unknown as ViewNode);
    const points = [[200, 50], [200 + length, 50]];
    return { _type: "element", id: "v", title: "V?", bounds: { x: 0, y: -60, width: 1000, height: 260 }, nodes, edges: [{ id: "e", source: "a", target: "b", label: "opens", points }] } as unknown as View;
  };
  const words = (of: View) => picture(of).arrows[0]!.label!;
  const line = (50 + 60) * 0.9 + 12;

  test("stand on a long arrow, and beside a short one, which they would hide", () => {
    expect(words(view(300)).y).toBeCloseTo(line);
    expect(Math.abs(words(view(60)).y - line)).toBeGreaterThanOrEqual(10);
  });

  test("are not cut by the side of a frame the arrow goes into", () => {
    const side = (200 + 150) * 0.9 + 12;
    expect(Math.abs(words(view(300, 150)).x - side)).toBeGreaterThan(23);
  });
});
