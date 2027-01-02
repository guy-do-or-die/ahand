/**
 * Pictures of every section of a built map, at a desktop and a phone width, and what the browser
 * measures on them: a page that scrolls sideways, text that does not fit its box, words that cross
 * each other, a box, an arrowhead or a drawing, a picture shrunk on a desktop, contents that a window
 * made wider does not show or moves the page for, a way Back that loses the reader's place, a link that
 * leaves the keyboard behind, an address that opens another section or its own below its top, a link past
 * the contents that leads elsewhere, a heading hidden under the line on top where no script runs.
 *
 *   bun tools/map/shots.ts [OUT] [--into DIR] [--only id,id] [--engine NAME]      # OUT holds index.html (docs/map/dist)
 *
 * Uses the Chromium of the repository's Playwright (`bunx playwright install chromium` once); --engine
 * takes firefox too, or webkit, Safari's engine.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { type Browser, chromium, firefox, type Locator, type Page, webkit } from "@playwright/test";

import { MAP_DIR } from "./lib/project.ts";

export const WIDTHS = [
  { name: "desk", width: 1400, height: 900 },
  { name: "phone", width: 400, height: 800 },
] as const;

/** A window lower than a small laptop's: the contents do not fit in it. */
const LOW = { name: "low", width: 1280, height: 560 };

const ENGINES = { chromium, firefox, webkit };

/** Pages open at once: each takes its own sections, so the pictures come sooner. */
const SIDE_BY_SIDE = 3;

export interface Measure {
  page: string;
  width: string;
  scale: number;
  pageOverflow: number;
  clipped: string[];
  crossings: string[];
}

/** What is wrong on a section, in words; nothing when it is fine. */
export function findings(m: Measure): string[] {
  return [
    ...(m.pageOverflow > 0 ? [`the page scrolls sideways by ${m.pageOverflow}px`] : []),
    ...(m.clipped.length ? [`text does not fit in ${m.clipped.join(", ")}`] : []),
    ...m.crossings,
    ...(m.width === "desk" && m.scale < 1 ? [`the picture is shrunk to ${m.scale.toFixed(2)}`] : []),
  ];
}

export async function shoot(
  out: string,
  into: string,
  { only = [], engine = "chromium" }: { only?: readonly string[]; engine?: keyof typeof ENGINES } = {},
): Promise<{ measures: Measure[]; errors: string[] }> {
  // In Chromium with real scrollbars, as a desktop shows them: they take width from the page.
  const browser = await ENGINES[engine].launch(engine === "chromium" ? { ignoreDefaultArgs: ["--hide-scrollbars"] } : {});
  const measures: Measure[] = [];
  const errors: string[] = [];
  const url = pathToFileURL(join(out, "index.html")).href;
  const open = async (size: { name: string; width: number; height: number }) => {
    const phone = size.name === "phone";
    // Playwright's Firefox plays no phone, only a window as narrow.
    const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, hasTouch: phone, isMobile: phone && engine !== "firefox" });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(`${size.name}: ${error.message}`));
    page.on("console", (message) => message.type() === "error" && errors.push(`${size.name}: ${message.text()}`));
    await page.goto(url);
    await page.evaluate(() => document.fonts.ready);
    return page;
  };
  try {
    const first = await open(WIDTHS[0]);
    const all = await first.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-page]")].map((el) => el.dataset.page!));
    await first.context().close();
    const ids = only.length ? all.filter((id) => only.includes(id)) : all;
    // Both widths at once: each in windows of its own.
    await Promise.all(WIDTHS.map(async (size) => {
      mkdirSync(join(into, size.name), { recursive: true });
      const found: Measure[] = [];
      await together(ids, () => open(size), async (page, id) => {
        await page.evaluate((name) => {
          location.hash = name === "home" ? "" : name;
        }, id);
        await page.waitForFunction((name) => document.querySelector(`[data-page="${name}"]`)?.classList.contains("on"), id);
        found.push({ page: id, width: size.name, ...(await page.evaluate(look, id)) });
        await page.screenshot({ path: join(into, size.name, `${id}.png`), fullPage: true });
      });
      measures.push(...found.sort((a, b) => ids.indexOf(a.page) - ids.indexOf(b.page)));
    }));
    errors.push(
      ...(await Promise.all([LOW, WIDTHS[1]].map((size) => addressed(ids, size.name, () => open(size), url)))).flat(),
      ...(await turned(await browser.newPage(), url)),
      ...(await returned(await browser.newPage(), url)),
      ...(await skipped(await browser.newPage(), url)),
      ...(await unscripted(browser, url)),
    );
  } finally {
    await browser.close();
  }
  writeFileSync(join(into, "measures.json"), JSON.stringify({ measures, errors }, null, 1));
  return { measures, errors };
}

