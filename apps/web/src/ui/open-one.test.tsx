import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";

import { act, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { shutAll, useOpenOne } from "./open-one";

/**
 * One source stands open at a time (ui/open-one.ts). The store is read through the hook, so the
 * test presses by calling what the hook hands out and draws the page again.
 */

let handles: Record<string, { open: boolean; toggle: () => void }> = {};

function Probe({ name, group }: { name: string; group?: string }) {
  const one = useOpenOne(group);
  handles[name] = one;
  return <i data-name={name} data-open={one.open} />;
}

const page = (
  <>
    <Probe name="reward" />
    <Probe name="date" />
    <Probe name="part" group="part" />
  </>
);

function draw(): Record<string, boolean> {
  handles = {};
  renderToStaticMarkup(page);
  return Object.fromEntries(Object.entries(handles).map(([name, one]) => [name, one.open]));
}

afterEach(shutAll);

describe("one source open at a time", () => {
  test("nothing is open until something is pressed", () => {
    expect(draw()).toEqual({ reward: false, date: false, part: false });
  });

  test("opening the next shuts the last; pressing the open one shuts it", () => {
    draw();
    handles.reward!.toggle();
    expect(draw()).toEqual({ reward: true, date: false, part: false });
    handles.date!.toggle();
    expect(draw()).toEqual({ reward: false, date: true, part: false });
    handles.date!.toggle();
    expect(draw()).toEqual({ reward: false, date: false, part: false });
  });

  test("a group of its own keeps its place: a part stays open while a source inside it opens", () => {
    draw();
    handles.part!.toggle();
    handles.reward!.toggle();
    expect(draw()).toEqual({ reward: true, date: false, part: true });
  });
});

/**
 * What a press moves (ui/open-one.ts with ui/reveal.ts), drawn in happy-dom: it lays nothing out,
 * so each head says where it stands by what stands open above it, and the page's moves are counted.
 */
describe("what a press moves", () => {
  /** Where a head stands: this far down, plus the height of every part open above it. */
  const PART = 300;
  let moves: number[] = [];
  let unmount: (() => Promise<void>) | undefined;

  beforeAll(() => {
    GlobalRegistrator.register({ url: "http://127.0.0.1:18306/" });
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });
  afterAll(() => GlobalRegistrator.unregister());
  beforeEach(() => {
    moves = [];
    const page = document.scrollingElement ?? document.documentElement;
    page.scrollBy = ((options: ScrollToOptions) => void moves.push(options.top ?? 0)) as typeof page.scrollBy;
    // A page that goes far enough for any move a part asks for.
    Object.defineProperty(page, "scrollHeight", { configurable: true, get: () => 10_000 });
    Object.defineProperty(page, "clientHeight", { configurable: true, get: () => 768 });
  });
  afterEach(async () => {
    await unmount?.();
    unmount = undefined;
  });

  /**
   * `tall`: what it opens runs far past the window's foot, so a reveal would move the page for it.
   * `bare`: the head is not handed to the hook; the press itself says which control it was.
   */
  function Part({ name, at, group, local, tall, bare, self }: { name: string; at: number; group?: string; local?: boolean; tall?: boolean; bare?: boolean; self?: boolean }) {
    const one = useOpenOne(group, { ...(local ? { local } : {}), ...(self ? { drawsItself: true } : {}) });
    handles[name] = one;
    const head = (element: HTMLElement | null) => {
      if (!bare) one.headRef(element);
      if (!element) return;
      // Its top: where it stands, lower by each part open above it.
      element.getBoundingClientRect = () => {
        const above = [...document.querySelectorAll<HTMLElement>("[data-part]")].filter((part) => part.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING).length;
        const top = at + above * PART;
        return { top, bottom: top + 48, left: 0, right: 390, width: 390, height: 48, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
      };
    };
    return (
      <div>
        <button ref={head} type="button" aria-expanded={one.open} onClick={one.toggle} data-name={name}>
          {name}
        </button>
        {one.open ? (
          <div
            id={one.body.id}
            ref={(element) => {
              one.body.ref(element);
              if (element && tall) element.getBoundingClientRect = () => ({ top: at + 48, bottom: at + 48 + 2000, left: 0, right: 390, width: 390, height: 2000, x: 0, y: at + 48, toJSON: () => ({}) }) as DOMRect;
            }}
            data-part={name}
          >
            <p>{name}</p>
          </div>
        ) : null}
      </div>
    );
  }

  /** Draws the page, and with `draw` draws it again in the same place, as a page is when what it reads comes in. */
  let draw: (page: ReactNode) => Promise<void> = async () => undefined;
  async function mount(page: ReactNode): Promise<HTMLElement> {
    const { createRoot } = await import("react-dom/client");
    const box = document.createElement("div");
    document.body.append(box);
    const root = createRoot(box);
    draw = async (next) => act(async () => root.render(next));
    await draw(page);
    unmount = async () => {
      await act(async () => root.unmount());
      box.remove();
    };
    return box;
  }

  async function press(name: string): Promise<void> {
    await act(async () => handles[name]!.toggle());
    // What opened is brought into view in a microtask after it is drawn.
    await Promise.resolve();
  }

  test("opening B below a shutting A keeps B's head where it was pressed", async () => {
    await mount(
      <>
        <Part name="a" at={100} />
        <Part name="b" at={200} />
      </>,
    );
    await press("a");
    moves = [];
    await press("b");
    expect(handles.a!.open).toBe(false);
    expect(handles.b!.open).toBe(true);
    // A's part went from above B's head: the page went up by as much, and moved nothing else.
    expect(moves).toEqual([-PART]);
  });

  test("a head not handed to the hook is the control pressed: B's head still stays where it was pressed", async () => {
    const box = await mount(
      <>
        <Part name="a" at={100} bare />
        <Part name="b" at={200} bare />
      </>,
    );
    const click = async (name: string) => {
      await act(async () => box.querySelector<HTMLButtonElement>(`[data-name="${name}"]`)!.click());
      await Promise.resolve();
    };
    await click("a");
    moves = [];
    await click("b");
    expect(handles.a!.open).toBe(false);
    expect(handles.b!.open).toBe(true);
    expect(moves).toEqual([-PART]);
  });

  test("opening A above an open B shuts B below it, and the page holds still", async () => {
    await mount(
      <>
        <Part name="a" at={100} />
        <Part name="b" at={200} />
      </>,
    );
    await press("b");
    moves = [];
    await press("a");
    expect(handles.b!.open).toBe(false);
    expect(moves).toEqual([]);
  });

  test("a press that shuts never moves the page", async () => {
    await mount(
      <>
        <Part name="a" at={100} tall />
        <Part name="b" at={200} />
        <Part name="own" at={300} local tall />
      </>,
    );
    await press("a");
    // What it opened runs past the foot: the press that opened it moved the page.
    expect(moves.length).toBeGreaterThan(0);
    moves = [];
    await press("own");
    expect(moves.length).toBeGreaterThan(0);
    moves = [];
    await press("a");
    await press("own");
    expect(handles.a!.open).toBe(false);
    expect(handles.own!.open).toBe(false);
    expect(moves).toEqual([]);
  });

  test("a part that draws itself is neither drawn in nor brought into view by its press", async () => {
    const box = await mount(<Part name="habit" at={100} tall self />);
    await press("habit");
    expect(handles.habit!.open).toBe(true);
    expect(box.querySelector<HTMLElement>("[data-part]")!.hasAttribute("data-unfolding")).toBe(false);
    expect(moves).toEqual([]);
  });

  test("nothing opens, draws in or moves when the page is drawn, or drawn again; only a press", async () => {
    const page = (at: number) => (
      <>
        <Part name="a" at={at} tall />
        <Part name="own" at={at + 100} local tall />
      </>
    );
    const box = await mount(page(100));
    await Promise.resolve();
    expect([handles.a!.open, handles.own!.open]).toEqual([false, false]);
    expect(box.querySelector("[data-part]")).toBeNull();
    expect(moves).toEqual([]);
    await press("a");
    // Only the press moved it, as far as what opened needs.
    expect(moves.length).toBeGreaterThan(0);
    const part = box.querySelector<HTMLElement>("[data-part]")!;
    expect(part.hasAttribute("data-unfolding")).toBe(true);
    // Its drawing ends (design/components.css): the words come up last.
    part.dispatchEvent(Object.assign(new Event("animationend"), { animationName: "ah-unfold-words" }));
    expect(part.hasAttribute("data-unfolding")).toBe(false);
    moves = [];
    // Drawn again with A open and standing lower: nothing is drawn in again and nothing moves.
    await draw(page(140));
    await Promise.resolve();
    expect(handles.a!.open).toBe(true);
    expect(box.querySelector<HTMLElement>("[data-part]")!.hasAttribute("data-unfolding")).toBe(false);
    expect(moves).toEqual([]);
  });
});
