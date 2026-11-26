import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

/**
 * The frame's own copy of who is in, and of someone being let back in. With a kept session the
 * person is neither "nobody" nor connected for a moment after the page loads; the frame must be
 * able to tell that apart, or it offers "Log in" to someone who is logged in.
 */

beforeAll(() => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18301/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(async () => {
  await GlobalRegistrator.unregister();
});

describe("the frame's copy of who is in", () => {
  test("nobody, then coming back, then in: each change redraws the frame; coming back ends whether or not the person got in", async () => {
    const who = (await import(`./who.ts?who-test=${process.pid}`)) as typeof import("./who");
    const { createElement, act } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const Probe = () => {
      const address = who.useWho();
      const comingBack = who.useComingBack();
      return createElement("i", null, address ? "in" : comingBack ? "coming back" : "nobody");
    };
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () => root.render(createElement(Probe)));
    expect(host.textContent).toBe("nobody");

    await act(async () => who.setComingBack(true));
    expect(host.textContent).toBe("coming back");
    await act(async () => {
      who.setWho("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
      who.setComingBack(false);
    });
    expect(host.textContent).toBe("in");

    // A session that turned out to be gone: coming back ends with nobody in, and "Log in" may stand again.
    await act(async () => {
      who.setWho(undefined);
      who.setComingBack(true);
    });
    expect(host.textContent).toBe("coming back");
    await act(async () => who.setComingBack(false));
    expect(host.textContent).toBe("nobody");
    await act(async () => root.unmount());
  });
});