/** Does `work` for each of `ids`: SIDE_BY_SIDE at once, every worker in a window of its own. */
async function together(ids: readonly string[], open: () => Promise<Page>, work: (page: Page, id: string) => Promise<void>): Promise<void> {
  const left = [...ids];
  await Promise.all(
    Array.from({ length: SIDE_BY_SIDE }, async () => {
      const page = await open();
      for (let id = left.shift(); id !== undefined; id = left.shift()) await work(page, id);
      await page.context().close();
    }),
  );
}

/**
 * A section opened by its address, as from a link someone sent: it is the one on screen, at its top, and
 * its line in the contents, where they stand open, is in sight. The last one, whose line is the furthest
 * down them, is loaded again too, and stays where it was read to.
 */
async function addressed(ids: readonly string[], name: string, open: () => Promise<Page>, url: string): Promise<string[]> {
  const wrong: string[] = [];
  await together(ids, open, async (page, id) => {
    // From an empty page: from the map itself only the #name would change, and nothing would load.
    await page.goto("about:blank");
    await page.goto(`${url}#${id}`);
    await page.evaluate(() => document.fonts.ready);
    const { on, down, seen } = await page.evaluate((name) => {
      const toc = document.querySelector(".toc")!.getBoundingClientRect();
      const line = document.querySelector(".toc details[open]")?.querySelector(`[data-link="${name}"]`)?.getBoundingClientRect();
      const inSight = !line || (line.height > 0 && line.top >= toc.top && line.bottom <= Math.min(toc.bottom, innerHeight));
      return { on: document.querySelector<HTMLElement>(".page.on")?.dataset.page, down: Math.round(scrollY), seen: inSight };
    }, id);
    const said = `${name}, ${id}`;
    if (on !== id) wrong.push(`${said}, by its address: ${on} opens`);
    if (down !== 0) wrong.push(`${said}, by its address: it opens ${down}px down`);
    if (!seen) wrong.push(`${said}, by its address: its line in the contents is out of sight`);
    if (id !== ids.at(-1)) return;
    const left = await page.evaluate(() => {
      scrollTo(0, 200);
      return Math.round(scrollY);
    });
    // Safari's engine writes the line down a moment after the page has come to rest.
    await page.waitForTimeout(500);
    await page.reload();
    await page.waitForTimeout(500);
    const again = await page.evaluate(() => ({ on: document.querySelector<HTMLElement>(".page.on")?.dataset.page, at: Math.round(scrollY) }));
    if (again.on !== id || Math.abs(again.at - left) > 1) wrong.push(`${said}, loaded again: ${again.on} at ${again.at}px, left at ${left}px`);
  });
  return wrong;
}

/**
 * A page opened at a phone's width and then made wider, as a tablet is when it is turned, and back: its
 * contents are shut when narrow, there when wide, and the page stays at its top. The last section: its
 * line is the one the contents have to scroll to.
 */
async function turned(page: Page, url: string): Promise<string[]> {
  const [desk, phone] = WIDTHS;
  const wrong: string[] = [];
  await page.setViewportSize({ width: phone.width, height: phone.height });
  await page.goto(url);
  await page.evaluate(() => {
    location.hash = [...document.querySelectorAll<HTMLElement>(".toc [data-link]")].at(-1)!.dataset.link!;
  });
  for (const size of [phone, LOW, phone, desk, phone]) {
    await page.setViewportSize({ width: size.width, height: size.height });
    // The page is told of its new width with the next frame.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    const there = await page.evaluate(() => [...document.querySelectorAll(".toc [data-link]")].some((link) => link.checkVisibility()));
    if (there !== (size !== phone)) wrong.push(`turned to ${size.width}px: the contents are ${there ? "open" : "gone"}`);
    const down = await page.evaluate(() => Math.round(scrollY));
    if (down !== 0) wrong.push(`turned to ${size.width}px: the page is ${down}px down`);
  }
  return wrong;
}

/**
 * The link past the contents, which shows itself to the keyboard: in the section's own language, and by
 * Enter and by a press alike the section stays, its first line clear of the line on top, its heading with
 * the keyboard on it.
 */
