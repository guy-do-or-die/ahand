import { plugin } from "bun";
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { OutboxEntry, ThanksWatch } from "@ahand/deliver";
import type { Hex } from "viem";

const example = readFileSync(join(import.meta.dir, "../../config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

const { ANSWER_SECONDS, ANSWERS_MOST, watchAnswers } = await import("./watch");

const NOW = 1_900_000_000;
const CORE = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251";
const THANKS: ThanksWatch = { chainId: 31337, core: CORE, handId: "1", signer: "0x1111111111111111111111111111111111111111", dataHash: `0x${"ab".repeat(32)}` };

const answer = (n: number, over: Partial<OutboxEntry> = {}): OutboxEntry => ({
  key: `e${n}`,
  to: `0x${"aa".repeat(32)}`,
  chatKey: `0x${n.toString(16).padStart(64, "0")}` as Hex,
  envelope: { v: 1, kind: "give", hand: { chainId: 31337, core: CORE, handId: String(n) }, giveLink: "x", replyTo: `0x${"bb".repeat(32)}` },
  at: NOW - n,
  relays: {},
  acks: 1,
  of: 5,
  tries: 1,
  ...over,
});

test("the giver's latest answers are watched again, with the thanks only where it can still come", async () => {
  const watched: [string, Hex, ThanksWatch | undefined][] = [];
  const ports = {
    watch: async (role: string, secret: Hex, options: { thanks?: ThanksWatch }) => void watched.push([role, secret, options.thanks]),
    thanksFor: async (entry: OutboxEntry) => {
      if (entry.key === "e3") throw new Error("the network did not say");
      return entry.key === "e1" ? THANKS : undefined;
    },
  };
  const old = answer(9, { at: NOW - ANSWER_SECONDS });
  const keyless = { ...answer(8) };
  delete keyless.chatKey;
  await watchAnswers([answer(3), old, answer(1), keyless, answer(2)], NOW, ports);
  expect(watched).toEqual([
    ["giver", answer(1).chatKey!, THANKS],
    ["giver", answer(2).chatKey!, undefined],
    ["giver", answer(3).chatKey!, undefined],
  ]);

  watched.length = 0;
  await watchAnswers(Array.from({ length: ANSWERS_MOST + 5 }, (_, n) => answer(n + 1)), NOW, ports);
  expect(watched.length).toBe(ANSWERS_MOST);
});
