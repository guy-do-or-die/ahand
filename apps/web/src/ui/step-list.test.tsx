import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { ownWindow } from "../wallet/own-window";
import { StepList } from "./StepList";

/**
 * The line under a step that says why the account's own window has opened (ui/WindowWhy.tsx):
 * under the step being done only, only while that window asks, and only for an account with a
 * window of its own.
 */

const items = [
  { key: "keys", label: "Making the link", why: "makes the link" },
  { key: "allow", label: "Setting the reward aside", why: "takes exactly $1" },
  { key: "raise", label: "Raising the hand" },
];

function whys(html: string): string[] {
  return [...html.matchAll(/data-testid="kit-window-why">([^<]*)</g)].map((match) => match[1]!);
}

describe("StepList: why the window opened", () => {
  test("under the step being done, while the window asks", () => {
    expect(whys(renderToStaticMarkup(<StepList items={items} at={1} asking />))).toEqual(["takes exactly $1"]);
  });

  test("not while nothing asks", () => {
    expect(whys(renderToStaticMarkup(<StepList items={items} at={1} />))).toEqual([]);
  });

  test("not for a step with nothing to say", () => {
    expect(whys(renderToStaticMarkup(<StepList items={items} at={2} asking />))).toEqual([]);
  });
});

describe("ownWindow", () => {
  test("a connected account that is not kept by Privy asks in its own window", () => {
    expect(ownWindow({ status: "connected" })).toBe(true);
  });

  test("an account Privy keeps confirms on the page", () => {
    expect(ownWindow({ status: "connected", email: true })).toBe(false);
  });

  test("nobody connected: no window", () => {
    expect(ownWindow({ status: "disconnected" })).toBe(false);
  });
});
