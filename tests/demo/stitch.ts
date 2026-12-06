/**
 * Puts the personas' videos of one run side by side into one file (ffmpeg's hstack), each persona's
 * pages on one timeline (overlay), so a demo
 * recorded headless reads like the live show: one phone per persona, in the scenario's order, with a
 * dark gutter between the phones and around them, so each reads as its own screen. Before the phones,
 * a title card of a few seconds: the scenario's short title and its pitch (card.json, written by
 * play.ts in the show's language), drawn by the Playwright browser in the app's own font.
 *
 *   bun tests/demo/stitch.ts <test result folder> [out.mp4]
 *
 * The folder is the one Playwright wrote for a test run with DEMO_VIDEO=1; it holds video-<persona>/.
 * Needs a full ffmpeg on PATH (Playwright's own build only encodes VP8/VP9).
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { chromium } from "@playwright/test";

const dir = resolve(process.argv[2] ?? "");
const out = resolve(process.argv[3] ?? join(dir, "demo.mp4"));
/** The scenario's persona order (personas.txt, written by play.ts); without it, the order the pages started in. */
const order = existsSync(join(dir, "personas.txt")) ? readFileSync(join(dir, "personas.txt"), "utf8").split("\n").filter(Boolean) : [];
const rank = (folder: string) => {
  const at = order.indexOf(folder.slice("video-".length));
  return at < 0 ? order.length : at;
};
const folders = readdirSync(dir)
  .filter((name) => name.startsWith("video-"))
  .sort((a, b) => rank(a) - rank(b) || startOf(a) - startOf(b));
if (folders.length === 0) throw new Error(`no video-<persona> folders in ${dir}: run with DEMO_VIDEO=1`);

/** A page's video: where it is, and when it started (its file's last write minus its length). */
interface Clip {
  file: string;
  start: number;
}

function seconds(file: string): number {
  const probe = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" });
  const value = Number(probe.stdout.trim());
  // Without a length the page could not be placed on the timeline: stop rather than guess.
  if (probe.status !== 0 || probe.stdout.trim() === "" || !Number.isFinite(value)) throw new Error(`ffprobe could not read the length of ${file}${probe.stderr ? `: ${probe.stderr.trim()}` : ""}`);
  return value;
}

/**
 * A persona's pages, oldest first. A persona may open a second page (exit.html in exit-thank): each
 * page has its own video, so they are laid on one timeline and the newer page covers the older
 * while it is open.
 */
function clipsOf(folder: string): Clip[] {
  return readdirSync(join(dir, folder))
    .filter((f) => f.endsWith(".webm"))
    .map((f) => join(dir, folder, f))
    .map((file) => ({ file, start: Bun.file(file).lastModified / 1000 - seconds(file) }))
    .sort((a, b) => a.start - b.start);
}

/** When a persona's first page started: the order without personas.txt, the earliest first. */
function startOf(folder: string): number {
  return clipsOf(folder)[0]?.start ?? 0;
}

/** The gutter between two phones and the margin around them, in pixels (even, for yuv420p), and its colour. */
const GUTTER = 20;
const GUTTER_COLOR = "0x16181d";
/** How long the title card stands before the phones. */
const CARD_SECONDS = 3.5;

const inputs: string[] = [];
const chains: string[] = [];
const outs: string[] = [];
folders.forEach((folder, p) => {
  const clips = clipsOf(folder);
  const first = clips[0]!.start;
  let label = "";
  clips.forEach((clip, j) => {
    const at = inputs.push(clip.file) - 1;
    const offset = Math.max(0, clip.start - first).toFixed(3);
    chains.push(`[${at}:v]setpts=PTS-STARTPTS+${offset}/TB[p${p}c${j}]`);
    if (j === 0) label = `p${p}c0`;
    else {
      chains.push(`[${label}][p${p}c${j}]overlay=eof_action=pass[p${p}o${j}]`);
      label = `p${p}o${j}`;
    }
  });
  // Each phone gets the gutter on its left; the last one also on its right, below.
  chains.push(`[${label}]pad=w=iw+${GUTTER}:h=ih:x=${GUTTER}:y=0:color=${GUTTER_COLOR}[p${p}]`);
  outs.push(`[p${p}]`);
});
const row = outs.length > 1 ? `${outs.join("")}hstack=inputs=${outs.length}[row]` : `${outs[0]}copy[row]`;
// The right edge, top and bottom margins; width and height rounded up to even for libx264's yuv420p.
const frame = `[row]pad=w='ceil((iw+${GUTTER})/2)*2':h='ceil((ih+${2 * GUTTER})/2)*2':x=0:y=${GUTTER}:color=${GUTTER_COLOR}[v]`;
const inputArgs = inputs.flatMap((f) => ["-i", f]);
const parts = [...chains, row, frame];
const card = await titleCard();
if (card) {
  // The card's still picture for CARD_SECONDS, then the phones, at the recorder's 25 frames a second.
  inputArgs.push("-loop", "1", "-framerate", "25", "-t", String(CARD_SECONDS), "-i", card);
  parts[parts.length - 1] = frame.replace(/\[v\]$/, "[phones]");
  parts.push(`[${inputs.length}:v]fps=25,format=yuv420p,setsar=1[card]`, `[phones]fps=25,format=yuv420p,setsar=1[main]`, `[card][main]concat=n=2:v=1:a=0[v]`);
}
const filter = parts.join(";");
const run = spawnSync("ffmpeg", ["-y", "-loglevel", "error", ...inputArgs, "-filter_complex", filter, "-map", "[v]", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "26", out], { stdio: "inherit" });
if (run.status !== 0) process.exit(run.status ?? 1);
console.log(`${out} (${folders.map((f) => f.slice(6)).join(" | ")})`);

