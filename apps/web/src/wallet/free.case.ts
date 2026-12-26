import { plugin } from "bun";
import { afterEach, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * What the screens are told is free (free.ts), by kind: the server's word for everybody, and what it
 * said to this person. Run by free.test.ts in a process of its own: the build's configuration here has
 * the sponsor, and the played modules would stand for other files too.
 */

plugin({
  name: "ahand-config",
  setup(build) {
    const sepolia = JSON.parse(readFileSync(join(import.meta.dir, "../config/base-sepolia.json"), "utf8")) as Record<string, unknown>;
    build.module("virtual:ahand-config", () => ({ contents: `export default ${JSON.stringify({ ...sepolia, sponsor: true })};`, loader: "js" }));
  },
});
mock.module("./state", () => ({ connectedKeptByPrivy: async () => true }));

const { forgetFree, freeAtPress, freeNow, freeUsed, notFree } = await import("./free");

let says: unknown = { raise: true, thank: true };
let asked = 0;
globalThis.fetch = (async () => {
  asked++;
  if (says instanceof Error) throw says;
  return Response.json(says);
}) as unknown as typeof fetch;

afterEach(() => {
  forgetFree();
  says = { raise: true, thank: true };
  asked = 0;
});

const both = async () => ({ raise: await freeNow("raise"), thank: await freeNow("thank") });

describe("what is free, by kind", () => {
  test("the server's word, asked once for a while", async () => {
    expect(await both()).toEqual({ raise: true, thank: true });
    expect(asked).toBe(1);
  });

  test("closed to new Hands (SPONSOR_RAISES=off): the thanks of a free Hand is still free", async () => {
    says = { raise: false, thank: true };
    expect(await both()).toEqual({ raise: false, thank: true });
  });

  test("a server that does not answer, or answers in another shape, pays for nothing", async () => {
    for (const answer of [new Error("offline"), { open: true }]) {
      forgetFree();
      says = answer;
      expect(await both()).toEqual({ raise: false, thank: false });
    }
  });

  test("no answer is not kept: the next press asks again, and is told it is free once the server answers", async () => {
    says = new Error("too late");
    expect(await freeNow("raise")).toBe(false);
    says = { raise: true, thank: true };
    expect(await both()).toEqual({ raise: true, thank: true });
    expect(asked).toBe(2);
  });

  test("the server's own no is kept a while, as its yes is", async () => {
    says = { raise: false, thank: false };
    expect(await freeNow("raise")).toBe(false);
    says = { raise: true, thank: true };
    expect(await both()).toEqual({ raise: false, thank: false });
    expect(asked).toBe(1);
  });

  test("the day's raise had, by a refusal or by a raise paid for: the next raise is not free today, the thanks still is", async () => {
    notFree("raise", true);
    expect(await both()).toEqual({ raise: false, thank: true });
    forgetFree();
    freeUsed("raise");
    expect(await both()).toEqual({ raise: false, thank: true });
    // A thanks paid for is counted by its Hand: the next Hand's thanks is free as before.
    forgetFree();
    freeUsed("thank");
    expect(await both()).toEqual({ raise: true, thank: true });
  });

  test("a thanks turned down closes the thanks a while, and nothing else", async () => {
    notFree("thank");
    expect(await both()).toEqual({ raise: true, thank: false });
  });
});

describe("at the press: a person told that it is free is never charged by it", () => {
  test("told free and free now: aHand's way", async () => {
    expect(await freeAtPress("raise", true, true)).toBe(true);
  });

  test("told free, and the server is closed now or the send is not of a kind aHand pays for: not free, and the line stops saying free", async () => {
    says = { raise: false, thank: true };
    expect(await freeAtPress("raise", true, true)).toBe("not-free");
    forgetFree();
    expect(await freeAtPress("thank", true, false)).toBe("not-free");
    // Turned down: the line stops saying it is free a while, whatever the server says to everybody.
    expect(await freeNow("thank")).toBe(false);
  });

  test("not told free: the person's own way when it is not, and aHand's when it is", async () => {
    says = { raise: false, thank: false };
    expect(await freeAtPress("raise", false, true)).toBe(false);
    forgetFree();
    says = { raise: true, thank: true };
    expect(await freeAtPress("raise", false, true)).toBe(true);
    expect(await freeAtPress("thank", false, false)).toBe(false);
  });
});
