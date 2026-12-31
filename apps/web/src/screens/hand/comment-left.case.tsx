import "fake-indexeddb/auto";

import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { plugin } from "bun";
import { afterEach, beforeAll, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getAddress, type Address, type Hex } from "viem";

/**
 * A comment being written under a public Hand, and the name it goes under, when the account leaves
 * the page; and one sent where the device's store never answers, or answers late. The screen is the real one; the list, the names and which wallet is in are played here.
 * Run by comment-left.test.ts in a process of its own: the played modules would stand for other
 * files too.
 */

plugin({
  name: "ahand-config",
  setup(build) {
    const example = JSON.parse(readFileSync(join(import.meta.dir, "../../config/config.example.json"), "utf8"));
    build.module("virtual:ahand-config", () => ({ contents: `export default ${JSON.stringify({ ...example, lists: [{ kind: "bitsocial", node: "http://127.0.0.1:18399", community: "12D3KooWDNkZGgLXvSchEYKzGXtvQHLtahm6g5gdnvPYX5bo1SEw" }] })};`, loader: "js" }));
  },
});

const at = (tail: string): Address => getAddress(`0x${tail.padStart(40, "0")}`);
const [ANA, BEN] = [at("a1"), at("b2")];
const { loggedOut, setWho, useWho } = await import("../../wallet/who");
const lists = await import("../../lists");
mock.module("../../lists", () => ({ ...lists, listingOf: () => ({ kind: "bitsocial", name: "List", elsewhere: { name: "List", at: "list", url: "https://list.test" }, thread: async () => ({ entry: "e", open: true, count: 0, comments: [] }), say: (...of: unknown[]) => {
    said.push((of[3] as { secret: Hex }).secret);
    return new Promise((resolve) => (refuse = () => resolve({ ok: false, reason: "unreachable" })));
  } }) }));
/** Ends the comment under way: the list did not take it. */
let refuse: (() => void) | undefined;
/** The keys the list was given a comment with. */
const said: Hex[] = [];
const names = await import("../../names");
mock.module("../../names", () => ({ ...names, useNames: (of: Address[]) => new Map(of.map((one) => [one.toLowerCase(), { name: one === ANA ? "Ana" : "Ben", source: "ens" }])) }));
const wallet = await import("../../wallet");
mock.module("../../wallet", () => ({
  ...wallet,
  useWallet: () => {
    const who = useWho();
    return who ? { status: "connected", address: who } : { status: "disconnected" };
  },
}));

beforeAll(async () => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18303/7" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { i18n } = await import("@lingui/core");
  const { compileCatalogue } = await import("../../i18n/catalogue");
  const [{ default: common }, { default: hand }] = await Promise.all([import("../../i18n/common/en"), import("./en")]);
  i18n.load("en", compileCatalogue({ ...common, ...hand }));
  i18n.activate("en");
});

const { STORE_WAIT_MS } = await import("../../store/answered");
const db = await import("../../store/db");
const { transaction } = IDBDatabase.prototype;
afterEach(() => {
  IDBDatabase.prototype.transaction = transaction;
  setWho(undefined);
});

