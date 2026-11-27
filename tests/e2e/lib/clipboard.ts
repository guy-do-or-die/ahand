import type { BrowserContext } from "@playwright/test";

/** Whether this run draws in WebKit, Safari's engine (playwright.config.ts, AHAND_PW_ENGINE). */
export const WEBKIT = process.env.AHAND_PW_ENGINE === "webkit";

/**
 * Lets a spec read what a page copied. Chromium grants the context its clipboard. WebKit has no
 * such permission to grant, so there each page keeps what it wrote and gives it back: the app's
 * own call is still made and its text is still compared, but the system's clipboard is not what
 * is read.
 */
export async function allowClipboard(context: BrowserContext): Promise<void> {
  if (!WEBKIT) {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    return;
  }
  await context.addInitScript(() => {
    let kept = "";
    const page = {
      writeText: async (text: string) => {
        kept = String(text);
      },
      readText: async () => kept,
    };
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: page });
  });
}