async function skipped(page: Page, url: string): Promise<string[]> {
  const wrong: string[] = [];
  for (const { name, width, height } of WIDTHS) {
    await page.setViewportSize({ width, height });
    await page.goto(url);
    const ids = await page.evaluate(() => [
      ...[...document.querySelectorAll<HTMLElement>("[data-tab]")].map((tab) => tab.dataset.tab!),
      [...document.querySelectorAll<HTMLElement>(".toc [data-link]")].at(-1)!.dataset.link!,
    ]);
    for (const id of ids) {
      for (const by of ["Enter", "a press"]) {
        await page.goto("about:blank");
        await page.goto(`${url}#${id}`);
        await page.keyboard.press("Tab");
        const said = `${name}, ${id}, past the contents by ${by}`;
        const link = await page.evaluate(() => {
          const stop = document.activeElement as HTMLElement;
          const { left, top, width, height } = stop.getBoundingClientRect();
          return { own: stop.matches(".skip") && stop.lang === document.querySelector<HTMLElement>(".page.on")!.lang, x: left + width / 2, y: top + height / 2 };
        });
        if (!link.own) {
          wrong.push(`${said}: the keyboard's first stop is not that link in the section's language`);
          continue;
        }
        if (by === "Enter") await page.keyboard.press("Enter");
        else await page.mouse.click(link.x, link.y);
        const { on, clear, held } = await page.evaluate(() => {
          const section = document.querySelector<HTMLElement>(".page.on")!;
          const first = section.querySelector(".crumb, h1")!.getBoundingClientRect();
          return { on: section.dataset.page, clear: first.top >= document.querySelector("header")!.getBoundingClientRect().bottom, held: document.activeElement === section.querySelector("h1") };
        });
        if (on !== id) wrong.push(`${said}: ${on} opens`);
        else if (!clear) wrong.push(`${said}: its first line is under the line on top`);
        else if (!held) wrong.push(`${said}: the keyboard is not on its heading`);
      }
    }
  }
  return wrong;
}

/** Without a script a link goes to its section's name: its heading stands below the line on top, whatever that line's height. */
async function unscripted(browser: Browser, url: string): Promise<string[]> {
  const wrong: string[] = [];
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  for (const { name, width, height } of WIDTHS) {
    await page.setViewportSize({ width, height });
    await page.goto(url);
    const link = page.locator(".questions a").first();
    const id = (await link.getAttribute("href"))!.slice(1);
    await page.goto(`${url}#${id}`);
    const line = (await page.locator("header").boundingBox())!;
    const heading = (await page.locator(`[data-page="${id}"] h1`).boundingBox())!;
    if (heading.y < line.y + line.height || heading.y > height) wrong.push(`${name}, no script, ${id}: its heading is at ${Math.round(heading.y)}px, the line on top ends at ${Math.round(line.y + line.height)}px`);
  }
  await context.close();
  return wrong;
}

/**
 * The way a reader goes: a question low in a long list, in a phone's contents or in the card a box
 * opens, its answer, and Back. The answer opens at its top and takes the keyboard with it, and Back
 * returns to the line and the link it was left at; a card is shut by then, so to the box that opened it.
 */
async function returned(page: Page, url: string): Promise<string[]> {
  const wrong: string[] = [];
  const on = (id: string) => page.waitForFunction((name) => document.querySelector(`[data-page="${name}"]`)?.classList.contains("on"), id);
  // The browser puts a line back a moment after the section has changed.
  const at = () => page.evaluate(() => new Promise<number>((done) => setTimeout(() => requestAnimationFrame(() => done(Math.round(scrollY))), 60)));
  const listed = page.locator(".page.on .questions a").last();
  const contents = page.locator(".toc li a:visible").last();
  /** Presses Enter on `way`, a link in the section `from`, and goes Back, where the keyboard has to be on `kept`. */
  const follow = async (name: string, from: string, way: Locator, kept = way) => {
    const left = await at();
    // The elements themselves: the contents a link stands in may be shut after Back.
    const [link, stop] = [(await way.elementHandle())!, (await kept.elementHandle())!];
    await link.evaluate((el) => (el as HTMLElement).focus({ preventScroll: true }));
    await page.keyboard.press("Enter");
    await page.waitForFunction((id) => !document.querySelector(`[data-page="${id}"]`)!.classList.contains("on"), from);
    const top = await at();
    const inside = await page.evaluate(() => document.querySelector(".page.on")!.contains(document.activeElement));
    const said = `${name}, from ${from} to ${await page.evaluate(() => location.hash || "the start")}`;
    if (top !== 0) wrong.push(`${said}: it opens ${top}px down`);
    if (!inside) wrong.push(`${said}: the keyboard is not taken there`);
    await page.goBack();
    await on(from);
    const back = await at();
    if (Math.abs(back - left) > 1) wrong.push(`${said} and Back: at ${back}px, left at ${left}px`);
    if (!(await stop.evaluate((el) => el === document.activeElement))) wrong.push(`${said} and Back: the keyboard is not where it was`);
    return left;
  };
  // A box whose card has a link to another section.
  const boxed = () => page.evaluate(() => {
    for (const section of document.querySelectorAll<HTMLElement>("[data-page]")) {
      for (const button of section.querySelectorAll(".box .open")) {
        const { el } = button.closest<HTMLElement>(".box")!.dataset;
        if (section.querySelector(`[data-row="${CSS.escape(el!)}"] a[href^="#"]`)) return { from: section.dataset.page!, el: el! };
      }
    }
    return undefined;
  });
  for (const { name, width, height } of WIDTHS) {
    await page.setViewportSize({ width, height });
    await page.goto(url);
    const entries = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-tab]")].map((tab) => tab.dataset.tab!));
    for (const entry of entries) {
      await page.evaluate((id) => {
        location.hash = id;
      }, entry);
      await on(entry);
      for (const way of name === "phone" ? [listed, page.locator(".brand"), contents] : [listed]) {
        if (way === contents) await page.locator(".toc summary").click();
        else await listed.scrollIntoViewIfNeeded();
        await page.evaluate(() => scrollBy(0, 40));
        if ((await follow(name, entry, way)) === 0) wrong.push(`${name}, from ${entry}: the list is too short to tell`);
      }
    }
    const card = await boxed();
    if (!card) continue;
    await page.evaluate((id) => {
      location.hash = id;
    }, card.from);
    await on(card.from);
    const button = page.locator(`.page.on .box[data-el="${card.el}"] .open`);
    await button.focus();
    await page.keyboard.press("Enter");
    await follow(`${name}, out of the card of ${card.el}`, card.from, page.locator('.pop a[href^="#"]').first(), button);
  }
  return wrong;
}

