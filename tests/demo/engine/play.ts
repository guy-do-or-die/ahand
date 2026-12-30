/**
 * Plays one scenario: a browser context per persona (phone size, its own wallet, watched), every
 * step through the director's gate and a Playwright `test.step` (so the trace, the UI mode and the
 * HTML report show the story in the scenario's own words) with its `form` and `expect` checks,
 * then the end checks and the `watch` invariants. Whatever happens, the stand gets back what a
 * fault step took (a stopped relay, a blocked address) and every context is closed.
 */
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { expect, test, type Browser, type Page, type TestInfo } from "@playwright/test";

import { TID } from "../../../apps/web/src/testids";
import { lensOn } from "../../e2e/lib/lens";
import { chainNow, handsCount } from "../../e2e/lib/rpc";
import { Director, directorOptionsFromEnv, type Cast } from "./director";
import { baselineOf, checkAll } from "./expect";
import type { Check, Expectation, Scenario } from "./scenario";
import { captionOf, holderOf, run, type Actor, type Ctx } from "./verbs";
import { domOn, recordDom, saveDom, type StepMark } from "./dom";
import { captionIn, DIRECTOR_WORDS, LENS, LOCALE, nameIn, PHONE_LIKE, roleIn, THEME, VIEWPORT } from "./lang";
import { preflight } from "./preflight";
import { targetOf } from "./target";
import { walletOf, walletOnTarget } from "./wallets";
import { watch } from "./watch";
import { clientPage, hostOf, notifyClient, openClient, serve, settleClient } from "./farcaster";
import { SiteServers } from "./services";
import { dollars, World } from "./world";

/**
 * With the lens off (DEMO_LENS=off, a show of the calm view) the proof the screen checks read is
 * not on screen: those checks are left out, and every check on the chain stays.
 */
const READS_THE_SCREEN = new Set(["raise-rail-to-final", "raise-terms-on-chain", "receipt-is-prediction", "receipt-events-are-chain", "answer-is-the-give", "reply-reached-giver", "saved-reply-checks", "passport-all-ok"]);
function onScreen(list: Expectation[] | undefined): Expectation[] | undefined {
  if (LENS === "on" || !list) return list;
  return list.filter((e) => !("see" in e) && !("open" in e) && !("assert" in e && READS_THE_SCREEN.has(e.assert)));
}

