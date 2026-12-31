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

  test("a screen lets go of what is typed on a log out and when another account comes in, not when the same one fell away and is back", async () => {
    const who = (await import(`./who.ts?who-gone=${process.pid}`)) as typeof import("./who");
    const ONE = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
    const TWO = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
    let gone = 0;
    const stop = who.onPersonGone(() => void gone++);
    const after = (does: () => void) => (does(), gone);
    // Typed before anyone was in, then a wallet that locked and is back.
    expect(after(() => who.setWho(ONE))).toBe(0);
    expect(after(() => (who.setWho(undefined), who.setWho(ONE)))).toBe(0);
    expect(after(() => (who.setWho(undefined), who.setWho(TWO)))).toBe(1);
    expect(after(() => who.setWho(ONE))).toBe(2);
    // Another tab's log out: of another account, then of this one.
    expect(after(() => who.loggedOut(TWO))).toBe(2);
    expect(after(() => (who.loggedOut(ONE.toLowerCase() as `0x${string}`), who.setWho(undefined)))).toBe(3);
    // What is typed after a log out is the next person's.
    expect(after(() => who.setWho(TWO))).toBe(3);
    stop();
    expect(after(() => (who.loggedOut(TWO), who.setWho(ONE)))).toBe(3);
  });
});
