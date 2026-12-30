import { describe, expect, test } from "bun:test";
import {
  describeHand,
  domain as domainOf,
  inboxSecretOf,
  keyOfSeed,
  masterOf,
  matchRoot,
  openAddress,
  readDescription,
  rootSeedOf,
  type Hand,
  type SignedShake,
} from "@ahand/sdk";
import { publicKeyOf } from "@ahand/deliver";
import { HttpRequestError, zeroAddress, zeroHash, type Address, type Hex } from "viem";
import { privateKeyToAccount, privateKeyToAddress } from "viem/accounts";
import { keysTypedData } from "@ahand/sdk";

import en from "./en";
import { answersLines, countLine, formatCode, inboxSight, notKept, parseCode, parseHandNumber, predictSplit, secondsLeft, wantsCare, DAY, type InboxSight } from "./logic";
import { readBook } from "./reads";
import ru from "./ru";
import { rebuildBare, rebuildWithWords, seedFitsRoot } from "./rebuild";
import { judgedOf } from "./answers";

const CORE = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251" as Address;
const SITE = "http://127.0.0.1:18351";
const OPTIONS = { canonicalCore: CORE };
const DOMAIN = domainOf(31337, CORE);
// anvil's public test account 1 (local chains only): the raiser in the stand's fixtures.
const RAISER = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const BOOK = "0x6669787475726573" as Hex;

async function master(): Promise<Hex> {
  return masterOf(await RAISER.signTypedData(keysTypedData(31337, CORE, RAISER.address)), { chainId: 31337, core: CORE, raiser: RAISER.address });
}

function handOf(rootKey: Address, dataHash: Hex, handId = 7n): Hand {
  return { handId, raiser: RAISER.address, token: "0x6B867aFa284Ce84eE76424373420E1170da2eE7b", rootKey, payoutGasK: 250, minClaimBps: 7_000, dataHash };
}

describe("my: the device's code", () => {
  test("is written in groups of four and read back in any spelling", () => {
    expect(formatCode(BOOK)).toBe("6669 7874 7572 6573");
    for (const typed of ["6669 7874 7572 6573", "0x6669787475726573", "6669-7874-7572-6573", " 66697874 75726573 ", "6669787475726573".toUpperCase()]) {
      expect(parseCode(typed)).toBe(BOOK);
    }
  });

  test("refuses anything that is not 8 bytes of hex", () => {
    for (const bad of ["", "6669", "66697874757265", "666978747572657300", "zz69787475726573", "0x"]) expect(parseCode(bad)).toBeUndefined();
  });

  test("a hand's number is a positive whole number", () => {
    expect(parseHandNumber("12")).toBe(12n);
    expect(parseHandNumber(" #12 ")).toBe(12n);
    for (const bad of ["", "0", "-1", "1.5", "12a", "1e3"]) expect(parseHandNumber(bad)).toBeUndefined();
  });
});

describe("my: time left is the network's", () => {
  test("nothing is claimed before a block arrives", () => {
    expect(secondsLeft(1_000, undefined)).toBeUndefined();
    expect(wantsCare("open", undefined)).toBe(false);
  });

  test("the band shows under seven days of an open hand only", () => {
    expect(secondsLeft(1_000, 400)).toBe(600);
    expect(secondsLeft(1_000, 2_000)).toBe(0);
    expect(wantsCare("open", 7 * DAY - 1)).toBe(true);
    expect(wantsCare("open", 7 * DAY)).toBe(false);
    expect(wantsCare("expired", 0)).toBe(false);
    expect(wantsCare("thanked", 10)).toBe(false);
  });
});

describe("my: who would get what, by Core's arithmetic", () => {
  const shake = (claimBps: number, nextClaimBps: number, payee: Address = zeroAddress): SignedShake => ({
    shake: { nextKey: zeroAddress, payee, claimBps, nextClaimBps, dataHash: zeroHash },
    keySig: "0x",
  });
  const A = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC" as Address;
  const HELPER = "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65" as Address;

  test("each Shake gets its margin rounded down; the giver gets the rest, rounding included", () => {
    // reward 25.000001: 10% of it is 2.5000001 → 2_500_000 units (rounded down)
    const rows = predictSplit(25_000_001n, [shake(10_000, 9_000, A), shake(9_000, 9_000)], { payee: HELPER, claimBps: 9_000 });
    expect(rows).toEqual([
      { role: "shaker", position: 0, payee: A, amount: 2_500_000n, bps: 1_000 },
      { role: "shaker", position: 1, amount: 0n, bps: 0 },
      { role: "giver", payee: HELPER, amount: 22_500_001n, bps: 9_000 },
    ]);
    expect(rows.reduce((sum, row) => sum + row.amount, 0n)).toBe(25_000_001n);
  });

  test("with no Shakes the giver gets the whole reward; with no reward, nothing", () => {
    expect(predictSplit(40n, [], { payee: HELPER, claimBps: 10_000 })).toEqual([{ role: "giver", payee: HELPER, amount: 40n, bps: 10_000 }]);
    expect(predictSplit(0n, [shake(10_000, 8_000, A)], { payee: HELPER, claimBps: 8_000 }).map((row) => row.amount)).toEqual([0n, 0n]);
  });
});

