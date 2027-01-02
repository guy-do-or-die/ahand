/**
 * The map's promises, as checks. Those that need only the sources run in the gate (`test:docs`);
 * those that need the laid-out views run in `bun tools/map/check.ts`, which installs LikeC4.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { type Element, type Export, type View, heading, list, text } from "./export.ts";
import { type Page, pages } from "./project.ts";
import { esc } from "./render.ts";

/** What one view may hold and still be read without zooming at 1400 × 900. */
export const BUDGET = {
  /** Boxes (groups not counted): more than `boxes` fails, more than `boxesWarn` warns. */
  boxes: 15,
  boxesWarn: 12,
  /** Arrows. */
  arrows: 20,
  /** The laid-out picture, in LikeC4's units: at the page's scale it fits beside the contents at 1400 px, and stands on one screen or a little over. */
  width: 1200,
  height: 900,
  title: 30,
  summary: 90,
  label: 48,
  step: 64,
  question: 62,
  /** Steps of one flow, and who takes part in it: a lane each across the page. */
  steps: 12,
  lanes: 7,
} as const;

/** The words the app never shows people, form by form as its words guard has them, and Core's name, which is for the lens. */
export const PEOPLE_BANNED: [string, RegExp][] = [
  ["wallet", /\bwallets?\b/i],
  ["gas", /\bgas\b/i],
  ["transaction", /\btransactions?\b/i],
  ["sign", /\b(sign|signs|signed|signing|signature|signatures|signer|signers)\b/i],
  ["escrow", /\bescrows?\b/i],
  ["custody", /\b(custody|custodial|custodian)\b/i],
  ["donation", /\b(donations?|donate|donated)\b/i],
  ["bounty", /\b(bounty|bounties)\b/i],
  ["fee", /\bfees?\b/i],
  ["pot", /\bpots?\b/i],
  ["pocket", /\bpockets?\b/i],
  ["hop", /\bhops?\b/i],
  ["recipient", /\brecipients?\b/i],
  ["safe", /\bsafe(ly|ty)?\b/i],
  ["core", /\bcore\b/i],
];

/** `code` and `docs` are shown; `owns` names the rest of a part's files; `notes` are a step's. */
const PATHS = ["code", "docs", "owns", "notes"] as const;

export interface Claim {
  file: string;
  key: string;
  path: string;
}

/** Every path the sources name under these keys. */
export function claims(dir: string, keys: readonly string[] = PATHS): Claim[] {
  const out: Claim[] = [];
  const named = new RegExp(`\\b(${keys.join("|")})\\s+(\\[[^\\]]*\\]|'[^']*'|"[^"]*")`, "g");
  for (const file of sourceFiles(dir)) {
    const body = readFileSync(join(dir, file), "utf8").replace(/^\s*\/\/.*$/gm, "");
    for (const [, key, value] of body.matchAll(named)) {
      for (const [, single, double] of value!.matchAll(/'([^']*)'|"([^"]*)"/g)) {
        for (const path of (single ?? double)!.split(/\s+/).filter(Boolean)) out.push({ file, key: key!, path });
      }
    }
  }
  return out;
}

