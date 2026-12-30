import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { plugin } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { i18n } from "@lingui/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { compileCatalogue } from "../i18n/catalogue";
import common from "../i18n/common/en";

/**
 * Being told by Web Push belongs to the browser: the person sheet's "Notifications" row says whether
 * this browser tells and turns it on and off, and the raiser's screens keep only the quiet row that
 * asks, while it can be asked. A stand-in browser: its permission, its push worker and the
 * subscription in it. The page's side of the watches is tests/notify.test.ts.
 */

const example = readFileSync(join(import.meta.dir, "../config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

const KEY = "B".repeat(87);
/** The stand-in browser: what it says of the site's notifications, and what was done to it. */
const browser = { permission: "default" as NotificationPermission, answer: "granted" as NotificationPermission, subscribed: false, asked: 0, ended: 0, holds: false };
const subscription = () => ({
  endpoint: "https://fcm.googleapis.com/fcm/send/tell-me",
  options: { applicationServerKey: Uint8Array.from(atob(KEY.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)).buffer },
  getKey: () => new Uint8Array(16).buffer,
  unsubscribe: async () => {
    if (browser.holds) return false;
    browser.subscribed = false;
    browser.ended++;
    return true;
  },
});

const before = { fetch: globalThis.fetch };
let TellMe: typeof import("./TellMe").TellMe;
let Notifications: typeof import("./TellMe").Notifications;
let TID: typeof import("../testids").TID;

beforeAll(async () => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18303/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  i18n.load("en", compileCatalogue(common));
  i18n.activate("en");
  const registration = {
    scope: "http://127.0.0.1:18303/push/site/",
    active: {},
    pushManager: {
      getSubscription: async () => (browser.subscribed ? subscription() : null),
      subscribe: async () => {
        browser.subscribed = true;
        return subscription();
      },
    },
  };
  Object.assign(globalThis, {
    PushManager: function PushManager() {},
    // A getter of its own: Object.assign would read it once.
    Notification: Object.defineProperty(
      Object.assign(function Notification() {}, {
        requestPermission: async () => {
          browser.asked++;
          browser.permission = browser.answer;
          return browser.answer;
        },
      }),
      "permission",
      { get: () => browser.permission },
    ),
    fetch: async () => new Response(JSON.stringify({ key: `0x${"ab".repeat(32)}`, push: KEY })),
  });
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistration: async () => registration, register: async () => registration } });
  // The site tells: set on the configuration itself, which another file of the same run may have read already.
  const { config } = await import("../config");
  (config as { notify?: boolean }).notify = true;
  ({ TellMe, Notifications } = await import("./TellMe"));
  ({ TID } = await import("../testids"));
});

afterAll(async () => {
  const { config } = await import("../config");
  delete (config as { notify?: boolean }).notify;
  Object.assign(globalThis, before);
  delete (globalThis as { PushManager?: unknown }).PushManager;
  delete (globalThis as { Notification?: unknown }).Notification;
  await GlobalRegistrator.unregister();
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 40));

/** The raised screen's row and the sheet's row, drawn together on one page as the browser draws them. */
async function page(): Promise<{ box: HTMLElement; root: Root }> {
  const box = document.createElement("div");
  document.body.append(box);
  const root = createRoot(box);
  await act(async () => {
    root.render(
      <>
        <TellMe />
        <Notifications />
      </>,
    );
    await settle();
  });
  return { box, root };
}
async function closed({ box, root }: { box: HTMLElement; root: Root }): Promise<void> {
  await act(async () => root.unmount());
  box.remove();
}

const by = (box: HTMLElement, id: string) => box.querySelector<HTMLElement>(`[data-testid="${id}"]`);

