import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { plugin } from "bun";

/**
 * A button held to confirm what cannot be undone (ui/hold.ts, ui/ActButton.tsx `hold`; docs/phone.md
 * "Decide, then confirm"): a tap sends nothing and says to hold, a hold of HOLD_MS sends once, the
 * keyboard holds Space or Enter, and a press with no hold at all (an assistive tool that only
 * clicks) arms the button for a second press.
 */

const example = readFileSync(join(import.meta.dir, "../config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

beforeAll(() => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18303/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => GlobalRegistrator.unregister());

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function drawn(onClick: () => void) {
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { Ambient } = await import("./ambient");
  const { ActButton } = await import("./ActButton");
  const { HOLD_MS } = await import("./hold");
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  await act(async () =>
    root.render(
      <Ambient lang="en" lens={false}>
        <ActButton hold onClick={onClick}>
          Pay out $30
        </ActButton>
      </Ambient>,
    ),
  );
  const button = box.querySelector("button")!;
  const fire = (type: string, init: Record<string, unknown> = {}) =>
    act(async () => {
      const Kind = type.startsWith("pointer") ? PointerEvent : type.startsWith("key") ? KeyboardEvent : MouseEvent;
      button.dispatchEvent(new Kind(type, { bubbles: true, cancelable: true, button: 0, ...init }));
    });
  const pass = (ms: number) => act(async () => void (await wait(ms)));
  return { button, fire, pass, HOLD_MS, done: () => act(async () => root.unmount()) };
}

describe("a held button", () => {
  test("a tap sends nothing and says to hold", async () => {
    let sent = 0;
    const { button, fire, pass, done } = await drawn(() => sent++);
    await fire("pointerdown");
    await pass(120);
    await fire("pointerup");
    await fire("click");
    expect(sent).toBe(0);
    expect(button.textContent).toContain("Hold to confirm");
    await done();
  });

  test("held as long as HOLD_MS, it sends once, and the click after it sends nothing more", async () => {
    let sent = 0;
    const { button, fire, pass, HOLD_MS, done } = await drawn(() => sent++);
    await fire("pointerdown");
    expect(button.hasAttribute("data-holding")).toBe(true);
    await pass(HOLD_MS + 80);
    expect(sent).toBe(1);
    await fire("pointerup");
    await fire("click");
    expect(sent).toBe(1);
    expect(button.textContent).toBe("Pay out $30");
    await done();
  });

  test("the button moved from under a still pointer is still held; the pointer slid off it is not", async () => {
    let sent = 0;
    const { button, fire, pass, HOLD_MS, done } = await drawn(() => sent++);
    let top = 600;
    button.getBoundingClientRect = () => new DOMRect(20, top, 300, 56);
    await fire("pointerdown", { clientX: 170, clientY: 628 });
    top = 528; // the page came to rest
    await fire("pointermove", { clientX: 171, clientY: 629 });
    await pass(HOLD_MS + 80);
    expect(sent).toBe(1);
    await fire("pointerup");
    await fire("click");
    await fire("pointerdown", { clientX: 170, clientY: 556 });
    await fire("pointermove", { clientX: 170, clientY: 480 });
    expect(button.textContent).toContain("Hold to confirm");
    await pass(HOLD_MS + 80);
    expect(sent).toBe(1);
    await done();
  });

  test("the keyboard holds Space the same way, and a short press of it sends nothing", async () => {
    let sent = 0;
    const { fire, pass, HOLD_MS, done } = await drawn(() => sent++);
    await fire("keydown", { key: " " });
    await pass(100);
    await fire("keyup", { key: " " });
    expect(sent).toBe(0);
    await fire("keydown", { key: "Enter" });
    await pass(HOLD_MS + 80);
    await fire("keyup", { key: "Enter" });
    expect(sent).toBe(1);
    await done();
  });

  test("a click with no hold at all arms it, and a second click confirms", async () => {
    let sent = 0;
    const { button, fire, done } = await drawn(() => sent++);
    await fire("click");
    expect(sent).toBe(0);
    expect(button.textContent).toContain("Press again to confirm");
    expect(button.querySelector('[aria-live="polite"]')!.textContent).toBe("Press again to confirm");
    await fire("click");
    expect(sent).toBe(1);
    await done();
  });
});
