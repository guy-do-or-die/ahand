import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { allowClipboard, WEBKIT } from "../lib/clipboard";
import { readStand } from "../lib/stand";

/**
 * The design system's gallery (apps/web/gallery.html), served by Vite or by a built stand:
 *
 *   STAND_BASE_URL=http://127.0.0.1:18321 bunx playwright test tests/e2e/smoke/gallery.spec.ts
 *
 * It needs no chain. Sample addresses are anvil's public test accounts; the contract's address
 * is the one in the configuration the site was built with (the example configuration's here).
 */

/** The UI kit, plus the theme switch. */
const KIT = [
  "SwipeButton",
  "QuietButton",
  "ChipRow",
  "RewardBar",
  "HandCard",
  "RouteProofs",
  "ReceiptTable",
  "Sheet",
  "Disclose",
  "Mark",
  "TxRail",
  "MoneyInput",
  "AddressInput",
  "PayeePicker",
  "Identity",
  "Qr",
  "CostLine",
  "ErrorBand",
  "CopyRow",
  "MetaLine",
  "Logo",
  "Emoji",
  "ThemeToggle",
] as const;

const THEMES = ["light", "dark"] as const;
const PAPER = { light: "rgb(250, 250, 247)", dark: "rgb(16, 16, 20)" } as const;
const CARD = { light: "rgb(255, 255, 255)", dark: "rgb(23, 23, 28)" } as const;

const ZERO = "0x0000000000000000000000000000000000000000";
/**
 * The Core the gallery's fields refuse as a payee: the build's own (gallery/fixtures.ts reads the
 * configuration's canonical Core), the stand's when one serves the page, else the Core this tree
 * builds, as a Vite build of the gallery names it.
 */
const EXAMPLE_CORE = (() => {
  try {
    return readStand().core;
  } catch {
    return "0x313469E9EC48AaEAE9470496841c50446E28dB49";
  }
})();
const ASKER = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const SOMEONE_ELSE = "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65";