export function sourceFiles(dir: string, at = ""): string[] {
  const here = join(dir, at);
  if (!existsSync(here)) return [];
  return readdirSync(here, { withFileTypes: true }).flatMap((entry) => {
    const path = at ? `${at}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return entry.name === "node_modules" || entry.name === "dist" ? [] : sourceFiles(dir, path);
    return /\.(c4|md)$/.test(entry.name) ? [path] : [];
  });
}

export function missingPaths(root: string, dir: string, keys?: readonly string[]): string[] {
  return claims(dir, keys)
    .filter((claim) => !existsSync(join(root, claim.path.replace(/[#:].*$/, ""))))
    .map((claim) => `${claim.file}: ${claim.key} '${claim.path}' does not exist`);
}

/** The links of the views (`link … 'words'`), and every address that starts as one of `bases` does: each must lead to a file. */
export function brokenLinks(dir: string, bases: readonly (readonly [base: string, root: string])[]): string[] {
  const out: string[] = [];
  const missing = (file: string, link: string, path: string) => {
    if (!existsSync(path.replace(/#.*$/, ""))) out.push(`${file}: ${link} does not exist`);
  };
  for (const file of sourceFiles(dir)) {
    const body = readFileSync(join(dir, file), "utf8");
    if (file.endsWith(".c4")) for (const [, link] of body.matchAll(/^\s*link\s+(\.[^\s']*)/gm)) missing(file, link!, resolve(dir, dirname(file), link!));
    for (const [link] of body.matchAll(/https:\/\/[^\s'"<>)\]]+/g)) {
      const at = bases.find(([base]) => link.startsWith(base));
      if (at) missing(file, link, join(at[1], decodeURI(link.slice(at[0].length))));
    }
  }
  return out;
}

/** The links of a built page: each leads to one of its sections, to a file of a repository, or out by https. */
export function deadLinks(page: string, bases: readonly (readonly [base: string, root: string])[]): string[] {
  const sections = new Set([...page.matchAll(/ data-page="([^"]+)"/g)].map(([, id]) => `#${id}`));
  const good = (link: string) => {
    if (link.startsWith("#")) return link === "#" || sections.has(link);
    const at = bases.find(([base]) => link.startsWith(base));
    return at ? existsSync(join(at[1], decodeURI(link.slice(at[0].length)).replace(/#.*$/, ""))) : link.startsWith("https://");
  };
  const links = new Set([...page.matchAll(/<a [^>]*?href="([^"]*)"/g)].map(([, link]) => link!.replace(/&amp;/g, "&")));
  return [...links].filter((link) => !good(link)).map((link) => `${link} leads nowhere`);
}

/** The parts of the repository the map must show (or `excluded.txt` must name, with a reason). */
export function units(root: string): string[] {
  const dirs = (parent: string) =>
    existsSync(join(root, parent))
      ? readdirSync(join(root, parent), { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && entry.name !== "node_modules")
          .map((entry) => `${parent}/${entry.name}`)
      : [];
  const files = (parent: string, ext: string) =>
    existsSync(join(root, parent))
      ? readdirSync(join(root, parent))
          .filter((name) => name.endsWith(ext) && statSync(join(root, parent, name)).isFile())
          .map((name) => `${parent}/${name}`)
      : [];
  return [...dirs("apps"), ...dirs("packages"), ...dirs("infra"), ...files("contracts/src", ".sol"), ...files(".github/workflows", ".yml"), "contracts/script", "contracts/deployments", "contracts/exit", "contracts/test", "tools", "tests", "docs"];
}

/** `bun run X` and `bun FILE` commands written in the map, each against the scripts and files there are. */
export function unknownCommands(root: string, dir: string): string[] {
  const scripts = (folder: string) => {
    const file = join(root, folder, "package.json");
    return existsSync(file) ? Object.keys((JSON.parse(readFileSync(file, "utf8")) as { scripts?: Record<string, string> }).scripts ?? {}) : [];
  };
  const out: string[] = [];
  for (const file of sourceFiles(dir)) {
    const body = readFileSync(join(dir, file), "utf8");
    for (const [, folder, name] of body.matchAll(/\bbun run (?:--cwd (\S+) )?([\w-]+(?::[\w-]+)*)/g)) {
      if (!scripts(folder ?? "").includes(name!)) out.push(`${file}: \`bun run ${folder ? `--cwd ${folder} ` : ""}${name}\` is no script`);
    }
    for (const [, path] of body.matchAll(/\bbun ([\w./-]+\.ts)\b/g)) if (!existsSync(join(root, path!))) out.push(`${file}: \`bun ${path}\` names no file`);
  }
  return out;
}

/** `excluded.txt`: `path  # reason`, one a line. */
export function excluded(dir: string): Map<string, string> {
  const file = join(dir, "excluded.txt");
  const out = new Map<string, string>();
  if (!existsSync(file)) return out;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const [path, ...reason] = line.split("#");
    if (path!.trim()) out.set(path!.trim(), reason.join("#").trim());
  }
  return out;
}

/** A unit is covered when a box's code is that folder or file, or lies inside it. */
export function uncovered(root: string, dir: string): string[] {
  const named = claims(dir)
    .filter((claim) => claim.key === "code" || claim.key === "owns")
    .map((claim) => claim.path.replace(/\/$/, ""));
  const skip = excluded(dir);
  return units(root)
    .filter((unit) => !skip.has(unit))
    .filter((unit) => !named.some((path) => path === unit || path.startsWith(`${unit}/`)))
    .map((unit) => `${unit} is on no box's \`code\` and not in docs/map/excluded.txt`)
    .concat([...skip].filter(([path, reason]) => !existsSync(join(root, path)) || !reason).map(([path, reason]) => `excluded.txt: ${path}${reason ? " does not exist" : " gives no reason"}`));
}

/** Addresses written in the map must be those of the deployment records. */
export function unknownAddresses(root: string, dir: string): string[] {
  const records = join(root, "contracts/deployments");
  const known = new Set<string>();
  for (const name of readdirSync(records)) {
    if (!name.endsWith(".json")) continue;
    for (const [address] of readFileSync(join(records, name), "utf8").matchAll(/0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/g)) known.add(address.toLowerCase());
  }
  const out: string[] = [];
  for (const file of sourceFiles(dir)) {
    for (const [address] of readFileSync(join(dir, file), "utf8").matchAll(/0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/g)) {
      if (!known.has(address.toLowerCase())) out.push(`${file}: ${address} is in no deployment record`);
    }
  }
  return out;
}

/** The turns inside the map (`[words](#id)`) of pages and views, and the page a page says it follows. */
export function brokenTurns(model: Export, written: readonly Page[], entries: readonly string[]): string[] {
  const ids = new Set([...entries, ...Object.keys(model.views), ...written.map((page) => page.id)]);
  const lost = (where: string, words: string) => [...words.matchAll(/\]\(#([^)]*)\)/g)].filter(([, id]) => !ids.has(id!)).map(([, id]) => `${where}: #${id} is no picture or page of the map`);
  return written.flatMap((page) => [
    ...lost(page.id, page.body),
    ...(page.after && !ids.has(page.after) ? [`${page.id}: it comes after ${page.after}, which does not exist`] : []),
    ...(entries.includes(page.entry) ? [] : [`${page.id}: ${page.entry} is no entry`]),
  ]).concat(Object.values(model.views).flatMap((view) => lost(view.id, text(view.description))));
}

/** The words of the people's pages, held to the same list as their pictures. */
export function peoplePages(extra?: string): string[] {
  return pages(extra)
    .filter((page) => page.entry === "people")
    .flatMap((page) => {
      const words = `${page.title}\n${page.body}`.replace(/`[^`]*`|\]\([^)]*\)/g, " ");
      const found = bannedWords(words);
      return found.length ? [`${page.source}: "${found.join(", ")}"`] : [];
    });
}

export function bannedWords(value: string): string[] {
  return PEOPLE_BANNED.filter(([, form]) => form.test(value)).map(([word]) => word);
}

/** Every text people's views show, held to the glossary's words. */
export function peopleWords(model: Export): string[] {
  const out: string[] = [];
  for (const view of Object.values(model.views).filter((v) => v.tags?.includes("people"))) {
    const shown: [string, string][] = [
      ["group", heading(view).group],
      ["question", heading(view).title],
      ["answer", text(view.description)],
      ...view.nodes.flatMap((node): [string, string][] => {
        const element = model.elements[node.modelRef ?? node.id];
        // A group shows its name only.
        if (node.children.length > 0) return node.children.length > 1 ? [[`group ${node.id}`, node.title]] : [];
        return [
          [`box ${node.id}`, node.title],
          [`box ${node.id}`, text(node.description) || text(element?.summary)],
          [`box ${node.id}`, node.technology ?? element?.technology ?? ""],
        ];
      }),
      ...view.edges.map((edge): [string, string] => [`arrow ${edge.source} → ${edge.target}`, `${edge.label ?? ""} ${text(edge.description)}`]),
    ];
    for (const [where, value] of shown) {
      const found = bannedWords(value);
      if (found.length) out.push(`${view.id} ${where}: "${found.join(", ")}" in "${value.slice(0, 80)}"`);
    }
  }
  return out;
}

export interface Report {
  errors: string[];
  warnings: string[];
}

/** Readability and completeness of the laid-out views. */
export function budgets(model: Export, entries: readonly string[]): Report {
  const errors: string[] = [];
  const warnings: string[] = [];
  const views: View[] = Object.values(model.views);
  for (const view of views) {
    const where = view.id;
    if (where === "index" && !view.tags?.length) continue;
    const question = heading(view).title;
    if (!view.tags?.some((tag) => entries.includes(tag))) errors.push(`${where}: no entry tag (${entries.map((e) => `#${e}`).join(", ")})`);
    if (!question.endsWith("?")) errors.push(`${where}: a view's title is the question it answers, ending with "?"`);
    if (question.length > BUDGET.question) errors.push(`${where}: the question is over ${BUDGET.question} characters`);
    if (!text(view.description)) errors.push(`${where}: no answer (description)`);
    const boxes = view.nodes.filter((n) => n.children.length === 0);
    const dynamic = view._type === "dynamic";
    if (boxes.length > BUDGET.boxes) errors.push(`${where}: ${boxes.length} boxes, at most ${BUDGET.boxes}`);
    else if (boxes.length > BUDGET.boxesWarn) warnings.push(`${where}: ${boxes.length} boxes`);
    if (view._type === "deployment") {
      // Drawn as a grid of places, so only the count matters.
    } else if (dynamic) {
      if (view.edges.length > BUDGET.steps) errors.push(`${where}: ${view.edges.length} steps, at most ${BUDGET.steps}`);
      if (boxes.length > BUDGET.lanes) errors.push(`${where}: ${boxes.length} participants, at most ${BUDGET.lanes}`);
    } else {
      if (view.edges.length > BUDGET.arrows) errors.push(`${where}: ${view.edges.length} arrows, at most ${BUDGET.arrows}`);
      if (view.bounds.width > BUDGET.width) errors.push(`${where}: ${view.bounds.width} px wide, at most ${BUDGET.width}`);
      if (view.bounds.height > BUDGET.height) errors.push(`${where}: ${view.bounds.height} px tall, at most ${BUDGET.height}`);
      if (boxes.length > 1 && view.edges.length === 0) warnings.push(`${where}: boxes and no arrows`);
    }
    for (const node of boxes) {
      const element: Element | undefined = model.elements[node.modelRef ?? node.id];
      const summary = text(node.description) || text(element?.summary);
      if (node.title.length > BUDGET.title) errors.push(`${where}: title "${node.title}" is over ${BUDGET.title} characters`);
      if (!element) continue;
      if (!summary) errors.push(`${where}: ${node.id} has no summary`);
      else if (summary.length > BUDGET.summary && !dynamic) errors.push(`${where}: summary of ${node.id} is ${summary.length} characters, at most ${BUDGET.summary}`);
    }
    for (const edge of view.edges) {
      const label = edge.label ?? "";
      const max = dynamic ? BUDGET.step : BUDGET.label;
      if (!label) errors.push(`${where}: an arrow ${edge.source} → ${edge.target} says nothing`);
      else if (label === "[...]") errors.push(`${where}: arrow ${edge.source} → ${edge.target} merges several relations: give it words (include … with { title })`);
      else if (label.length > max) errors.push(`${where}: label "${label}" is over ${max} characters`);
    }
  }
  return { errors, warnings };
}

/** Elements on no view and with no code, so not in the table of parts either: written and never shown. */
export function unshown(model: Export): string[] {
  const shown = new Set(Object.values(model.views).flatMap((view) => view.nodes.map((n) => n.modelRef ?? n.id)));
  return Object.values(model.elements)
    .filter((element) => !shown.has(element.id) && list(element, "code").length === 0)
    .map((element) => element.id);
}

/** What no page may carry, the private one neither. */
export const SECRETS: [string, RegExp][] = [
  ["a private key or a hash as long as one", /\b0x[0-9a-f]{64}\b/i],
  ["a private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----|\bnsec1[0-9a-z]{20,}/],
  ["an access key", /\bsk-[\w-]{16,}|\bgh[oprsu]_[A-Za-z0-9]{20,}|\bgithub_pat_\w{20,}|\bAKIA[0-9A-Z]{16}\b|\beyJ[\w-]{20,}\.[\w-]{20,}/],
  ["an access key in an address", /[?&](?:api_?key|key|token|secret|access_token)=[\w-]{8,}/i],
];

/** What the public page must not carry besides. */
export const LEAKS: [string, RegExp][] = [
  ...SECRETS,
  // The reader's own computer is nobody's address.
  ["an IP address", /(?<![\d.])(?!127\.0\.0\.1(?![\d.]))(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\d.])/],
  ["a home folder", /\/(?:home|Users)\/[a-z_][\w.-]*/i],
  ["an e-mail address", /[\w.+-]+@[a-z0-9-]+\.(?:com|org|net|io|dev|in|xyz)\b/i],
];

export function leaks(page: string, of = LEAKS): string[] {
  // A font carried as data is base64: its letters can look like anything.
  const readable = page.replace(/url\(data:[^)]*\)/g, "url()");
  return of.flatMap(([what, pattern]) => {
    const found = pattern.exec(readable);
    return found ? [`${what}: ${found[0]}`] : [];
  });
}

/** Strings only the private model holds, which the public page must not show. */
export function privateStrings(full: Export, open: Export): string[] {
  const own = Object.values(full.elements).filter((element) => !open.elements[element.id]);
  const titles = own.map((element) => element.title);
  const ownViews = Object.values(full.views).filter((view) => !open.views[view.id]);
  return [...new Set([...titles, ...own.map((e) => text(e.summary)), ...ownViews.map((v) => v.title ?? "")].filter((value) => value.length >= 12))];
}

/** Those of `values` the page holds, as its text has them: escaped, with a space a line does not break at. */
export function held(page: string, values: readonly string[]): string[] {
  const read = page.replaceAll("\u00a0", " ").toLowerCase();
  return values.filter((value) => [value, esc(value)].some((said) => read.includes(said.toLowerCase())));
}

export function paths(element: Element): string[] {
  return [...list(element, "code"), ...list(element, "docs")];
}