describe("my: a link written again from the device's book", () => {
  test("the derived seed is the root key's, and matchRoot finds its number from the code alone", async () => {
    const m = await master();
    const seed = await rootSeedOf(m, BOOK, 3);
    const rootKey = privateKeyToAddress(keyOfSeed(seed));
    expect(seedFitsRoot(seed, rootKey)).toBe(true);
    expect(seedFitsRoot(await rootSeedOf(m, BOOK, 4), rootKey)).toBe(false);
    expect(await matchRoot(m, BOOK, rootKey, 10)).toBe(3);
  });

  for (const mode of ["unlisted", "hidden", "public"] as const) {
    test(`${mode}: the kept words ride along only when they give Core's dataHash`, async () => {
      const m = await master();
      const seed = await rootSeedOf(m, BOOK, 0);
      const inbox = publicKeyOf(await inboxSecretOf(m, BOOK, 0));
      const words = { mode, title: "Who can lend a ladder?", content: "Two metres, for Saturday.", ...(mode === "public" ? {} : { salt: `0x${"ab".repeat(32)}` as Hex }) };
      const described = describeHand({ ...words, inbox });
      const hand = handOf(privateKeyToAddress(keyOfSeed(seed)), described.dataHash);

      const rebuilt = await rebuildWithWords({ domain: DOMAIN, hand, seed, inbox, words, site: SITE, options: OPTIONS });
      expect(rebuilt.words).toBe("attached");
      expect(rebuilt.address.startsWith(mode === "hidden" ? `${SITE}/h/#` : `${SITE}/31337/7`)).toBe(true);
      const opened = await openAddress(rebuilt.address, async () => hand, OPTIONS);
      expect(opened.hand.handId).toBe(7n);
      expect(opened.seed).toBe(seed);
      expect(readDescription(opened)).toEqual({ status: "attached", title: words.title, content: words.content, inbox });

      // Words that differ by one character are not attached: the link is bare, and says nothing.
      const other = await rebuildWithWords({ domain: DOMAIN, hand, seed, inbox, words: { ...words, title: "Who can lend a ladder!" }, site: SITE, options: OPTIONS });
      expect(other.words).toBe("mismatch");
      expect(readDescription(await openAddress(other.address, async () => hand, OPTIONS)).status).toBe("lost");
    });
  }

  // The hashes stand here as written, not computed: Core keeps them for Hands raised while such a
  // link did not open, and the kept words must still give them.
  test.each([
    ["public", "0xab767dd2a14a9ade6075ba0cc3897b928a67be58408ab9d2849d40bb40c61daa"],
    ["unlisted", "0x9aa23a2509c0fbcbe39c1f7331e517fc80dd316e5a0db26ca1aaac56c85e99ca"],
    ["hidden", "0x66dd7c60bd518d4211899f1b6d6346d880f890106a396051ee1e018dea0db1e9"],
  ] as const)("%s: a hand already raised with details that repeat its title gets its link", async (mode, dataHash) => {
    const m = await master();
    const seed = await rootSeedOf(m, BOOK, 0);
    const inbox = publicKeyOf(await inboxSecretOf(m, BOOK, 0));
    const same = { title: "Who can lend a ladder?", content: "Who can lend a ladder?" };
    const words = { mode, ...same, ...(mode === "public" ? {} : { salt: `0x${"ab".repeat(32)}` as Hex }) };
    const hand = handOf(privateKeyToAddress(keyOfSeed(seed)), dataHash);

    const rebuilt = await rebuildWithWords({ domain: DOMAIN, hand, seed, inbox, words, site: SITE, options: OPTIONS });
    expect(rebuilt.words).toBe("attached");
    expect(readDescription(await openAddress(rebuilt.address, async () => hand, OPTIONS))).toEqual({ status: "attached", ...same, inbox });
  });

  test("a bare link from another device's code opens, its words not arrived", async () => {
    const m = await master();
    const seed = await rootSeedOf(m, BOOK, 2);
    const hand = handOf(privateKeyToAddress(keyOfSeed(seed)), describeHand({ mode: "hidden", title: "x" }).dataHash, 9n);
    const address = await rebuildBare({ domain: DOMAIN, hand, seed, site: SITE, options: OPTIONS });
    expect(address.startsWith(`${SITE}/h/#`)).toBe(true);
    const opened = await openAddress(address, async () => hand, OPTIONS);
    expect(opened.hand.handId).toBe(9n);
    expect(readDescription(opened).status).toBe("lost");
  });
});

