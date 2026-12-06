import { describe, expect, test } from "bun:test";
import { newChatKey, sealTo } from "@ahand/deliver";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import { CardsRefused, ModRefused } from "../guarded/mod";
import { hintUrl, improvable, markRevising, openHint, readHint, revisingFrom, type Hint, type HintTarget } from "./own-card";

/**
 * The helper's own card as the give page reads it (own-card.ts): K's body for this Hand, sealed by the
 * mod's N to the answer's chat key, naming the answer asked about; and when the one revision is
 * offered. The mod's half is apps/mod/tests/mine.test.ts.
 */

const K = privateKeyToAccount(generatePrivateKey());
const N = newChatKey();
const TARGET: HintTarget = { endpoint: "https://mod.example", k: K.address, chainId: 84532, handId: 12n };
const GIVE = `0x${"ab".repeat(32)}` as Hex;
const CHECKED = { verdict: "checked", checks: { c1: "met", c2: "not_met" }, met: 1, facts: true, reasons: [], mode: "model" };

/** What the mod sends for `plain`, sealed to `to` and signed by `by`. */
async function body(plain: object, to = newChatKey(), over: Record<string, unknown> = {}, by = K) {
  const sealed = sealTo(JSON.stringify(plain) + " ".repeat(64), N.secret, to.pub);
  const text = JSON.stringify({ chainId: 84532, handId: "12", giveHash: GIVE, n: N.pub, sealed, ...over });
  return { raw: { body: text, sig: await by.signMessage({ message: text }) }, to };
}

/** A fetch that answers every request with `status` and `json`, and keeps what it was asked. */
function fetcher(status: number, json: unknown) {
  const asked: { url: string; headers: Record<string, string> }[] = [];
  const go = async (url: string, init?: { headers?: Record<string, string> }) => {
    asked.push({ url, headers: init?.headers ?? {} });
    return { ok: status >= 200 && status < 300, status, json: async () => json };
  };
  return { go, asked };
}

describe("reading the helper's own card", () => {
  test("K's body for this Hand opens with the answer's chat key, its checks in the rule's order", async () => {
    const { raw, to } = await body({ giveHash: GIVE, state: "checked", card: CHECKED, revision: "open" });
    const { go, asked } = fetcher(200, raw);
    const hint = await readHint(go, TARGET, to.secret, GIVE);
    expect(hint?.state).toBe("checked");
    expect(hint?.revision).toBe("open");
    expect(hint?.card?.checks).toEqual([
      { id: "c1", state: "met" },
      { id: "c2", state: "not_met" },
    ]);
    expect(hint?.card?.facts).toBe(true);
    // no counters about other answers come with it
    expect(hint?.card).toMatchObject({ order: 0, copies: 0, hops: 0, wrongGuessesBefore: 0 });
    // asked at the exact URL the mod checks the NIP-98 header against, by the chat key
    expect(asked[0]!.url).toBe(`https://mod.example/v1/mine/84532/12?give=${GIVE}`);
    const event = JSON.parse(atob(asked[0]!.headers.authorization!.replace(/^Nostr /, ""))) as { pubkey: string; tags: string[][] };
    expect(event.pubkey).toBe(to.pub.replace(/^0x/, ""));
    expect(event.tags).toContainEqual(["u", hintUrl(TARGET, GIVE)]);
  });

  test("a 404 is no card yet, a 401 is not this key's", async () => {
    const chat = newChatKey();
    expect(await readHint(fetcher(404, { error: "not-found" }).go, TARGET, chat.secret, GIVE)).toBeUndefined();
    expect(readHint(fetcher(401, { error: "unauthorized" }).go, TARGET, chat.secret, GIVE)).rejects.toEqual(new CardsRefused("not-yours"));
  });

  test("another key's body, another Hand's, another answer's, or one sealed to another key is refused", async () => {
    const plain = { giveHash: GIVE, state: "checked", card: CHECKED, revision: "open" };
    const other = privateKeyToAccount(generatePrivateKey());
    const byOther = await body(plain, undefined, {}, other);
    expect(readHint(fetcher(200, byOther.raw).go, TARGET, byOther.to.secret, GIVE)).rejects.toEqual(new ModRefused("wrong-key"));
    const otherHand = await body(plain, undefined, { handId: "13" });
    expect(readHint(fetcher(200, otherHand.raw).go, TARGET, otherHand.to.secret, GIVE)).rejects.toEqual(new ModRefused("other-hand"));
    const otherAnswer = await body(plain, undefined, { giveHash: `0x${"cd".repeat(32)}` });
    expect(readHint(fetcher(200, otherAnswer.raw).go, TARGET, otherAnswer.to.secret, GIVE)).rejects.toEqual(new ModRefused("other-hand"));
    const toSomeoneElse = await body(plain);
    expect(readHint(fetcher(200, toSomeoneElse.raw).go, TARGET, newChatKey().secret, GIVE)).rejects.toEqual(new CardsRefused("not-yours"));
  });

  test("a sealed plaintext that names another answer is refused", () => {
    const chat = newChatKey();
    const sealed = sealTo(JSON.stringify({ giveHash: `0x${"cd".repeat(32)}`, state: "checking", revision: "open" }), N.secret, chat.pub);
    expect(() => openHint({ giveHash: GIVE, n: N.pub, sealed }, chat.secret, GIVE)).toThrow(new CardsRefused("malformed"));
  });

  test("a replaced answer says which answer took its place", () => {
    const chat = newChatKey();
    const by = `0x${"ef".repeat(32)}`;
    const sealed = sealTo(JSON.stringify({ giveHash: GIVE, state: "checked", card: CHECKED, revision: "used", revisedBy: by }), N.secret, chat.pub);
    expect(openHint({ giveHash: GIVE, n: N.pub, sealed }, chat.secret, GIVE)).toMatchObject({ revision: "used", revisedBy: by });
  });
});

