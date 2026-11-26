/**
 * The launcher (bun run show, with no scenario): a local page with every stand scenario, the
 * settings a show takes (language, theme, lens, phone or desktop, pace) and two buttons: play it
 * live in windows, or record it and watch the video on the page. The page is drawn with the app's
 * own stylesheet and fonts, taken from a build of the app on a stand slot, so its chips, buttons
 * and cards are the app's; its language and theme switches turn the page as well as the show.
 *
 *   bun run show                 # http://127.0.0.1:47180
 *   bun run show --port 47181
 *
 * One show at a time; each is `bun tests/demo/show.ts <id> …` in a child process (a fresh stand,
 * then down). Nothing leaves this machine.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, normalize, resolve } from "node:path";

import { slotInUse } from "../../infra/stand/stand.ts";
import { captionRu, nameIn, roleIn } from "./engine/lang.ts";
import { captionOf } from "./engine/verbs.ts";
import type { Scenario } from "./engine/scenario.ts";
import { SCENARIOS } from "./scenarios/index.ts";
import { USE_CASES } from "./scenarios/use-cases.ts";
import { codeStamp, stampOf, VIDEOS } from "./videos.ts";

const REPO = resolve(import.meta.dirname, "../..");
const argv = process.argv.slice(2);
const PORT = Number(argv.includes("--port") ? argv[argv.indexOf("--port") + 1] : 47180);
const bun = process.execPath;
const env: Record<string, string> = { ...(process.env as Record<string, string>), STAND_PORT_BASE: process.env.STAND_PORT_BASE ?? "47000" };

/** A build of the app on a stand slot, newest first; one is made (a stand up, then down) if there is none. */
async function appBuild(): Promise<string> {
  const runs = join(REPO, "infra/stand/.run");
  const newest = () =>
    existsSync(runs)
      ? readdirSync(runs)
          .map((slot) => join(runs, slot, "dist"))
          .filter((dist) => existsSync(join(dist, "index.html")))
          .sort((a, b) => statSync(join(b, "index.html")).mtimeMs - statSync(join(a, "index.html")).mtimeMs)[0]
      : undefined;
  const found = newest();
  if (found) return found;
  process.env.STAND_PORT_BASE = env.STAND_PORT_BASE;
  let slot = -1;
  for (let n = 1; n <= 8 && slot < 0; n++) if ((await slotInUse(n)).length === 0) slot = n;
  if (slot < 0) throw new Error("no free stand slot to build the app on");
  console.log(`launcher: building the app once on slot ${slot} for its stylesheet and fonts`);
  spawnSync(bun, ["infra/stand/stand.ts", "up", "--slot", String(slot)], { cwd: REPO, env, stdio: "inherit" });
  spawnSync(bun, ["infra/stand/stand.ts", "down", "--slot", String(slot)], { cwd: REPO, env, stdio: "inherit" });
  const made = newest();
  if (!made) throw new Error("the stand built no app");
  return made;
}

const DIST = await appBuild();
/** The app's own stylesheets, as its index.html links them. */
const STYLES = [...readFileSync(join(DIST, "index.html"), "utf8").matchAll(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)].map((m) => m[1]!);

interface Entry {
  id: string;
  title: { en: string; ru: string };
  story: { en: string; ru: string };
  people: { en: string; ru: string }[];
  steps: { en: string; ru: string }[];
  covers: { en: string; ru: string }[];
  tags: string[];
}

