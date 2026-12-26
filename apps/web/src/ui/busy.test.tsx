import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, jest, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { plugin } from "bun";

/**
 * How long the layer over a page waits before it offers the page back (ui/Busy.tsx): one step's
 * time and not the whole action's, and never the time a person has the account's own window open.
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
afterEach(() => void jest.useRealTimers());
afterAll(() => GlobalRegistrator.unregister());

const LONG = "This is taking longer than usual.";
const PAGE = "Show the page";

async function covered() {
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { Ambient } = await import("./ambient");
  const { Busy, ASKED_PATIENCE_MS, BUSY_PATIENCE_MS } = await import("./Busy");
  jest.useFakeTimers();
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  const step = (at: string, asking = false) =>
    act(async () =>
      root.render(
        <Ambient lang="en" lens={false}>
          <Busy label="Raising your hand" at={at} asking={asking}>
            <p>{at}</p>
          </Busy>
        </Ambient>,
      ),
    );
  const pass = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));
  const says = () => document.body.textContent ?? "";
  return { step, pass, says, ASKED_PATIENCE_MS, BUSY_PATIENCE_MS, done: () => act(async () => root.unmount()) };
}

describe("the layer over a page while its action is carried out", () => {
  test("one step that takes long is called long, and the page is offered", async () => {
    const { step, pass, says, BUSY_PATIENCE_MS, done } = await covered();
    await step("watching");
    await pass(BUSY_PATIENCE_MS - 1);
    expect(says()).not.toContain(PAGE);
    await pass(1);
    expect(says()).toContain(LONG);
    expect(says()).toContain(PAGE);
    await done();
  });

  test("several quick steps are not a long one, however long they take together", async () => {
    const { step, pass, says, BUSY_PATIENCE_MS, done } = await covered();
    for (const at of ["link", "approve", "raise"]) {
      await step(at);
      await pass(BUSY_PATIENCE_MS - 1);
      expect(says()).not.toContain(LONG);
    }
    await done();
  });

  test("the time in the account's own window is the person's: never called long, and the clock starts after it", async () => {
    const { step, pass, says, ASKED_PATIENCE_MS, BUSY_PATIENCE_MS, done } = await covered();
    await step("raise", true);
    await pass(ASKED_PATIENCE_MS - 1);
    expect(says()).not.toContain(PAGE);
    // A wallet that never answers does not hold the person for good.
    await pass(1);
    expect(says()).toContain(PAGE);
    expect(says()).not.toContain(LONG);
    await step("raise", false);
    expect(says()).not.toContain(PAGE);
    await pass(BUSY_PATIENCE_MS);
    expect(says()).toContain(LONG);
    await done();
  });

  test("a screen's own way on stands in place of the layer's, says why in a live line, and is pressed", async () => {
    const { createRoot } = await import("react-dom/client");
    const { act } = await import("react");
    const { Ambient } = await import("./ambient");
    const { Busy, ASKED_PATIENCE_MS } = await import("./Busy");
    jest.useFakeTimers();
    const box = document.createElement("div");
    document.body.appendChild(box);
    const root = createRoot(box);
    let pressed = 0;
    await act(async () =>
      root.render(
        <Ambient lang="en" lens={false}>
          <Busy label="Making your link" asking offer={{ line: "Your account has not answered yet.", label: "Make it anonymously", testId: "drop", onPress: () => void pressed++ }}>
            <p>making</p>
          </Busy>
        </Ambient>,
      ),
    );
    await act(async () => void jest.advanceTimersByTime(ASKED_PATIENCE_MS));
    const text = document.body.textContent ?? "";
    expect(text).toContain("Your account has not answered yet.");
    expect(text).not.toContain(PAGE);
    expect(document.querySelector('[role="status"]')?.textContent).toBe("Your account has not answered yet.");
    await act(async () => void document.querySelector<HTMLButtonElement>('[data-testid="drop"]')!.click());
    expect(pressed).toBe(1);
    await act(async () => root.unmount());
  });
});
