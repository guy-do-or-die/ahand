import { describe, expect, test } from "bun:test";
import { answerData, describeGuarded, packAttachments, toText, type Hand } from "@ahand/sdk";
import { newChatKey, sealTo } from "@ahand/deliver";
import { hashTypedData, recoverTypedDataAddress, zeroHash, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import { awardsAs, compareCards, conflictingIdentity, CardsRefused, ModRefused, droppedTotal, openCards, pickCommand, pickTypedData, publicPartOf, revealKeyOf, ruleOfPart, sendPick, statusOf, verifyBody, type Card } from "./mod";
import { cardPhrases, pickRefusalText, unknownReasons, verdictText } from "./phrases";
import en from "./en";
import ru from "./ru";
import { checkReveal, guardedWords } from "./reveal";

const K = privateKeyToAccount(generatePrivateKey());
const OTHER = privateKeyToAccount(generatePrivateKey());
const HAND = { chainId: 84532, handId: 12n };

async function signed(body: unknown, by = K) {
  const text = JSON.stringify(body);
  return { body: text, sig: await by.signMessage({ message: text }) };
}

describe("a mod body stands only when K signed it for this Hand", () => {
  test("K's body for this Hand opens", async () => {
    const body = await verifyBody(await signed({ chainId: 84532, handId: "12", status: "open" }), K.address, HAND);
    expect(body.status).toBe("open");
  });

  test("another key's body is refused", async () => {
    const raw = await signed({ chainId: 84532, handId: "12" }, OTHER);
    expect(verifyBody(raw, K.address, HAND)).rejects.toEqual(new ModRefused("wrong-key"));
  });

  test("K's body for another Hand is refused", async () => {
    const raw = await signed({ chainId: 84532, handId: "13" });
    expect(verifyBody(raw, K.address, HAND)).rejects.toEqual(new ModRefused("other-hand"));
  });

  test("a body changed after signing is refused", async () => {
    const raw = await signed({ chainId: 84532, handId: "12", counts: { received: 1 } });
    raw.body = raw.body.replace('"received":1', '"received":9');
    expect(verifyBody(raw, K.address, HAND)).rejects.toEqual(new ModRefused("wrong-key"));
  });

  test("a bare JSON without a signature is refused", async () => {
    expect(verifyBody({ chainId: 84532, handId: "12" }, K.address, HAND)).rejects.toEqual(new ModRefused("malformed"));
  });
});

describe("status", () => {
  test("counts add up and whatever is missing counts as zero", () => {
    const status = statusOf({ status: "open", ruleAccepted: true, counts: { received: 205, dropped: { size: 3, dup: 190, junk: 7, late: "x" } } });
    expect(status.received).toBe(205);
    expect(droppedTotal(status)).toBe(200);
    expect(status.dropped.late).toBe(0);
  });
});

describe("cards open only with the asker's key R", () => {
  const n = newChatKey();
  const r = newChatKey();
  const rHex = r.secret;
  const plain = {
    cards: [
      { giveHash: `0x${"ac".repeat(32)}`, verdict: "checked", checks: { c2: "met", c1: "met" }, met: 2, contact: true, facts: true, speaker: "no_claim", reasons: [], hops: 0, copies: 1, wrongGuessesBefore: 4, order: 7, mode: "model" },
      { giveHash: `0x${"ab".repeat(32)}`, verdict: "checked", checks: { c1: "met", c2: "not_met" }, met: 1, contact: true, facts: true, speaker: "named_relation", reasons: [], hops: 2, copies: 1, wrongGuessesBefore: 3, order: 5, mode: "model" },
      { giveHash: `0x${"ae".repeat(32)}`, verdict: "cant_verify", contact: true, facts: true, reasons: ["commands_mod"], hops: 0, copies: 1, wrongGuessesBefore: 0, order: 2, mode: "model" },
      { giveHash: `0x${"ad".repeat(32)}`, verdict: "fail", facts: false, reasons: ["facts_wrong"], hops: 1, copies: 1, wrongGuessesBefore: 0, order: 1, mode: "model" },
    ],
    failed: 1,
    cantVerify: 1,
    more: 0,
    wrongGuesses: 12,
    cardsHash: `0x${"cd".repeat(32)}`,
    mode: "model",
  };
  const sealed = sealTo(JSON.stringify(plain), n.secret, r.pub);
  const body = { chainId: 84532, handId: "12", n: n.pub, sealed };

  test("R opens them: every answer's card in one list, in the mod's order", () => {
    const cards = openCards(body, rHex);
    expect(cards.cards.map((card) => [card.order, card.verdict, card.met])).toEqual([
      [7, "checked", 2],
      [5, "checked", 1],
      [2, "cant_verify", 0],
      [1, "fail", 0],
    ]);
    expect(cards.cards[3]).toMatchObject({ verdict: "fail", facts: false, reasons: ["facts_wrong"] });
    expect([cards.failed, cards.cantVerify, cards.more]).toEqual([1, 1, 0]);
    expect(cards.cards[1]!.checks).toEqual([
      { id: "c1", state: "met" },
      { id: "c2", state: "not_met" },
    ]);
    expect(cards.cards[0]!.checks.map((check) => check.id)).toEqual(["c1", "c2"]);
    expect(cards.cards[1]).toMatchObject({ contact: true, facts: true, speaker: "named_relation" });
  });

  test("a body from before the one list: its can't-check cards join the list, what it left out is counted as a floor", () => {
    const [best, , cant] = plain.cards;
    const old = { cards: [best], failed: 3, cantVerify: 2, cantVerifyCards: [cant], wrongGuesses: 12, cardsHash: plain.cardsHash, mode: "model" };
    const cards = openCards({ ...body, sealed: sealTo(JSON.stringify(old), n.secret, r.pub) }, rHex);
    expect(cards.cards.map((card) => card.verdict)).toEqual(["checked", "cant_verify"]);
    // 3 fails and 1 can't-check card left out; checked answers below the old top three were never counted
    expect(cards.more).toBe(4);
  });

  test("another key gets nothing", () => {
    const stranger = newChatKey().secret;
    expect(() => openCards(body, stranger)).toThrow(new CardsRefused("not-yours"));
  });

  test("a card with an unknown verdict is refused whole", () => {
    const bad = sealTo(JSON.stringify({ ...plain, cards: [{ ...plain.cards[0], verdict: "maybe" }] }), n.secret, r.pub);
    expect(() => openCards({ ...body, sealed: bad }, rHex)).toThrow(new CardsRefused("malformed"));
  });
});

describe("the link's key", () => {
  test("r= in the fragment, and nothing else", () => {
    const hex = "a".repeat(64);
    expect(revealKeyOf(`r=${hex}`)).toBe(`0x${hex}`);
    expect(revealKeyOf(`x=1&r=0x${hex.toUpperCase()}`)).toBe(`0x${hex}`);
    expect(revealKeyOf(`r=${hex}0`)).toBeUndefined();
    expect(revealKeyOf(undefined)).toBeUndefined();
  });
});

describe("pick", () => {
  test("the owner's Pick is the guard's EIP-712 Thank", async () => {
    const owner = privateKeyToAccount(generatePrivateKey());
    const guard = privateKeyToAccount(generatePrivateKey()).address;
    const typed = pickTypedData({ chainId: 84532, guard, handId: 12n, giveHash: `0x${"11".repeat(32)}`, cardsHash: `0x${"22".repeat(32)}` });
    const sig = await owner.signTypedData(typed as Parameters<typeof owner.signTypedData>[0]);
    expect(await recoverTypedDataAddress({ ...(typed as Parameters<typeof hashTypedData>[0]), signature: sig })).toBe(owner.address);
    expect(typed.domain).toEqual({ name: "aHand", version: "guard", chainId: 84532, verifyingContract: guard });
    expect(typed.primaryType).toBe("Thank");
  });

  test("the CLI line names the Hand, the answer and the cards", () => {
    expect(pickCommand({ chainId: 84532, handId: 12n, giveHash: zeroHash, cardsHash: zeroHash })).toContain("--hand 12");
  });
});

describe("the reveal shows only the paid words", () => {
  const fields = { h1: "Жұлдыз", h2: "41" };
  const text = "Это я. Позвоните мне.";
  const words = guardedWords(text, fields);
  const data = answerData(words);
  const hand: Hand = { handId: 12n, raiser: K.address, token: K.address, rootKey: K.address, payoutGasK: 250, minClaimBps: 8000, dataHash: zeroHash };
  const give = { signer: K.address, payee: K.address, claimBps: 10_000, routeHash: zeroHash, dataHash: data.dataHash };
  const open = async () => ({ hand, signedGive: { give } as never });
  const envelope = { v: 1 as const, kind: "give" as const, hand: { chainId: 84532, core: K.address, handId: "12" }, giveLink: "x", text, fields, salt: data.salt, replyTo: `0x${"00".repeat(32)}` as Hex };

  test("the words are the text and then one line per slot", () => {
    expect(words).toBe("Это я. Позвоните мне.\n\n[h1] Жұлдыз\n[h2] 41");
  });

  test("words that match the paid Give's fingerprint stand", async () => {
    const { giveHash } = await import("@ahand/sdk");
    const paid = giveHash(hand, give);
    const check = await checkReveal(envelope, { handId: 12n, giveHash: paid }, open);
    expect(check.ok).toBe(true);
  });

  test("other words under the same Give are refused", async () => {
    const { giveHash } = await import("@ahand/sdk");
    const paid = giveHash(hand, give);
    const check = await checkReveal({ ...envelope, fields: { h1: "Rex", h2: "41" } }, { handId: 12n, giveHash: paid }, open);
    expect(check).toEqual({ ok: false, why: "not-the-words" });
  });

  test("a Give Core did not pay is refused", async () => {
    const check = await checkReveal(envelope, { handId: 12n, giveHash: `0x${"99".repeat(32)}` }, open);
    expect(check).toEqual({ ok: false, why: "not-paid" });
  });
});

describe("a card's words come from the phrase table only", () => {
  const say = (id: string, values?: Record<string, unknown>) => (values ? `${id}(${JSON.stringify(values)})` : id);
  const card: Card = { giveHash: zeroHash, verdict: "fail", checks: [], met: 0, reasons: [], hops: 0, copies: 1, wrongGuessesBefore: 0, order: 3, mode: "code-only" };

  test("api.ts reasons read as the table's phrases", () => {
    expect(cardPhrases({ ...card, reasons: ["facts_wrong"] }, say)[0]).toBe("guarded.reason.factsWrong");
    expect(cardPhrases({ ...card, verdict: "cant_verify", reasons: ["commands_mod"] }, say)[0]).toBe("guarded.reason.instructs");
    expect(unknownReasons({ ...card, reasons: ["item_not_met_2"] })).toEqual(["item_not_met_2"]);
  });

  test("a checked card says how many checks were met, then the facts, the contact and who speaks", () => {
    const checked: Card = { ...card, verdict: "checked", checks: [{ id: "c1", state: "met" }, { id: "c2", state: "unclear" }], met: 1, facts: true, contact: false, speaker: "the_person" };
    expect(verdictText(checked, say)).toBe('guarded.card.met({"n":1,"m":2})');
    expect(cardPhrases(checked, say)).toEqual(["guarded.facts.right", "guarded.contact.no", "guarded.speaker.self"]);
    expect(verdictText(card, say)).toBe("guarded.verdict.fail");
  });

  test("the hops the mod sends are the people who passed it on, the mod's own pass already left out", () => {
    expect(cardPhrases({ ...card, hops: 0 }, say)).toEqual([]);
    expect(cardPhrases({ ...card, hops: 2 }, say)).toEqual(['guarded.card.hops({"n":2})']);
  });

  test("an answer that says where someone else is now reads as such, and its Pick refusal is said in words", () => {
    expect(cardPhrases({ ...card, verdict: "cant_verify", reasons: ["third_party_locator"] }, say)).toEqual(["guarded.reason.thirdParty"]);
    expect(unknownReasons({ ...card, reasons: ["third_party_locator"] })).toEqual([]);
    expect(en["guarded.reason.thirdParty"]).toBe("knows where the person is, but only they can share it. The helper is told to pass your hand on to them");
    expect(ru["guarded.reason.thirdParty"]).toBe("знает, где человек, но сказать это может только он сам. Помощнику предложено передать вашу руку этому человеку");
    expect(pickRefusalText("third-party-locator", say)).toBe("guarded.pickRefused.thirdParty");
    expect(pickRefusalText("unknown-give", say)).toBe('guarded.pickRefused({"why":"unknown-give"})');
    for (const key of ["guarded.pickRefused.thirdParty", "guarded.award.conflicting"] as const) {
      expect(en[key]).toBeString();
      expect(ru[key]).toBeString();
    }
  });

  test("an impostor's card, failed for a signature that is not the named person's, says why", () => {
    const impostor = { ...card, verdict: "fail" as const, facts: true, contact: true, speaker: "the_person" as const, reasons: [], consent: "mismatch" as const, hops: 0 };
    expect(cardPhrases(impostor, say)).toEqual(["guarded.reason.notConfirmed", "guarded.facts.right", "guarded.contact.yes", "guarded.speaker.self"]);
    expect(cardPhrases({ ...impostor, consent: "match" }, say)).not.toContain("guarded.reason.notConfirmed");
    expect(en["guarded.reason.notConfirmed"]).toBe("the person your rule names didn't confirm it");
    expect(ru["guarded.reason.notConfirmed"]).toBe("человек, которого называет ваше правило, это не подтвердил");
  });

  test("two answers the mod would thank that each say they come from the person: the mod thanks neither, as its award says conflicting-identity", () => {
    const a: Card = { ...card, verdict: "checked", checks: [{ id: "c1", state: "met" }, { id: "c2", state: "met" }], met: 2, facts: true, speaker: "the_person", order: 1 };
    expect(conflictingIdentity([a, { ...a, order: 2 }])).toBe(true);
    expect(conflictingIdentity([a, { ...a, order: 2, speaker: "named_relation" }])).toBe(false);
    expect(conflictingIdentity([a, { ...a, order: 2, met: 1, checks: [{ id: "c1", state: "met" }, { id: "c2", state: "not_met" }] }])).toBe(false);
  });

  test("an unknown code stays off the calm line", () => {
    const shown = cardPhrases({ ...card, reasons: ["she_lives_in_toronto"] }, say);
    expect(shown.join(" ")).not.toContain("toronto");
    expect(unknownReasons({ ...card, reasons: ["she_lives_in_toronto", "code_only"] })).toEqual(["she_lives_in_toronto"]);
  });

  test("the page ranks as the mod does, and calls awarded only what the mod would award", () => {
    const a: Card = { ...card, verdict: "checked", checks: [{ id: "c1", state: "met" }, { id: "c2", state: "met" }], met: 2, facts: true, order: 9 };
    const b: Card = { ...a, met: 1, checks: [{ id: "c1", state: "met" }, { id: "c2", state: "not_met" }], order: 1 };
    const c: Card = { ...a, order: 4, speaker: "the_person" };
    const d: Card = { ...a, order: 2, contact: false };
    expect([b, a, d, c].sort(compareCards).map((each) => each.order)).toEqual([4, 9, 2, 1]);
    expect(awardsAs(a)).toBe(true);
    expect(awardsAs(b)).toBe(false);
    expect(awardsAs(d)).toBe(false);
    expect(awardsAs({ ...a, facts: undefined })).toBe(false);
  });
});

describe("the checks' own words, from the public part the raise put beside R", () => {
  test("d= in the fragment, and nothing else", () => {
    expect(publicPartOf(`r=${"a".repeat(64)}&d=AQID_-`)).toBe("AQID_-");
    expect(publicPartOf(`r=${"a".repeat(64)}`)).toBeUndefined();
    expect(publicPartOf(`d=a b`)).toBeUndefined();
  });

  test("a part that does not hang on the hand's dataHash gives no rule", () => {
    const hand: Hand = { handId: 12n, raiser: K.address, token: K.address, rootKey: K.address, payoutGasK: 250, minClaimBps: 8000, dataHash: zeroHash };
    expect(ruleOfPart("AQID", hand)).toBeUndefined();
    expect(ruleOfPart(undefined, hand)).toBeUndefined();
  });

  test("the hand's own part gives its rule", () => {
    const rulePublicText = JSON.stringify({ v: 2, question: "Looking for Martina", checks: [{ id: "c1", text: "Says how to reach her" }], contact: true, slots: [{ id: "h1", label: "What was her dog called?", kind: "name" }], deadline: 1_900_000_000, autoAward: true });
    const described = describeGuarded({ title: "Looking for Martina", guard: K.address, k: K.address, inbox: `0x${"4e".repeat(32)}`, reveal: `0x${"52".repeat(32)}`, ruleHash: zeroHash, rulePublicText, author: K.address });
    const hand: Hand = { handId: 12n, raiser: K.address, token: K.address, rootKey: K.address, payoutGasK: 250, minClaimBps: 8000, dataHash: described.dataHash };
    const rule = ruleOfPart(toText(packAttachments(described.publicPart)), hand);
    expect(rule?.checks).toEqual([{ id: "c1", text: "Says how to reach her" }]);
    expect(rule?.slots[0]?.label).toBe("What was her dog called?");
  });
});

describe("the mod's answer to a Pick", () => {
  const pick = { chainId: 84532, handId: 12n, giveHash: zeroHash, cardsHash: zeroHash, sig: "0x00" as Hex };
  const answering = (raw: unknown) => async () => ({ ok: true, status: 200, json: async () => raw });

  test("K's answer with a transaction stands", async () => {
    const raw = await signed({ chainId: 84532, handId: "12", txHash: `0x${"aa".repeat(32)}` });
    expect(await sendPick(answering(raw), "https://mod", K.address, pick)).toEqual({ txHash: `0x${"aa".repeat(32)}` });
  });

  test("an answer K did not give is refused", async () => {
    const raw = await signed({ chainId: 84532, handId: "12", txHash: `0x${"aa".repeat(32)}` }, OTHER);
    expect(sendPick(answering(raw), "https://mod", K.address, pick)).rejects.toEqual(new ModRefused("wrong-key"));
  });
});

describe("where the mod is asked", () => {
  const ENDPOINTS = ["https://*.dstack-pha-prod7.phala.network", "https://*.dstack-pha1-prod5.phala.network", "https://mod.example", "http://127.0.0.1:*"];

  test("a Phala gateway's CVM, an exact origin and a stand's port are within; anything else is not", async () => {
    const { allowedEndpoint } = await import("./endpoint");
    expect(allowedEndpoint("https://abc-8080.dstack-pha-prod7.phala.network", ENDPOINTS)).toBe(true);
    expect(allowedEndpoint("https://0123456789abcdef0123456789abcdef01234567-8080.dstack-pha1-prod5.phala.network", ENDPOINTS)).toBe(true);
    expect(allowedEndpoint("https://0123456789abcdef0123456789abcdef01234567-8080.dstack-prod5.phala.network", ENDPOINTS)).toBe(false);
    expect(allowedEndpoint("https://mod.example/", ENDPOINTS)).toBe(true);
    expect(allowedEndpoint("http://127.0.0.1:18599", ENDPOINTS)).toBe(true);
    expect(allowedEndpoint("http://abc.dstack-pha-prod7.phala.network", ENDPOINTS)).toBe(false);
    expect(allowedEndpoint("https://dstack-pha-prod7.phala.network.evil.example", ENDPOINTS)).toBe(false);
    expect(allowedEndpoint("https://mod.example.evil", ENDPOINTS)).toBe(false);
  });

  test("a Hand's record names its status path; the base is what stands before it", async () => {
    const { baseOf } = await import("./endpoint");
    expect(baseOf("https://abc-8080.dstack-pha-prod7.phala.network/v1/hands/84532/12")).toBe("https://abc-8080.dstack-pha-prod7.phala.network");
    expect(baseOf("https://mod.example/")).toBe("https://mod.example");
    expect(baseOf("javascript:alert(1)")).toBeUndefined();
  });

  const PINNED = { factory: "0x6f00000000000000000000000000000000000001", endpoint: "https://abc-8080.dstack-pha-prod7.phala.network", jId: "0x1d00000000000000000000000000000000000001" } as const;
  const ENS = { chainId: 11155111, rpcUrls: ["https://ethereum-sepolia-rpc.publicnode.com"] };

  test("a build that pins the mod asks its pinned endpoint and reads no name; a link's allowed ?j= still wins", async () => {
    const { endpointGiven, readsNames } = await import("./endpoint");
    const pinned = { pinned: PINNED, endpoints: ENDPOINTS };
    expect(endpointGiven(undefined, pinned, false)).toBe(PINNED.endpoint);
    expect(endpointGiven("https://other-8080.dstack-pha-prod7.phala.network", pinned, false)).toBe("https://other-8080.dstack-pha-prod7.phala.network");
    // A ?j= outside the endpoints is not asked: the pinned one is.
    expect(endpointGiven("https://mod.example.evil", pinned, false)).toBe(PINNED.endpoint);
    expect(readsNames(pinned)).toBe(false);
  });

  test("a build that reads the mod's name asks ENS; a stand takes its own ?j=; no guard names nothing", async () => {
    const { endpointGiven, readsNames } = await import("./endpoint");
    const named = { ens: ENS, endpoints: ENDPOINTS };
    expect(endpointGiven(undefined, named, false)).toBe("ens");
    expect(endpointGiven("https://mod.example", named, false)).toBe("https://mod.example");
    expect(readsNames(named)).toBe(true);
    expect(endpointGiven("http://127.0.0.1:18595", { endpoints: [] }, true)).toBe("http://127.0.0.1:18595");
    expect(endpointGiven(undefined, undefined, false)).toBeNull();
    expect(endpointGiven("https://mod.example", undefined, false)).toBeNull();
    expect(readsNames(undefined)).toBe(false);
  });
});

describe("what mod.ahand.eth says of itself", () => {
  test("ahand.demo names a Hand, and may carry its published key", async () => {
    const { demoOf } = await import("./endpoint");
    const core = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251";
    expect(demoOf(`eip155:84532:${core}/12`)).toEqual({ chainId: 84532, core, handId: 12n });
    expect(demoOf(`eip155:84532:${core}/12#r=${"AB".repeat(32)}`)?.r).toBe(`0x${"ab".repeat(32)}`);
    expect(demoOf(`eip155:84532:${core}/12#r=short`)).toBeUndefined();
    expect(demoOf(null)).toBeUndefined();
  });

  test("ahand.instance gives the restart's block", async () => {
    const { instanceOf } = await import("./endpoint");
    const text = `K=0x${"11".repeat(20)};N=0x${"22".repeat(32)};boot=12345;sig=0x${"33".repeat(65)}`;
    expect(instanceOf(text)?.boot).toBe(12345);
    expect(instanceOf(text.replace("boot=", "boat="))).toBeUndefined();
  });
});

describe("the ENS role graph's words", () => {
  test("ALL, none, and each role by name", async () => {
    const { roleNames, ALL_ROLES } = await import("./roles");
    expect(roleNames(ALL_ROLES, "registry")).toBe("ALL");
    expect(roleNames(0n, "resolver")).toBe("none");
    expect(roleNames(1n, "registry")).toBe("registrar");
    expect(roleNames(1n << 4n, "resolver")).toBe("setText");
    expect(roleNames((1n << 4n) | (1n << 132n), "resolver")).toBe("setText+admin");
  });
});

describe("the answers are asked for with R's own header", () => {
  test("the request carries a NIP-98 event by R for that URL, and a 401 reads as not this key's", async () => {
    const { readCards } = await import("./mod");
    const r = newChatKey();
    let seen: Record<string, string> | undefined;
    const go = async (_url: string, init?: { headers?: Record<string, string> }) => {
      seen = init?.headers;
      return { ok: false, status: 401, json: async () => ({}) };
    };
    expect(readCards(go, "https://mod.example", K.address, r.secret, HAND)).rejects.toEqual(new CardsRefused("not-yours"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    const event = JSON.parse(Buffer.from(seen!.authorization!.slice(6), "base64").toString("utf8"));
    expect(event.pubkey).toBe(r.pub.slice(2));
    expect(event.tags).toContainEqual(["u", "https://mod.example/v1/hands/84532/12/cards"]);
  });
});