function entryOf(s: Scenario): Entry {
  const nameOf = (key?: string) => (key ? s.personas[key]!.name : undefined);
  return {
    id: s.id,
    title: { en: s.title, ru: s.titleRu ?? s.title },
    story: { en: s.story, ru: s.storyRu ?? s.story },
    people: Object.values(s.personas).map((p) => ({ en: `${p.name} · ${p.role}`, ru: `${nameIn(p.name, "ru")} · ${roleIn(p.role, "ru")}` })),
    steps: s.steps
      .filter((step) => step.do !== "say" || step.caption)
      .map((step) => ({ en: step.caption ?? captionOf(step, nameOf(step.who)), ru: step.captionRu ?? captionRu(step, nameOf(step.who) === undefined ? undefined : nameIn(nameOf(step.who)!, "ru")) })),
    covers: s.covers.map((id) => {
      const name = USE_CASES.find((u) => u.id === id)?.name ?? id;
      return { en: name, ru: name };
    }),
    tags: s.tags ?? [],
  };
}

const ENTRIES = SCENARIOS.filter((s) => s.targets.includes("stand")).map(entryOf);

/** The one show running now, or the last one. */
interface Run {
  id: string;
  mode: "live" | "record";
  settings: Record<string, string>;
  status: "running" | "passed" | "failed" | "stopped";
  started: number;
  ended?: number;
  log: string[];
  video?: string;
  child?: ChildProcess;
}
let current: Run | undefined;

