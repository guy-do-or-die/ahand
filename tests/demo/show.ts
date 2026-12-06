/**
 * One command for a show, on whatever branch this checkout is: a fresh stand on a free slot (it
 * comes up in a few seconds), the scenario played live in windows side by side with the director,
 * or recorded without windows into one video with every phone in it; then the stand goes down.
 *
 *   bun run show first-thanks                 # live, English
 *   bun run show first-thanks --ru            # live, Russian (app, captions, names, checks)
 *   bun run show first-thanks --record --ru   # no windows: tests/demo/videos/first-thanks.ru.mp4
 *   bun run show guarded-hand --record --ru --real-model   # the mod reads with the real model: guarded-hand.ru.real.mp4
 *   bun run show model-give-fund-thank        # a path of the Hand model (tests/demo/model)
 *   bun run show --list                       # every scenario id
 *   bun run show                              # the launcher: every scenario, the settings, a button
 *
 * Options: --theme light|dark (the device's colour scheme), --lens on|off (off: the calm view a
 * person first sees; the checks that read the proof are left out), --width 390|1280 (a phone or a
 * desktop), --speed N (pace, 1 by default), --paused (wait for Step or Play), --slot N (a stand
 * slot; the first free one from 1 to 8 otherwise), --keep (leave the stand up), --real-model (the
 * stand's mod reads answers with the real model through the gateway, as the enclave does, not the
 * stand-in: STAND_MODEL=aci, infra/stand/mod.ts; it costs cents), --privy-port N (for a scenario
 * with a Privy test account the stand logs in through Privy on http://localhost:N, 3411 by default). Ports come from
 * STAND_PORT_BASE (47000 when unset, so the default layout's ports and 3000 stay free). A scenario that
 * runs on the stand only; the fork and the site keep their own commands (README, Targets).
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { slotInUse } from "../../infra/stand/stand.ts";
import { modelPaths } from "./model/paths.ts";
import { scenarioOf } from "./model/generate.ts";
import { SCENARIOS } from "./scenarios/index.ts";
import { codeStamp, videoName, VIDEOS } from "./videos.ts";

const REPO = resolve(import.meta.dirname, "../..");
const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(name);
const value = (name: string) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);

const catalogue = SCENARIOS.filter((s) => s.targets.includes("stand")).map((s) => s.id);
const model = modelPaths("simple").map((p) => scenarioOf(p).id);
if (flag("--list")) {
  console.log(`catalogue (${catalogue.length}):\n  ${catalogue.join("\n  ")}\nmodel paths (${model.length}): model-…, e.g. ${model.slice(0, 3).join(", ")}`);
  process.exit(0);
}
// The scenario id: the one argument that is neither a flag nor a flag's value.
const takesValue = new Set(["--speed", "--slot", "--theme", "--lens", "--width", "--port", "--privy-port"]);
const id = argv.find((a, i) => !a.startsWith("--") && !takesValue.has(argv[i - 1] ?? ""));
if (!id) {
  // No scenario named: the launcher, a page with every scenario and the settings (launcher.ts).
  await import("./launcher.ts");
  await new Promise(() => {});
}
if (!id) process.exit(0);
const isModel = model.includes(id);
if (!isModel && !catalogue.includes(id)) {
  console.error(`no stand scenario "${id}": bun run show --list`);
  process.exit(2);
}

const env: Record<string, string> = { ...(process.env as Record<string, string>), STAND_PORT_BASE: process.env.STAND_PORT_BASE ?? "47000" };
const bun = process.execPath;

async function freeSlot(): Promise<number> {
  if (value("--slot") !== undefined) return Number(value("--slot"));
  // Slot 9 is left for a long-lived local stand; never take it, even on another port base.
  for (let slot = 1; slot <= 8; slot++) {
    process.env.STAND_PORT_BASE = env.STAND_PORT_BASE;
    if ((await slotInUse(slot)).length === 0) return slot;
  }
  throw new Error("no free stand slot from 1 to 8: bun infra/stand/stand.ts status");
}

function run(command: string, args: string[], extra: Record<string, string> = {}): number {
  return spawnSync(command, args, { cwd: REPO, env: { ...env, ...extra }, stdio: "inherit" }).status ?? 1;
}

const slot = await freeSlot();
const record = flag("--record");
const lang = flag("--ru") ? "ru" : "en";
const theme = value("--theme") === "dark" ? "dark" : value("--theme") === "light" ? "light" : undefined;
const lens = value("--lens") === "off" ? "off" : "on";
const width = Number(value("--width") ?? 390) >= 768 ? 1280 : 390;
const real = flag("--real-model");
console.log(`show: ${id}, ${lang === "ru" ? "Russian" : "English"}, ${theme ?? "the device's"} theme, lens ${lens}, ${width} px, ${real ? "the real model" : "the stand-in model"}, ${record ? "recorded" : "live"}, stand slot ${slot} (STAND_PORT_BASE ${env.STAND_PORT_BASE})`);
// A scenario with a Privy test account needs a stand that logs in through Privy, on an origin Privy allows (3411 unless --privy-port names another).
const privy = Object.values(SCENARIOS.find((s) => s.id === id)?.personas ?? {}).some((p) => p.wallet.kind === "privy-test");
const privyPort = privy ? (value("--privy-port") ?? "3411") : undefined;
if (run(bun, ["infra/stand/stand.ts", "up", "--slot", String(slot), ...(privyPort ? ["--privy-port", privyPort] : [])]) !== 0) process.exit(1);

const output = join(REPO, "tests/demo/test-results", `show-${id}`);
// The code this show plays, taken before it starts, so the video is stamped with what it shows.
const stamp = record ? codeStamp() : undefined;
let status = 1;
try {
  // --grep keeps the other scenarios out of the list (each test's title is "<id>: <title>").
  status = run(bun, ["x", "playwright", "test", "-c", "playwright.demo.config.ts", isModel ? "tests/demo/model.spec.ts" : "tests/demo/scenarios.spec.ts", "--output", output, "--reporter", "list", "--grep", `${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: `], {
    DEMO: "1",
    DEMO_ONLY: id,
    DEMO_LANG: lang,
    DEMO_LENS: lens,
    DEMO_WIDTH: String(width),
    ...(theme ? { DEMO_THEME: theme } : {}),
    STAND_SLOT: String(slot),
    ...(isModel ? { DEMO_MODEL: "simple" } : {}),
    // The stand's mod, which the scenario starts (world.ts modUp), runs the model the flag names,
    // whatever STAND_MODEL this shell holds: the video's name says only the flag.
    STAND_MODEL: real ? "aci" : "stub",
    ...(record ? { DEMO_HEADLESS: "1", DEMO_VIDEO: "1" } : {}),
    ...(value("--speed") ? { DEMO_SPEED: value("--speed")! } : {}),
    ...(flag("--paused") ? { DEMO_PAUSED: "1" } : {}),
  });
  if (status === 0 && record) {
    const folder = readdirSync(output).map((name) => join(output, name)).find((path) => statSync(path).isDirectory() && readdirSync(path).some((f) => f.startsWith("video-")));
    if (!folder) throw new Error(`no videos in ${output}`);
    if (run(bun, ["tests/demo/stitch.ts", folder]) !== 0) throw new Error("stitching failed");
    mkdirSync(VIDEOS, { recursive: true });
    // The name says how it was shown (videos.ts); the stamp next to it, which code it shows.
    const video = join(VIDEOS, videoName(id, { lang, theme, lens, width, real }));
    renameSync(join(folder, "demo.mp4"), video);
    writeFileSync(video.replace(/\.mp4$/, ".json"), `${JSON.stringify({ stamp, recorded: new Date().toISOString(), commit: spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: REPO, encoding: "utf8" }).stdout.trim() })}\n`);
    console.log(`show: ${video}`);
  }
} finally {
  if (!flag("--keep")) run(bun, ["infra/stand/stand.ts", "down", "--slot", String(slot)]);
  else console.log(`show: the stand stays up on slot ${slot}: bun infra/stand/stand.ts down --slot ${slot}`);
}
process.exit(status);