describe("notifications belong to the browser", () => {
  test("while it can be asked: the quiet row on the screen, and the sheet's bell off with no line", async () => {
    Object.assign(browser, { permission: "default", subscribed: false });
    const drawn = await page();
    expect(by(drawn.box, TID.shell.push)?.dataset.state).toBe("off");
    expect(by(drawn.box, TID.shell.push)?.textContent).toBe("Tell me when an answer comes");
    const row = by(drawn.box, TID.shell.personPush)!;
    expect(row.textContent).toBe("Notifications");
    expect(by(drawn.box, TID.shell.personPushChoice)?.getAttribute("aria-checked")).toBe("false");
    expect(row.querySelector("p")).toBeNull();
    await closed(drawn);
  });

  test("once it tells: nothing on the screen, and the bell on with no line", async () => {
    Object.assign(browser, { permission: "granted", subscribed: true });
    const drawn = await page();
    expect(by(drawn.box, TID.shell.push)).toBeNull();
    expect(by(drawn.box, TID.shell.personPushChoice)?.getAttribute("aria-checked")).toBe("true");
    expect(by(drawn.box, TID.shell.personPush)?.querySelector("p")).toBeNull();
    await closed(drawn);
  });

  test("blocked in the browser's settings: nothing on the screen, and under the bell the one line of where", async () => {
    Object.assign(browser, { permission: "denied", subscribed: false });
    const drawn = await page();
    expect(by(drawn.box, TID.shell.push)).toBeNull();
    const choice = by(drawn.box, TID.shell.personPushChoice) as HTMLButtonElement;
    expect(choice.disabled).toBe(true);
    expect(by(drawn.box, TID.shell.personPush)?.querySelector("p")?.textContent).toBe("Notifications from this site are blocked in this browser's settings.");
    await closed(drawn);
  });

  test("turned on by the bell, the screen's row is gone at once; turned off, the subscription ends and the row is back, asking the browser nothing", async () => {
    Object.assign(browser, { permission: "default", answer: "granted", subscribed: false, asked: 0, ended: 0 });
    const drawn = await page();
    await act(async () => {
      by(drawn.box, TID.shell.personPushChoice)!.click();
      await settle();
    });
    expect([browser.asked, browser.subscribed]).toEqual([1, true]);
    expect(by(drawn.box, TID.shell.push)).toBeNull();
    expect(by(drawn.box, TID.shell.personPushChoice)?.getAttribute("aria-checked")).toBe("true");
    await act(async () => {
      by(drawn.box, TID.shell.personPushChoice)!.click();
      await settle();
    });
    expect([browser.asked, browser.subscribed, browser.ended]).toEqual([1, false, 1]);
    expect(by(drawn.box, TID.shell.personPushChoice)?.getAttribute("aria-checked")).toBe("false");
    expect(by(drawn.box, TID.shell.push)?.dataset.state).toBe("off");
    await closed(drawn);
  });

  test("a subscription that would not end: the bell stays on, with the one line of why, and a press tries again", async () => {
    Object.assign(browser, { permission: "granted", subscribed: true, ended: 0, holds: true });
    const drawn = await page();
    expect(by(drawn.box, TID.shell.personPushChoice)?.getAttribute("aria-checked")).toBe("true");
    await act(async () => {
      by(drawn.box, TID.shell.personPushChoice)!.click();
      await settle();
    });
    expect(by(drawn.box, TID.shell.personPush)?.dataset.state).toBe("stuck");
    expect(by(drawn.box, TID.shell.personPushChoice)?.getAttribute("aria-checked")).toBe("true");
    expect(by(drawn.box, TID.shell.personPush)?.querySelector("p")?.textContent).toBe("This browser could not turn notifications off. Try again later.");
    expect(by(drawn.box, TID.shell.push)).toBeNull();
    browser.holds = false;
    await act(async () => {
      by(drawn.box, TID.shell.personPushChoice)!.click();
      await settle();
    });
    expect([browser.subscribed, browser.ended]).toEqual([false, 1]);
    expect(by(drawn.box, TID.shell.personPush)?.dataset.state).toBe("off");
    await closed(drawn);
  });

  test("the screen's row pressed and allowed: it goes, with no line in its place", async () => {
    Object.assign(browser, { permission: "default", answer: "granted", subscribed: false });
    const drawn = await page();
    await act(async () => {
      by(drawn.box, TID.shell.push)!.querySelector("button")!.click();
      await settle();
    });
    expect(by(drawn.box, TID.shell.push)).toBeNull();
    expect(by(drawn.box, TID.shell.personPushChoice)?.getAttribute("aria-checked")).toBe("true");
    await closed(drawn);
  });

  test("a browser without Web Push: neither stands", async () => {
    const [push, notification] = [(globalThis as { PushManager?: unknown }).PushManager, (globalThis as { Notification?: unknown }).Notification];
    delete (globalThis as { PushManager?: unknown }).PushManager;
    const drawn = await page();
    expect([by(drawn.box, TID.shell.push), by(drawn.box, TID.shell.personPush)]).toEqual([null, null]);
    await closed(drawn);
    Object.assign(globalThis, { PushManager: push, Notification: notification });
  });
});