function start(body: { id: string; mode: "live" | "record"; lang: string; theme: string; lens: string; width: string; speed: string }): Run {
  if (current?.status === "running") throw new Error("a show is running: stop it first");
  if (!ENTRIES.some((e) => e.id === body.id)) throw new Error(`no stand scenario "${body.id}"`);
  const args = ["tests/demo/show.ts", body.id];
  if (body.mode === "record") args.push("--record");
  if (body.lang === "ru") args.push("--ru");
  if (body.theme === "light" || body.theme === "dark") args.push("--theme", body.theme);
  args.push("--lens", body.lens === "off" ? "off" : "on", "--width", body.width === "1280" ? "1280" : "390");
  if (Number(body.speed) > 0) args.push("--speed", String(Number(body.speed)));
  const child = spawn(bun, args, { cwd: REPO, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  const run: Run = { id: body.id, mode: body.mode, settings: { lang: body.lang, theme: body.theme, lens: body.lens, width: body.width, speed: body.speed }, status: "running", started: Date.now(), log: [], child };
  const take = (chunk: Buffer) => {
    for (const line of chunk.toString().split("\n")) {
      if (!line.trim()) continue;
      run.log.push(line.replace(/\x1b\[[0-9;]*m/g, ""));
      const made = /^show: (\/.*\.mp4)$/.exec(line.trim());
      if (made) run.video = made[1]!.split("/").pop();
    }
    if (run.log.length > 300) run.log.splice(0, run.log.length - 300);
  };
  child.stdout!.on("data", take);
  child.stderr!.on("data", take);
  child.on("exit", (code) => {
    if (run.status === "running") run.status = code === 0 ? "passed" : "failed";
    run.ended = Date.now();
    run.child = undefined;
  });
  current = run;
  return run;
}

function stop(): void {
  if (current?.status !== "running" || !current.child?.pid) return;
  current.status = "stopped";
  // The show's whole group: Playwright, its browsers, and the stand the show brought up comes down by its own finally.
  try {
    process.kill(-current.child.pid, "SIGINT");
  } catch {
    /* gone already */
  }
}

const stateOf = () => {
  const { child: _child, ...rest } = current ?? ({} as Run);
  return current ? { ...rest, log: current.log.slice(-40) } : null;
};

// The code's stamp now, read again at most every few seconds (the page asks every second while a show runs).
let stamp = { value: "", at: 0 };
const stampNow = () => (Date.now() - stamp.at > 5000 ? (stamp = { value: codeStamp(), at: Date.now() }) : stamp).value;
/** A scenario's videos, each with whether it shows the code as it is now (videos.ts). */
const videosOf = (id: string, now: string) =>
  existsSync(VIDEOS) ? readdirSync(VIDEOS).filter((f) => f.startsWith(`${id}.`) && f.endsWith(".mp4")).sort().map((file) => ({ file, fresh: stampOf(file) === now })) : [];

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json; charset=utf-8" } });

function fileUnder(root: string, path: string): string | undefined {
  const inside = normalize(join(root, path));
  return inside.startsWith(root + "/") && existsSync(inside) && statSync(inside).isFile() ? inside : undefined;
}

Bun.serve({
  port: PORT,
  hostname: "127.0.0.1",
  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === "/") return new Response(page(), { headers: { "content-type": "text/html; charset=utf-8" } });
    if (path === "/api/state") {
      const now = stampNow();
      return json({ run: stateOf(), videos: Object.fromEntries(ENTRIES.map((e) => [e.id, videosOf(e.id, now)])) });
    }
    if (path === "/api/run" && request.method === "POST") {
      try {
        start((await request.json()) as Parameters<typeof start>[0]);
        return json({ run: stateOf() });
      } catch (error) {
        return json({ error: (error as Error).message }, 409);
      }
    }
    if (path === "/api/stop" && request.method === "POST") {
      stop();
      return json({ run: stateOf() });
    }
    if (path.startsWith("/videos/")) {
      const file = fileUnder(VIDEOS, decodeURIComponent(path.slice(8)));
      return file ? new Response(Bun.file(file), { headers: { "content-type": "video/mp4" } }) : new Response("not found\n", { status: 404 });
    }
    // The app's stylesheets, fonts and images, from its build.
    const asset = fileUnder(DIST, path);
    return asset ? new Response(Bun.file(asset)) : new Response("not found\n", { status: 404 });
  },
});
console.log(`launcher: http://127.0.0.1:${PORT} (${ENTRIES.length} scenarios; the app's styles from ${DIST})`);

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function page(): string {
  const W = {
    title: ["aHand: scenarios", "aHand: сценарии"],
    lead: ["Each scenario is played by several people at once, on a fresh local stand: live in windows side by side, or recorded into one video.", "Каждый сценарий играют несколько человек сразу, на свежем локальном стенде: вживую в окнах рядом или в записи одним роликом."],
    lang: ["Language", "Язык"],
    theme: ["Theme", "Тема"],
    lens: ["Lens", "Лупа"],
    screen: ["Screen", "Экран"],
    pace: ["Pace", "Темп"],
    device: ["device's", "как у устройства"],
    light: ["light", "светлая"],
    dark: ["dark", "тёмная"],
    on: ["with the proof", "с доказательствами"],
    off: ["the calm view", "спокойный вид"],
    phone: ["phone", "телефон"],
    desktop: ["desktop", "десктоп"],
    live: ["Play", "Показать"],
    record: ["Record", "Записать"],
    liveHint: ["Play it live in windows side by side, with the director", "Сыграть вживую в окнах рядом, с режиссёром"],
    recordHint: ["Record it into one video, which plays here when it is done", "Записать одним роликом, он появится здесь"],
    steps: ["Steps", "Шаги"],
    find: ["Find a scenario", "Найти сценарий"],
    stop: ["Stop", "Остановить"],
    running: ["Playing", "Идёт"],
    passed: ["Done", "Готово"],
    failed: ["Failed", "Не прошёл"],
    stopped: ["Stopped", "Остановлен"],
    videos: ["Recorded", "Записано"],
    staleVideo: ["The video for these settings shows older code: record it again", "Ролик с этими настройками снят на старом коде, запишите заново"],
    otherVideos: ["With other settings:", "С другими настройками:"],
    calmNote: ["With the lens off, the checks that read the proof on screen are left out; the chain's checks stay.", "Без лупы проверки, которые читают доказательства на экране, пропускаются; проверки в сети остаются."],
  } as const;
  const t = (k: keyof typeof W, tag = "span", attrs = "") => `<${tag}${attrs} data-en="${esc(W[k][0])}" data-ru="${esc(W[k][1])}">${esc(W[k][1])}</${tag}>`;
  const chips = (name: string, options: [string, keyof typeof W | string][], chosen: string) =>
    `<div class="l-opts" role="radiogroup" data-name="${name}">${options
      .map(([value, label]) => {
        const words = label in W ? W[label as keyof typeof W] : [label, label];
        return `<button type="button" role="radio" class="ah-chip${value === chosen ? " ah-chip--selected" : ""}" aria-checked="${value === chosen}" data-v="${value}" data-en="${esc(words[0])}" data-ru="${esc(words[1])}">${esc(words[1])}</button>`;
      })
      .join("")}</div>`;
  const setting = (label: keyof typeof W, body: string) => `<div class="l-setting">${t(label, "span", ' class="ah-label"')}${body}</div>`;
  const card = (e: Entry) => `<article class="ah-card l-card" data-id="${e.id}" data-text="${esc([e.id, e.title.en, e.title.ru, e.story.en, e.story.ru, ...e.tags].join(" ").toLowerCase())}">
  <h2 class="l-title" data-en="${esc(e.title.en)}" data-ru="${esc(e.title.ru)}">${esc(e.title.ru)}</h2>
  <p class="ah-meta l-id">${e.id}</p>
  <p class="l-story" data-en="${esc(e.story.en)}" data-ru="${esc(e.story.ru)}">${esc(e.story.ru)}</p>
  <p class="l-people">${e.people.map((p) => `<span class="ah-tag ah-tag--outline" data-en="${esc(p.en)}" data-ru="${esc(p.ru)}">${esc(p.ru)}</span>`).join(" ")}</p>
  <details class="l-steps"><summary class="ah-quiet ah-quiet--text">${t("steps")}</summary><ol>${e.steps.map((s) => `<li data-en="${esc(s.en)}" data-ru="${esc(s.ru)}">${esc(s.ru)}</li>`).join("")}</ol></details>
  <div class="l-actions"><button type="button" class="ah-quiet ah-quiet--text" data-run="live" data-en-title="${esc(W.liveHint[0])}" data-ru-title="${esc(W.liveHint[1])}" title="${esc(W.liveHint[1])}">${t("live")}</button><button type="button" class="ah-quiet ah-quiet--text" data-run="record" data-en-title="${esc(W.recordHint[0])}" data-ru-title="${esc(W.recordHint[1])}" title="${esc(W.recordHint[1])}">${t("record")}</button></div>
  <div class="l-videos"></div>
</article>`;
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>aHand: сценарии</title>
${STYLES.map((href) => `<link rel="stylesheet" href="${href}">`).join("\n")}
<style>
  /* Only the page's own layout; every colour, type and control is the app's. */
  body { margin: 0; background: var(--paper); color: var(--ink); font-family: var(--font-body, inherit); }
  .l-page { max-width: 1120px; margin: 0 auto; padding: 24px 16px 140px; }
  .l-head h1 { font-family: var(--font-display); font-size: var(--fs-title); font-weight: var(--fw-heavy); letter-spacing: -0.02em; margin: 0 0 8px; }
  .l-head p { margin: 0 0 20px; max-width: 62ch; color: var(--ink-a70); }
  .l-settings { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 10px 28px; padding: 12px 0 16px; border-bottom: var(--bw-hair) solid var(--ink-a12); margin-bottom: 20px; }
  .l-setting { display: flex; align-items: center; gap: 12px; }
  .l-setting .ah-label { flex: 0 0 64px; }
  .l-opts { display: flex; flex-wrap: wrap; gap: 4px; }
  /* A tool page, not a phone: the app's 44 px amount chips shrink to a row of small ones. */
  .l-setting .ah-chip { height: 28px; padding: 0 10px; border-radius: var(--r-chip-lg); font-size: var(--fs-body-sm); font-weight: var(--fw-semibold); }
  .l-setting .ah-chip--selected { font-weight: var(--fw-bold); }
  .l-settings .l-note { grid-column: 1 / -1; }
  .l-note { margin: 0; color: var(--ink-a60); font-size: var(--fs-body-sm); }
  .l-find { width: 100%; max-width: 420px; margin: 4px 0 20px; }
  .l-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 16px; }
  .l-card { display: flex; flex-direction: column; gap: 8px; padding: 18px; }
  .l-title { margin: 0; font-family: var(--font-display); font-size: var(--fs-card-title); font-weight: var(--fw-heavy); line-height: 1.2; letter-spacing: -0.02em; }
  .l-id { margin: 0; }
  .l-story { margin: 0; color: var(--ink-a70); font-size: var(--fs-body-sm); }
  .l-people { margin: 0; display: flex; flex-wrap: wrap; gap: 6px; }
  .l-steps ol { margin: 8px 0 0; padding-left: 20px; font-size: var(--fs-body-sm); color: var(--ink-a80); }
  .l-steps summary { cursor: pointer; list-style: none; }
  .l-actions { display: flex; flex-wrap: wrap; gap: 18px; margin-top: auto; padding-top: 2px; }
  .l-videos video { width: 100%; border-radius: var(--r-card-sm); margin-top: 8px; background: #000; }
  .l-videos p { margin: 8px 0 0; }
  .l-videos a { color: inherit; }
  .l-bar { position: fixed; left: 0; right: 0; bottom: 0; background: var(--paper); border-top: var(--bw-hair) solid var(--ink-a12); padding: 12px 16px; }
  .l-bar__in { max-width: 1120px; margin: 0 auto; display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
  .l-bar pre { flex-basis: 100%; margin: 0; max-height: 7.5em; overflow: auto; font-family: var(--font-meta); font-size: var(--fs-mono-xs); color: var(--ink-a60); white-space: pre-wrap; }
  .l-bar[hidden] { display: none; }
  button[disabled] { opacity: 0.45; cursor: not-allowed; }
</style></head>
<body><main class="l-page">
<header class="l-head">${t("title", "h1")}${t("lead", "p")}</header>
<section class="l-settings">
  ${setting("lang", chips("lang", [["ru", "Русский"], ["en", "English"]], "ru"))}
  ${setting("theme", chips("theme", [["device", "device"], ["light", "light"], ["dark", "dark"]], "device"))}
  ${setting("lens", chips("lens", [["on", "on"], ["off", "off"]], "on"))}
  ${setting("screen", chips("width", [["390", "phone"], ["1280", "desktop"]], "390"))}
  ${setting("pace", chips("speed", [["1", "×1"], ["1.5", "×1.5"], ["2", "×2"]], "1.5"))}
  ${t("calmNote", "p", ' class="l-note" data-when="calm" hidden')}
</section>
<input class="ah-input l-find" type="search" data-en-placeholder="${esc(W.find[0])}" data-ru-placeholder="${esc(W.find[1])}" placeholder="${esc(W.find[1])}">
<section class="l-list">${ENTRIES.map(card).join("\n")}</section>
</main>
<div class="l-bar" hidden><div class="l-bar__in"><strong class="l-bar__state"></strong><span class="ah-meta l-bar__what"></span><button type="button" class="ah-quiet ah-quiet--compact l-stop">${t("stop")}</button><pre></pre></div></div>
<script>
const W = ${JSON.stringify(W)};
const pick = { lang: "ru", theme: "device", lens: "on", width: "390", speed: "1.5" };
try { Object.assign(pick, JSON.parse(localStorage.getItem("ahand-demo-launcher") || "{}")); } catch {}
function draw() {
  document.documentElement.lang = pick.lang;
  if (pick.theme === "device") document.documentElement.removeAttribute("data-theme"); else document.documentElement.dataset.theme = pick.theme;
  for (const el of document.querySelectorAll("[data-en]")) el.textContent = el.dataset[pick.lang];
  for (const el of document.querySelectorAll("[data-en-placeholder]")) el.placeholder = el.getAttribute("data-" + pick.lang + "-placeholder");
  for (const el of document.querySelectorAll("[data-en-title]")) el.title = el.getAttribute("data-" + pick.lang + "-title");
  for (const group of document.querySelectorAll("[role=radiogroup]")) for (const b of group.querySelectorAll("button")) {
    const on = pick[group.dataset.name] === b.dataset.v;
    b.classList.toggle("ah-chip--selected", on); b.setAttribute("aria-checked", String(on));
  }
  document.querySelector("[data-when=calm]").hidden = pick.lens !== "off";
  document.title = W.title[pick.lang === "ru" ? 1 : 0];
  try { localStorage.setItem("ahand-demo-launcher", JSON.stringify(pick)); } catch {}
  drawVideos();
}
for (const group of document.querySelectorAll("[role=radiogroup]")) group.addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return; pick[group.dataset.name] = b.dataset.v; draw();
});
document.querySelector(".l-find").addEventListener("input", (e) => {
  const q = e.target.value.trim().toLowerCase();
  for (const c of document.querySelectorAll(".l-card")) c.hidden = q !== "" && !c.dataset.text.includes(q);
});
document.querySelector(".l-list").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-run]"); if (!b) return;
  const id = b.closest(".l-card").dataset.id;
  const res = await fetch("/api/run", { method: "POST", body: JSON.stringify({ id, mode: b.dataset.run, ...pick }) });
  if (!res.ok) alert((await res.json()).error);
  poll();
});
document.querySelector(".l-stop").addEventListener("click", async () => { await fetch("/api/stop", { method: "POST" }); poll(); });
let timer, last;
// The video's name for the chosen settings, as videos.ts names it.
const wanted = (id) => [id, pick.lang, pick.theme === "device" ? "" : pick.theme, pick.lens === "off" ? "calm" : "", pick.width === "1280" ? "desktop" : ""].filter(Boolean).join(".") + ".mp4";
function drawVideos() {
  if (!last) return;
  const L = pick.lang === "ru" ? 1 : 0;
  for (const card of document.querySelectorAll(".l-card")) {
    const list = last[card.dataset.id] || [];
    const name = wanted(card.dataset.id);
    const mine = list.find((v) => v.file === name);
    const others = list.filter((v) => v.fresh && v.file !== name);
    const box = card.querySelector(".l-videos");
    // Only what shows the code as it is now: an older video is not shown, only said to be older.
    const html = (mine && mine.fresh ? '<video controls preload="metadata" src="/videos/' + name + '"></video>' : "")
      + (mine && !mine.fresh ? '<p class="ah-meta">' + W.staleVideo[L] + "</p>" : "")
      + (others.length ? '<p class="ah-meta">' + W.otherVideos[L] + " " + others.map((v) => '<a href="/videos/' + v.file + '" target="_blank">' + v.file.slice(card.dataset.id.length + 1, -4) + "</a>").join(" · ") + "</p>" : "");
    if (box.dataset.html !== html) { box.dataset.html = html; box.innerHTML = html; }
  }
}
async function poll() {
  clearTimeout(timer);
  const { run, videos } = await (await fetch("/api/state")).json();
  last = videos;
  drawVideos();
  const bar = document.querySelector(".l-bar");
  for (const b of document.querySelectorAll("[data-run]")) b.disabled = !!(run && run.status === "running");
  if (run) {
    bar.hidden = false;
    const k = { running: "running", passed: "passed", failed: "failed", stopped: "stopped" }[run.status];
    bar.querySelector(".l-bar__state").textContent = W[k][pick.lang === "ru" ? 1 : 0];
    bar.querySelector(".l-bar__what").textContent = run.id + " · " + Object.values(run.settings).join(" · ") + " · " + Math.round(((run.ended || Date.now()) - run.started) / 1000) + " s";
    bar.querySelector(".l-stop").hidden = run.status !== "running";
    bar.querySelector("pre").textContent = run.log.join("\\n");
    if (run.status === "running") timer = setTimeout(poll, 1000);
  }
}
draw();
poll();
</script></body></html>`;
}
