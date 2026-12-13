import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

/**
 * The action and, over it, why the last press came to nothing (Sectioned.tsx `Go`). Where the band
 * really stands on a screen is tests/e2e/smoke/why.spec.ts.
 */

beforeAll(() => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18303/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => GlobalRegistrator.unregister());

async function drawn(pinned: boolean) {
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { Ambient } = await import("./ambient");
  const { ErrorBand } = await import("./ErrorBand");
  const { Go } = await import("./Sectioned");
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  let moved = 0;
  Element.prototype.scrollIntoView = () => void moved++;
  const show = (said: string | undefined, off = false) =>
    act(async () =>
      root.render(
        <Ambient lang="en" lens={false}>
          <Go pinned={pinned} said={said ? <ErrorBand what={said} /> : undefined}>
            <button disabled={off}>Pay</button>
          </Go>
        </Ambient>,
      ),
    );
  await show(undefined);
  const press = () => act(async () => void box.querySelector("button")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
  return { box, show, press, moved: () => moved, done: () => act(async () => (root.unmount(), box.remove())) };
}

describe("why the last press came to nothing", () => {
  test("stands over the button, announced once, and goes when the screen drops it", async () => {
    const go = await drawn(true);
    await go.press();
    await go.show("You said no.");
    const band = go.box.querySelector('[role="alert"]')!;
    expect(go.box.querySelectorAll('[role="alert"]').length).toBe(1);
    expect(band.compareDocumentPosition(go.box.querySelector("button")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(go.moved()).toBe(0);
    await go.show(undefined);
    expect(go.box.querySelector('[role="alert"]')).toBeNull();
    await go.done();
  });

  test("in the page it is brought into view after a press, and never without one", async () => {
    const go = await drawn(false);
    await go.show("Found after a reload.");
    expect(go.moved()).toBe(0);
    await go.show(undefined);
    await go.press();
    await go.show("You said no.");
    expect(go.moved()).toBe(1);
    await go.show("You said no.");
    expect(go.moved()).toBe(1);
    await go.done();
  });

  test("a button that was off while it worked has the focus back once it can be pressed", async () => {
    const { act } = await import("react");
    const go = await drawn(false);
    await go.press();
    await go.show(undefined, true);
    await go.show("You said no.", true);
    expect(document.activeElement).toBe(document.body);
    await go.show("You said no.", false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const button = go.box.querySelector("button")!;
    expect(document.activeElement).toBe(button);
    // Off once more while the cost is read again, and back.
    await go.show("You said no.", true);
    button.blur();
    await go.show("You said no.", false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.activeElement).toBe(button);
    // What the person does next is theirs.
    await act(async () => void document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
    button.blur();
    await go.show("You said no.", true);
    await go.show("You said no.", false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.activeElement).toBe(document.body);
    await go.done();
  });
});
