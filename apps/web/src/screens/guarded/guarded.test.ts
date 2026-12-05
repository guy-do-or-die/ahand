import { describe, expect, test } from "bun:test";
import { answerData, type Hand } from "@ahand/sdk";
import { newChatKey, sealTo } from "@ahand/deliver";
import { hashTypedData, recoverTypedDataAddress, zeroHash, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import { CardsRefused, JudgeRefused, droppedTotal, openCards, pickCommand, pickTypedData, revealKeyOf, sendPick, statusOf, verifyBody } from "./judge";
import { cardPhrases, unknownReasons } from "./phrases";
import { checkReveal, guardedWords } from "./reveal";

const K = privateKeyToAccount(generatePrivateKey());
const OTHER = privateKeyToAccount(generatePrivateKey());
const HAND = { chainId: 84532, handId: 12n };

async function signed(body: unknown, by = K) {
  const text = JSON.stringify(body);
  return { body: text, sig: await by.signMessage({ message: text }) };
}

describe("a verifier body stands only when K signed it for this Hand", () => {
  test("K's body for this Hand opens", async () => {
    const body = await verifyBody(await signed({ chainId: 84532, handId: "12", status: "open" }), K.address, HAND);
    expect(body.status).toBe("open");
  });

  test("another key's body is refused", async () => {
    const raw = await signed({ chainId: 84532, handId: "12" }, OTHER);
    expect(verifyBody(raw, K.address, HAND)).rejects.toEqual(new JudgeRefused("wrong-key"));
  });

  test("K's body for another Hand is refused", async () => {
    const raw = await signed({ chainId: 84532, handId: "13" });
    expect(verifyBody(raw, K.address, HAND)).rejects.toEqual(new JudgeRefused("other-hand"));
  });

  test("a body changed after signing is refused", async () => {
    const raw = await signed({ chainId: 84532, handId: "12", counts: { received: 1 } });
    raw.body = raw.body.replace('"received":1', '"received":9');
    expect(verifyBody(raw, K.address, HAND)).rejects.toEqual(new JudgeRefused("wrong-key"));
  });

  test("a bare JSON without a signature is refused", async () => {
    expect(verifyBody({ chainId: 84532, handId: "12" }, K.address, HAND)).rejects.toEqual(new JudgeRefused("malformed"));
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
    cards: [{ giveHash: `0x${"ab".repeat(32)}`, verdict: "pass", reasons: ["facts_right", "speaker_self"], contact: "phone", hops: 2, copies: 1, wrongGuessesBefore: 3, order: 5, mode: "model" }],
    failed: 3,
    cantVerify: 1,
    wrongGuesses: 12,
    cardsHash: `0x${"cd".repeat(32)}`,
    mode: "model",
  };
  const sealed = sealTo(JSON.stringify(plain), n.secret, r.pub);
  const body = { chainId: 84532, handId: "12", n: n.pub, sealed };

  test("R opens them", () => {
    const cards = openCards(body, rHex);
    expect(cards.cards[0]!.verdict).toBe("pass");
    expect(cards.cards[0]!.order).toBe(5);
    expect(cards.failed).toBe(3);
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
  test("the owner's Pick is the guard's EIP-712 Pick", async () => {
    const owner = privateKeyToAccount(generatePrivateKey());
    const guard = privateKeyToAccount(generatePrivateKey()).address;
    const typed = pickTypedData({ chainId: 84532, guard, handId: 12n, giveHash: `0x${"11".repeat(32)}`, cardsHash: `0x${"22".repeat(32)}` });
    const sig = await owner.signTypedData(typed as Parameters<typeof owner.signTypedData>[0]);
    expect(await recoverTypedDataAddress({ ...(typed as Parameters<typeof hashTypedData>[0]), signature: sig })).toBe(owner.address);
    expect(typed.domain).toEqual({ name: "aHand", version: "guard/1", chainId: 84532, verifyingContract: guard });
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
  const card = { giveHash: zeroHash, verdict: "fail" as const, contact: "none" as const, hops: 0, copies: 1, wrongGuessesBefore: 0, order: 3, mode: "code-only" as const };

  test("api.ts reasons read as the table's phrases, a public item with its number", () => {
    expect(cardPhrases({ ...card, reasons: ["facts_wrong"] }, say)[0]).toBe("guarded.reason.hiddenWrong");
    expect(cardPhrases({ ...card, reasons: ["public_not_met:p2"] }, say)[0]).toBe('guarded.reason.itemNotMet({"n":2})');
    expect(unknownReasons({ ...card, reasons: ["item_not_met_2"] })).toEqual(["item_not_met_2"]);
  });

  test("an unknown code stays off the calm line", () => {
    const shown = cardPhrases({ ...card, reasons: ["she_lives_in_astana"] }, say);
    expect(shown.join(" ")).not.toContain("astana");
    expect(unknownReasons({ ...card, reasons: ["she_lives_in_astana", "code_only"] })).toEqual(["she_lives_in_astana"]);
  });
});

describe("the verifier's answer to a Pick", () => {
  const pick = { chainId: 84532, handId: 12n, giveHash: zeroHash, cardsHash: zeroHash, sig: "0x00" as Hex };
  const answering = (raw: unknown) => async () => ({ ok: true, status: 200, json: async () => raw });

  test("K's answer with a transaction stands", async () => {
    const raw = await signed({ chainId: 84532, handId: "12", txHash: `0x${"aa".repeat(32)}` });
    expect(await sendPick(answering(raw), "https://judge", K.address, pick)).toEqual({ txHash: `0x${"aa".repeat(32)}` });
  });

  test("an answer K did not give is refused", async () => {
    const raw = await signed({ chainId: 84532, handId: "12", txHash: `0x${"aa".repeat(32)}` }, OTHER);
    expect(sendPick(answering(raw), "https://judge", K.address, pick)).rejects.toEqual(new JudgeRefused("wrong-key"));
  });
});

describe("where the verifier is asked", () => {
  const ENDPOINTS = ["https://*.dstack-pha-prod7.phala.network", "https://judge.example", "http://127.0.0.1:*"];

  test("a Phala gateway's CVM, an exact origin and a stand's port are within; anything else is not", async () => {
    const { allowedEndpoint } = await import("./endpoint");
    expect(allowedEndpoint("https://abc-8080.dstack-pha-prod7.phala.network", ENDPOINTS)).toBe(true);
    expect(allowedEndpoint("https://judge.example/", ENDPOINTS)).toBe(true);
    expect(allowedEndpoint("http://127.0.0.1:18599", ENDPOINTS)).toBe(true);
    expect(allowedEndpoint("http://abc.dstack-pha-prod7.phala.network", ENDPOINTS)).toBe(false);
    expect(allowedEndpoint("https://dstack-pha-prod7.phala.network.evil.example", ENDPOINTS)).toBe(false);
    expect(allowedEndpoint("https://judge.example.evil", ENDPOINTS)).toBe(false);
  });

  test("a Hand's record names its status path; the base is what stands before it", async () => {
    const { baseOf } = await import("./endpoint");
    expect(baseOf("https://abc-8080.dstack-pha-prod7.phala.network/v1/hands/84532/12")).toBe("https://abc-8080.dstack-pha-prod7.phala.network");
    expect(baseOf("https://judge.example/")).toBe("https://judge.example");
    expect(baseOf("javascript:alert(1)")).toBeUndefined();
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
    const { readCards } = await import("./judge");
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
