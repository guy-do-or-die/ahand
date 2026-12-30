/**
 * The verbs: one function per Action of scenario.ts, written once with the app's own test ids
 * (apps/web/src/testids.ts) and, where a control has no id, the app's own words (words.ts). A
 * renamed id or a removed sentence breaks the typecheck; a reworded one is followed.
 *
 * A verb checks what is part of doing it at all (the Shake made a new address, the give was
 * delivered, the thank's receipt came); everything a scenario wants to prove beyond that goes in
 * the step's `expect`, and checks on a form before its last press go in the step's `form`, which
 * the verb runs through `ctx.form()` right before that press.
 *
 * Every press goes through `press`, which lets the director ring the element first.
 */
import { expect, type Locator, type Page } from "@playwright/test";
import type { Address, Hex } from "viem";

import { TID } from "../../../apps/web/src/testids";
import { pathToFileURL } from "node:url";

import { chainNow, coreAbi, hands } from "../../e2e/lib/rpc";
import type { Director } from "./director";
import { rewardOf, type Action, type Payee, type Persona } from "./scenario";
import { walletOf } from "./wallets";
import type { Watched } from "./watch";
import { LANG, LENS, nameIn } from "./lang";
import { showChat } from "./messenger";
import { WATCH_KIND } from "@ahand/deliver";
import { WORDS as TOLD } from "../../../apps/notify/src/words";
import { appFrame, castsOf, clientDrawn, closeApp, hostOf, showCast, type Holder } from "./farcaster";
import { phrase } from "./words";
import type { World } from "./world";
import { HOLD_PRESS_MS } from "../../e2e/lib/ways";

export interface Actor {
  key: string;
  persona: Persona;
  page: Page;
  watched: Watched;
}

/** What a verb saw that a later check needs (the rail's states, the predicted rows, the chain time before a raise). */
export interface Notes {
  rail: string[];
  raiseAt?: { timestamp: number; nonce: number; days: number; hand: string };
  predicted: { kind: string; payee: string; amount: string }[];
  /** The answer card open on /my, by the raiser's key. */
  answer?: Locator;
  /** A Hand's end before Care moved it. */
  expiryBefore?: { hand: string; expiry: number };
  /** The words each giver gave, by persona key (for the thread's own side). */
  gave: Record<string, string>;
  /** What was typed for a step's English words, in the show's language (a later step names them in English). */
  said: Record<string, string>;
}

export interface Ctx {
  world: World;
  director: Director;
  actors: Map<string, Actor>;
  notes: Notes;
  /** Runs the step's `form` checks; a verb calls it right before its last press. */
  form: () => Promise<void>;
}

/** Whose Farcaster client a persona's is. Its notifications' token is the persona's key, by which play.ts finds the phone. */
export function holderOf(world: World, key: string, persona: Persona): Holder {
  if (persona.wallet.kind !== "farcaster") throw new Error(`${persona.name} has no Farcaster client`);
  return { rpc: world.rpcUrl, account: walletOf(persona.wallet).address(persona.wallet as never)!, fid: 4240 + persona.wallet.account, phone: persona.wallet.app === "phone", ...(world.scenario.site?.includes("notify") ? { token: key } : {}) };
}

/** The raise a link comes from: the link itself, or the link a Shake was made on, back to the raise. */
function raiseOf(world: World, link: string): Extract<Action, { do: "raise" }> {
  const steps = world.scenario.steps;
  for (const [i, step] of steps.entries()) {
    if (!("as" in step) || step.as !== link) continue;
    if (step.do === "raise") return step;
    if ("link" in step && typeof step.link === "string") return raiseOf(world, step.link);
    // A Shake on the screens is made on the link its shaker opened last.
    const opened = steps.slice(0, i).reverse().find((s) => s.do === "open" && s.who === step.who);
    if (opened && opened.do === "open") return raiseOf(world, opened.link);
  }
  throw new Error(`no raise in this scenario makes or leads to the link "${link}"`);
}

/** Presses a button as a person does; `hold` keeps the press down as a button held to confirm wants (apps/web/src/ui/hold.ts). */
async function press(ctx: Ctx, locator: Locator, hold = false): Promise<void> {
  await ctx.director.point(locator);
  await atRest(locator);
  await locator.click(hold ? { delay: HOLD_PRESS_MS } : undefined);
}

/** How long the page and the element must stand still before a press. */
const REST_MS = 200;

/**
 * Waits until nothing on the page has scrolled and the element has not moved for REST_MS (at most
 * three seconds). A press can start a smooth scroll that ends in a jump to where the page comes to
 * rest (ui/Sectioned.tsx brings a pressed section under the strip, design/sections.css snaps): a
 * person presses next when the page is still, a script within the same quarter second. Playwright's
 * own check does not see it for the screen's action, which is sticky and so stands still while the
 * page scrolls under it, then moves at once when the page reaches its end: the press lands beside
 * it, or a hold leaves it and comes to nothing. The page keeps the time of its last scroll from the
 * first press on, so a press on a page at rest does not wait.
 */
async function atRest(locator: Locator): Promise<void> {
  await locator.evaluate(
    (element, quiet) =>
      new Promise<void>((done) => {
        const view = element.ownerDocument.defaultView ?? window;
        const kept = view as Window & { __demoScrolled?: number };
        const start = performance.now();
        // Scroll events do not bubble, but a listener on the window in the capture phase hears every scroller's.
        if (kept.__demoScrolled === undefined) {
          kept.__demoScrolled = start;
          view.addEventListener("scroll", () => (kept.__demoScrolled = performance.now()), { capture: true, passive: true });
        }
        const top = () => element.getBoundingClientRect().top;
        let seen = top();
        let moved = 0;
        const look = () => {
          const now = performance.now();
          const at = top();
          if (at !== seen) [seen, moved] = [at, now];
          if (now - Math.max(moved, kept.__demoScrolled!) >= quiet || now - start > 3_000) done();
          else view.setTimeout(look, 16);
        };
        view.setTimeout(look, 16);
      }),
    REST_MS,
  );
}

