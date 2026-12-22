import { describe, expect, test } from "bun:test";

import type { ListKind } from "./config/schema";
import { kindsOf, listingOf, offerToLists, outcomeOf, type HandWords, type Listing, type Offered } from "./lists";

const words: HandWords = { title: "A bass player for Saturday", content: "", link: "https://ahand.example/AbCdEfGhIjKl", terms: { reward: 0n, expiry: 1_800_000_000 } };
const secrets = { bitsocial: `0x${"11".repeat(32)}` } as const;
const community = "12D3KooWPSmcSCpsYVxZzwTp9sEXcRedDoS2KWfWkhdgrRV4kPrN";

/** A list that is not Bitsocial's: the seam asks for a name and one call, nothing else. */
const listing = (name: string, offer: Listing["offer"], kind = "bitsocial"): Listing => ({
  kind: kind as ListKind,
  name,
  offer,
  elsewhere: { name: "Reader", at: name, url: "https://reader.example/" },
  hands: async () => [],
  thread: async () => undefined,
  claim: () => ({ text: "", read: () => undefined }),
  say: async () => ({ ok: false, reason: "refused" }),
});
const took = (id: string): Offered => ({ ok: true, id, author: "author" });

describe("the open lists a public Hand is offered to", () => {
  test("a configured list has its adapter, and a configuration's kinds stand once each", () => {
    const list = { kind: "bitsocial", node: "https://node.example", community } as const;
    expect(listingOf(list)).toMatchObject({ kind: "bitsocial", name: "Bitsocial" });
    expect(kindsOf([list, { ...list, node: "https://other.example" }])).toEqual(["bitsocial"]);
    expect(kindsOf(undefined)).toEqual([]);
  });

  test("every list gets the same words and the key for its kind; one that breaks holds back no other", async () => {
    const seen: unknown[] = [];
    const answers = await offerToLists(
      [
        listing("One", async (...given) => (seen.push(given), took("1"))),
        listing("Breaks at once", () => {
          throw new Error("no such thing");
        }),
        listing("Breaks later", () => Promise.reject(new Error("gone"))),
        listing("No key for it", async () => took("never"), "other"),
      ],
      words,
      secrets,
    );
    expect(seen).toEqual([[words, secrets.bitsocial]]);
    expect(answers).toEqual([
      { name: "One", offered: took("1") },
      { name: "Breaks at once", offered: { ok: false, reason: "unreachable" } },
      { name: "Breaks later", offered: { ok: false, reason: "unreachable" } },
    ]);
  });

  test("a list with a shaker gets the link passed on through it, and the raiser's own where there is none", async () => {
    const shaker = { address: "0x90F79bf6EB2c4f870365E785982E1f101E93b906", name: "aHand" } as const;
    const links: string[] = [];
    const list = (named: boolean): Listing => ({ ...listing("One", async ({ link }) => (links.push(link), took("1"))), ...(named ? { shaker } : {}) });
    await offerToLists([list(true)], words, secrets, async (one) => `https://ahand.example/through-${one.name}`);
    await offerToLists([list(false)], words, secrets, async () => "https://ahand.example/never");
    await offerToLists([list(true)], words, secrets, async () => undefined);
    await offerToLists([list(true)], words, secrets, () => Promise.reject(new Error("no relay")));
    await offerToLists([list(true)], words, secrets);
    expect(links).toEqual(["https://ahand.example/through-aHand", words.link, words.link, words.link, words.link]);
  });

  test("one line speaks for all: the lists that took it, or, when none did, those that did not", () => {
    const no: Offered = { ok: false, reason: "refused" };
    expect(outcomeOf([{ name: "One", offered: took("1") }, { name: "Two", offered: no }])).toEqual({ listed: true, names: ["One"] });
    expect(outcomeOf([{ name: "One", offered: took("1") }, { name: "Two", offered: took("2") }, { name: "One", offered: took("3") }])).toEqual({ listed: true, names: ["One", "Two"] });
    expect(outcomeOf([{ name: "One", offered: no }, { name: "Two", offered: no }])).toEqual({ listed: false, names: ["One", "Two"] });
  });
});
