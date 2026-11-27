import { afterEach, describe, expect, test } from "bun:test";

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
