import "fake-indexeddb/auto";

import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { plugin } from "bun";
import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Judged } from "./answers";

/**
 * What `useAnswers` asks the network about: a page with many answers must not ask about all of
 * them again for each one that comes. Core's verdict is played here, by link. Run by
 * answers-once.test.ts in a process of its own: the played module would stand for other files too.
 */

plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${readFileSync(join(import.meta.dir, "../../config/config.example.json"), "utf8")};`, loader: "js" }));
  },
});

const asked: string[] = [];
const says = new Map<string, Judged>();
const answer = (link: string) => ({ verdict: "answer", giveHash: `0x${link}`, needsSetup: false, block: 1n, opened: {} }) as unknown as Judged;
const real = await import("./answers");
mock.module("./answers", () => ({
  ...real,
  judgeGive: async ({ giveLink }: { giveLink: string }) => {
    asked.push(giveLink);
    return says.get(giveLink) ?? answer(giveLink);
  },
}));

beforeAll(() => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18303/my/raised" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => GlobalRegistrator.unregister());

test("each answer is judged once while the hand's state stands; one the network did not answer about is asked again, alone", async () => {
  const { config } = await import("../../config");
  const { addSpareKey, configureDb, dropStoreKeysOf, handKey, importStoreKey, ownerKey, put, setStoreKey } = await import("../../store/db");
  const { useAnswers } = await import("./hooks");
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  configureDb({ name: `ahand-my-answers-once-${process.pid}` });
  const core = config.cores.trusted[0]!.core;
  const hand = handKey(config.chain.id, core, 7n);
  const place = { chainId: config.chain.id, core, handId: 7n };
  // Already accepted, so nothing is written back to the store while the page looks.
  const keep = (link: string, firstSeen: number) => put("inbox", { id: `${hand}:${link}:0x01`, hand, giveLink: link, firstSeen, accepted: true } as never);
  for (let n = 1; n <= 9; n++) await keep(`a${n}`, n);
  says.set("a9", { verdict: "offline" });

  let seen: ReturnType<typeof useAnswers> | undefined;
  const settled: boolean[] = [];
  function Page({ state, version }: { state: string; version: string }) {
    seen = useAnswers(version ? hand : undefined, place, state);
    settled.push(seen.settled);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const wait = (ms: number) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
  await act(async () => root.render(<Page state="open" version="1" />));
  await wait(500);
  expect([...asked].sort()).toEqual(["a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8", "a9"]);
  expect(seen!.reads.filter((read) => read.judged?.verdict === "answer")).toHaveLength(8);
  expect(seen!.settled).toBe(false);

  // Five seconds on, the silent one alone is asked again, and by now the network answers.
  asked.length = 0;
  says.delete("a9");
  await wait(5_100); // the timer rings inside, and React draws what it changed as the wait ends
  await wait(300);
  expect(asked).toEqual(["a9"]);
  expect(seen!.settled).toBe(true);

  // One more comes: the page asks about it and about no other.
  asked.length = 0;
  await keep("b1", 10);
  await act(async () => root.render(<Page state="open" version="" />));
  await act(async () => root.render(<Page state="open" version="1" />));
  await wait(500);
  expect(asked).toEqual(["b1"]);
  expect(seen!.reads.map((read) => read.record.giveLink)).toHaveLength(10);
  expect(seen!.settled).toBe(true);

  // One more key of the account that is in: the words are read again, and the answers stay checked meanwhile. As the account comes in or leaves they do not.
  const raiser = "0x00000000000000000000000000000000000000a1";
  const by = ownerKey(config.chain.id, core, raiser);
  const [first, second] = await Promise.all([1, 2].map((n) => importStoreKey(`0x${n.toString(16).padStart(64, "0")}`)));
  for (const [change, falls] of [[() => setStoreKey(by, first!), true], [() => addSpareKey(by, second!), false], [() => dropStoreKeysOf(raiser), true]] as const) {
    settled.length = 0;
    await act(async () => change());
    await wait(200);
    expect(settled.length).toBeGreaterThan(0);
    expect(settled.includes(false)).toBe(falls);
    expect(seen!.settled).toBe(true);
  }
  expect(asked).toEqual(["b1"]);

  // The hand was closed: every verdict is asked for again.
  asked.length = 0;
  await act(async () => root.render(<Page state="thanked" version="1" />));
  await wait(500);
  expect(asked).toHaveLength(10);
  await act(async () => root.unmount());
}, 20_000);
