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
import type { Action, Payee, Persona } from "./scenario";
import { walletOf } from "./wallets";
import type { Watched } from "./watch";
import { LANG, LENS, REAL_MODEL } from "./lang";
import { phrase } from "./words";
import type { World } from "./world";

export interface Actor {
  key: string;
  persona: Persona;
  page: Page;
  watched: Watched;
}

/** A step's words in the show's language: `wordsRu` in a Russian show, else the English. */
const wordsIn = (action: { words: string; wordsRu?: string }): string => (LANG === "ru" ? (action.wordsRu ?? action.words) : action.words);

/**
 * The words a helper types on a Hand with a mod: under the stand-in model, each check it should
 * mark not met as its "(no cN)" mark after them (apps/mod/src/stub.ts); the real model reads the words alone.
 */
const typedWords = (action: { words: string; wordsRu?: string; stubNotMet?: string[] }): string =>
  [wordsIn(action), ...(REAL_MODEL ? [] : (action.stubNotMet ?? []).map((id) => `(no ${id})`))].join(" ");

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
  /** How many checks each helper's own card last showed not met, by persona key (`own-card` under the real model). */
  notMet?: Record<string, number>;
}

export interface Ctx {
  world: World;
  director: Director;
  actors: Map<string, Actor>;
  notes: Notes;
  /** Runs the step's `form` checks; a verb calls it right before its last press. */
  form: () => Promise<void>;
}

async function press(ctx: Ctx, locator: Locator): Promise<void> {
  await ctx.director.point(locator);
  await locator.click();
}

async function type(ctx: Ctx, locator: Locator, text: string): Promise<void> {
  await ctx.director.point(locator);
  // Words are typed for the show, but only their start: a viewer sees the typing begin and does
  // not wait for it, and the rest goes in at once. A link is pasted, as a person does (an answer's
  // link runs to well over a thousand characters).
  if (ctx.director.options.on && !/^https?:\/\//.test(text)) {
    const shown = [...text].slice(0, TYPED_SHOWN).join("");
    await locator.pressSequentially(shown, { delay: 18 / ctx.director.options.speed });
    if (shown.length < text.length) await locator.page().keyboard.insertText(text.slice(shown.length));
  } else await locator.fill(text);
}