describe("my: what a failed check of an answer says", () => {
  test("the network not answering is offline, not a refusal", () => {
    expect(judgedOf(new HttpRequestError({ url: "http://127.0.0.1:1" }))).toEqual({ verdict: "offline" });
    expect(judgedOf({ name: "CallExecutionError", cause: new TypeError("Failed to fetch") })).toEqual({ verdict: "offline" });
  });

  test("a plain TypeError is an unknown refusal, never offline", () => {
    expect(judgedOf(new TypeError("Cannot read properties of undefined"))).toEqual({ verdict: "refused", messageId: "my.refused.unknown", detail: "Cannot read properties of undefined" });
  });
});

describe("my: what the screen may say about answers", () => {
  const at = { relays: 2, unlocked: true, key: true, read: 2, failed: 0, busy: false };

  test("only an unlocked read that every relay answered is 'read'", () => {
    expect(inboxSight(at)).toBe("read");
    expect(inboxSight({ ...at, unlocked: false })).toBe("locked");
    // A lock that is opening by itself asks nothing of the person: the screen says it is checking.
    expect(inboxSight({ ...at, unlocked: false, opening: true })).toBe("reading");
    expect(answersLines(inboxSight({ ...at, unlocked: false, opening: true }), 1, 0)).toEqual([{ id: "my.answers.reading" }]);
    expect(countLine(inboxSight({ ...at, unlocked: false, opening: true }), 0)).toEqual({ id: "my.answers.reading" });
    // Another account's Hand stays another account's, opening or not.
    expect(inboxSight({ ...at, unlocked: false, opening: true, other: true })).toBe("other");
    // Locked wins over anything a past visit left behind.
    expect(inboxSight({ ...at, unlocked: false, key: undefined, read: 0 })).toBe("locked");
    expect(inboxSight({ ...at, key: false })).toBe("no-key");
    expect(inboxSight({ ...at, key: undefined })).toBe("reading");
    expect(inboxSight({ ...at, read: 0 })).toBe("reading");
    expect(inboxSight({ ...at, read: 1 })).toBe("reading"); // one relay has not said yet
    expect(inboxSight({ ...at, read: 1, failed: 1 })).toBe("read"); // the one in reach answered
    expect(inboxSight({ ...at, read: 0, failed: 2 })).toBe("unreachable");
    expect(inboxSight({ ...at, busy: true })).toBe("reading"); // an answer is still being stored or judged
  });

  test("a build with no relay has nothing to unlock for answers: they are pasted", () => {
    expect(inboxSight({ ...at, relays: 0, unlocked: false, read: 0 })).toBe("no-relay");
    expect(inboxSight({ ...at, relays: 0, read: 0, busy: true })).toBe("reading");
  });

  const sights: InboxSight[] = ["no-relay", "locked", "no-key", "reading", "unreachable", "read"];

  test("the list says 'No answers yet' only after a read; locked, it says locked", () => {
    for (const sight of sights) {
      const line = countLine(sight, 0);
      expect(line.id === "my.answers.count").toBe(sight === "read");
      expect(en).toHaveProperty([line.id]);
    }
    expect(countLine("locked", 0)).toEqual({ id: "my.answers.locked" });
    // Another account is in: no "unlock", which it could not do; the list names the matter.
    expect(countLine("other", 0)).toEqual({ id: "my.answers.other" });
    expect(countLine("other", 2)).toEqual({ id: "my.answers.count", values: { n: 2 } });
    expect(answersLines("other", 0, 0)).toEqual([]);
    expect(inboxSight({ relays: 1, other: true, unlocked: false, key: undefined, read: 0, failed: 0, busy: false })).toBe("other");
    expect(countLine("read", 0)).toEqual({ id: "my.answers.count", values: { n: 0 } });
    // Answers this device already holds are counted; locked, with the note that more may wait.
    expect(countLine("locked", 2)).toEqual({ id: "my.answers.lockedCount", values: { n: 2 } });
    expect(countLine("read", 2)).toEqual({ id: "my.answers.count", values: { n: 2 } });
    expect(countLine("unreachable", 1)).toEqual({ id: "my.answers.count", values: { n: 1 } });
  });

  test("the hand's page says 'Nothing has arrived yet.' only after a read, over no card", () => {
    for (const sight of sights) {
      for (const cards of [0, 1]) {
        const ids = answersLines(sight, cards, 1).map((line) => line.id);
        expect(ids.includes("my.answers.none")).toBe(sight === "read" && cards === 0);
        for (const id of ids) expect(en).toHaveProperty([id]);
      }
    }
    expect(answersLines("locked", 0, 0)).toEqual([{ id: "my.answers.locked" }]);
    expect(answersLines("locked", 1, 0)).toEqual([{ id: "my.answers.lockedMore" }]);
    expect(answersLines("read", 0, 2)).toEqual([{ id: "my.answers.listening", values: { n: 2 } }, { id: "my.answers.none" }]);
  });

  test("the words: locked is said as locked in both languages, and each language quotes its own way", () => {
    expect(en["my.answers.locked"]).toBe("Answers are locked — unlock to check.");
    expect(ru["my.answers.locked"]).toBe("Ответы закрыты — откройте доступ, чтобы проверить.");
    expect(en["my.answer.quoted"]).toBe("“{words}”");
    expect(ru["my.answer.quoted"]).toBe("«{words}»");
  });
});

