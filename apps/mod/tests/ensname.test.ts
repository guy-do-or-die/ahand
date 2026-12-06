import { describe, expect, test } from "bun:test";
import { consentTypedData, type PersonRecord } from "@ahand/sdk";
import { verifyTypedData, zeroAddress, type Address, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import type { Card, Rule } from "../src/api.ts";
import { awardable, PersonCheck, validPerson, withConsent } from "../src/ensname.ts";
import { checkRule, publicOf } from "../src/rule.ts";

const PERSON = privateKeyToAccount(`0x${"11".repeat(32)}`);
const IMPOSTOR = privateKeyToAccount(`0x${"22".repeat(32)}`);
const HOLDER: Address = "0x3333333333333333333333333333333333333333";
const CORE: Address = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251";
const SIGNER: Address = "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65";
const DEADLINE = 1_800_000_000;
const person = { name: "aidos.eth", addr: PERSON.address, holder: HOLDER, block: 21_000_000 };
const offline = { verifyTypedData: (args: Parameters<typeof verifyTypedData>[0]) => verifyTypedData(args) } as unknown as PublicClient;
const at = (change: Partial<PersonRecord> = {}): PersonRecord => ({ name: "aidos.eth", addr: PERSON.address, holder: HOLDER, expiry: DEADLINE + 86_400, block: 21_000_100, ...change });
const check = (record: PersonRecord | Error) =>
  new PersonCheck({ client: offline, read: async () => (record instanceof Error ? Promise.reject(record) : record) });
const input = (sig?: `0x${string}`) => ({ person, deadline: DEADLINE, chainId: 84532, core: CORE, handId: 7n, signer: SIGNER, consent: sig ? { sig } : undefined });
const signed = (by = PERSON, signer = SIGNER) => by.signTypedData(consentTypedData({ name: "aidos.eth", chainId: 84532, core: CORE, handId: 7n, signer }));

describe("the named person's consent, after a second read", () => {
  test("the person's own signature for this answer is a match", async () => {
    expect(await check(at()).consentOf(input(await signed()))).toBe("match");
  });

  test("an impostor's signature, or the person's for another answer, does not match", async () => {
    expect(await check(at()).consentOf(input(await signed(IMPOSTOR)))).toBe("mismatch");
    expect(await check(at()).consentOf(input(await signed(PERSON, IMPOSTOR.address)))).toBe("mismatch");
  });

  test.each([
    ["the name now points elsewhere", at({ addr: IMPOSTOR.address })],
    ["the name changed hands", at({ holder: IMPOSTOR.address })],
    ["the name runs out before the deadline", at({ expiry: DEADLINE })],
    ["the name no longer resolves", at({ addr: zeroAddress })],
  ])("%s: even the right signature does not match", async (_what, record) => {
    expect(await check(record).consentOf(input(await signed()))).toBe("mismatch");
  });

  test("no consent, or mainnet unreadable, is 'none', never a guess", async () => {
    expect(await check(at()).consentOf(input())).toBe("none");
    expect(await check(new Error("down")).consentOf(input(await signed()))).toBe("none");
    expect(await new PersonCheck({ rpcs: [] }).consentOf(input(await signed()))).toBe("none");
  });

  test("a rule that names nobody has no consent at all", async () => {
    expect(await check(at()).consentOf({ ...input(await signed()), person: undefined })).toBeUndefined();
  });
});

describe("the card and the award", () => {
  const card: Card = { giveHash: `0x${"ab".repeat(32)}`, verdict: "checked", checks: { c1: "met" }, met: 1, contact: true, facts: true, speaker: "the_person", reasons: [], hops: 1, copies: 1, wrongGuessesBefore: 0, order: 1, mode: "model" };

  test("the consent stands in the Card type's key order", () => {
    expect(Object.keys(withConsent(card, "match"))).toEqual(["giveHash", "verdict", "checks", "met", "contact", "facts", "speaker", "reasons", "consent", "hops", "copies", "wrongGuessesBefore", "order", "mode"]);
  });

  test("an impostor's checked card becomes a fail, whatever its checks; a match or none leaves the verdict", () => {
    expect(withConsent(card, "mismatch").verdict).toBe("fail");
    expect(withConsent({ ...card, checks: { c1: "unclear" }, met: 0 }, "mismatch").verdict).toBe("fail");
    expect(withConsent(card, "match").verdict).toBe("checked");
    expect(withConsent(card, "none").verdict).toBe("checked");
    expect(withConsent(card, undefined)).toBe(card);
  });

  test("on a rule that names a person, only the person's signed answers can be awarded", () => {
    const cards = [withConsent(card, "none"), withConsent({ ...card, order: 2 }, "match")];
    expect(awardable(cards, person).map((c) => c.order)).toEqual([2]);
    expect(awardable(cards, undefined)).toHaveLength(2);
  });
});

describe("the rule", () => {
  const rule: Rule = {
    v: 2,
    question: "Find my school friend from São Paulo.",
    checks: [{ id: "c1", text: "Says how to reach my friend" }],
    slots: [
      { id: "h1", label: "Our cat's name?", kind: "name", value: "Leon", variants: [] },
      { id: "h2", label: "My flat's number?", kind: "number", value: "12", variants: [] },
    ],
    reveal: `0x${"52".repeat(32)}`,
    deadline: DEADLINE,
    autoAward: true,
    person,
  };

  test("its public part says only that a consent counts, never the name", () => {
    const shown = JSON.stringify(publicOf(rule));
    expect(publicOf(rule).consent).toBe(true);
    expect(shown).not.toContain("aidos");
    expect(shown).not.toContain(PERSON.address.slice(2).toLowerCase());
    expect(publicOf({ ...rule, person: undefined }).consent).toBeUndefined();
  });

  test("a person shaped otherwise refuses the rule", () => {
    expect(checkRule(rule).ok).toBe(true);
    expect(validPerson({ ...person, name: "aidos.com" })).toBe(false);
    expect(checkRule({ ...rule, person: { ...person, addr: "0x12" as Address } }).ok).toBe(false);
  });
});

describe("the ranking", () => {
  test("among checked cards, the answer the named person signed comes first, whatever its order", async () => {
    const { rankCards } = await import("../src/rank.ts");
    const base: Card = { giveHash: `0x${"ab".repeat(32)}`, verdict: "checked", checks: { c1: "met" }, met: 1, speaker: "the_person", reasons: [], hops: 0, copies: 1, wrongGuessesBefore: 0, order: 1, mode: "model" };
    const ranked = rankCards([withConsent(base, "none"), withConsent({ ...base, order: 3, speaker: "no_claim" }, "match")]);
    expect(ranked.map((c) => c.order)).toEqual([3, 1]);
  });
});