/** The comments of a Hand on the screen, with nobody in: how to write one and to take the screen away. */
async function commentsOf(handId: string) {
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { Comments } = await import("./Comments");
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  const wait = (ms = 50) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
  await act(async () => root.render(<Comments hand={{ chainId: 31337, core: at("c0"), handId }} />));
  await wait();
  return {
    wait,
    say: async (value: string) => {
      const field = box.querySelector('[data-testid="hand-comment-input"]')! as unknown as Record<string, { onChange: (event: unknown) => void }>;
      await act(async () => field[Object.keys(field).find((key) => key.startsWith("__reactProps$"))!]!.onChange({ target: { value }, currentTarget: { value } }));
      await act(async () => void box.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    },
    close: () => act(async () => root.unmount()),
  };
}

test("a comment goes once though the device's store never answers", async () => {
  await db.openDb();
  const page = await commentsOf("8");
  const asked = () => ({});
  IDBDatabase.prototype.transaction = () => ({ objectStore: () => ({ put: asked, get: asked, getAll: asked }) }) as unknown as IDBTransaction;
  said.length = 0;
  await page.say("Is it far?");
  // One more while the first waits for the store goes nowhere.
  await page.say("Is it far?");
  for (let n = 0; n < (2 * STORE_WAIT_MS + 2_000) / 50 && said.length === 0; n++) await page.wait();
  expect(said).toHaveLength(1);
  refuse!();
  await page.wait();
  expect(said).toHaveLength(1);
  await page.close();
}, 30_000);

test("a key kept for the Hand that the store gave too late is not lost to the one made meanwhile", async () => {
  const kept = { hand: db.handKey(31337, at("c0"), "9"), secret: `0x${"7a".repeat(32)}` as Hex };
  await db.put("voices", kept);
  const page = await commentsOf("9");
  // The first thing asked of the store from here on gets no answer, the rest do.
  IDBDatabase.prototype.transaction = () => {
    IDBDatabase.prototype.transaction = transaction;
    return { objectStore: () => ({ get: () => ({}) }) } as unknown as IDBTransaction;
  };
  said.length = 0;
  await page.say("Is it far?");
  for (let n = 0; n < (2 * STORE_WAIT_MS + 2_000) / 50 && said.length === 0; n++) await page.wait();
  expect(said).toHaveLength(1);
  expect(said[0]).not.toBe(kept.secret);
  expect(await db.get("voices", kept.hand)).toEqual(kept);
  await page.close();
}, 30_000);

test("a comment not said and the name chosen for it go with the person, who logged out or gave way to another account; one whose account only fell away, and one begun before anyone is in, stay", async () => {
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { Comments } = await import("./Comments");
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  const props = (element: Element) => {
    const of = element as unknown as Record<string, Record<string, unknown>>;
    return of[Object.keys(of).find((key) => key.startsWith("__reactProps$"))!]!;
  };
  const wait = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
  const who = async (address: Address | undefined) => {
    await act(async () => setWho(address));
    await wait();
  };
  const field = () => box.querySelector('[data-testid="hand-comment-input"]')!;
  const words = () => props(field()).value;
  const type = (value: string) => act(async () => (props(field()).onChange as (event: unknown) => void)({ target: { value }, currentTarget: { value } }));
  const chips = () => [...box.querySelectorAll('[data-testid="hand-comment-as"]')];
  /** Whose name stands as chosen: the account's own or none. */
  const as = () => chips().find((chip) => chip.getAttribute("aria-pressed") === "true" || chip.getAttribute("aria-checked") === "true")?.getAttribute("data-value");

  await act(async () => root.render(<Comments hand={{ chainId: 31337, core: at("c0"), handId: "7" }} />));
  await wait();
  await type("Is it far?");
  await who(ANA);
  expect(words()).toBe("Is it far?");
  expect(as()).toBe("none");
  await act(async () => (props(chips().find((chip) => chip.getAttribute("data-value") === "own")!).onClick as (event: unknown) => void)({}));
  expect(as()).toBe("own");

  await who(BEN);
  expect(words()).toBe("");
  // Ben did not choose to put a name on.
  expect(as()).toBe("none");
  await type("Mine");
  await act(async () => loggedOut(BEN));
  await who(undefined);
  expect(words()).toBe("");

  // A wallet that locked itself is the same person's a moment later.
  await who(BEN);
  await type("Mine");
  await act(async () => (props(chips().find((chip) => chip.getAttribute("data-value") === "own")!).onClick as (event: unknown) => void)({}));
  await who(undefined);
  await who(BEN);
  expect(words()).toBe("Mine");
  expect(as()).toBe("own");
  await act(async () => (props(chips().find((chip) => chip.getAttribute("data-value") === "none")!).onClick as (event: unknown) => void)({}));

  // One the list did not take goes back to the field of whoever wrote it, though their wallet locked meanwhile, and not to the next one's.
  const send = async () => {
    refuse = undefined;
    await act(async () => void box.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    for (let n = 0; n < 100 && !refuse; n++) await wait();
    expect(words()).toBe("");
  };
  const refused = async () => {
    await act(async () => refuse!());
    await wait();
  };
  await send();
  await who(undefined);
  await refused();
  expect(words()).toBe("Mine");
  await who(BEN);
  expect(words()).toBe("Mine");
  await send();
  await who(ANA);
  await refused();
  expect(words()).toBe("");
  await type("Hers");
  await send();
  await act(async () => loggedOut(ANA));
  await who(undefined);
  await refused();
  expect(words()).toBe("");
  await act(async () => root.unmount());
});