/** How many characters of a text a show types visibly before the rest is put in at once. */
const TYPED_SHOWN = 12;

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

    case "look": {
      if (!action.reply) return ctx.director.beat(1_500);
      // The note comes through the relay: wait for it, bring it into view and point at it.
      const note = who!.page.getByTestId(TID.give.thread).locator('[data-from="raiser"]').filter({ hasText: action.reply });
      await expect(note.first(), "the raiser's note in the giver's thread").toBeVisible({ timeout: 30_000 });
      await ctx.director.point(note.first());
      return ctx.director.beat(2_000);
    }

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
      await press(ctx, page.getByTestId(TID.raise.swipe));
      await answerPrompts(ctx, actor);
      const up = page.getByTestId(TID.raise.up);
      await expect(up).toBeVisible({ timeout: 45_000 });
      world.handIds.set(action.as, BigInt((await up.getAttribute("data-hand-id"))!));
      world.raisers.set(action.as, actor.key);
      await ctx.director.beat(800);
      await press(ctx, page.getByTestId(TID.raise.copy).getByRole("button"));
      world.links.set(action.as, await page.evaluate(() => navigator.clipboard.readText()));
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
      await page.goto(world.link(action.link));
      await expect(page.getByTestId(TID.hand.card)).toBeVisible({ timeout: 30_000 });
      // The fragment is taken into the tab and leaves the address bar.
      await expect.poll(() => page.evaluate(() => location.href)).not.toContain("#");
      return ctx.director.beat(1_200);
    }

    case "shake": {
      const actor = who!;
      const { page } = actor;
      await press(ctx, page.getByTestId(TID.hand.shake));
      await expect(page).toHaveURL(/\/shake$/);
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
        // "wallet": the shaker pastes their own wallet's address (no connection is needed to shake).
        payee = payeeAddress(ctx, actor, choice);
        if (!payee) throw new Error(`shake: ${actor.persona.name} has no wallet address to paste`);
        await payeeAt(ctx, actor, payee!);
      }
      await ctx.form();
      await press(ctx, page.getByTestId(TID.shake.swipe));
      const readBack = page.getByTestId(TID.shake.readBack);
      await expect(readBack).toHaveAttribute("data-bps", String(bps));
      if (payee) await expect(readBack).toHaveAttribute("data-payee", payee);
      const text = ((await page.getByTestId(TID.shake.copy).locator(".ah-linkrow__value").textContent()) ?? "").trim();
      expect(text, "a shake makes an address").toContain("#");
      expect([...world.links.values()], "a shake makes a new address").not.toContain(text);
      world.links.set(action.as, text);
      return ctx.director.beat(800);
    }

    case "give": {
      const actor = who!;
      const { page } = actor;
      const words = typedWords(action);
      ctx.notes.gave[actor.key] = words;
      await press(ctx, page.getByTestId(TID.hand.give));
      await expect(page).toHaveURL(/\/give$/);
      await type(ctx, page.getByTestId(TID.give.words), words);
      // A Hand with a mod: one field per security question, answered with one value each.
      for (const [slot, value] of Object.entries({ ...action.fields, ...(LANG === "ru" ? action.fieldsRu : {}) })) {
        await type(ctx, page.locator(`[data-testid="${TID.give.guardSlot}"][data-value="${slot}"] input`), value);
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
      await press(ctx, page.getByTestId(TID.give.swipe));
      await walletOf(actor.persona.wallet).approve?.(page, actor.persona.wallet as never);
      // Delivered: under the lens the count in words, in the calm view (DEMO_LENS=off) "Sent to the
      // raiser"; both carry the count of relays that took it (data-value "1/1").
      if (action.fields) {
        // Sealed to the mod, who says it has the answer before checking any fact (its receipt, Held).
        await expect(page.getByTestId(TID.give.guardHeld)).toHaveAttribute("data-value", "held", { timeout: 60_000 });
      } else if ((action.delivery ?? "relay") === "relay") {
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
      await page.goto(`/my/raised/${world.handId(action.hand)}`);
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
      const answer = action.words ? page.getByTestId(TID.my.answer).filter({ hasText: action.words }) : page.getByTestId(TID.my.answer);
      await expect(answer).toHaveCount(1, { timeout: 30_000 });
      // `total`: how many answers the page shows in all (an extra or doubled card is caught).
      if (action.total !== undefined) await expect(page.getByTestId(TID.my.answer), "answers on My hands").toHaveCount(action.total);
      await ctx.director.point(answer);
      ctx.notes.answer = answer;
      return ctx.director.beat(1_000);
    }

    case "reply": {
      const answer = ctx.notes.answer;
      if (!answer) throw new Error("reply: read the answers first (read-answers)");
      await type(ctx, answer.getByTestId(TID.my.replyInput), action.words);
      await press(ctx, answer.getByTestId(TID.my.replySend));
      // The reply's state is "sent" in either view; under the lens the page also says how many
      // relays took it: "Delivered to 1 of 1 relay." / "Доставлено на 1 из 1 реле.".
      await expect(answer.getByTestId(TID.my.replyState)).toHaveAttribute("data-value", "sent", { timeout: 20_000 });
      if (LENS !== "off") await expect(answer.getByRole("status")).toContainText(LANG === "ru" ? /1 из 1/ : /1 of 1/);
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
      await expect(page).toHaveURL(/\/thank$/);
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
      await expect(page.getByTestId(TID.thank.cost)).toContainText(phrase("kit.cost.line"), { timeout: 30_000 });
      await ctx.director.point(page.getByTestId(TID.thank.predicted));
      await ctx.form();
      await expect(page.getByTestId(TID.thank.swipe)).toBeEnabled();
      await press(ctx, page.getByTestId(TID.thank.swipe));
      const done = page.getByTestId(TID.thank.done);
      await expect(done).toBeVisible({ timeout: 60_000 });
      world.lastTx = { hash: (await done.getAttribute("data-hash")) as Hex, what: "thank" };
      await done.scrollIntoViewIfNeeded();
      return ctx.director.beat(1_500);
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
      await press(ctx, page.getByTestId(TID.hand.refund));
      await expect(page.getByTestId(TID.hand.closed)).toHaveAttribute("data-value", "refunded", { timeout: 30_000 });
      return ctx.director.beat(1_200);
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
        await press(ctx, page.getByTestId(TID.care.fundSwipe));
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
      await press(ctx, page.getByTestId(TID.waiting.withdraw));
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

    case "raise-guarded": {
      const actor = who!;
      const { page } = actor;
      const wallet = actor.persona.wallet;
      if ((wallet.kind !== "dev" && wallet.kind !== "privy-test") || typeof wallet.account !== "number") throw new Error("raise-guarded: the asker is a dev test account or a Privy test account");
      world.modUp();
      const ru = LANG === "ru";
      await page.goto("/raise");
      await expect(page.getByTestId(TID.raise.what)).toBeVisible({ timeout: 30_000 });
      // Someone with no crypto app logs in first, by email in Privy's window, and gets a wallet Privy keeps.
      if (wallet.kind === "privy-test") await connected(actor);
      await type(ctx, page.getByTestId(TID.raise.what), ru ? (action.titleRu ?? action.title) : action.title);
      if (action.details) await type(ctx, page.getByTestId(TID.raise.details), ru ? (action.detailsRu ?? action.details) : action.details);
      // The Mod piece: off until it is switched on, and then it asks the mod for checks by itself.
      await press(ctx, page.locator(`[data-testid="${TID.raise.mod}"][data-value="on"]`));
      const checks = page.getByTestId(TID.raise.modChecks);
      await expect(checks).toHaveAttribute("data-state", "list", { timeout: 30_000 });
      await ctx.director.point(checks);
      await ctx.director.beat(1_500);
      const own = (ru ? (action.checksRu ?? action.checks) : action.checks) ?? [];
      if (own.length > 0) {
        await press(ctx, page.getByTestId(TID.raise.modChecksChange));
        const lines = page.getByTestId(TID.raise.modCheck);
        // A rule takes at most five checks: the last suggestions give way to the raiser's own (the real model suggests up to five).
        await expect(lines.first()).toBeVisible();
        while ((await lines.count()) + own.length > 5) {
          const before = await lines.count();
          await press(ctx, page.locator(`[data-testid="${TID.raise.modCheckRemove}"][data-index="${before - 1}"]`));
          await expect(lines).toHaveCount(before - 1);
        }
        for (const check of own) {
          await press(ctx, page.getByTestId(TID.raise.modCheckAdd));
          await type(ctx, lines.last(), check);
        }
      }
      for (const [index, fact] of action.facts.entries()) {
        await press(ctx, page.getByTestId(TID.raise.modFactAdd));
        const row = page.locator(`[data-testid="${TID.raise.modFact}"][data-index="${index}"]`);
        await type(ctx, row.getByTestId(TID.raise.modFactLabel), ru ? (fact.labelRu ?? fact.label) : fact.label);
        await type(ctx, row.getByTestId(TID.raise.modFactValue), fact.value);
      }
      // The mod's own thanks at the deadline is on with a control question and off without: a scenario that wants the other opens the fine-tune.
      if (action.autoAward !== undefined && action.autoAward !== action.facts.length > 0) {
        await press(ctx, page.getByTestId(TID.raise.fineTune));
        await press(ctx, page.locator(`[data-testid="${TID.raise.modAuto}"][data-value="${action.autoAward ? "on" : "off"}"]`));
      }
      await press(ctx, page.locator(`[data-testid="${TID.raise.rewardChip}"][data-value="${action.reward ?? "5"}"]`));
      await press(ctx, page.locator(`[data-testid="${TID.raise.expiryChip}"][data-value="${action.days ?? 7}"]`));
      const raiser = walletOf(wallet).address(wallet as never);
      if (raiser) await world.remember("usd", raiser);
      await ctx.form();
      await expect(page.getByTestId(TID.raise.swipe)).toBeEnabled({ timeout: 15_000 });
      await press(ctx, page.getByTestId(TID.raise.swipe));
      await answerPrompts(ctx, actor);
      const up = page.getByTestId(TID.raise.modUp);
      await expect(up).toBeVisible({ timeout: 60_000 });
      await expect(up).toHaveAttribute("data-rule", "taken");
      const link = async (testId: string) => ((await page.getByTestId(testId).locator(".ah-linkrow__value").textContent()) ?? "").trim();
      world.handIds.set(action.as, BigInt((await up.getAttribute("data-hand"))!));
      world.links.set(action.as, await link(TID.raise.modLive));
      world.links.set(`${action.as}-asker`, await link(TID.raise.modPage));
      world.raisers.set(action.as, actor.key);
      await ctx.director.beat(1_200);
      await page.goto(world.link(`${action.as}-asker`));
      await expect(page.getByTestId(TID.guarded.page)).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId(TID.guarded.status)).toHaveAttribute("data-value", "open", { timeout: 30_000 });
      return ctx.director.beat(1_500);
    }

    case "asker-answers": {
      const { page } = who!;
      await expect(page.getByTestId(TID.guarded.counts)).toHaveAttribute("data-received", String(action.count), { timeout: 60_000 });
      const checked = page.locator(`[data-testid="${TID.guarded.card}"][data-verdict="checked"]`);
      await expect(checked).toHaveCount(action.checked ?? 1, { timeout: 60_000 });
      // Ranked as the mod ranks them: the first card met every check (under the stand-in), each shown with the raiser's own words.
      const first = checked.first();
      await expect(first.locator(`[data-testid="${TID.guarded.check}"]`).first()).toBeVisible();
      // The real model's verdict on each check is its own: the counts, and that the last card misses some check.
      if (!REAL_MODEL) await expect(first.locator(`[data-testid="${TID.guarded.check}"]:not([data-state="met"])`)).toHaveCount(0);
      if ((action.checked ?? 1) > 1) await expect(checked.last().locator(`[data-testid="${TID.guarded.check}"]${REAL_MODEL ? ':not([data-state="met"])' : '[data-state="not_met"]'}`)).not.toHaveCount(0);
      await ctx.director.point(first);
      return ctx.director.beat(2_500);
    }

    case "asker-sealed": {
      const actor = who!;
      const { page } = actor;
      const lensWasOn = (await page.locator("html").getAttribute("data-lens")) === "on";
      if (!lensWasOn) await press(ctx, page.getByTestId(TID.shell.lens));
      const sealed = page.getByTestId(TID.guarded.lens).getByText(/invalid MAC/);
      await expect(sealed).toBeVisible({ timeout: 15_000 });
      await sealed.scrollIntoViewIfNeeded();
      await ctx.director.point(sealed);
      await ctx.director.beat(3_500);
      if (!lensWasOn) {
        await press(ctx, page.getByTestId(TID.shell.lens));
        await page.getByTestId(TID.guarded.cards).scrollIntoViewIfNeeded();
      }
      return ctx.director.beat(800);
    }

    case "say-thanks-guarded": {
      const actor = who!;
      const { page } = actor;
      await connected(actor);
      const best = page.locator(`[data-testid="${TID.guarded.card}"][data-verdict="checked"]`).first();
      await ctx.form();
      await press(ctx, best.getByTestId(TID.guarded.pick));
      await walletOf(actor.persona.wallet).approve?.(page, actor.persona.wallet as never);
      // A wallet that signs without a window (Privy's, lens off) may be through before the picked line shows: the Hand thanked will do.
      const thanked = page.locator(`[data-testid="${TID.guarded.status}"][data-value="thanked"]`);
      await expect(page.getByTestId(TID.guarded.picked).or(thanked).first()).toBeVisible({ timeout: 45_000 });
      return ctx.director.beat(1_500);
    }

    case "reveal": {
      const { page } = who!;
      await expect(page.getByTestId(TID.guarded.status)).toHaveAttribute("data-value", "thanked", { timeout: 60_000 });
      await expect(page.getByTestId(TID.guarded.match)).toBeVisible({ timeout: 60_000 });
      const words = page.getByTestId(TID.guarded.words);
      await expect(words).toContainText(wordsIn(action));
      await ctx.director.point(words);
      return ctx.director.beat(3_000);
    }

    case "write-helper": {
      const { page } = who!;
      const input = page.getByTestId(TID.guarded.replyInput);
      const note = wordsIn(action);
      await type(ctx, input, note);
      await ctx.form();
      await press(ctx, page.getByTestId(TID.guarded.replySend));
      const mine = page.getByTestId(TID.guarded.words).locator('[data-from="you"]').filter({ hasText: note });
      await expect(mine).toHaveAttribute("data-state", "sent", { timeout: 30_000 });
      return ctx.director.beat(2_000);
    }

    case "own-card": {
      const { page } = who!;
      const own = page.getByTestId(TID.give.guardHint);
      await expect(own).toHaveAttribute("data-value", "checked", { timeout: 60_000 });
      const rows = own.getByTestId(TID.guarded.check);
      await expect(rows.first()).toBeVisible();
      const notMet = await rows.evaluateAll((items) => items.filter((item) => item.getAttribute("data-state") !== "met").map((item) => item.getAttribute("data-value")));
      if (!REAL_MODEL) expect(notMet).toEqual(action.notMet);
      else {
        // The real model's ids are its own: some check not met, or fewer than on this helper's card before.
        const before = ctx.notes.notMet?.[who!.key];
        if (action.notMet.length > 0) expect(notMet.length).toBeGreaterThan(0);
        else if (before !== undefined) expect(notMet.length).toBeLessThan(before);
        else expect(notMet).toEqual([]);
      }
      ctx.notes.notMet = { ...ctx.notes.notMet, [who!.key]: notMet.length };
      const improve = own.getByTestId(TID.give.guardImprove);
      await expect(improve).toHaveCount(action.improve ? 1 : 0);
      if (action.revised !== undefined) await expect(own).toHaveAttribute("data-revision", action.revised ? "used" : "open");
      await ctx.director.point(action.improve ? improve : own);
      return ctx.director.beat(2_500);
    }

    case "no-own-card": {
      const { page } = who!;
      await expect(page.getByTestId(TID.give.guardHeld)).toHaveAttribute("data-value", "held", { timeout: 60_000 });
      // The page asks for no card on such a Hand; a short wait shows none appears.
      await page.waitForTimeout(1_500);
      await expect(page.getByTestId(TID.give.guardHint)).toHaveCount(0);
      return ctx.director.beat(1_000);
    }

    case "improve": {
      const actor = who!;
      const { page } = actor;
      const before = ctx.notes.gave[actor.key];
      await press(ctx, page.getByTestId(TID.give.guardImprove));
      // The form again, with the answer as it was sent and the control answers filled, and the one line.
      await expect(page.getByTestId(TID.give.words)).toBeVisible({ timeout: 20_000 });
      if (before !== undefined) await expect(page.getByTestId(TID.give.words)).toHaveValue(before);
      for (const slot of await page.getByTestId(TID.give.guardSlot).all()) await expect(slot.locator("input")).not.toHaveValue("");
      await expect(page.locator('[data-value="revising"]')).toContainText(phrase("give.guard.hint.once"));
      await page.getByTestId(TID.give.words).fill("");
      const words = typedWords(action);
      await type(ctx, page.getByTestId(TID.give.words), words);
      ctx.notes.gave[actor.key] = words;
      const payee = payeeAddress(ctx, actor, "wallet");
      await press(ctx, page.getByRole("radio", { name: phrase("kit.payee.me"), exact: true }));
      if ((await page.getByTestId(TID.give.payee).getAttribute("data-value")) !== payee) await choose(actor);
      await expect(page.getByTestId(TID.give.payee)).toHaveAttribute("data-value", payee!);
      await ctx.form();
      await press(ctx, page.getByTestId(TID.give.swipe));
      await walletOf(actor.persona.wallet).approve?.(page, actor.persona.wallet as never);
      await expect(page.getByTestId(TID.give.guardHeld)).toHaveAttribute("data-value", "held", { timeout: 60_000 });
      return ctx.director.beat(1_500);
    }

    case "answer-outcome": {
      const { page } = who!;
      const card = page.locator('[data-viewer="giver"][data-state="thanked"]');
      await expect(card).toBeVisible({ timeout: 60_000 });
      if (action.thanked) {
        await expect(page.getByTestId(TID.give.thanked)).toBeVisible({ timeout: 30_000 });
        await ctx.director.point(page.getByTestId(TID.give.thanked));
      } else {
        const other = card.getByTestId(TID.kit.thankedOther);
        await expect(other).toBeVisible({ timeout: 30_000 });
        await expect(page.getByTestId(TID.give.thanked)).toHaveCount(0);
        await ctx.director.point(other);
      }
      return ctx.director.beat(2_500);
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
      await press(ctx, withdrawToPayee);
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
      return `${name} raises a hand: “${action.title}”, ${typeof action.reward === "string" ? action.reward : action.reward.custom} test dollars, ${action.visibility ?? "unlisted"}`;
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
    case "thank":
      return `${name} thanks the answer: one transaction pays everyone`;
    case "refund":
      return `${name} refunds the reward to the raiser`;
    case "withdraw-to-payee":
      return `${name}, a stranger, delivers the money waiting for ${action.for.replace(/^@/, "")}`;
    case "look":
      return `${name} looks`;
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
      return `${name} connects a wallet`;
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
    case "raise-guarded":
      return `${name} raises a hand with an AI moderator: “${action.title}”, with checks for every answer${action.facts.length > 0 ? " and a control question only the right person can answer" : ""}`;
    case "asker-answers":
      return `${name} sees how many answers came and which checks each meets, without reading any`;
    case "asker-sealed":
      return `Under the lens: the answers are sealed to the mod; ${name}'s own key opens none of them before saying thanks`;
    case "say-thanks-guarded":
      return REAL_MODEL ? `${name} says thanks for the answer the mod ranked first: the reward goes out` : `${name} says thanks for the answer that met every check: the reward goes out`;
    case "reveal":
      return `Only now ${name} reads the words: the very answer the thanks went to`;
    case "write-helper":
      return `${name} writes to the helper: “${action.words}”`;
    case "answer-outcome":
      return action.thanked ? `${name} sees the thanks went to their answer` : `${name} sees the thanks went to another answer, not theirs`;
    case "own-card":
      if (action.improve) return `${name} sees which checks their own answer does not meet, and may improve it once`;
      // The real model is asserted only to meet more checks after the improvement (own-card).
      return REAL_MODEL && action.revised ? `${name} sees the improved answer meets more checks than the first` : `${name} sees their own answer meets every check`;
    case "no-own-card":
      return `${name} sees no card of their answer: the hand has a control question`;
    case "improve":
      return `${name} improves the answer once: “${action.words}”`;
    case "say":
      return "";
  }
}