async function open(page: Page, query = ""): Promise<void> {
  await page.goto(`/gallery.html${query}`);
  await expect(page.locator("[data-kit]").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

const panel = (page: Page, theme: (typeof THEMES)[number]): Locator => page.locator(`[data-panel="${theme}"]`);

/** The fonts Chromium really drew a node's text with, by family name. */
async function fontsDrawn(page: Page, selector: string): Promise<string[]> {
  const session = await page.context().newCDPSession(page);
  await session.send("DOM.enable");
  await session.send("CSS.enable");
  const { root } = await session.send("DOM.getDocument");
  const { nodeId } = await session.send("DOM.querySelector", { nodeId: root.nodeId, selector });
  expect(nodeId, `no node for ${selector}`).toBeGreaterThan(0);
  const { fonts } = await session.send("CSS.getPlatformFontsForNode", { nodeId });
  await session.detach();
  return fonts.filter((font) => font.glyphCount > 0).map((font) => font.familyName);
}

test("every component of the kit is visible in light and in dark", async ({ page }) => {
  await open(page);
  for (const theme of THEMES) {
    const side = panel(page, theme);
    await expect(side).toHaveCSS("background-color", PAPER[theme]);
    for (const name of KIT) {
      const section = side.locator(`[data-kit="${name}"]`);
      await section.scrollIntoViewIfNeeded();
      await expect(section, `${name} in ${theme}`).toBeVisible();
      // A section is more than its heading: something of the component itself is on screen.
      await expect(section.locator(":scope > :not(h2)").first(), `${name} in ${theme} has content`).toBeVisible();
    }
  }
});

test("at 1280 pixels the two themes stand side by side; at 390 nothing runs off the screen", async ({ page }) => {
  await open(page);
  // Against the device's own width: a phone widens its layout to fit content that runs off,
  // so the window's inner width would hide exactly the fault this looks for.
  const overflow = async () => (await page.evaluate(() => document.documentElement.scrollWidth)) - page.viewportSize()!.width;
  expect(await overflow()).toBeLessThanOrEqual(0);
  await open(page, "?lang=ru&lens=on");
  expect(await overflow()).toBeLessThanOrEqual(0);

  await page.setViewportSize({ width: 1280, height: 800 });
  const light = await panel(page, "light").boundingBox();
  const dark = await panel(page, "dark").boundingBox();
  expect(light && dark && Math.abs(light.y - dark.y) < 2 && dark.x >= light.x + light.width - 1).toBe(true);
  expect(await overflow()).toBeLessThanOrEqual(0);
});

test("the Hand card shows each state in words, and a hand with no reward never says $0", async ({ page }) => {
  await open(page);
  for (const theme of THEMES) {
    const card = (id: string) => panel(page, theme).locator(`[data-case="${id}"] .ah-hand`);
    // The lead-in is a whole sentence, so a question reads after it as well as a noun phrase.
    await expect(card("open").locator(".ah-hand__intro")).toHaveText("Someone raised a hand:");
    await expect(card("open").locator(".ah-hand__title")).toHaveText("Who knows of a sublet in Yerevan for June?");
    await expect(card("public").locator(".ah-hand__intro")).toHaveText(/^\S+\.eth raised a hand:$/);
    await expect(card("public").locator(".ah-hand__title")).toHaveText("A sublet in Yerevan, June.");
    await expect(card("open")).not.toContainText("is looking for");
    // The card is the route: the whole reward and the date stand at the raiser, and at the
    // viewer's place, on amber, what reaches whoever helps from here, under its condition (a
    // condition, not a promise of thanks). The gallery's card knows no route, so what passes kept
    // is said beside the amount.
    await expect(card("open").locator('[data-role="raiser"]')).toContainText("Reward $40 · open until 20 Dec");
    await expect(card("open").locator(".ah-hand__money")).toHaveAttribute("data-plate", "reaches");
    await expect(card("open").locator(".ah-hand__sum")).toHaveText("$28");
    await expect(card("open").locator('[data-role="you"]')).toContainText("It reached you$28 If you help and they thank you · of $40: $12 was kept along the way");
    // A Hand that is over ends with what it came to, and nobody has a place on it.
    await expect(card("expired").locator('[data-role="end"]')).toContainText("Time's up.");
    await expect(card("expired").locator('[data-role="you"]')).toHaveCount(0);
    await expect(card("thanked").locator('[data-role="end"]')).toContainText("Thanked on 3 Dec.");
    // What happens if nobody is thanked is the lens's (docs/phone.md): said where it happens, on a Hand whose time is up.
    await expect(card("open")).not.toContainText("anyone can send the whole reward back to the raiser");
    await expect(card("expired")).toContainText("Time's up.");
    await expect(card("expired")).not.toContainText("If you help");
    await expect(card("thanked")).toContainText("Thanked on 3 Dec.");
    await expect(card("thanked").locator("table")).toContainText("$38.00");
    // The receipt says what left the contract, never what somebody got.
    await expect(card("thanked").locator("table caption")).toHaveText("What was sent to whom, from the chain's own records");
    await expect(card("refunded")).toContainText("The reward went back on 21 Dec.");
    await expect(card("lost")).toContainText("The description didn't arrive with this link. Ask whoever sent it.");
    await expect(card("lost")).not.toContainText("sublet");
    await expect(card("lost").locator(".ah-hand__title")).toHaveText("Someone raised a hand.");
    await expect(card("lost").locator(".ah-hand__intro")).toHaveCount(0);
    await expect(card("no-clock")).toContainText("Can't reach the network right now.");
    await expect(card("no-clock")).not.toContainText("open until");

    const bare = card("no-reward");
    // Each fact once: the date at the raiser, with how far off it is; "no reward" at the viewer's own place.
    await expect(bare.locator('[data-role="raiser"]')).toContainText("open until 20 Dec, in 1 month");
    await expect(bare.locator('[data-role="you"]')).toContainText("No reward: a thank-you only");
    await expect(bare.locator('[data-role="raiser"]')).not.toContainText("No reward");
    await expect(bare).not.toContainText("If you pass it on");
    // "If nobody is thanked, the hand closes" is the card's row of what happens if: the lens's (docs/phone.md).
    await expect(bare).not.toContainText("the hand closes");
    await expect(bare).not.toContainText("at least");
    await expect(bare).not.toContainText("$0");
    await expect(panel(page, theme).locator('[data-case="receipt-thanks-only"]')).not.toContainText("$0");
  }

  await open(page, "?lang=ru");
  const bareRu = panel(page, "light").locator('[data-case="no-reward"] .ah-hand');
  // The hand is open, not the reward.
  await expect(bareRu.locator('[data-role="raiser"]')).toContainText("рука открыта до 20 дек, через 1 месяц");
  await expect(bareRu.locator('[data-role="you"]')).toContainText("Без награды: только спасибо");
  await expect(bareRu).not.toContainText("Передадите дальше");
  await expect(bareRu).not.toContainText("рука закроется");
  await expect(bareRu).not.toContainText("$0");
  const openRu = panel(page, "light").locator('[data-case="open"] .ah-hand');
  // A condition, not a promise of thanks.
  await expect(openRu.locator('[data-role="raiser"]')).toContainText("Награда $40 · рука открыта до 20 дек");
  await expect(openRu.locator('[data-role="you"]')).toContainText("Дошло до вас$28 Если поможете и вас поблагодарят · из $40: $12 оставили себе по пути");
  await expect(openRu).not.toContainText("Поможете, и вас поблагодарят");
  await expect(openRu.locator(".ah-hand__intro")).toHaveText("Кто-то поднял руку:");
  await expect(openRu.locator(".ah-hand__title")).toHaveText("Кто знает, где снять квартиру в Ереване на июнь?");
  await expect(openRu).not.toContainText("Кто-то ищет");
  await expect(panel(page, "light").locator('[data-case="public"] .ah-hand__title')).toHaveText("Квартира в Ереване на июнь.");
  await expect(panel(page, "light").locator('[data-case="thanked"] table caption')).toHaveText("Кому сколько отправлено — по записям самой сети");
});

test("the raiser's own card speaks about whoever helps and calls the 70% the floor they set, under the lens", async ({ page }) => {
  // The card's rows of what happens if are the lens's (docs/phone.md).
  await open(page, "?lens=on");
  const card = panel(page, "light").locator('[data-case="raiser"] .ah-hand');
  await expect(card).toHaveAttribute("data-viewer", "raiser");
  await expect(card.locator(".ah-hand__intro")).toHaveText("You raised a hand:");
  await expect(card).toContainText("Whoever helps and is thanked");
  await expect(card).toContainText("at least $35 (the floor you set: 70%)");
  await expect(card).toContainText("Whoever passes it on");
  await expect(card).toContainText("If you thank nobody by then");
  await expect(card).toContainText("you, or anyone, can send the whole reward back to you");
  await expect(card).not.toContainText("If you help");
  await expect(card).not.toContainText("If you pass it on");
  await expect(card).not.toContainText("Someone raised a hand");
  await open(page, "?lang=ru&lens=on");
  const ru = panel(page, "light").locator('[data-case="raiser"] .ah-hand');
  await expect(ru.locator(".ah-hand__intro")).toHaveText("Вы подняли руку:");
  await expect(ru).toContainText("минимум $35 (нижняя граница, которую вы задали: 70%)");
  await expect(ru).not.toContainText("Поможете");
  await expect(ru).not.toContainText("Передадите дальше");
});

test("the route flags a pass at the raiser's own address and crosses out a shaker a re-signed answer left out", async ({ page }) => {
  await open(page);
  const flagged = panel(page, "light").locator('[data-case="route-raiser"]');
  await expect(flagged.locator('[data-flag="raiser"]')).toHaveCount(1);
  await expect(flagged.getByTestId("kit-route-flag")).toHaveText("the raiser's own address");
  const dropped = panel(page, "light").locator('[data-case="route-dropped"]');
  const out = dropped.locator('[data-dropped="true"]');
  await expect(out).toHaveCount(1);
  await expect(out.locator("s")).toHaveCount(2);
  await expect(out).toContainText("5%");
  await expect(out).toContainText("left out of this route");
  // The left-out shaker is not counted among the hands.
  await expect(dropped.locator("ol")).toHaveAttribute("aria-label", "3 hands so far.");
});

test("a figure is plain words in the calm view; under the lens it opens its source when pressed, one at a time", async ({ page }) => {
  await open(page);
  const card = panel(page, "light").locator('[data-case="open"] .ah-hand');
  // The calm view (since 2026-11-21): the amount and the floor are words, nothing opens.
  await expect(card.locator(".ah-hand__sum")).toHaveText("$28");
  await expect(card).toContainText("of $40: $12 was kept along the way");
  await expect(card).not.toContainText("hands(12).reward");
  await expect(card.getByRole("button", { name: "$40" })).toHaveCount(0);
  await expect(card.locator(".ah-mark")).toHaveCount(0);

  await open(page, "?lens=on");
  const lensed = panel(page, "dark").locator('[data-case="open"] .ah-hand');
  // The same card, and nothing open by itself.
  await expect(lensed.locator(".ah-hand__sum")).toHaveText("$28");
  await expect(lensed).toContainText("of $40: $12 was kept along the way");
  await expect(page.locator(".ah-hand .ah-evidence")).toHaveCount(0);
  await expect(lensed.locator(".ah-mark")).toHaveCount(0);
  // The amber amount is what reaches the reader: it opens to its sum. Core rounds each Shake's
  // share down, so the giver's least is the ceiling.
  await lensed.getByRole("button", { name: "$28" }).click();
  await expect(lensed.locator('[data-source="floor"]')).toContainText("Worked out here, in this browser");
  await expect(lensed.locator('[data-source="floor"]')).toContainText("⌈40 × 7000 / 10 000⌉ = 28");
  // The date opens to Core's field, and the sum shuts.
  await lensed.getByRole("button", { name: /20\sDec/ }).click();
  await expect(lensed.locator('[data-source="floor"]')).toHaveCount(0);
  await expect(lensed.locator('[data-source="expiry"]')).toContainText("hands(12).expiry = 1797768000");
  await expect(lensed).toContainText("Network time: block 1 234, 20 Nov 14:02");
  // The whole reward, said at the raiser, opens to Core's own field.
  await lensed.getByRole("button", { name: "$40", exact: true }).click();
  await expect(lensed.locator('[data-source="expiry"]')).toHaveCount(0);
  await expect(lensed.locator('[data-source="reward"]')).toContainText("hands(12).reward = 40000000");
  await expect(lensed.locator('[data-source="reward"]')).toContainText("Read from the network, block 1 234");
  const thanked = panel(page, "dark").locator('[data-case="thanked"] .ah-hand');
  await thanked.getByRole("button", { name: /3\sDec/ }).click();
  await expect(thanked).toContainText("hands(12).closedAt = 1796299200");
  // A card with no hand behind it yet (the raise screen's preview) names no source, lens or not.
  const preview = panel(page, "dark").locator('[data-case="preview"] .ah-hand');
  await expect(preview).toContainText("open until 20 Dec");
  await expect(preview).not.toContainText("hands(");
  await expect(preview.locator(".ah-figure")).toHaveCount(0);
});

test("under the lens a date on the Hand card opens to the second Core keeps, in the reader's zone and in UTC", async ({ page }) => {
  await open(page);
  const calm = panel(page, "light");
  await expect(calm.locator('[data-case="open"] .ah-hand')).not.toContainText("hands(12).expiry");
  await expect(calm.locator('[data-case="thanked"] .ah-hand')).not.toContainText("closedAt");
  await expect(calm.locator('[data-case="thanked"] .ah-hand .ah-figure')).toHaveCount(0);

  await open(page, "?lens=on");
  const side = panel(page, "light");
  const card = (id: string) => side.locator(`[data-case="${id}"] .ah-hand`);
  /** Presses the card's date and hands back the source it opens. */
  const source = async (id: string, field: "expiry" | "closedAt", date: RegExp) => {
    await card(id).getByRole("button", { name: date }).click();
    return card(id).locator(`[data-source="${field}"]`);
  };

  // Open: "open until 20 Dec" is hands(12).expiry. The gallery's reader is in UTC: one line.
  const open_ = await source("open", "expiry", /20\sDec/);
  await expect(open_).toContainText("hands(12).expiry = 1797768000");
  await expect(open_).toContainText("20 Dec 2026, 12:00:00 UTC");
  await expect(open_).toContainText("Read from the network, block 1 234");

  // A reader elsewhere gets their own zone first, then UTC.
  await expect((await source("zone", "expiry", /20\sDec/)).locator(".ah-meta--exact")).toHaveText(["hands(12).expiry = 1797768000", "20 Dec 2026, 16:00:00 GMT+4", "20 Dec 2026, 12:00:00 UTC"]);

  // Time's up, and no block yet: the same field behind "was open until" and "until".
  await expect(await source("expired", "expiry", /20\sDec/)).toContainText("hands(12).expiry = 1797768000");
  const noClock = await source("no-clock", "expiry", /20\sDec/);
  await expect(noClock).toContainText("hands(12).expiry = 1797768000");
  await expect(noClock).toContainText("Read from the network");
  await expect(noClock).not.toContainText("block");

  // Closed: "Thanked on 3 Dec." is hands(12).closedAt, opened by the date in the sentence.
  const thanked = await source("thanked", "closedAt", /3\sDec/);
  await expect(thanked.locator(".ah-meta--exact")).toHaveText(["hands(12).closedAt = 1796299200", "3 Dec 2026, 12:00:00 UTC"]);
  await expect(thanked).toContainText("block 1 234");
  await expect(await source("refunded", "closedAt", /\d+\sDec/)).toContainText("hands(12).closedAt = 1797854400");

  // In Russian the dates are written the Russian way; Core's names stay as they are.
  await open(page, "?lang=ru&lens=on");
  const ru = panel(page, "light").locator('[data-case="zone"] .ah-hand');
  await ru.locator(".ah-route__when .ah-figure").click();
  await expect(ru.locator('[data-source="expiry"] .ah-meta--exact')).toHaveText(["hands(12).expiry = 1797768000", "20 дек. 2026 г., 16:00:00 GMT+4", "20 дек. 2026 г., 12:00:00 UTC"]);
});

test("Cyrillic headlines are drawn in Onest, Latin ones in Schibsted Grotesk", async ({ page }) => {
  test.skip(WEBKIT, "the faces a node was drawn with are read through Chromium's own protocol");
  await open(page, "?lang=ru");
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  // The raiser's words stand isolated in a <bdi> inside the title; its text is the bdi's own.
  // They are a message from a person, set in the reader's device font, so the brand's faces are
  // read from the card's own words beside the amount.
  await expect(page.locator('[data-panel="light"] [data-case="open"] .ah-hand__title bdi')).toHaveText("Кто знает, где снять квартиру в Ереване на июнь?");
  const title = '[data-panel="light"] [data-case="open"] .ah-hand__what';
  await expect(page.locator(title)).toHaveText("Если поможете и вас поблагодарят");
  const russian = await fontsDrawn(page, title);
  expect(russian.some((family) => /Onest/i.test(family)), `drawn with: ${russian.join(", ")}`).toBe(true);
  expect(russian.every((family) => /Onest|Schibsted/i.test(family)), `drawn with: ${russian.join(", ")}`).toBe(true);

  // Mono in Russian is still IBM Plex Mono, whose Cyrillic is self-hosted too: a date's source
  // writes the month in mono, and it stands under the lens once the date is pressed.
  await open(page, "?lang=ru&lens=on");
  await panel(page, "light").locator('[data-case="zone"] .ah-hand .ah-route__when .ah-figure').click();
  const mono = await fontsDrawn(page, '[data-panel="light"] [data-case="zone"] [data-source="expiry"] .ah-meta--exact:nth-of-type(2)');
  expect(mono.some((family) => /IBM Plex Mono/i.test(family)), `drawn with: ${mono.join(", ")}`).toBe(true);

  await open(page);
  const english = await fontsDrawn(page, title);
  expect(english.length > 0 && english.every((family) => /Schibsted/i.test(family)), `drawn with: ${english.join(", ")}`).toBe(true);
});

test("the address field refuses the zero address and the contract's, and flags the raiser's", async ({ page }) => {
  await open(page);
  const section = panel(page, "light").locator('[data-kit="AddressInput"]');
  const field = section.locator("textarea");
  const state = section.locator("[data-reading]");

  await field.fill(ZERO);
  await expect(state).toHaveAttribute("data-reading", "refused");
  await expect(state).toHaveAttribute("data-problem", "zero");
  await expect(section).toContainText("Refused");
  await expect(section).toContainText("That is the empty address.");

  await field.fill(EXAMPLE_CORE.toLowerCase());
  await expect(state).toHaveAttribute("data-reading", "refused");
  await expect(state).toHaveAttribute("data-problem", "core");
  await expect(section).toContainText("That is the contract's own address.");

  await field.fill(ASKER);
  await expect(state).toHaveAttribute("data-reading", "flagged");
  await expect(state).toHaveAttribute("data-problem", "raiser");
  await expect(section).toContainText("That is the raiser's own address.");

  await field.fill(SOMEONE_ELSE);
  await expect(state).toHaveAttribute("data-reading", "ok");
  await expect(section).toContainText("We can't check who owns an address. Read it twice.");

  await field.fill("0x15d3");
  await expect(state).toHaveAttribute("data-reading", "incomplete");
});

test("zero is a valid amount", async ({ page }) => {
  await open(page);
  const section = panel(page, "light").locator('[data-kit="MoneyInput"]');
  const field = section.getByRole("textbox");
  await field.fill("0");
  await expect(section.locator("[data-reading]")).toHaveAttribute("data-reading", "ok");
  await expect(section.locator("[data-reading]")).toHaveAttribute("data-amount", "0");
  await expect(section.getByRole("alert")).toHaveCount(0);
  await field.fill("12,5");
  await expect(section.locator("[data-reading]")).toHaveAttribute("data-amount", "12500000");
  await field.fill("abc");
  await expect(section.locator("[data-reading]")).toHaveAttribute("data-reading", "invalid");
  await expect(section.getByRole("alert")).toBeVisible();
});

test("a 471-byte link gets a code and its version; a link past version 25 is called too dense", async ({ page }) => {
  await open(page);
  for (const theme of THEMES) {
    const code = panel(page, theme).locator('[data-case="qr-471"] .ah-qr');
    await expect(code).toHaveAttribute("data-qr-dense", "false");
    const version = Number(await code.getAttribute("data-qr-version"));
    expect(version).toBeGreaterThanOrEqual(13);
    expect(version).toBeLessThanOrEqual(15);
    // Which code it is (its version) is told by the drawing's own data; in words it is the lens's.
    await expect(code).not.toContainText("QR v");
    const drawing = code.locator("svg");
    await drawing.scrollIntoViewIfNeeded();
    await expect(drawing).toBeVisible();
    // Three pixels a module at the least, quiet zone of four modules included.
    const box = await drawing.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual((17 + 4 * version + 8) * 3);
    expect((await drawing.locator("path").getAttribute("d"))!.length).toBeGreaterThan(1000);

    const dense = panel(page, theme).locator('[data-case="qr-dense"] .ah-qr');
    await expect(dense).toHaveAttribute("data-qr-dense", "true");
    expect(Number(await dense.getAttribute("data-qr-version"))).toBeGreaterThan(25);
    await expect(dense).toContainText("Too long for a code. Send it as text.");
    await expect(dense.locator("svg")).toHaveCount(0);
  }
});

test("who gets the thanks: a row of chips, Me names the account or is the way to log in, an address typed on the page", async ({ page }) => {
  await open(page);
  const bare = panel(page, "light").locator('[data-case="payee-bare"]');
  const readout = bare.getByTestId("payee-read");
  await expect(readout).toHaveText("not chosen yet");

  // No account: nothing is chosen, and "Me" is the way to log in. Pressing it asks, and nothing
  // under the chips says it a second time.
  await expect(bare.getByRole("radio")).toHaveText(["Me", "Someone else"]);
  await expect(bare.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(bare.getByRole("button")).toHaveCount(0);
  await bare.getByRole("radio", { name: "Me", exact: true }).click();
  await expect(bare.getByTestId("payee-connect-asked")).toContainText("(1)");
  await expect(bare.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(readout).toHaveText("not chosen yet");

  // With a connected account "Me" names it, and the choice is complete.
  const connected = panel(page, "light").locator('[data-case="payee-connected"]');
  await expect(connected.locator(".ah-payee")).toHaveAttribute("data-choice", "account");
  await expect(connected.getByTestId("payee-read")).toContainText("confirmed by account");

  // "Someone else": an address typed on the page with no frame. The contract's address is refused, another
  // one is taken, and "Me" is one press back.
  await connected.getByRole("radio", { name: "Someone else" }).click();
  await expect(connected.getByTestId("payee-read")).toHaveText("not chosen yet");
  const field = connected.locator("textarea");
  await expect(field).toHaveAttribute("placeholder", "Paste an address");
  expect(await field.evaluate((el) => [getComputedStyle(el).borderTopWidth, getComputedStyle(el).backgroundColor])).toEqual(["0px", "rgba(0, 0, 0, 0)"]);
  await field.fill(EXAMPLE_CORE);
  await expect(connected.getByTestId("payee-read")).toHaveText("not chosen yet");
  await field.fill(SOMEONE_ELSE);
  await expect(connected.getByTestId("payee-read")).toContainText(`address · payee ${SOMEONE_ELSE} · confirmed by one-time`);
  // The whole address stands on one line of the field, however narrow the panel.
  expect(
    await field.evaluate((el) => {
      const style = getComputedStyle(el);
      return (el.scrollHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)) / parseFloat(style.lineHeight);
    }),
  ).toBeLessThan(1.5);
  await connected.getByRole("radio", { name: "Me", exact: true }).click();
  await expect(connected.getByTestId("payee-read")).toContainText("confirmed by account");

  // A pass that keeps nothing: nobody is named at first, and that is a complete choice. The
  // raiser's own address is let through, with a question.
  const share = panel(page, "light").locator('[data-case="payee-margin"]');
  await expect(share.getByRole("radio")).toHaveText(["No one", "Me", "Someone else"]);
  await expect(share.getByRole("radio", { name: "No one" })).toBeChecked();
  await expect(share.getByTestId("payee-read")).toHaveText("no one is named");
  await share.getByRole("radio", { name: "Someone else" }).click();
  await share.locator("textarea").fill(ASKER);
  await expect(share).toContainText("That is the raiser's own address.");
  await expect(share.getByTestId("payee-read")).toContainText(`payee ${ASKER} · confirmed by one-time · flagged raiser`);
});

test("a sheet opens as a dialog in both themes, and closes", async ({ page }) => {
  await open(page);
  for (const theme of THEMES) {
    const side = panel(page, theme);
    await side.getByTestId("sheet-open").click();
    const sheet = page.getByRole("dialog", { name: "Pass it on" });
    await expect(sheet).toBeVisible();
    const viewport = page.viewportSize()!;
    if (viewport.width < 768) {
      // On a phone the sheet is the whole screen, in its panel's theme.
      await expect(sheet).toHaveCSS("background-color", PAPER[theme]);
      expect(await sheet.boundingBox()).toEqual({ x: 0, y: 0, ...viewport });
    } else {
      // From 768 pixels it is a 560-pixel card, in the card's tone, over a veil of the page's paper.
      const inner = sheet.locator(".ah-sheet__panel");
      await expect(inner).toHaveCSS("background-color", CARD[theme]);
      expect((await inner.boundingBox())!.width).toBe(560);
      await expect(sheet).not.toHaveCSS("background-color", PAPER[theme]);
    }
    await sheet.getByRole("button", { name: "Close" }).click();
    await expect(sheet).toHaveCount(0);
  }
});

for (const query of ["", "?lang=ru", "?lens=on"]) {
  test(`axe finds no serious or critical issue on the gallery${query ? ` (${query})` : ""}`, async ({ page }) => {
    await open(page, query);
    // Open what is closed by default, so its content is checked too.
    const side = panel(page, "light");
    await side.locator('[data-case="payee-bare"]').getByRole("radio", { name: /Someone else|Другого/ }).click();
    await side.locator('[data-kit="AddressInput"] textarea').fill(ZERO);

    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
    const grave = results.violations.filter((violation) => violation.impact === "serious" || violation.impact === "critical");
    const report = grave.map((violation) => `${violation.id} (${violation.impact}): ${violation.nodes.map((node) => node.target.join(" ")).join(" | ")}`);
    expect(report).toEqual([]);

    await side.getByTestId("sheet-open").click();
    await expect(page.getByRole("dialog")).toBeVisible();
    const inSheet = await new AxeBuilder({ page }).include("dialog").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(inSheet.violations.filter((violation) => violation.impact === "serious" || violation.impact === "critical").map((violation) => violation.id)).toEqual([]);
  });
}

test("the raiser's words are labelled unchecked, and an amount in them that is not the reward is said", async ({ page }) => {
  await open(page);
  for (const theme of THEMES) {
    const card = panel(page, theme).locator('[data-case="amount-flag"] .ah-hand');
    await expect(card.getByTestId("kit-hand-words-label")).toHaveText("In the raiser's words — not checked");
    const flag = card.getByTestId("kit-hand-amount-flag");
    await expect(flag).toHaveText("The words mention $5,000 and $4,500. The reward on chain is $1.");
    await expect(flag).toHaveAttribute("data-value", "5000 4500");
    // The figures Core backs still stand in their own place, after the words and the flag.
    // (this case stands after a pass that kept a share: the amber amount is what reaches the
    // giver, and Core's whole reward, the one the flag names, stands beside it)
    await expect(card.locator(".ah-hand__money")).toContainText("of $1: $0.10 was kept along the way");
    // The open case's words mention no amount: no flag, and the line over the words alone says whose
    // they are. They stand as words: no bubble around them, and no plate under the hand.
    const plain = panel(page, theme).locator('[data-case="open"] .ah-hand');
    await expect(plain.locator(".ah-raiser__words")).toBeVisible();
    await expect(plain.locator(".ah-raiser__bubble")).toHaveCount(0);
    expect(await plain.locator(".ah-route__gesture").first().evaluate((mark) => getComputedStyle(mark).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
    await expect(plain.getByTestId("kit-hand-words-label")).toHaveCount(0);
    await expect(plain.getByTestId("kit-hand-amount-flag")).toHaveCount(0);
    await expect(plain.getByTestId("kit-hand-hidden-chars")).toHaveCount(0);
    // No words, no label.
    await expect(panel(page, theme).locator('[data-case="lost"] [data-testid="kit-hand-words-label"]')).toHaveCount(0);
  }
  await open(page, "?lang=ru");
  const ru = panel(page, "light").locator('[data-case="amount-flag"] .ah-hand');
  await expect(ru.getByTestId("kit-hand-words-label")).toHaveText("Словами поднявшего руку — не проверено");
  await expect(ru.getByTestId("kit-hand-amount-flag")).toHaveText("В тексте написано $5\u00a0000 и $4\u00a0500. Награда в контракте — $1.");
});

test("direction controls and invisible characters are drawn as tokens, isolated, and look-alikes are marked", async ({ page }) => {
  await open(page);
  const card = panel(page, "light").locator('[data-case="hostile-words"] .ah-hand');
  const title = card.locator(".ah-hand__title");
  // The bytes as they are, in order: the override is a token, so "0005$" is not drawn as "$5000".
  await expect(title).toHaveText("Reward ⟨RLO⟩0005$⟨PDF⟩, I thank every answer");
  await expect(title.locator("bdi")).toHaveAttribute("dir", "auto");
  await expect(title.locator(".ah-hidden").first()).toHaveAttribute("data-char", "U+202E");
  // No direction control is left in the drawn text.
  const drawn = await card.locator(".ah-raiser").evaluate((node) => node.textContent ?? "");
  expect(drawn).not.toMatch(/[\u202A-\u202E\u2066-\u2069\u200B-\u200D\u2060\uFEFF\u2028\u2029]/);
  const content = card.locator(".ah-hand__content");
  await expect(content.locator(".ah-hidden")).toHaveText(["⟨ZWSP⟩", "⟨LS⟩", "⟨WJ⟩", "⟨ZWJ⟩"]);
  await expect(content.locator('.ah-odd[data-why="mixed-script"]')).toHaveText(["Тhis", "hаnd", "аHаnd"]);
  await expect(content.locator('.ah-odd[data-why="compat"]')).toHaveText(["＄５０００", "＄𝟱𝟶𝟶𝟶"]);
  const hidden = card.getByTestId("kit-hand-hidden-chars");
  await expect(hidden).toHaveAttribute("data-value", "direction invisible mixed-script compat");
  await expect(hidden).toContainText("Each is marked where it stands.");
  await expect(card.getByTestId("kit-hand-amount-flag")).toHaveAttribute("data-value", "5 5000");
});

test("long words are clamped behind Read all, so the reward stays near the top", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const card = panel(page, "light").locator('[data-case="long-words"] .ah-hand');
  await card.scrollIntoViewIfNeeded();
  const more = card.getByTestId("kit-hand-read-all");
  await expect(more).toHaveText("Read all");
  await expect(more).toHaveAttribute("aria-expanded", "false");
  const top = (await card.boundingBox())!.y;
  const money = (await card.locator(".ah-hand__money").boundingBox())!;
  // The card's end in the calm view: what reached the reader (its rows of what happens if are the lens's).
  const asked = (await card.boundingBox())!;
  // The whole card, words clamped, is shorter than a phone's screen.
  expect(asked.y + asked.height - top).toBeLessThan(844);
  expect(money.y - top).toBeLessThan(560);
  await more.click();
  await expect(more).toHaveText("Show less");
  await expect(more).toHaveAttribute("aria-expanded", "true");
  expect((await card.locator(".ah-hand__money").boundingBox())!.y - top).toBeGreaterThan(900);
  // A short card has nothing to read further.
  await expect(panel(page, "light").locator('[data-case="open"] [data-testid="kit-hand-read-all"]')).toHaveCount(0);
});

test("a link's copy row: a full-width Copy link first, the link itself under it under the lens", async ({ page, context }) => {
  await allowClipboard(context);
  // The link as text is exact data, the lens's (docs/phone.md): with the lens off only the button stands.
  await open(page);
  await expect(panel(page, "light").locator('[data-case="copy-link"] .ah-linkrow--field')).toHaveCount(0);
  await open(page, "?lens=on");
  for (const theme of THEMES) {
    const link = panel(page, theme).locator('[data-case="copy-link"]');
    const copy = link.getByTestId("kit-copy-button");
    await expect(copy).toHaveText("Copy link");
    const field = link.locator(".ah-linkrow__value");
    const [button, row] = [(await copy.boundingBox())!, (await link.locator(".ah-linkrow").boundingBox())!];
    expect(button.height).toBeGreaterThanOrEqual(48);
    expect(Math.abs(button.width - row.width)).toBeLessThan(2);
    expect(button.y).toBeLessThan(row.y);
    await copy.click();
    await expect(copy).toHaveText("Copied");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe((await field.textContent())!.trim());
    // Share stands only where the browser has a share sheet.
    const canShare = await page.evaluate(() => typeof navigator.share === "function");
    await expect(link.getByTestId("kit-share-button")).toHaveCount(canShare ? 1 : 0);
    // A value that is not a link keeps the row that copies itself.
    const text = panel(page, theme).locator('[data-case="copy-text"]');
    await expect(text.getByTestId("kit-copy-button")).toContainText("Copy");
    await expect(text.getByTestId("kit-copy-button")).not.toContainText("Copy link");
  }
  await open(page, "?lang=ru");
  await expect(panel(page, "light").locator('[data-case="copy-link"]').getByTestId("kit-copy-button")).toHaveText("Скопировать ссылку");
});