describe("when the one revision is offered", () => {
  const card = (checks: Record<string, string>, extra: object = {}) => ({ giveHash: GIVE, verdict: "checked", checks: Object.entries(checks).map(([id, state]) => ({ id, state })), met: 0, reasons: [], hops: 0, copies: 0, wrongGuessesBefore: 0, order: 0, mode: "model", ...extra }) as Hint["card"];
  const hint = (over: Partial<Hint>): Hint => ({ giveHash: GIVE, state: "checked", revision: "open", ...over });

  test("a check not met or unclear, or no contact where the rule asks one", () => {
    expect(improvable(hint({ card: card({ c1: "met", c2: "not_met" }) }))).toBe(true);
    expect(improvable(hint({ card: card({ c1: "unclear", c2: "met" }) }))).toBe(true);
    expect(improvable(hint({ card: card({ c1: "met", c2: "met" }, { contact: false }) }))).toBe(true);
    expect(improvable(hint({ state: "junk" }))).toBe(true);
  });

  test("not when every check is met, once the revision is used, while checking, or for a card no model checked", () => {
    expect(improvable(hint({ card: card({ c1: "met", c2: "met" }, { contact: true }) }))).toBe(false);
    expect(improvable(hint({ revision: "used", card: card({ c1: "not_met" }) }))).toBe(false);
    expect(improvable(hint({ state: "checking" }))).toBe(false);
    expect(improvable(hint({ card: card({}, { verdict: "cant_verify", reasons: ["code_only"] }) }))).toBe(false);
    expect(improvable(hint({ card: card({}, { verdict: "fail", reasons: ["facts_wrong"] }) }))).toBe(false);
  });

  test("an answer this tab opened the form for again is remembered by its giveHash", () => {
    const give = `0x${"12".repeat(32)}` as Hex;
    expect(revisingFrom(give)).toBe(false);
    markRevising(give.toUpperCase().replace("0X", "0x") as Hex);
    expect(revisingFrom(give)).toBe(true);
  });
});