export async function play(written: Scenario, browser: Browser, info: TestInfo): Promise<void> {
  const target = targetOf();
  // Each persona's "test account n" becomes this target's: the dev wallet, anvil's key, or a burner.
  const scenario: Scenario = { ...written, personas: Object.fromEntries(Object.entries(written.personas).map(([key, p]) => [key, { ...p, wallet: walletOnTarget(p.wallet, target) }])) };
  const world = new World(scenario, target);
  for (const note of await preflight(world, scenario)) info.annotations.push({ type: "note", description: note });
  world.startBlock = (await chainNow(world.chain)).number;
  await world.rememberPersonas();
  const director = new Director(scenario, directorOptionsFromEnv());
  // DEMO_VIDEO=1 keeps every persona's video; =on-failure records them and keeps them only when the scenario fails (CI).
  const video = process.env.DEMO_VIDEO === "1" || process.env.DEMO_VIDEO === "on-failure";
  const keepVideo = process.env.DEMO_VIDEO === "1";
  // The gallery (gallery.ts) finds a recorded scenario's folder by this file.
  if (keepVideo) {
    mkdirSync(dirname(info.outputPath("scenario.id")), { recursive: true });
    writeFileSync(info.outputPath("scenario.id"), `${written.id}\n`);
  }
  let failed = true;
  const actors = new Map<string, Actor>();
  // DEMO_DOM=1: every persona's page as rrweb events, and when each step began (dom.ts).
  const dom: Record<string, { name: string; role: string; color: string; events: unknown[] }> = {};
  const marks: StepMark[] = [];
  const cast: Cast[] = [];

  try {
    await warmDevServer(browser, world);
    if (scenario.opensHand1 && world.target === "stand" && (await handsCount(world.chain, world.core)) === 0n) world.seed("public");
    if (scenario.site?.length) {
      world.servers = new SiteServers(world.place(), scenario.site, async (note) => {
        const actor = actors.get(note.token);
        if (actor) await notifyClient(hostOf(actor.page), note);
        return actor !== undefined;
      });
      await world.servers.start();
    }
    let index = 0;
    for (const [key, base] of Object.entries(scenario.personas)) {
      const persona = { ...base, color: director.colorOf(index++, base) };
      const context = await browser.newContext({
        viewport: VIEWPORT,
        // The app opens in the device's language (DEMO_LANG=ru: Russian) and colour scheme (DEMO_THEME).
        locale: LOCALE,
        ...(THEME ? { colorScheme: THEME } : {}),
        ...(PHONE_LIKE ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : { deviceScaleFactor: 1 }),
        ...(video ? { recordVideo: { dir: info.outputPath(`video-${key}`), size: VIEWPORT } } : {}),
      });
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      const watched = await watch(context, { localOnly: scenario.watch?.includes("local-only") ?? false });
      if (domOn()) {
        dom[key] = { name: persona.name, role: persona.role, color: persona.color, events: [] };
        await recordDom(context, dom[key]!.events);
      }
      await walletOf(persona.wallet).prepare(context, persona.wallet as never, world);
      await director.dress(context, persona);
      const page = await context.newPage();
      // Leaving /raise before "I saved the link" asks first (beforeunload): the persona agrees.
      page.on("dialog", (dialog) => void dialog.accept());
      // A persona in a Farcaster client opens the client, with aHand inside from its launcher.
      let screen = page;
      if (persona.wallet.kind === "farcaster") {
        const site = world.stand.site!;
        await serve(page, site);
        await world.servers?.serve(context);
        await openClient(page, site, { url: `${site}/`, ...holderOf(world, key, persona) });
        screen = clientPage(page, site);
      } else {
        await world.servers?.serve(context);
        await page.goto("/");
      }
      // Screens open in the calm view; the checks read the proof, which stands under the lens.
      // A persona with `lens: false` keeps the calm view, as an ordinary person sees it.
      if (persona.lens !== false && LENS === "on") await lensOn(screen);
      actors.set(key, { key, persona, page: screen, watched });
      cast.push({ persona, context, page });
    }

    const ctx: Ctx = { world, director, actors, notes: { rail: [], predicted: [], gave: {}, said: {} }, form: async () => {} };
    const captions = scenario.steps.map((step) => captionIn(step, step.who ? scenario.personas[step.who]!.name : undefined, captionOf));
    await director.stage(browser, cast, [...captions, DIRECTOR_WORDS.checks], world.stand.site ?? undefined);
    for (const actor of actors.values()) if (actor.persona.wallet.kind === "farcaster") await settleClient(hostOf(actor.page));
    const pages = cast.map((c) => c.page);

    for (const [i, step] of scenario.steps.entries()) {
      await director.gate(i);
      const actor = step.who ? actors.get(step.who) : undefined;
      await director.focus([...actors.values()].map((a) => a.page), actor ? [actor.page] : undefined);
      await director.caption(actor ? [actor.page] : pages, captions[i]!);
      marks.push({ t: Date.now(), caption: captions[i]!, ...(step.who ? { who: step.who } : {}) });
      await test.step(`${i + 1}. ${captions[i]}`, async () => {
        const base = await baselineOf(world, step.expect);
        ctx.form = () => checkAll(ctx, actor, onScreen(step.form), base);
        await run(ctx, actor, step);
        await checkAll(ctx, actor, onScreen(step.expect), base);
      });
      await director.caption(actor ? [actor.page] : pages, "");
    }
    await director.focus([...actors.values()].map((a) => a.page), undefined);
    await director.gate(scenario.steps.length);
    await test.step("checks on the chain", async () => {
      for (const check of scenario.checks) await verify(world, check);
    });
    if (scenario.watch?.length) {
      await test.step(`every persona's browser: ${scenario.watch.join(", ")}`, () => {
        for (const { persona, watched } of actors.values()) {
          if (scenario.watch!.includes("local-only")) {
            expect(watched.offHost, `${persona.name} reached off host`).toEqual([]);
            expect([...new Set(watched.sent.map((s) => s.host))], `${persona.name}'s hosts`).toEqual(["127.0.0.1"]);
          }
          if (scenario.watch!.includes("no-errors")) expect(watched.errors, `${persona.name}'s page and console errors`).toEqual([]);
          if (scenario.watch!.includes("no-fragment-after-load")) {
            expect(watched.loads, `${persona.name}'s watch ran`).toBeGreaterThan(0);
            expect(watched.fragmentsAfterLoad, `${persona.name}'s address bar held a fragment`).toBe(0);
          }
        }
      });
    }
    await director.finish(keepVideo ? info.outputPath("director.png") : undefined);
    await director.caption(pages, DIRECTOR_WORDS.done);
    marks.push({ t: Date.now(), caption: DIRECTOR_WORDS.done });
    await director.beat(3_000);
    failed = false;
    if (domOn()) info.annotations.push({ type: "dom", description: saveDom(written.id, world.stand.site ?? "", Object.fromEntries(Object.entries(dom).map(([k, d]) => [k, { ...d, name: nameIn(d.name), role: roleIn(d.role) }])), marks) });
  } catch (error) {
    for (const { persona, page } of actors.values()) {
      const why = await stoppedBy(page).catch(() => undefined);
      if (why) info.annotations.push({ type: "screen stopped", description: `${persona.name}: ${why}` });
      if (why) console.error(`${written.id}: ${persona.name}'s screen stopped while drawing: ${why}`);
    }
    throw error;
  } finally {
    // The stand gets back what the faults took, and every window closes, whatever fails on the way.
    let restoreErrors: Error[] = [];
    try {
      restoreErrors = await world.restore();
    } finally {
      for (const one of cast) await one.context.close().catch(() => undefined);
      await director.close();
      if (video && !keepVideo && !failed) for (const key of Object.keys(scenario.personas)) rmSync(info.outputPath(`video-${key}`), { recursive: true, force: true });
      // A failed scenario's videos go into the HTML report with its trace (CI uploads the report only).
      if (video && failed) {
        for (const key of Object.keys(scenario.personas)) {
          const folder = info.outputPath(`video-${key}`);
          if (!existsSync(folder)) continue;
          const files = readdirSync(folder).filter((f) => f.endsWith(".webm"));
          // One file per page the persona opened (a second page: exit.html).
          for (const [i, file] of files.entries()) await info.attach(files.length > 1 ? `video of ${key}, page ${i + 1}` : `video of ${key}`, { path: join(folder, file), contentType: "video/webm" });
        }
      }
    }
    // The scenario's own error stands; a failed restore fails a scenario that passed, and is told beside one that failed.
    if (restoreErrors.length) {
      const message = `the stand was not given back: ${restoreErrors.map((e) => e.message).join("; ")}`;
      if (!failed) throw new AggregateError(restoreErrors, message);
      console.error(`${written.id}: ${message}`);
      info.annotations.push({ type: "restore failed", description: message });
    }
  }
}