/** Runs in the page: measures the section `name`, which is the one on screen. */
function look(name: string): Omit<Measure, "page" | "width"> {
  const section = document.querySelector(`[data-page="${name}"]`)!;
  const shown = (el: Element) => el.getClientRects().length > 0;
  const stage = [...section.querySelectorAll<HTMLElement>(".stage")].find(shown);
  const scale = stage ? Number(/scale\(([\d.]+)\)/.exec(stage.style.transform)?.[1] ?? 1) : 1;
  const boxes = [...section.querySelectorAll<HTMLElement>(".box")].filter(shown);
  const clipped = boxes.filter((box) => box.scrollHeight > box.clientHeight + 1 || box.scrollWidth > box.clientWidth + 1).map((box) => box.dataset.el ?? "?");
  const rect = (el: Element) => el.getBoundingClientRect();
  const cross = (a: DOMRect, b: DOMRect, by = 3) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > by && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > by;
  const words = [...section.querySelectorAll<HTMLElement>(".says")].filter(shown);
  const heads = [...section.querySelectorAll(".stage polygon")].filter(shown);
  const crossings: string[] = [];
  words.forEach((label, i) => {
    for (const other of words.slice(i + 1)) if (cross(rect(label), rect(other))) crossings.push(`"${label.textContent}" crosses "${other.textContent}"`);
    for (const box of boxes) if (box.closest(".stage") && cross(rect(label), rect(box))) crossings.push(`"${label.textContent}" lies on ${box.dataset.el}`);
    if (heads.some((head) => cross(rect(label), rect(head), 1))) crossings.push(`"${label.textContent}" hides an arrowhead`);
  });
  // A drawing beside words, as in a key: Safari gives one with no size of its own the whole row.
  for (const drawing of [...section.querySelectorAll("svg")].filter(shown)) {
    for (const node of drawing.parentElement!.childNodes) {
      const beside = document.createRange();
      beside.selectNodeContents(node);
      if (node instanceof Text && node.data.trim() && cross(rect(drawing), beside.getBoundingClientRect())) crossings.push(`a drawing lies on "${node.data.trim()}"`);
    }
  }
  return { scale, pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, clipped, crossings };
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const at = argv.indexOf("--into");
  const some = argv.indexOf("--only");
  const by = argv.indexOf("--engine");
  const engine = by >= 0 ? argv[by + 1]! : "chromium";
  if (!(engine in ENGINES)) throw new Error(`--engine is one of ${Object.keys(ENGINES).join(", ")}`);
  const values = new Set([at, some, by].filter((i) => i >= 0).map((i) => i + 1));
  const out = resolve(argv.find((a, i) => !a.startsWith("--") && !values.has(i)) ?? join(MAP_DIR, "dist"));
  const into = resolve(at >= 0 ? argv[at + 1]! : join(out, "shots"));
  const { measures, errors } = await shoot(out, into, {
    only: some >= 0 ? argv[some + 1]!.split(",") : [],
    engine: engine as keyof typeof ENGINES,
  });
  const bad = measures.filter((m) => findings(m).length);
  for (const m of bad) process.stdout.write(`${m.width} ${m.page}: ${findings(m).join("; ")}\n`);
  for (const error of errors) process.stdout.write(`error ${error}\n`);
  process.stdout.write(`${measures.length} pictures in ${into}; ${bad.length} with findings, ${errors.length} script errors\n`);
  process.exitCode = bad.length || errors.length ? 1 : 0;
}