/**
 * The title card as a picture the size of the stitched frame (card.json in the folder; none
 * without it): the short title large, the pitch under it, on the gutter's dark.
 */
async function titleCard(): Promise<string | undefined> {
  const at = join(dir, "card.json");
  if (!existsSync(at)) return undefined;
  const { title, pitch } = JSON.parse(readFileSync(at, "utf8")) as { title: string; pitch: string };
  const probe = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", clipsOf(folders[0]!)[0]!.file], { encoding: "utf8" });
  const [w, h] = probe.stdout.trim().split(",").map(Number) as [number, number];
  if (!(w > 0 && h > 0)) throw new Error(`ffprobe could not read the size of ${folders[0]}`);
  // The stitched frame's size: the phones, the gutters, rounded up to even as the frame filter does.
  const width = Math.ceil((folders.length * (w + GUTTER) + GUTTER) / 2) * 2;
  const height = Math.ceil((h + 2 * GUTTER) / 2) * 2;
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
${fontFaces()}
html, body { margin: 0; width: ${width}px; height: ${height}px; background: #${GUTTER_COLOR.slice(2)}; }
body { display: flex; flex-direction: column; justify-content: center; box-sizing: border-box; padding: 0 ${Math.round(width * 0.08)}px;
  font-family: "Card", "CardExt", "CardCyr", system-ui, sans-serif; color: #fafaf7; }
h1 { margin: 0; font-size: ${Math.round(Math.min(width / 14, 64))}px; line-height: 1.1; font-weight: 800; letter-spacing: -0.02em; }
p { margin: 28px 0 0; font-size: ${Math.round(Math.min(width / 34, 30))}px; line-height: 1.4; font-weight: 500; color: #fafaf7b8; }
i { display: block; width: 56px; height: 6px; border-radius: 3px; background: #f5b841; margin-bottom: 28px; }
</style></head><body><i></i><h1></h1><p></p></body></html>`;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    await page.setContent(html);
    await page.evaluate(([t, p]) => {
      document.querySelector("h1")!.textContent = t!;
      const line = document.querySelector("p")!;
      if (p) line.textContent = p;
      else line.remove();
    }, [title, pitch]);
    await page.evaluate(() => document.fonts.ready);
    const png = join(dir, "card.png");
    await page.screenshot({ path: png });
    return png;
  } finally {
    await browser.close();
  }
}

/** The app's display font (Schibsted Grotesk, Onest for Cyrillic) from its packages, inlined; system-ui when they are missing. */
function fontFaces(): string {
  const modules = resolve(import.meta.dirname, "../../apps/web/node_modules/@fontsource-variable");
  // One family each, listed in order on the card: Latin, then the rest of Latin, then Cyrillic.
  const faces = [
    ["Card", "schibsted-grotesk", "schibsted-grotesk-latin-wght-normal.woff2"],
    ["CardExt", "schibsted-grotesk", "schibsted-grotesk-latin-ext-wght-normal.woff2"],
    ["CardCyr", "onest", "onest-cyrillic-wght-normal.woff2"],
  ] as const;
  return faces
    .map(([family, pkg, file]) => [family, join(modules, pkg, "files", file)] as const)
    .filter(([, file]) => existsSync(file))
    .map(([family, file]) => `@font-face { font-family: "${family}"; font-weight: 100 900; src: url(data:font/woff2;base64,${readFileSync(file).toString("base64")}) format("woff2"); }`)
    .join("\n");
}