/**
 * What stopped a persona's screen, when it shows "This screen stopped". The app logs nothing of it
 * (shell/ErrorBoundary.tsx), since on the site an error may hold a link, so the error is read from
 * the boundary that caught it.
 */
async function stoppedBy(page: Page): Promise<string | undefined> {
  const crash = page.getByTestId(TID.shell.crash);
  if ((await crash.count()) === 0) return undefined;
  return crash.first().evaluate((element) => {
    type Fiber = { return?: Fiber; stateNode?: { state?: { failed?: boolean; error?: Error } } };
    const key = Object.keys(element).find((name) => name.startsWith("__reactFiber"));
    let at = key ? (element as unknown as Record<string, Fiber>)[key] : undefined;
    while (at && !at.stateNode?.state?.failed) at = at.return;
    return String(at?.stateNode?.state?.error ?? "no reason kept");
  });
}

/**
 * In dev mode Vite prepares each screen's modules on its first visit and may reload the page once
 * while it does: one throwaway visit per route first, so no persona's page meets that later.
 */
async function warmDevServer(browser: Browser, world: World): Promise<void> {
  if (world.stand.mode !== "dev") return;
  const context = await browser.newContext();
  const page = await context.newPage();
  for (const path of ["/", "/raise", "/my/raised", "/thank", "/waiting", "/shake", "/give", `/1`]) {
    await page.goto(path, { waitUntil: "networkidle" }).catch(() => undefined);
  }
  await context.close();
}

async function verify(world: World, check: Check): Promise<void> {
  if ("state" in check) {
    expect(await world.stateOf(check.hand), `Hand "${check.hand}"`).toBe(check.state);
  } else if ("received" in check) {
    expect(await world.received(check.token ?? "usd", world.addr(check.received)), `${check.received} received`).toBe(dollars(check.amount));
  } else {
    const raiser = world.addr(world.raisers.get(check.raiserWhole)!);
    expect(await world.received("usd", raiser), `the raiser of "${check.raiserWhole}" is whole`).toBe(0n);
  }
}
