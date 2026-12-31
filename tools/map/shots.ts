/**
 * Pictures of every section of a built map, at a desktop and a phone width, and what the browser
 * measures on them: horizontal overflow, text that does not fit its box, labels that cross each
 * other or a box.
 *
 *   bun tools/map/shots.ts [OUT] [--into DIR]      # OUT holds index.html (docs/map/dist)
 *
 * Uses the Chromium of the repository's Playwright (`bunx playwright install chromium` once).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { chromium } from "@playwright/test";

import { MAP_DIR } from "./lib/project.ts";

export const WIDTHS = [
  { name: "desk", width: 1400, height: 900 },
  { name: "phone", width: 400, height: 800 },
] as const;

export interface Measure {
  page: string;
  width: string;
  scale: number;
  pageOverflow: number;
  clipped: string[];
  crossings: string[];
}

export async function shoot(out: string, into: string): Promise<{ measures: Measure[]; errors: string[] }> {
  const browser = await chromium.launch();
  const measures: Measure[] = [];
  const errors: string[] = [];
  try {
    for (const size of WIDTHS) {
      const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, hasTouch: size.name === "phone", isMobile: size.name === "phone" });
      const page = await context.newPage();
      page.on("pageerror", (error) => errors.push(`${size.name}: ${error.message}`));
      page.on("console", (message) => message.type() === "error" && errors.push(`${size.name}: ${message.text()}`));
      await page.goto(pathToFileURL(join(out, "index.html")).href);
      await page.evaluate(() => document.fonts.ready);
      const ids = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-page]")].map((el) => el.dataset.page!));
      mkdirSync(join(into, size.name), { recursive: true });
      for (const id of ids) {
        await page.evaluate((name) => {
          location.hash = name === "home" ? "" : name;
        }, id);
        await page.waitForTimeout(120);
        const measure = await page.evaluate((name) => {
          const section = document.querySelector(`[data-page="${name}"]`)!;
          const stage = section.querySelector<HTMLElement>(".stage");
          const scale = stage ? Number(/scale\(([\d.]+)\)/.exec(stage.style.transform)?.[1] ?? 1) : 1;
          const clipped = [...section.querySelectorAll<HTMLElement>(".box")]
            .filter((box) => box.scrollHeight > box.clientHeight + 1 || box.scrollWidth > box.clientWidth + 1)
            .map((box) => box.dataset.el ?? "?");
          const rect = (el: Element) => el.getBoundingClientRect();
          const inner = (el: Element) => rect(el.firstElementChild ?? el);
          const labels = [...section.querySelectorAll(".elabel, .slabel")];
          const boxes = [...section.querySelectorAll(".box:not(.lane)")];
          const cross = (a: DOMRect, b: DOMRect) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 3 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 3;
          const crossings: string[] = [];
          for (let i = 0; i < labels.length; i++) {
            const a = inner(labels[i]!);
            for (let j = i + 1; j < labels.length; j++) if (cross(a, inner(labels[j]!))) crossings.push(`label "${labels[i]!.textContent}" × label "${labels[j]!.textContent}"`);
            for (const box of boxes) if (cross(a, rect(box))) crossings.push(`label "${labels[i]!.textContent}" × box ${(box as HTMLElement).dataset.el}`);
          }
          return { scale, pageOverflow: document.documentElement.scrollWidth - window.innerWidth, clipped, crossings };
        }, id);
        measures.push({ page: id, width: size.name, ...measure });
        await page.screenshot({ path: join(into, size.name, `${id}.png`), fullPage: true });
      }
      await context.close();
    }
  } finally {
    await browser.close();
  }
  writeFileSync(join(into, "measures.json"), JSON.stringify({ measures, errors }, null, 1));
  return { measures, errors };
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const at = argv.indexOf("--into");
  const out = resolve(argv.find((a, i) => !a.startsWith("--") && (at < 0 || i !== at + 1)) ?? join(MAP_DIR, "dist"));
  const into = resolve(at >= 0 ? argv[at + 1]! : join(out, "shots"));
  const { measures, errors } = await shoot(out, into);
  const bad = measures.filter((m) => m.pageOverflow > 0 || m.clipped.length || m.crossings.length);
  for (const m of bad) process.stdout.write(`${m.width} ${m.page}: ${[m.pageOverflow > 0 ? `page overflows by ${m.pageOverflow}px` : "", m.clipped.length ? `clipped: ${m.clipped.join(", ")}` : "", ...m.crossings].filter(Boolean).join("; ")}\n`);
  for (const error of errors) process.stdout.write(`error ${error}\n`);
  process.stdout.write(`${measures.length} pictures in ${into}; ${bad.length} with findings, ${errors.length} script errors\n`);
}