describe("my: whether a relay has answered a read of an inbox", () => {
  const INBOX = `0x${"ab".repeat(32)}`;
  const OTHER = `0x${"cd".repeat(32)}`;
  const A = "ws://127.0.0.1:1";
  const B = "ws://127.0.0.1:2";

  function book() {
    let changes = 0;
    const made = readBook(() => changes++);
    return { ...made, changes: () => changes };
  }

  test("a relay has answered once the transport says it read the inbox, and stays read after a later failure", () => {
    const b = book();
    expect(b.marksOf(INBOX)).toBeUndefined();
    b.expect(INBOX);
    expect(b.marksOf(INBOX)).toEqual({ read: 0, failed: 0 });
    b.mark(INBOX, { url: A, state: "read" });
    expect(b.marksOf(INBOX)).toEqual({ read: 1, failed: 0 });
    expect(b.changes()).toBe(1);
    // A relay that drops the connection afterwards has still been read.
    b.mark(INBOX, { url: A, state: "failed", reason: "closed: the connection closed before the relay finished its answer" });
    expect(b.marksOf(INBOX)).toEqual({ read: 1, failed: 0 });
    expect(b.changes()).toBe(1);
  });

  test("a relay that cannot be reached, drops before it answered in full, or cut its answer is not read; a later answer is", () => {
    const b = book();
    b.expect(INBOX);
    b.expect(OTHER);
    b.mark(INBOX, { url: A, state: "failed", reason: "unreachable: no route" });
    b.mark(INBOX, { url: B, state: "failed", reason: "cut: the relay keeps more than 2000 events for this key, and only the newest were read" });
    expect(b.marksOf(INBOX)).toEqual({ read: 0, failed: 2 });
    expect(b.marksOf(OTHER)).toEqual({ read: 0, failed: 0 });
    b.mark(INBOX, { url: A, state: "read" });
    expect(b.marksOf(INBOX)).toEqual({ read: 1, failed: 1 });
  });

  test("marks for an inbox not expected, or forgotten, are not kept", () => {
    const b = book();
    b.mark(INBOX, { url: A, state: "read" });
    expect(b.marksOf(INBOX)).toBeUndefined();
    b.expect(INBOX.slice(2).toUpperCase());
    b.mark(INBOX, { url: A, state: "read" });
    expect(b.marksOf(INBOX)).toEqual({ read: 1, failed: 0 });
    b.forget(INBOX);
    expect(b.marksOf(INBOX)).toBeUndefined();
  });
});

describe("my: an account's hands that only Core tells of", () => {
  const root = (n: number) => `0x${n.toString(16).padStart(40, "a")}` as Address;
  const hands = [3n, 5n, 8n].map((handId) => ({ handId, rootKey: root(Number(handId)) }));
  const left = (kept: { handId?: string; rootKey?: Address }[]) => notKept(hands, kept).map((hand) => Number(hand.handId));

  test("those the device keeps are left out by their number", () => {
    expect(left([])).toEqual([3, 5, 8]);
    expect(left([{ handId: "5" }, { handId: "12" }])).toEqual([3, 8]);
  });

  test("a raise of this device whose number is not known yet is told by its root key and never stands twice", () => {
    expect(left([{ rootKey: root(8).toUpperCase().replace("0X", "0x") as Address }])).toEqual([3, 5]);
    // A record with neither, a raise never sent, hides nothing.
    expect(left([{}])).toEqual([3, 5, 8]);
  });
});