async function type(ctx: Ctx, locator: Locator, text: string): Promise<void> {
  await ctx.director.point(locator);
  // Words are typed for the show; a link is pasted, as a person does (an answer's link runs to
  // well over a thousand characters).
  if (ctx.director.options.on && !/^https?:\/\//.test(text)) await locator.pressSequentially(text, { delay: 18 / ctx.director.options.speed });
  else await locator.fill(text);
}

/**
 * The long address of a link block (ui/LinkOut.tsx), which the checks and craft.ts read. Once the
 * relays keep the short link the block shows that one; the long one is copied from the "Long link"
 * sheet, closed again after. With no short link made the block's own copy is the long address.
 */
async function longLink(ctx: Ctx, page: Page, block: Locator): Promise<string> {
  const row = block.getByTestId(TID.short.row);
  await expect(row).toBeVisible({ timeout: 15_000 });
  if ((await row.getAttribute("data-value")) !== "made") {
    await press(ctx, row.getByTestId(TID.kit.copyButton).first());
    return page.evaluate(() => navigator.clipboard.readText());
  }
  // The "Long link" row stands among the other ways under the copy block (ui/LinkOut.tsx), which one row opens; a screen has one link block.
  if (!(await page.getByTestId(TID.short.long).isVisible())) await press(ctx, page.getByTestId(TID.kit.linkMore).first());
  await press(ctx, page.getByTestId(TID.short.long));
  const long = page.getByTestId(TID.short.longRow);
  await press(ctx, long.getByTestId(TID.kit.copyButton).first());
  const text = await page.evaluate(() => navigator.clipboard.readText());
  await page.keyboard.press("Escape");
  await expect(long).toHaveCount(0);
  return text;
}

async function choose(actor: Actor): Promise<void> {
  await walletOf(actor.persona.wallet).choose(actor.page, actor.persona.wallet as never);
}

/** Connects the persona's wallet unless the page already shows one connected. */
async function connected(actor: Actor): Promise<void> {
  if ((await actor.page.getByTestId(TID.shell.personOpen).count()) === 0) await choose(actor);
  const address = walletOf(actor.persona.wallet).address(actor.persona.wallet as never);
  if (address) await expect(actor.page.getByTestId(TID.shell.personOpen).first()).toHaveAttribute("data-value", address);
}

/**
 * Answers the connect sheet as often as it comes, and returns once the raise has moved past
 * connecting (its steps stand at a later one, or the hand is up). It waits for this persona's own
 * entry in the sheet, not for the sheet: a sheet that flashes while closing after a pick would
 * otherwise be answered again.
 */
async function answerPrompts(ctx: Ctx, actor: Actor): Promise<void> {
  const { page, persona } = actor;
  const entry = walletOf(persona.wallet).entry(page, persona.wallet as never);
  const on = page.locator(`[data-testid="${TID.raise.steps}"]:not([data-step="connect"]), [data-testid="${TID.raise.up}"]`).first();
  for (let round = 0; round < 3; round++) {
    const which = await Promise.race([
      entry.waitFor({ timeout: 15_000 }).then(() => "connect" as const),
      on.waitFor({ timeout: 15_000 }).then(() => "on" as const),
    ]).catch(() => undefined);
    // Moving on wins when both show: the sheet may still be closing after the pick.
    if (which !== "connect" || (await on.isVisible())) return;
    await ctx.director.beat(500);
    const kind = walletOf(persona.wallet);
    if (kind.answer) {
      await kind.answer(page, persona.wallet as never);
      continue;
    }
    // The pick can race the sheet closing; a missed press is retried by the next round.
    await ctx.director.point(entry);
    await entry.click({ timeout: 5_000 }).catch(() => undefined);
  }
}

/** The address a payee choice lands at; a fresh one is made (and named) here. */
function payeeAddress(ctx: Ctx, actor: Actor, payee: Payee): Address | null {
  if (payee === "wallet") return walletOf(actor.persona.wallet).address(actor.persona.wallet as never);
  return ctx.world.freshAddress(payee === "fresh-address" ? actor.key : payee.fresh);
}

/** "Who gets the thanks?", in the screen's own section: an address pasted under "Someone else". */
async function payeeAt(ctx: Ctx, actor: Actor, address: Address): Promise<void> {
  const { page } = actor;
  await press(ctx, page.getByRole("radio", { name: phrase("kit.payee.address"), exact: true }));
  await type(ctx, page.getByRole("textbox", { name: phrase("kit.payee.addressLabel"), exact: true }), address);
  await expect(page.locator('[data-reading="ok"], [data-reading="flagged"]')).toBeVisible();
}

/** Opens the page of the answer this device sent (the newest), from the list of Given, with the persona's account in. */
async function openGiven(ctx: Ctx, actor: Actor): Promise<void> {
  const { page } = actor;
  await page.goto("/my/given");
  const item = page.getByTestId(TID.my.givenItem).first();
  await expect(item).toBeVisible({ timeout: 30_000 });
  await connected(actor);
  await press(ctx, item.locator("a").first());
  await expect.poll(() => page.url(), { timeout: 15_000 }).toMatch(/\/my\/given\/[0-9a-f-]+$/);
}

/** Opens the raiser's own page of a Hand, with their account in and the lock open. */
async function openRaised(ctx: Ctx, actor: Actor, hand: string): Promise<void> {
  const { page } = actor;
  await page.goto(`/my/raised/${ctx.world.handId(hand)}`);
  const unlock = page.getByTestId(TID.my.unlock);
  const way = page.getByTestId(TID.wallet.connect).first();
  // The page asks for the account first, unless this tab is still connected. The lock then
  // opens by itself for an account that confirms on the page; one with a window of its own
  // presses the button.
  await expect(unlock.or(way).first()).toBeAttached({ timeout: 30_000 });
  if (await way.isVisible()) await choose(actor);
  await expect(unlock).toHaveAttribute("data-value", /^(locked|unlocked)$/, { timeout: 30_000 });
  if ((await unlock.getAttribute("data-value")) === "locked") await press(ctx, unlock);
  await expect(unlock).toHaveAttribute("data-value", "unlocked", { timeout: 30_000 });
}

/** Records every value the raise's tx rail takes, in order (window.__demoRail). */
async function recordRail(page: Page): Promise<void> {
  await page.evaluate((testId) => {
    const w = window as unknown as { __demoRail: string[] };
    w.__demoRail = [];
    const note = () => {
      for (const rail of Array.from(document.querySelectorAll(`[data-testid="${testId}"]`))) {
        const value = rail.getAttribute("data-value") ?? "";
        if (w.__demoRail.at(-1) !== value) w.__demoRail.push(value);
      }
    };
    new MutationObserver(note).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-value"] });
  }, TID.raise.txRail);
}

async function rows(page: Page, testId: string) {
  return page.getByTestId(testId).evaluateAll((items) =>
    items.map((item) => ({ kind: item.getAttribute("data-kind")!, payee: item.getAttribute("data-payee")!, amount: item.getAttribute("data-amount")!, landed: item.getAttribute("data-landed") ?? "" })),
  );
}

export async function run(ctx: Ctx, who: Actor | undefined, action: Action): Promise<void> {
  const { world } = ctx;
  switch (action.do) {
    case "say":
      return ctx.director.beat(2_500);

    case "look":
      return ctx.director.beat(1_500);

    case "clock":
      await world.moveClock(action.days);
      return ctx.director.beat(1_500);

    case "block":
      await world.block(world.addr(action.address), action.blocked);
      return ctx.director.beat(800);

    case "service":
      world.service(action.service, action.on);
      return ctx.director.beat(800);

    case "raise": {
      const actor = who!;
      const { page } = actor;
      await page.goto("/raise");
      await expect(page.getByTestId(TID.raise.what)).toBeVisible({ timeout: 30_000 });
      await type(ctx, page.getByTestId(TID.raise.what), LANG === "ru" ? (action.titleRu ?? action.title) : action.title);
      if (LANG === "ru") ctx.notes.said[action.title] = action.titleRu ?? action.title;
      if (action.details) {
        await type(ctx, page.getByTestId(TID.raise.details), LANG === "ru" ? (action.detailsRu ?? action.details) : action.details);
      }
      if (typeof action.reward === "string") {
        await press(ctx, page.locator(`[data-testid="${TID.raise.rewardChip}"][data-value="${action.reward}"]`));
      } else {
        await press(ctx, page.locator(`[data-testid="${TID.raise.rewardChip}"][data-value="custom"]`));
        await type(ctx, page.getByTestId(TID.raise.rewardCustom).locator("input"), action.reward.custom);
      }
      const days = action.days ?? 30;
      await press(ctx, page.locator(`[data-testid="${TID.raise.expiryChip}"][data-value="${days}"]`));
      await press(ctx, page.locator(`[data-testid="${TID.raise.visibility}"][data-value="${action.visibility ?? "unlisted"}"]`));
      if (action.fineTune) await press(ctx, page.getByTestId(TID.raise.fineTune));
      const raiser = walletOf(actor.persona.wallet).address(actor.persona.wallet as never);
      if (raiser) await world.remember("usd", raiser);
      await recordRail(page);
      await ctx.form();
      const now = await chainNow(world.chain);
      const nonce = raiser ? await world.chain.client.getTransactionCount({ address: raiser }) : 0;
      ctx.notes.raiseAt = { timestamp: now.timestamp, nonce, days, hand: action.as };
      await expect(page.getByTestId(TID.raise.swipe)).toBeEnabled({ timeout: 15_000 });
      await press(ctx, page.getByTestId(TID.raise.swipe), true);
      await answerPrompts(ctx, actor);
      const up = page.getByTestId(TID.raise.up);
      await expect(up).toBeVisible({ timeout: 45_000 });
      world.handIds.set(action.as, BigInt((await up.getAttribute("data-hand-id"))!));
      world.raisers.set(action.as, actor.key);
      await ctx.director.beat(800);
      // Inside a Farcaster client the link goes on as a cast (open's `from`), which names it then.
      if (actor.persona.wallet.kind !== "farcaster") world.links.set(action.as, await longLink(ctx, page, page.getByTestId(TID.raise.copy)));
      ctx.notes.rail = await page.evaluate(() => (window as unknown as { __demoRail?: string[] }).__demoRail ?? []);
      // A signer that answers differently each time cannot rebuild the link: the page keeps a
      // locked copy until the person says the link is saved. They saved it: they copied it.
      if (await page.getByTestId(TID.raise.lockedCopy).isVisible()) {
        await ctx.director.beat(1_000);
        await ctx.director.point(page.getByTestId(TID.raise.savedTick));
        await page.getByTestId(TID.raise.savedTick).check();
        await expect(page.getByTestId(TID.raise.copyGone)).toBeVisible({ timeout: 15_000 });
      }
      return;
    }

    case "raise-sdk": {
      const flags = ["--token", action.token ?? "usd", "--reward", action.reward, "--title", action.title, "--mode", action.mode ?? "unlisted"];
      if (action.gasK !== undefined) flags.push("--gas-k", String(action.gasK));
      const made = world.craft<{ handId: string; address: string }>("raise", ...flags);
      world.handIds.set(action.as, BigInt(made.handId));
      world.links.set(action.as, made.address);
      world.raisers.set(action.as, who!.key);
      return ctx.director.beat(800);
    }

    case "open": {
      const { page } = who!;
      if (action.from) {
        const sender = ctx.actors.get(action.from);
        if (!sender) throw new Error(`open: no persona "${action.from}" sent ${action.link}`);
        const root = raiseOf(world, action.link);
        const reward = rewardOf(root);
        const title = LANG === "ru" ? (root.titleRu ?? root.title) : root.title;
        if (who!.persona.wallet.kind === "farcaster") {
          // In a Farcaster client the sender shares by casting: "Post" opens the client's composer
          // with the link as the cast's card. The persona sees the cast in their feed and taps the card.
          const row = sender.page.getByTestId(TID.raise.copy).or(sender.page.getByTestId(TID.shake.copy)).first();
          const before = (await castsOf(hostOf(sender.page))).length;
          await press(ctx, row.getByTestId(TID.kit.postButton).first());
          await expect.poll(async () => (await castsOf(hostOf(sender.page))).length, { timeout: 20_000 }).toBeGreaterThan(before);
          const cast = (await castsOf(hostOf(sender.page))).at(-1)!;
          const embed = cast.embeds?.[0] ?? cast.text.match(/https?:\/\/\S+/)?.[0];
          if (!embed?.includes("#")) throw new Error(`open: the cast carries no whole link (${JSON.stringify(cast)})`);
          expect([...world.links.entries()].filter(([name, link]) => name !== action.link && link === embed), "a cast carries a new address").toEqual([]);
          world.links.set(action.link, embed);
          const host = hostOf(page);
          const site = world.stand.site!;
          // The app puts only the hand's card in the composer; the words are the sender's own, typed there.
          const own = sender.persona.role === "raiser"
            ? (LANG === "ru" ? "Поможете или передадите тому, кто сможет?" : "Can you help, or pass this on to someone who can?")
            : (LANG === "ru" ? "Передаю дальше. Вдруг вы знаете кого-то?" : "Passing this on. Maybe you know someone?");
          await showCast(host, site, { from: nameIn(sender.persona.name), color: sender.persona.color ?? "#868e96", text: cast.text.trim() || own, embed, title, reward }, holderOf(world, who!.key, who!.persona));
          await ctx.director.beat(1_500);
          await press(ctx, host.locator('[data-demo="cast-card"]'));
          await host.waitForFunction(() => document.body.dataset.ready === "1", null, { timeout: 45_000 });
          await appFrame(host, site);
          await expect(page.getByTestId(TID.hand.card)).toBeVisible({ timeout: 30_000 });
          return ctx.director.beat(1_200);
        }
        // The sender copies the link on their own screen, as one does before pasting it in a chat.
        const copy = sender.page.getByTestId(TID.raise.copy).or(sender.page.getByTestId(TID.shake.copy)).first();
        if (await copy.isVisible().catch(() => false)) await press(ctx, copy);
        await showChat(page, world.stand.site!, {
          from: nameIn(sender.persona.name),
          color: sender.persona.color ?? "#868e96",
          link: world.link(action.link),
          title,
          reward,
        });
        await ctx.director.beat(1_500);
        await press(ctx, page.locator('[data-demo="chat-link"]'));
      } else await page.goto(world.link(action.link));
      await expect(page.getByTestId(TID.hand.card)).toBeVisible({ timeout: 30_000 });
      // The fragment is taken into the tab and leaves the address bar.
      await expect.poll(() => page.evaluate(() => location.href)).not.toContain("#");
      return ctx.director.beat(1_200);
    }

    case "shake": {
      const actor = who!;
      const { page } = actor;
      await press(ctx, page.getByTestId(TID.hand.shake));
      await expect.poll(() => page.url(), { timeout: 15_000 }).toMatch(/\/shake$/);
      const bps = action.marginBps ?? 0;
      let payee: Address | null = null;
      if (bps > 0) {
        // A ready margin is a chip; any other is "Your call", which opens the slider.
        const ready = page.locator(`[data-testid="${TID.shake.marginChip}"][data-value="${bps}"]`);
        if ((await ready.count()) > 0) {
          await press(ctx, ready);
        } else {
          await press(ctx, page.locator(`[data-testid="${TID.shake.marginChip}"][data-value="custom"]`));
          await ctx.director.point(page.getByTestId(TID.shake.slider));
          await page.getByTestId(TID.shake.slider).fill(String(bps));
        }
        await expect(page.getByTestId(TID.shake.marginMoney)).toHaveAttribute("data-value", String(bps));
        const choice: Payee = action.payee ?? "fresh-address";
        payee = payeeAddress(ctx, actor, choice);
        if (choice === "wallet" && actor.persona.wallet.kind !== "none") {
          // "Me", as a person does: with no account in it opens the way in, and the margin goes to the account.
          await press(ctx, page.getByRole("radio", { name: phrase("kit.payee.me"), exact: true }));
          if ((await page.getByTestId(TID.shell.personOpen).count()) === 0) await choose(actor);
        } else {
          if (!payee) throw new Error(`shake: ${actor.persona.name} has no address to paste`);
          await payeeAt(ctx, actor, payee);
        }
      }
      await ctx.form();
      await press(ctx, page.getByTestId(TID.shake.swipe));
      const readBack = page.getByTestId(TID.shake.readBack);
      await expect(readBack).toHaveAttribute("data-bps", String(bps));
      if (payee) await expect(readBack).toHaveAttribute("data-payee", payee);
      if (actor.persona.wallet.kind !== "farcaster") {
        const text = await longLink(ctx, page, page.getByTestId(TID.shake.copy));
        expect(text, "a shake makes an address").toContain("#");
        expect([...world.links.values()], "a shake makes a new address").not.toContain(text);
        world.links.set(action.as, text);
      }
      return ctx.director.beat(800);
    }

    case "give": {
      const actor = who!;
      const { page } = actor;
      const words = LANG === "ru" ? (action.wordsRu ?? action.words) : action.words;
      ctx.notes.gave[actor.key] = words;
      ctx.notes.said[action.words] = words;
      await press(ctx, page.getByTestId(TID.hand.give));
      await expect.poll(() => page.url(), { timeout: 15_000 }).toMatch(/\/give$/);
      await type(ctx, page.getByTestId(TID.give.words), words);
      if (action.details) {
        const details = LANG === "ru" ? (action.detailsRu ?? action.details) : action.details;
        ctx.notes.said[action.details] = details;
        await type(ctx, page.getByTestId(TID.give.gist), details);
      }
      const choice = action.payee ?? "wallet";
      const payee = payeeAddress(ctx, actor, choice);
      if (choice === "wallet") {
        // "Me": pressed with no account it opens the stand's own sheet of accounts, or Privy's window in a build with Privy.
        await press(ctx, page.getByRole("radio", { name: phrase("kit.payee.me"), exact: true }));
        await choose(actor);
      } else {
        await payeeAt(ctx, actor, payee!);
      }
      if (payee) {
        await world.remember("usd", payee);
        await expect(page.getByTestId(TID.give.payee)).toHaveAttribute("data-value", payee);
      }
      await ctx.form();
      await press(ctx, page.getByTestId(TID.give.swipe), true);
      await walletOf(actor.persona.wallet).approve?.(page, actor.persona.wallet as never);
      // Delivered: under the lens the count in words, in the calm view (DEMO_LENS=off) "Sent to the
      // raiser"; both carry the count of relays that took it (data-value "1/1").
      if ((action.delivery ?? "relay") === "relay") {
        if (LENS === "on") await expect(page.getByTestId(TID.give.delivered)).toContainText(phrase("give.delivered.one"), { timeout: 30_000 });
        else await expect(page.getByTestId(TID.give.delivered)).toHaveAttribute("data-value", /^[1-9]\d*\//, { timeout: 30_000 });
      }
      else await expect(page.getByTestId(TID.give.fallback)).toContainText(phrase("give.fallback"), { timeout: 60_000 });
      if (action.as) {
        const copy = page.getByTestId(TID.give.copy);
        await expect(copy).toHaveAttribute("data-value", /#/);
        world.links.set(action.as, (await copy.getAttribute("data-value"))!);
      }
      return ctx.director.beat(1_000);
    }

    case "read-answers": {
      const actor = who!;
      const { page } = actor;
      await openRaised(ctx, actor, action.hand);
      const answer = action.words ? page.getByTestId(TID.my.answer).filter({ hasText: ctx.notes.said[action.words] ?? action.words }) : page.getByTestId(TID.my.answer);
      await expect(answer).toHaveCount(1, { timeout: 30_000 });
      // `total`: how many answers the page shows in all (an extra or doubled card is caught).
      if (action.total !== undefined) await expect(page.getByTestId(TID.my.answer), "answers on My hands").toHaveCount(action.total);
      await ctx.director.point(answer);
      // Among several answers each is one row, its first line: the one meant is opened, and what is done next is done in it.
      const row = answer.getByTestId(TID.my.answerRow);
      if ((await row.count()) > 0) await press(ctx, row);
      ctx.notes.answer = answer;
      return ctx.director.beat(1_000);
    }

    case "reply": {
      const answer = ctx.notes.answer;
      if (!answer) throw new Error("reply: read the answers first (read-answers)");
      const words = LANG === "ru" ? (action.wordsRu ?? action.words) : action.words;
      ctx.notes.said[action.words] = words;
      await type(ctx, answer.getByTestId(TID.my.replyInput), words);
      await press(ctx, answer.getByTestId(TID.my.replySend));
      // The reply's state is "sent" in either view; under the lens the page also says how many
      // relays took it: "Delivered to 1 of 1 relay." / "Доставлено на 1 из 1 реле.".
      const state = answer.getByTestId(TID.my.replyState);
      await expect(state).toHaveAttribute("data-value", "sent", { timeout: 20_000 });
      if (LENS !== "off") await expect(state).toContainText(LANG === "ru" ? /1 из 1/ : /1 of 1/);
      return ctx.director.beat(1_000);
    }

    case "write": {
      const { page } = who!;
      const words = LANG === "ru" ? (action.wordsRu ?? action.words) : action.words;
      ctx.notes.said[action.words] = words;
      const thread = page.getByTestId(TID.give.thread);
      // The raiser's reply reached the giver's tab first; the giver answers it there.
      await expect(thread.locator('[data-from="raiser"]').first()).toBeVisible({ timeout: 30_000 });
      await ctx.director.point(thread.locator('[data-from="raiser"]').last());
      await type(ctx, page.getByTestId(TID.give.replyInput), words);
      await press(ctx, page.getByTestId(TID.give.replySend));
      await expect(thread.locator('[data-from="you"]').filter({ hasText: words })).toBeVisible({ timeout: 20_000 });
      return ctx.director.beat(1_000);
    }

    case "thank": {
      const actor = who!;
      const { page } = actor;
      if (action.link) {
        await page.goto("/thank");
        await type(ctx, page.getByTestId(TID.thank.input), world.link(action.link));
        await press(ctx, page.getByTestId(TID.thank.open));
      } else {
        if (!ctx.notes.answer) {
          if (!action.hand) throw new Error("thank: name the hand or the give link");
          await run(ctx, actor, { do: "read-answers", hand: action.hand });
        }
        await press(ctx, ctx.notes.answer!.getByTestId(TID.my.answerThank));
        ctx.notes.answer = undefined;
      }
      await expect.poll(() => page.url(), { timeout: 15_000 }).toMatch(/\/thank$/);
      await expect(page.getByTestId(TID.thank.predicted)).toBeVisible({ timeout: 30_000 });
      await connected(actor);
      ctx.notes.predicted = (await rows(page, TID.thank.predictedRow)).map(({ kind, payee, amount }) => ({ kind, payee, amount }));
      if (action.anyway) {
        // A route re-signed shorter: nothing is sent until every shaker it drops is ticked and "anyway" pressed.
        await expect(page.getByTestId(TID.thank.resigned)).toBeVisible();
        await expect(page.getByTestId(TID.thank.swipe), "no thank before the dropped are ticked").toBeDisabled();
        for (const tick of await page.getByTestId(TID.thank.droppedTick).all()) {
          await ctx.director.point(tick);
          await tick.check();
        }
        await press(ctx, page.getByTestId(TID.thank.anyway));
      }
      const cost = page.getByTestId(TID.thank.cost);
      await expect(cost.locator('[data-paid="ahand"]').or(cost.getByText(phrase("kit.cost.line"))).first()).toBeVisible({ timeout: 30_000 });
      await ctx.director.point(page.getByTestId(TID.thank.predicted));
      await ctx.form();
      await expect(page.getByTestId(TID.thank.swipe)).toBeEnabled();
      await press(ctx, page.getByTestId(TID.thank.swipe), true);
      const done = page.getByTestId(TID.thank.done);
      await expect(done).toBeVisible({ timeout: 60_000 });
      world.lastTx = { hash: (await done.getAttribute("data-hash")) as Hex, what: "thank" };
      await done.scrollIntoViewIfNeeded();
      return ctx.director.beat(1_500);
    }

    case "add-app": {
      const host = hostOf(who!.page);
      const add = host.locator('[data-demo="add-app"]');
      await expect(add).toBeVisible({ timeout: 20_000 });
      await ctx.director.beat(1_200);
      await press(ctx, add);
      await expect(add).toHaveCount(0);
      // The page asks the notify server for its key, then writes on the relays where to tell this person.
      await expect.poll(() => who!.watched.published, { message: "the watch went to the relays", timeout: 20_000 }).toContain(WATCH_KIND);
      return ctx.director.beat(1_000);
    }

    case "leave":
      await closeApp(hostOf(who!.page));
      return ctx.director.beat(1_000);

    case "notified": {
      const { page } = who!;
      const host = hostOf(page);
      const notice = host.locator('[data-demo="notice"]');
      await expect(notice).toContainText(TOLD[LANG][action.of].title, { timeout: 45_000 });
      await ctx.director.beat(2_000);
      await press(ctx, notice);
      await host.waitForURL(/view=app/);
      await clientDrawn(host);
      await appFrame(host, world.stand.site!);
      return ctx.director.beat(1_000);
    }

    case "find": {
      const { page } = who!;
      await page.goto("/hands");
      // A list takes a Hand once the chain has settled it: the page is asked again until it stands there.
      const item = page.locator(`[data-testid="${TID.hands.item}"][data-value$="/${world.handId(action.hand)}"]`);
      await expect(async () => {
        if ((await item.count()) === 0) await page.reload();
        await expect(item).toBeVisible({ timeout: 5_000 });
      }).toPass({ timeout: 60_000 });
      await ctx.director.beat(1_500);
      await press(ctx, item.locator("a"));
      await expect(page.getByTestId(TID.hand.card)).toBeVisible({ timeout: 30_000 });
      return ctx.director.beat(1_200);
    }

    case "read-comments": {
      const { page } = who!;
      await openRaised(ctx, who!, action.hand);
      const row = page.getByTestId(TID.hand.commentsRow);
      await expect(row).toBeVisible({ timeout: 30_000 });
      await press(ctx, row);
      await expect(page.getByTestId(TID.hand.comments)).toBeVisible();
      return ctx.director.beat(1_200);
    }

    case "comment": {
      const actor = who!;
      const { page } = actor;
      const words = LANG === "ru" ? (action.wordsRu ?? action.words) : action.words;
      ctx.notes.said[action.words] = words;
      const talk = page.getByTestId(TID.hand.comments);
      await expect(talk).toBeVisible({ timeout: 30_000 });
      await type(ctx, talk.getByTestId(TID.hand.commentInput), words);
      await press(ctx, talk.getByTestId(TID.hand.commentSend));
      // Taken by the list, and read back from it with its author's signature.
      await expect(talk.getByText(words)).toBeVisible({ timeout: 30_000 });
      await expect(talk.getByTestId(TID.hand.commentInput)).toHaveValue("");
      await expect(talk.locator('[data-state="waiting"]')).toHaveCount(0, { timeout: 30_000 });
      return ctx.director.beat(1_200);
    }

    case "refund": {
      const actor = who!;
      const { page } = actor;
      const card = page.getByTestId(TID.hand.card);
      // The view follows the chain's next block, no reload.
      await expect(card).toHaveAttribute("data-state", "expired", { timeout: 20_000 });
      await ctx.director.point(page.getByTestId(TID.hand.expired));
      if ((await page.getByTestId(TID.shell.personOpen).count()) === 0) await choose(actor);
      await ctx.form();
      await press(ctx, page.getByTestId(TID.hand.refund), true);
      await expect(page.getByTestId(TID.hand.closed)).toHaveAttribute("data-value", "refunded", { timeout: 30_000 });
      return ctx.director.beat(1_200);
    }

    case "donate": {
      const actor = who!;
      const { page } = actor;
      if (actor.persona.role === "giver") {
        await openGiven(ctx, actor);
        await expect(page.getByTestId(TID.my.givenThanked)).toBeVisible({ timeout: 30_000 });
      } else if (action.hand) {
        await page.goto(`/my/raised/${world.handId(action.hand)}`);
        await connected(actor);
      }
      // The row names the fund and is shut: nothing is asked of anyone who does not open it.
      const row = page.getByTestId(TID.thank.fundRow);
      await expect(row).toHaveAttribute("aria-expanded", "false", { timeout: 30_000 });
      await press(ctx, row);
      await expect(page.getByTestId(TID.thank.fundCost)).toBeVisible({ timeout: 30_000 });
      await ctx.form();
      const send = page.getByTestId(TID.thank.fundSend);
      await expect(send).toBeEnabled({ timeout: 20_000 });
      await press(ctx, send, true);
      await expect(page.getByTestId(TID.thank.fundDone)).toBeVisible({ timeout: 60_000 });
      return ctx.director.beat(1_500);
    }

    case "down": {
      const actor = who!;
      const { page } = actor;
      const words = LANG === "ru" ? (action.wordsRu ?? action.words) : action.words;
      if (actor.persona.role === "giver") {
        await openGiven(ctx, actor);
        await expect(page.getByTestId(TID.down.line)).toBeVisible({ timeout: 30_000 });
        await press(ctx, page.getByTestId(TID.down.go));
      } else {
        if (!action.hand) throw new Error("down: name the hand whose helper the raiser thanked");
        await page.goto(`/my/raised/${world.handId(action.hand)}`);
        await connected(actor);
        const row = page.getByTestId(TID.down.askerRow);
        await expect(row).toBeVisible({ timeout: 30_000 });
        await press(ctx, row);
      }
      await expect.poll(() => page.url(), { timeout: 15_000 }).toContain("/down/");
      await type(ctx, page.getByTestId(TID.down.text), words);
      await expect(page.getByTestId(TID.down.cost)).toBeVisible({ timeout: 30_000 });
      await ctx.director.point(page.getByTestId(TID.down.price));
      await ctx.form();
      const swipe = page.getByTestId(TID.down.swipe);
      await expect(swipe).toBeEnabled({ timeout: 20_000 });
      await press(ctx, swipe, true);
      await expect(page.getByTestId(TID.down.done)).toBeVisible({ timeout: 60_000 });
      return ctx.director.beat(1_500);
    }

    case "record": {
      const actor = who!;
      const { page } = actor;
      const account = walletOf(actor.persona.wallet).address(actor.persona.wallet as never)!;
      const ids = { "✋": { waiting: TID.shell.personRaiseWaiting, taken: TID.shell.personRaiseTaken }, "🤝": { waiting: TID.shell.personShakeWaiting, taken: TID.shell.personShakeTaken }, "🙏": { waiting: TID.shell.personThankWaiting, taken: TID.shell.personThankTaken } }[action.signal];
      await connected(actor);
      const before = (await world.held(account))[action.signal];
      await press(ctx, page.getByTestId(TID.shell.personOpen).first());
      const disc = page.getByTestId(TID.shell.personSignals).locator(`button[data-signal="${action.signal}"]`);
      // The figure on the disc's edge says something waits, and a press on the disc records it.
      await expect(disc.locator(".ah-signal__more")).toBeVisible({ timeout: 30_000 });
      await ctx.form();
      await press(ctx, disc);
      const taken = page.getByTestId(ids.taken);
      // Said for a screen reader only: the count in the disc is what the eye gets.
      await expect(taken).toBeAttached({ timeout: 60_000 });
      const said = BigInt((await taken.textContent())?.match(/\d+/)?.[0] ?? "0");
      expect((await world.held(account))[action.signal] - before, `the ${action.signal} the sheet says it recorded are on the chain`).toBe(said);
      await ctx.director.beat(1_500);
      await page.locator("dialog[open] .ah-sheet__close").click();
      await expect(page.getByTestId(TID.shell.person)).toBeHidden();
      return ctx.director.beat(800);
    }

    case "tip": {
      const actor = who!;
      const { page } = actor;
      if (action.link) {
        await page.goto("/tip");
        await type(ctx, page.getByTestId(TID.thank.input), world.link(action.link));
        await press(ctx, page.getByTestId(TID.thank.open));
      } else {
        const answer = ctx.notes.answer;
        if (!answer) throw new Error("tip: read the answers first (read-answers), or name the give link");
        await press(ctx, answer.getByTestId(TID.my.answerTipOpen).or(answer.getByTestId(TID.my.answerTip)));
        ctx.notes.answer = undefined;
      }
      await expect.poll(() => page.url(), { timeout: 15_000 }).toMatch(/\/tip$/);
      const amount = page.getByTestId(TID.thank.tipAmount).locator("input");
      await expect(amount).toBeVisible({ timeout: 30_000 });
      await connected(actor);
      await type(ctx, amount, action.amount);
      await expect(page.getByTestId(TID.thank.predicted)).toBeVisible({ timeout: 30_000 });
      ctx.notes.predicted = (await rows(page, TID.thank.predictedRow)).map(({ kind, payee, amount }) => ({ kind, payee, amount }));
      await expect(page.getByTestId(TID.thank.cost)).toContainText(phrase("kit.cost.line"), { timeout: 30_000 });
      await ctx.form();
      const swipe = page.getByTestId(TID.thank.tipSwipe);
      await expect(swipe).toBeEnabled({ timeout: 20_000 });
      await press(ctx, swipe, true);
      await expect(page.getByTestId(TID.thank.tipDone)).toBeVisible({ timeout: 60_000 });
      return ctx.director.beat(1_500);
    }

    case "review-thank": {
      const { page } = who!;
      await page.goto("/thank");
      await type(ctx, page.getByTestId(TID.thank.input), world.link(action.link));
      await press(ctx, page.getByTestId(TID.thank.open));
      await expect(page.getByTestId(TID.thank.predicted)).toBeVisible({ timeout: 30_000 });
      return ctx.director.beat(1_500);
    }

    case "shake-sdk": {
      let link = world.link(action.link);
      const times = action.times ?? (action.until === "full" ? 100 : 1);
      for (let i = 0; i < times; i++) {
        if (action.until === "full" && world.craft<{ shakesLeft: number }>("open", link).shakesLeft <= 0) break;
        const margin = action.marginBps ? ["--margin", String(action.marginBps), "--payee-account", "2"] : [];
        link = world.craft<{ address: string }>("shake", link, ...margin).address;
      }
      world.links.set(action.as, link);
      return ctx.director.beat(800);
    }

    case "give-sdk": {
      const given = world.craft<{ address: string; account: Address }>("wrap-6492", world.link(action.link));
      world.links.set(action.as, given.address);
      await world.name(action.as, given.account, true);
      return ctx.director.beat(800);
    }

    case "seed": {
      const made = world.seed<{ handId: string; address: string; firstGiveAddress: string; secondGiveAddress: string; dropped: { payee: Address | null }[] }>(action.fixture);
      world.handIds.set(action.as, BigInt(made.handId));
      world.links.set(action.as, made.address);
      world.links.set(`${action.as}-first`, made.firstGiveAddress);
      world.links.set(`${action.as}-second`, made.secondGiveAddress);
      const first = world.opened(`${action.as}-first`);
      await world.name(`${action.as}-a`, first.route[0]!.payee!);
      await world.name(`${action.as}-b`, first.route[1]!.payee!);
      await world.name(`${action.as}-giver`, world.opened(`${action.as}-second`).give!.payee);
      return ctx.director.beat(800);
    }

    case "fund":
    case "extend": {
      const actor = who!;
      const { page } = actor;
      const id = world.handId(action.hand);
      ctx.notes.expiryBefore = { hand: action.hand, expiry: (await hands(world.chain, world.core, id)).expiry };
      await page.goto(`/care/${id}`);
      // Adding and extending are offered to the account that raised the Hand only, once it is in.
      await connected(actor);
      await expect(page.getByTestId(action.do === "fund" ? TID.care.fundInput : TID.care.extendChip).first()).toBeVisible({ timeout: 20_000 });
      if (action.do === "fund") {
        await type(ctx, page.getByTestId(TID.care.fundInput).locator("input"), action.amount);
        await expect(page.getByTestId(TID.kit.costLine).first()).toBeVisible({ timeout: 15_000 });
        await ctx.form();
        await press(ctx, page.getByTestId(TID.care.fundSwipe), true);
        await expect(page.getByTestId(TID.care.fundDone)).toBeVisible({ timeout: 30_000 });
      } else {
        await press(ctx, page.locator(`[data-testid="${TID.care.extendChip}"][data-value="${action.by}"]`));
        await expect(page.getByTestId(TID.kit.costLine).first()).toBeVisible({ timeout: 15_000 });
        await ctx.form();
        await press(ctx, page.getByTestId(TID.care.extendSwipe));
        await expect(page.getByTestId(TID.care.extendDone)).toBeVisible({ timeout: 30_000 });
        // The new end shows with the next block.
        await expect.poll(async () => (await hands(world.chain, world.core, id)).expiry, { timeout: 15_000 }).toBeGreaterThan(ctx.notes.expiryBefore.expiry);
      }
      return ctx.director.beat(1_200);
    }

    case "withdraw": {
      const actor = who!;
      const { page } = actor;
      await page.goto("/waiting");
      await connected(actor);
      const row = page.getByTestId(TID.waiting.row).and(page.locator(`[data-value="${world.token(action.token)}"]`));
      await expect(row).toBeVisible({ timeout: 20_000 });
      await ctx.director.point(row);
      await press(ctx, page.getByRole("radio", { name: phrase("waiting.withdraw.elsewhere") }));
      const to = world.fresh.has(action.to.replace(/^@/, "")) || action.to.replace(/^@/, "") in world.scenario.personas ? world.addr(action.to) : world.freshAddress(action.to.replace(/^@/, ""));
      await type(ctx, page.getByTestId(TID.waiting.withdrawTo).locator("textarea"), to);
      await expect(page.getByTestId(TID.waiting.withdraw)).toBeEnabled({ timeout: 20_000 });
      await ctx.form();
      await press(ctx, page.getByTestId(TID.waiting.withdraw), true);
      await expect(page.getByTestId(TID.waiting.withdrawn)).toHaveAttribute("data-to", to, { timeout: 30_000 });
      return ctx.director.beat(1_200);
    }

    case "goto": {
      const { page } = who!;
      const path = action.path.replace("{chain}", String(world.chainId)).replace(/#([\w-]+)/g, (_, name: string) => String(world.handId(name)));
      await page.goto(path);
      return ctx.director.beat(1_200);
    }

    case "connect": {
      await connected(who!);
      return ctx.director.beat(800);
    }

    case "reload": {
      await who!.page.reload();
      return ctx.director.beat(1_200);
    }

    case "network": {
      const { page } = who!;
      const rpcUrl = world.rpcUrl;
      if (action.on) await page.unroute(`${rpcUrl}**`);
      else await page.route(`${rpcUrl}**`, (route) => route.abort("connectionrefused"));
      return ctx.director.beat(1_000);
    }

    case "device-code": {
      const actor = who!;
      const { page } = actor;
      await page.goto("/my/raised");
      await expect(page.getByTestId(TID.my.list).or(page.getByTestId(TID.wallet.connect)).first()).toBeVisible({ timeout: 20_000 });
      await connected(actor);
      // The code stands under the lens: turn it on if this persona keeps the calm view.
      if ((await page.locator("html").getAttribute("data-lens")) !== "on") await press(ctx, page.getByTestId(TID.shell.lens));
      const code = page.getByTestId(TID.my.deviceCode);
      await expect(code).toBeVisible({ timeout: 20_000 });
      world.links.set(action.as, (await code.getAttribute("data-value"))!);
      return ctx.director.beat(1_200);
    }

    case "rebuild": {
      const actor = who!;
      const { page } = actor;
      await page.goto("/my/raised");
      await expect(page.getByTestId(TID.my.list).or(page.getByTestId(TID.my.empty)).or(page.getByTestId(TID.wallet.connect)).first()).toBeVisible({ timeout: 20_000 });
      await connected(actor);
      if ((await page.locator("html").getAttribute("data-lens")) !== "on") await press(ctx, page.getByTestId(TID.shell.lens));
      await type(ctx, page.getByTestId(TID.my.rebuildInput), world.link(action.code));
      await type(ctx, page.getByTestId(TID.my.rebuildHand), String(world.handId(action.hand)));
      await press(ctx, page.getByTestId(TID.my.rebuildSubmit));
      const result = page.getByTestId(TID.my.rebuildResult);
      await expect(result).toBeVisible({ timeout: 30_000 });
      world.links.set(action.as, (await result.getAttribute("data-value"))!);
      return ctx.director.beat(1_200);
    }

    case "check-link": {
      const { page } = who!;
      await page.goto("/check");
      await type(ctx, page.getByTestId(TID.check.input), world.link(action.link));
      await press(ctx, page.getByTestId(TID.check.run));
      await expect(page.getByTestId(TID.check.coreAnswer)).toHaveAttribute("data-state", "done", { timeout: 30_000 });
      return ctx.director.beat(1_200);
    }

    case "print": {
      const { page } = who!;
      await page.goto("/print");
      await type(ctx, page.getByTestId(TID.print.paste), world.link(action.link));
      await press(ctx, page.getByTestId(TID.print.open));
      await expect(page.getByTestId(TID.print.tag).or(page.getByTestId(TID.print.tooDense)).or(page.getByTestId(TID.print.card))).toBeVisible({ timeout: 20_000 });
      return ctx.director.beat(1_500);
    }

    case "exit-thank": {
      // exit.html is its own plain page (apps/web/exit/main.ts) with literal ids, not TID.
      const actor = who!;
      const page = await actor.page.context().newPage();
      page.on("dialog", (dialog) => void dialog.accept());
      await page.goto(pathToFileURL(world.exitFile()).href);
      await expect(page.getByTestId("exit-rpc")).toBeVisible({ timeout: 20_000 });
      await page.getByTestId("exit-rpc").fill(world.rpcUrl);
      await press(ctx, page.getByTestId("exit-wallet-connect").first());
      await expect(page.getByTestId("exit-wallet-account")).toBeVisible({ timeout: 15_000 });
      await type(ctx, page.getByTestId("exit-thank-input"), world.link(action.link));
      await press(ctx, page.getByTestId("exit-thank-open"));
      // exit.html follows the browser's language too (apps/web/exit/words.ts "thank.core").
      await expect(page.getByTestId("exit-thank-core")).toContainText(LANG === "ru" ? "принят" : "accepted", { timeout: 30_000 });
      await ctx.form();
      await press(ctx, page.getByTestId("exit-thank-send"));
      await expect(page.getByTestId("exit-thank-done")).toBeVisible({ timeout: 45_000 });
      await expect(page.getByTestId("exit-thank-tx")).toHaveAttribute("data-value", "mined");
      // The page names its transaction in text only: take it from Core's Thanked event for this Hand.
      const handId = BigInt(world.opened(action.link).handId);
      const logs = await world.chain.client.getContractEvents({ address: world.core, abi: coreAbi(), eventName: "Thanked", fromBlock: world.startBlock });
      const thanked = logs.find((log) => (log as unknown as { args: { handId?: bigint } }).args.handId === handId);
      if (!thanked) throw new Error(`no Thanked event for Hand ${handId}`);
      world.lastTx = { hash: thanked.transactionHash as Hex, what: "thank" };
      actor.page = page;
      return ctx.director.beat(1_500);
    }

    case "withdraw-to-payee": {
      const actor = who!;
      const { page } = actor;
      const forAddress = world.addr(action.for);
      await page.goto(`/waiting?for=${forAddress}`);
      await connected(actor);
      const row = page.getByTestId(TID.waiting.row).and(page.locator(`[data-value="${world.token(action.token)}"]`));
      await expect(row).toBeVisible({ timeout: 20_000 });
      await ctx.director.point(row);
      const withdrawToPayee = page.getByTestId(TID.waiting.withdrawToPayee);
      await expect(withdrawToPayee).toBeEnabled({ timeout: 20_000 });
      await ctx.form();
      await press(ctx, withdrawToPayee, true);
      const withdrawn = page.getByTestId(TID.waiting.withdrawn);
      await expect(withdrawn).toBeVisible({ timeout: 30_000 });
      await expect(withdrawn).toHaveAttribute("data-to", forAddress);
      return ctx.director.beat(1_200);
    }
  }
}

/** The caption a step shows when the scenario gives none. */
export function captionOf(action: Action, name: string | undefined): string {
  switch (action.do) {
    case "raise":
      return `${name} raises a hand: “${action.title}”, ${Number(rewardOf(action)) > 0 ? `${rewardOf(action)} test dollars` : "no reward"}, ${action.visibility ?? "unlisted"}`;
    case "raise-sdk":
      return `${name} raises a hand in the ${action.token === "blacklist" ? "token that can block" : "dollar token"} through the SDK: “${action.title}”, ${action.reward} test dollars`;
    case "open":
      return `${name} opens the link`;
    case "shake":
      return action.marginBps ? `${name} shakes it on with a ${action.marginBps / 100}% margin` : `${name} shakes it on with no margin`;
    case "give":
      return `${name} can help and answers`;
    case "read-answers":
      return `${name} opens My hands on the device that raised it and reads the answer`;
    case "reply":
      return `${name} replies: “${action.words}”`;
    case "write":
      return `${name} writes back: “${action.words}”`;
    case "thank":
      return `${name} thanks the answer: one transaction pays everyone`;
    case "refund":
      return `${name} refunds the reward to the raiser`;
    case "withdraw-to-payee":
      return `${name}, a stranger, delivers the money waiting for ${action.for.replace(/^@/, "")}`;
    case "add-app":
      return `The client asks ${name} whether to add aHand, so that it can send notifications`;
    case "leave":
      return `${name} closes aHand`;
    case "notified":
      return `A notification on ${name}'s phone: “${TOLD.en[action.of].title}”`;
    case "find":
      return `${name} finds the hand among the open ones`;
    case "read-comments":
      return `${name} reads what is said under the hand`;
    case "comment":
      return `${name} comments: “${action.words}”`;
    case "look":
      return `${name} looks`;
    case "donate":
      return `${name} sends 1 % of the reward to a fund`;
    case "down":
      return `${name} puts a 👎: “${action.words}”`;
    case "record":
      return `${name} records their ${action.signal}`;
    case "tip":
      return `${name} sends a tip of ${action.amount} test dollars`;
    case "review-thank":
      return `${name} pastes an answer on Thank and reads what it would pay`;
    case "shake-sdk":
      return action.until === "full" ? "The link is shaken on until the route is full" : `The link is shaken on ${action.times ?? 1} more time(s)`;
    case "give-sdk":
      return "A giver whose smart account is not set up yet answers";
    case "seed":
      return "The stand prepares a Hand answered twice: once by a route, once by a shorter route re-signed to leave a shaker out";
    case "fund":
      return `${name} adds ${action.amount} test dollars to the reward`;
    case "extend":
      return action.by === "max" ? `${name} keeps it open as long as allowed` : `${name} keeps it open ${action.by} days longer`;
    case "withdraw":
      return `${name} takes what waits out to another address`;
    case "goto":
      return `${name} opens ${action.path}`;
    case "reload":
      return `${name} reloads the page`;
    case "connect":
      return `${name} logs in`;
    case "network":
      return action.on ? `${name}'s network is back` : `${name} loses the network`;
    case "device-code":
      return `${name} reads this device's code on My hands`;
    case "rebuild":
      return `${name}, on another device, rebuilds the link from the code`;
    case "check-link":
      return `${name} checks the link on Check`;
    case "print":
      return `${name} prints the link`;
    case "exit-thank":
      return `${name} thanks from the exit page, opened as a file: no site needed`;
    case "clock":
      return `The network's clock moves ${action.days} days ahead`;
    case "block":
      return action.blocked ? `The token blocks ${action.address.replace(/^@/, "")}` : `The token unblocks ${action.address.replace(/^@/, "")}`;
    case "service":
      return action.on ? `The ${action.service} is back` : `The ${action.service} goes down`;
    case "say":
      return "";
  }
}
