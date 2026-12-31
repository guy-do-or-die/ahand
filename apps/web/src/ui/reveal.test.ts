import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { hold, plan, scrollerOf } from "./reveal";

/**
 * How far a press moves the page so that what it opened is in view (ui/reveal.ts `plan`). The
 * browser half, a sheet scrolled to its end with its settings opened, is tests/e2e/smoke/reveal.spec.ts.
 */
describe("plan", () => {
  const band = { top: 12, bottom: 832 };

  test("what is in view already moves nothing", () => {
    expect(plan(300, 700, band, 0, 1000)).toBe(0);
    expect(plan(300, 832, band, 0, 1000)).toBe(0);
  });

  test("what fits ends at the band's foot", () => {
    // The person sheet at its end: the row at 644, its part 48 + 430 under it.
    expect(plan(644, 644 + 48 + 430, band, 0, 1000)).toBe(290);
  });

  test("what is taller than the band brings its head to the band's top", () => {
    expect(plan(500, 2000, band, 0, 5000)).toBe(488);
  });

  test("the page moves no further than it goes", () => {
    expect(plan(644, 1122, band, 900, 1000)).toBe(100);
    expect(plan(644, 1122, band, 1000, 1000)).toBe(0);
  });

  test("a head under the band's top comes down to it, as far as the page goes", () => {
    expect(plan(4, 900, band, 100, 1000)).toBe(-8);
    expect(plan(-200, 300, band, 50, 1000)).toBe(-50);
    expect(plan(4, 900, band, 0, 1000)).toBe(0);
  });
});

describe("scrollerOf", () => {
  beforeAll(() => GlobalRegistrator.register({ url: "http://127.0.0.1:18301/" }));
  afterAll(() => GlobalRegistrator.unregister());

  function sized(element: HTMLElement, scrollHeight: number, clientHeight: number): void {
    Object.defineProperty(element, "scrollHeight", { configurable: true, get: () => scrollHeight });
    Object.defineProperty(element, "clientHeight", { configurable: true, get: () => clientHeight });
  }

  test("a sheet that scrolls itself is the scroller of what is in it", () => {
    const dialog = document.createElement("dialog");
    dialog.style.overflowY = "auto";
    const part = document.createElement("div");
    dialog.append(part);
    document.body.append(dialog);
    sized(dialog, 1400, 844);
    expect(scrollerOf(part)).toBe(dialog);
    dialog.remove();
  });

  test("a sheet with room to spare leaves it to the document", () => {
    const dialog = document.createElement("dialog");
    dialog.style.overflowY = "auto";
    const part = document.createElement("div");
    dialog.append(part);
    document.body.append(dialog);
    sized(dialog, 844, 844);
    expect(scrollerOf(part)).toBe(document.scrollingElement ?? document.documentElement);
    dialog.remove();
  });
});

/** A shut above a head made in the same press as an opening: the head stays where it was pressed (ui/reveal.ts `hold`). */
describe("hold", () => {
  beforeAll(() => GlobalRegistrator.register({ url: "http://127.0.0.1:18307/" }));
  afterAll(() => GlobalRegistrator.unregister());

  /** A head at `top`, the page's moves counted, and what the change does to where the head stands. */
  function headAt(top: number) {
    const head = document.createElement("button");
    document.body.append(head);
    let at = top;
    head.getBoundingClientRect = () => ({ top: at, bottom: at + 48, left: 0, right: 390, width: 390, height: 48, x: 0, y: at, toJSON: () => ({}) }) as DOMRect;
    const moves: ScrollToOptions[] = [];
    const page = document.scrollingElement ?? document.documentElement;
    page.scrollBy = ((options: ScrollToOptions) => void moves.push(options)) as typeof page.scrollBy;
    return { head, moves, to: (next: number) => (at = next) };
  }

  test("the page moves by what the head moved, at once", () => {
    const { head, moves, to } = headAt(620);
    hold(head, () => to(240));
    expect(moves).toEqual([{ top: -380, behavior: "auto" }]);
    head.remove();
  });

  test("a head that stayed moves nothing", () => {
    const { head, moves, to } = headAt(620);
    hold(head, () => to(620.4));
    expect(moves).toEqual([]);
    head.remove();
  });

  test("a head the change took away moves nothing", () => {
    const { head, moves, to } = headAt(620);
    hold(head, () => {
      to(100);
      head.remove();
    });
    expect(moves).toEqual([]);
  });

  test("the change is made before the head is read again", () => {
    const { head, moves } = headAt(620);
    let made = false;
    hold(head, () => void (made = true));
    expect(made).toBe(true);
    expect(moves).toEqual([]);
    head.remove();
  });
});
