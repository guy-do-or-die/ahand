import "fake-indexeddb/auto";

import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { plugin } from "bun";
import { beforeAll, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getAddress, type Address } from "viem";

/**
 * A comment being written under a public Hand, and the name it goes under, when the account leaves
 * the page. The screen is the real one; the list, the names and which wallet is in are played here.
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
const { setWho, useWho } = await import("../../wallet/who");
const lists = await import("../../lists");
mock.module("../../lists", () => ({ ...lists, listingOf: () => ({ kind: "bitsocial", name: "List", elsewhere: { name: "List", at: "list", url: "https://list.test" }, thread: async () => ({ entry: "e", open: true, count: 0, comments: [] }), say: () => new Promise((resolve) => (refuse = () => resolve({ ok: false, reason: "unreachable" }))) }) }));
/** Ends the comment under way: the list did not take it. */
let refuse: (() => void) | undefined;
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

test("a comment not said and the name chosen for it go with the account that leaves; one begun before anyone is in stays", async () => {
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
  await who(undefined);
  expect(words()).toBe("");

  // One the list did not take goes back to the field of whoever wrote it, not to the next one's.
  await who(BEN);
  await type("Mine");
  await act(async () => void box.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  for (let n = 0; n < 100 && !refuse; n++) await wait();
  await who(ANA);
  await act(async () => refuse!());
  await wait();
  expect(words()).toBe("");
  await act(async () => root.unmount());
});
