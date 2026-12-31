import "fake-indexeddb/auto";

import { afterEach, describe, expect, test } from "bun:test";
import { keyFileLine, keysMarkOf, keysTypedData, masterOf, newOwnSecret, passkeySaltOf, storeKeyOf } from "@ahand/sdk";
import { bytesToHex, getAddress, hexToBytes, type Hex } from "viem";
import { privateKeyToAccount, setSignEntropy } from "viem/accounts";

import type { TypedOutcome } from "../wallet/useTypedSigner";
import { bookOf, closeDb, configureDb, deviceStoreKey, get, handKey, importStoreKey, keepMark, keepUnlock, keptUnlocksOf, onStoreKeys, ownerKey, put, setPref, setRepeats, setStoreKey, storeKeyOwners, takeDeviceStoreKey } from "./db";
import { setByClient, setWho } from "../wallet/who";
import { askTurn, enterTurn, forgetAccount, forgetKeptUnlocks, keptFor, keyFileLineFor, KEYS_HOST, masterFor, provenKeys, makeKeyFile, makePasskey, openKeptStore, openWithKeyFile, ownKeyHere, repeatsOnDevice, restoringFor, setAskUnlock, tellOpenings, unlock, unlockRefusedFor, unlockedFor, type KeysSigner, type KeysTyped } from "./keys";
import type { PasskeyPort } from "./passkey";

// anvil's first public test key: never a real key.
const raiser = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
const core = getAddress("0x62b211df8cee1b1b30e2bc0e265dd22238c78251");

let run = 0;
afterEach(() => closeDb());
function fresh(): void {
  configureDb({ name: `ahand-keys-${process.pid}-${++run}` });
}

type Heard = { typed: KeysTyped } | { text: string };
/** A signer that answers both forms of the confirmation the same way. */
const signer = (say: (asked: Heard) => Promise<unknown>): KeysSigner => ({ text: (text) => say({ text }) as never, typed: (typed) => say({ typed }) as never });
const signs = (who: typeof raiser, asked: Heard): Promise<Hex> => ("text" in asked ? who.signMessage({ message: asked.text }) : who.signTypedData(asked.typed));
/** The account's own key, answering the same way every time. */
const keyOf = (who: typeof raiser, onAsk: (asked: Heard) => void = () => undefined): KeysSigner =>
  signer(async (asked) => {
    onAsk(asked);
    return { ...answer(await signs(who, asked)), kind: "key" };
  });
const always = (signature: Hex, onAsk: () => void = () => undefined): KeysSigner =>
  signer(async () => {
    onAsk();
    return answer(signature);
  });
const SURE = { sure: true };
/** The same key signing with fresh randomness: another answer every time. */
const hedged = async (asked: Heard): Promise<TypedOutcome> => {
  setSignEntropy(true);
  try {
    return { ok: true, signature: await signs(raiser, asked), kind: "key", wrapped: false };
  } finally {
    setSignEntropy("0x"); // no extra bytes: the key signs its own way again
  }
};

const answer = (signature: Hex): TypedOutcome => ({ ok: true, signature, kind: "code", wrapped: false });

describe("the keys confirmation's verdict", () => {
  test("a key's own signature that repeats gives the master", async () => {
    fresh();
    const outcome = await unlock(31337, core, raiser.address, keyOf(raiser));
    expect(outcome.ok && outcome.unlocked.master).toMatch(/^0x[0-9a-f]{64}$/);
    expect(outcome.ok && outcome.unlocked).toMatchObject({ turn: 1, repeats: true });
    expect(outcome.ok && outcome.unlocked.notKey).toBeUndefined();
  });

  test("a Farcaster phone app's own account is asked once; any other is asked twice before its first raise, as on the site", async () => {
    const chain = 31342;
    let asked = 0;
    const signIn = () => unlock(chain, core, raiser.address, keyOf(raiser, () => asked++), SURE);
    fresh();
    setByClient(true);
    expect((await signIn()).ok).toBe(true);
    expect(asked).toBe(1);

    forgetAccount(raiser.address);
    fresh();
    setByClient(false);
    asked = 0;
    expect((await signIn()).ok).toBe(true);
    expect(asked).toBe(2);
  });

  test("a signature that repeats but is not a key's: still 'repeats', no master, and notKey says why", async () => {
    fresh();
    // A smart account's fixed answer (a Safe's pre-approved form): the same every time.
    const fixed = `0x${raiser.address.slice(2).toLowerCase().padStart(64, "0")}${"00".repeat(32)}01` as Hex;
    const outcome = await unlock(31337, core, raiser.address, always(fixed));
    expect(outcome).toEqual({ ok: true, unlocked: { repeats: true, notKey: true } });
    // A raise need not ask it: what it answers is never made into keys.
    expect(await repeatsOnDevice(raiser.address)).toBe(false);
  });

  test("answers of its own key that differ give no master and no notKey, once a raise needs to know", async () => {
    fresh();
    const outcome = await unlock(31337, core, raiser.address, signer(hedged), SURE);
    expect(outcome).toEqual({ ok: true, unlocked: { repeats: false } });
    expect(await repeatsOnDevice(raiser.address)).toBe(false);
  });

  test("any other failure is reported, never turned into a locked copy", async () => {
    fresh();
    const outcome = await unlock(31337, core, raiser.address, always("0x"));
    expect(outcome.ok).toBe(false);
    expect(!outcome.ok && outcome.reason).toBe("failed");
  });

  test("a refused confirmation is remembered until the next one is asked, so the lock is not said to be opening by itself", async () => {
    fresh();
    const chain = 31338; // its own session key: other tests unlock this account on 31337
    expect(unlockRefusedFor(chain, core, raiser.address)).toBe(false);
    const refused = await unlock(chain, core, raiser.address, signer(async () => ({ ok: false, reason: "rejected" })));
    expect(refused).toEqual({ ok: false, reason: "rejected" });
    expect(unlockRefusedFor(chain, core, raiser.address)).toBe(true);
    expect(unlockedFor(chain, core, raiser.address)).toBeUndefined();

    const again = await unlock(chain, core, raiser.address, keyOf(raiser));
    expect(again.ok).toBe(true);
    expect(unlockRefusedFor(chain, core, raiser.address)).toBe(false);
  });

  test("when the account leaves, its master leaves this tab with it; another account's stays", async () => {
    fresh();
    const chain = 31339;
    const other = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
    const signAs = (who: typeof raiser) => keyOf(who);
    expect((await unlock(chain, core, raiser.address, signAs(raiser))).ok).toBe(true);
    expect((await unlock(chain, core, other.address, signAs(other))).ok).toBe(true);
    expect(unlockedFor(chain, core, raiser.address)?.master).toBeDefined();

    // Logged in, then logged out: the frame's copy of who is in changes, and the keys go.
    setWho(raiser.address);
    setWho(undefined);
    expect(unlockedFor(chain, core, raiser.address)).toBeUndefined();
    expect(unlockedFor(chain, core, other.address)?.master).toBeDefined();

    forgetAccount(other.address);
    expect(unlockedFor(chain, core, other.address)).toBeUndefined();
  });

  test("the confirmation opens what the device keeps for the account, and leaving closes it", async () => {
    fresh();
    const chain = 31340;
    const hand = handKey(chain, core, 7n);
    const signIn = () => unlock(chain, core, raiser.address, keyOf(raiser));
    expect((await signIn()).ok).toBe(true);
    await put("hands", { intent: "raise-7", raiser: raiser.address.toLowerCase(), chainId: chain, core: core.toLowerCase(), book: "0x0123456789abcdef", n: 0, mode: "hidden", title: "Who knows a quiet flat?", hand, handId: "7" });
    await put("inbox", { id: "0xgive", hand, giveLink: "https://x/#g", firstSeen: 1, words: "I know one near the park" });
    expect((await get("inbox", "0xgive"))?.words).toBe("I know one near the park");

    setWho(raiser.address);
    setWho(undefined);
    const closed = await get("inbox", "0xgive");
    expect(closed?.words).toBeUndefined();
    expect(closed?.sealed).toBeDefined();
    expect((await get("hands", "raise-7"))?.title).toBe("");

    // The same account again: the same signature gives the same key, and everything is back.
    expect((await signIn()).ok).toBe(true);
    expect((await get("inbox", "0xgive"))?.words).toBe("I know one near the park");
    expect((await get("hands", "raise-7"))?.title).toBe("Who knows a quiet flat?");
  });

  test("an account whose answers differ has no key to derive: this device keeps one for it, and its words open on the next visit", async () => {
    fresh();
    const chain = 31341;
    const hand = handKey(chain, core, 8n);
    let n = 0;
    const differs = () => unlock(chain, core, raiser.address, signer(async () => answer(`0x${(++n).toString(16).padStart(2, "0").repeat(65)}` as Hex)));
    expect(await differs()).toEqual({ ok: true, unlocked: { repeats: true, notKey: true } });
    await put("hands", { intent: "raise-8", raiser: raiser.address.toLowerCase(), chainId: chain, core: core.toLowerCase(), book: "0x0123456789abcdef", n: 0, mode: "hidden", title: "Who can lend a ladder?", hand, handId: "8" });
    setWho(raiser.address);
    setWho(undefined);
    expect((await get("hands", "raise-8"))?.title).toBe("");
    expect((await differs()).ok).toBe(true);
    expect((await get("hands", "raise-8"))?.title).toBe("Who can lend a ladder?");
  });
});

describe("the watch over an account that repeated", () => {
  let asked = 0;
  const plain = keyOf(raiser, () => asked++);
  const fresher = signer(async (one) => (asked++, hedged(one)));
  const visit = async (chain: number, sign: KeysSigner, options: { sure?: boolean } = SURE) => {
    forgetAccount(raiser.address); // the tab closed
    asked = 0;
    const outcome = await unlock(chain, core, raiser.address, sign, options);
    if (!outcome.ok) throw new Error(outcome.reason);
    return outcome.unlocked;
  };

  test("an answer that is not the first one gives no master, on every such visit, and the verdict stays", async () => {
    fresh();
    const chain = 31350;
    const first = await visit(chain, plain);
    expect(first.master).toBeDefined();
    expect(asked).toBe(2);

    expect(await visit(chain, fresher)).toEqual({ repeats: false, changed: true });
    expect(asked).toBe(1);
    expect(await visit(chain, fresher)).toEqual({ repeats: false, changed: true });
    expect(await repeatsOnDevice(raiser.address)).toBe(true);

    // The earlier answer is back: the earlier master with it, asked once.
    expect(await visit(chain, plain)).toEqual({ master: first.master!, turn: 1, repeats: true });
    expect(asked).toBe(1);
  });

  test("what the device keeps is a mark, not the master, and it is kept per chain and Core", async () => {
    fresh();
    const { master } = await visit(31351, plain);
    const marks = (await bookOf(raiser.address))?.marks ?? {};
    expect(Object.keys(marks)).toEqual([`31351:${core.toLowerCase()}:${raiser.address.toLowerCase()}#1`]);
    expect(Object.values(marks)[0]).toMatch(/^0x[0-9a-f]{32}$/);
    expect(master!.includes(Object.values(marks)[0]!.slice(2))).toBe(false);
    // Another chain has another keys message, so nothing to compare with yet: asked twice there, once.
    await visit(31352, plain);
    expect(asked).toBe(2);
    await visit(31352, plain);
    expect(asked).toBe(1);
    expect(Object.keys((await bookOf(raiser.address))?.marks ?? {})).toHaveLength(2);
  });

  test("a device that holds the verdict and no mark asks twice once more, and keeps the mark then", async () => {
    fresh();
    const chain = 31353;
    await setRepeats(raiser.address, true); // as an earlier build left it
    expect((await visit(chain, plain)).master).toBeDefined();
    expect(asked).toBe(2);
    expect((await visit(chain, plain)).master).toBeDefined();
    expect(asked).toBe(1);
  });

  test("a signer that stopped repeating before a mark was kept gives no master either", async () => {
    fresh();
    const chain = 31354;
    await setRepeats(raiser.address, true);
    expect(await visit(chain, fresher)).toEqual({ repeats: false, changed: true });
    expect(asked).toBe(2);
    expect((await bookOf(raiser.address))?.marks).toBeUndefined();
    // Nothing was kept from it, so the answer that repeats is taken when it comes.
    expect((await visit(chain, plain)).master).toBeDefined();
  });

  test("an account whose answer gives no master is asked once on every visit, and stays so", async () => {
    fresh();
    const chain = 31355;
    const fixed = `0x${raiser.address.slice(2).toLowerCase().padStart(64, "0")}${"00".repeat(32)}01` as Hex;
    const smart = always(fixed, () => asked++);
    expect(await visit(chain, smart)).toEqual({ repeats: true, notKey: true });
    expect(asked).toBe(1);
    expect(await visit(chain, smart)).toEqual({ repeats: true, notKey: true });
    expect(asked).toBe(1);
    // Its Hands' keys are the device's: a key's own signature later changes nothing for them.
    expect(await visit(chain, plain)).toEqual({ repeats: true, notKey: true });
  });

  test("a changed visit seals with the device's key: what was raised before stays closed on it, and both open when the earlier answer is back", async () => {
    fresh();
    const chain = 31356;
    const record = (id: string, title: string) => ({ intent: id, raiser: raiser.address.toLowerCase(), chainId: chain, core: core.toLowerCase(), book: "0x0123456789abcdef" as Hex, n: 0, mode: "hidden" as const, title });
    await visit(chain, plain);
    await put("hands", record("before", "Who knows a quiet flat?"));

    await visit(chain, fresher);
    expect((await get("hands", "before"))?.title).toBe("");
    expect((await get("hands", "before"))?.sealed).toBeDefined();
    await put("hands", record("during", "Who can lend a ladder?"));
    expect((await get("hands", "during"))?.title).toBe("Who can lend a ladder?");

    // Another changed visit: the device's key is the same, the earlier one still absent.
    await visit(chain, fresher);
    expect((await get("hands", "during"))?.title).toBe("Who can lend a ladder?");
    expect((await get("hands", "before"))?.title).toBe("");

    await visit(chain, plain);
    expect((await get("hands", "before"))?.title).toBe("Who knows a quiet flat?");
    expect((await get("hands", "during"))?.title).toBe("Who can lend a ladder?");

    forgetAccount(raiser.address);
    expect((await get("hands", "before"))?.title).toBe("");
    expect((await get("hands", "during"))?.title).toBe("");
  });
});

describe("one confirmation, and what was before it", () => {
  const chain = 31370;
  const by = ownerKey(chain, core, raiser.address);
  const record = (n: number, extra: object = {}) => ({ intent: `raise-${n}`, raiser: raiser.address.toLowerCase(), chainId: chain, core: core.toLowerCase(), book: "0x0123456789abcdef" as Hex, n, mode: "hidden" as const, title: `Words ${n}`, ...extra });
  const visit = async (sign: KeysSigner, options: { sure?: boolean } = {}) => {
    forgetAccount(raiser.address);
    const outcome = await unlock(chain, core, raiser.address, sign, options);
    if (!outcome.ok) throw new Error(outcome.reason);
    return outcome.unlocked;
  };
  const heard: string[] = [];
  const mine = keyOf(raiser, (asked) => void heard.push("text" in asked ? "text" : "typed"));
  const start = () => {
    fresh();
    heard.length = 0;
  };

  test("the text names the site, the account asked once has its keys, and only a raise asks again", async () => {
    start();
    let text = "";
    expect(await visit(keyOf(raiser, (asked) => void (text = "text" in asked ? asked.text : "")))).toMatchObject({ turn: 1, once: true });
    expect(text.startsWith(`${KEYS_HOST} wants you to sign in`)).toBe(true);
    expect((await unlock(chain, core, raiser.address, mine, SURE)).ok).toBe(true);
    expect(heard).toEqual(["text"]);
    expect(unlockedFor(chain, core, raiser.address)?.once).toBeUndefined();
    // Known on this device from here on, a raise included.
    expect(await visit(mine, SURE)).not.toHaveProperty("once");
    expect(heard).toEqual(["text", "text"]);
  });

  test("what is written before the account has shown to repeat opens whatever it answers next", async () => {
    start();
    expect((await visit(signer(hedged))).once).toBe(true);
    await put("hands", record(1));
    expect((await get("hands", "raise-1"))?.title).toBe("Words 1");
    forgetAccount(raiser.address);
    expect((await get("hands", "raise-1"))?.title).toBe("");
    expect(await visit(signer(hedged))).toEqual({ repeats: false });
    expect((await get("hands", "raise-1"))?.title).toBe("Words 1");
  });

  test("a copy that opened proves the answer: no second question at the raise", async () => {
    start();
    const { master } = await visit(mine);
    await put("hands", record(1, { turn: 1 }));
    await provenKeys(by);
    await put("hands", record(2, { turn: 1 }));
    expect((await unlock(chain, core, raiser.address, mine, SURE)).ok && unlockedFor(chain, core, raiser.address)).toEqual({ master: master!, turn: 1, repeats: true });
    expect(heard).toEqual(["text"]);
    await visit(mine);
    expect([(await get("hands", "raise-1"))?.title, (await get("hands", "raise-2"))?.title]).toEqual(["Words 1", "Words 2"]);
    expect(await visit(mine)).not.toHaveProperty("once");
  });

  test("an account's keys are given to the store in one moment, on every way in: what it opened a moment ago is never locked in between", async () => {
    fresh();
    const chain = 31391;
    const by = ownerKey(chain, core, raiser.address);
    const changes: string[] = [];
    const titles: Promise<string | undefined>[] = [];
    const off = onStoreKeys((change) => {
      changes.push(change);
      if (change !== "left") titles.push(get("hands", "one-moment").then((hand) => hand?.title));
    });
    try {
      // Heard once, the account seals with the device's key.
      const outcome = await unlock(chain, core, raiser.address, keyOf(raiser));
      expect(outcome.ok && outcome.unlocked.once).toBe(true);
      expect(changes).toEqual(["first"]);
      await put("hands", { intent: "one-moment", raiser: raiser.address.toLowerCase(), chainId: chain, core, book: "0x0123456789abcdef", n: 0, mode: "hidden", title: "Who knows a quiet flat?", handId: "7" });
      titles.length = 0;
      // Borne out, it goes over to its own key.
      await provenKeys(by);
      expect(changes).toEqual(["first", "more"]);
      expect(await Promise.all(titles)).toEqual(["Who knows a quiet flat?"]);
      // On the next visit too.
      forgetAccount(raiser.address);
      expect((await unlock(chain, core, raiser.address, keyOf(raiser))).ok).toBe(true);
      expect(changes).toEqual(["first", "more", "left", "first"]);
      expect(await Promise.all(titles)).toEqual(["Who knows a quiet flat?", "Who knows a quiet flat?"]);
    } finally {
      off();
    }
  });

  test("an account's key that is in the store already, given once more, tells nobody: nothing is read again for it", async () => {
    fresh();
    const by = ownerKey(31392, core, raiser.address);
    const changes: string[] = [];
    const off = onStoreKeys((change) => changes.push(change));
    try {
      // An account with no key of its own to derive has the device's, and a visit gives that one again.
      setStoreKey(by, await deviceStoreKey(by));
      expect(await takeDeviceStoreKey(by)).toBe(true);
      setStoreKey(by, await deviceStoreKey(by));
      expect(changes).toEqual(["first"]);
      const earlier = await importStoreKey(`0x${"05".repeat(32)}`);
      setStoreKey(by, await deviceStoreKey(by), [earlier]);
      setStoreKey(by, await deviceStoreKey(by), [earlier]);
      expect(changes).toEqual(["first", "more"]);
    } finally {
      off();
    }
  });

  test("a device with Hands from the first form asks for it once, and each Hand has the master it was made from", async () => {
    start();
    const first = await masterOf(await raiser.signTypedData(keysTypedData(chain, core, raiser.address)), { chainId: chain, core, raiser: raiser.address });
    setStoreKey(by, await importStoreKey(await storeKeyOf(first)));
    await put("hands", record(1));
    await keepMark(raiser.address, by, await keysMarkOf(first));
    await setRepeats(raiser.address, true);
    const now = await visit(mine);
    expect(heard).toEqual(["text", "typed"]);
    expect(now).toEqual({ master: now.master!, turn: 1, repeats: true, earlier: { 0: first } });
    expect(now.master).not.toBe(first);
    expect((await get("hands", "raise-1"))?.title).toBe("Words 1");
    expect([masterFor(now, {}), masterFor(now, { turn: 1 }), masterFor(now, { turn: 2 })]).toEqual([first, now.master, undefined]);
    expect(await visit(mine)).toEqual(now);
    expect(heard).toEqual(["text", "typed", "text"]);
  });

  test("a first form that is not the one this device knows gives no master", async () => {
    start();
    await put("hands", record(1));
    await keepMark(raiser.address, by, `0x${"7".repeat(32)}`);
    await setRepeats(raiser.address, true);
    expect(await visit(mine)).toEqual({ repeats: false, changed: true });
  });

  test("later keys: the earlier ones open what they sealed, this device asks for the later turn alone, and never goes back", async () => {
    start();
    const signed = { chainId: chain, core, raiser: raiser.address };
    const one = await visit(mine, SURE);
    await put("hands", record(1, { turn: 1 }));
    const two = await askTurn(signed, 2, mine);
    if (!two.ok) throw new Error(two.reason);
    expect(two.master).not.toBe(one.master);
    expect(await enterTurn(signed, 2, two.master, `0x${"5".repeat(130)}`)).toBe(true);
    expect(await enterTurn(signed, 2, two.master, `0x${"5".repeat(130)}`)).toBe(false);
    await put("hands", record(2, { turn: 2 }));
    heard.length = 0;
    const next = await visit(mine);
    expect(next).toEqual({ master: two.master, turn: 2, repeats: true, earlier: { 1: one.master! } });
    expect(heard).toEqual(["text"]);
    expect([(await get("hands", "raise-1"))?.title, (await get("hands", "raise-2"))?.title]).toEqual(["Words 1", "Words 2"]);
    // The earlier master alone opens nothing of what came after.
    forgetAccount(raiser.address);
    setStoreKey(by, await importStoreKey(await storeKeyOf(one.master!)));
    expect([(await get("hands", "raise-1"))?.title, (await get("hands", "raise-2"))?.title]).toEqual(["Words 1", ""]);
  });
});

describe("the account leaving while its keys are made", () => {
  afterEach(() => setWho(undefined));

  test("a logout that lands while the confirmation is answered puts nothing back: no master, no store key, the words stay sealed", async () => {
    fresh();
    const chain = 31342;
    const signAs = keyOf(raiser);
    expect((await unlock(chain, core, raiser.address, signAs)).ok).toBe(true);
    await put("hands", { intent: "raise-9", raiser: raiser.address.toLowerCase(), chainId: chain, core: core.toLowerCase(), book: "0x0123456789abcdef", n: 0, mode: "hidden", title: "Who has a bike pump?", hand: handKey(chain, core, 9n), handId: "9" });
    forgetAccount(raiser.address);

    setWho(raiser.address);
    // The answer is in hand when Log out is pressed.
    const outcome = await unlock(chain, core, raiser.address, signer(async (asked) => {
      const signed = answer(await signs(raiser, asked));
      setWho(undefined);
      return signed;
    }));
    expect(outcome.ok).toBe(false);
    expect(unlockedFor(chain, core, raiser.address)).toBeUndefined();
    expect(storeKeyOwners()).not.toContain(ownerKey(chain, core, raiser.address));
    expect((await get("hands", "raise-9"))?.title).toBe("");
    // Not remembered as refused: back in, the lock opens by itself as usual.
    expect(unlockRefusedFor(chain, core, raiser.address)).toBe(false);

    setWho(raiser.address);
    expect((await unlock(chain, core, raiser.address, signAs)).ok).toBe(true);
    expect((await get("hands", "raise-9"))?.title).toBe("Who has a bike pump?");
  });

  test("an account known to answer differently is given the device's key without a question: its raise reads back open, and is sealed once it leaves", async () => {
    fresh();
    const chain = 31343;
    await setRepeats(raiser.address, false);
    setWho(raiser.address);
    await openKeptStore(chain, core, raiser.address);
    expect(storeKeyOwners()).toContain(ownerKey(chain, core, raiser.address));
    expect(unlockedFor(chain, core, raiser.address)).toBeUndefined();
    await put("hands", { intent: "raise-10", raiser: raiser.address.toLowerCase(), chainId: chain, core: core.toLowerCase(), book: "0x0123456789abcdef", n: 0, mode: "hidden", title: "Who can fix a zip?", hand: handKey(chain, core, 10n), handId: "10" });
    expect((await get("hands", "raise-10"))?.title).toBe("Who can fix a zip?");

    setWho(undefined);
    const closed = await get("hands", "raise-10");
    expect(closed?.title).toBe("");
    expect(closed?.sealed).toBeDefined();
  });
});

describe("keys of an account's own: a passkey of this site, or a key file", () => {
  // A passkey as the browser would give it: one PRF answer per passkey and input, and the person may say no.
  function fakePasskeys() {
    const made = new Map<Hex, Uint8Array>();
    let no = false;
    let asks = 0;
    const answerOf = async (id: Hex, salt: Hex): Promise<Hex> => {
      const key = await crypto.subtle.importKey("raw", new Uint8Array(made.get(id)!), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      return bytesToHex(new Uint8Array(await crypto.subtle.sign("HMAC", key, new Uint8Array(hexToBytes(salt)))));
    };
    const port: PasskeyPort = {
      async make(signed) {
        if (no) return { ok: false, reason: "rejected" };
        const id = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
        made.set(id, crypto.getRandomValues(new Uint8Array(32)));
        return { ok: true, id, secret: await answerOf(id, passkeySaltOf(signed)) };
      },
      async ask(signed, id) {
        asks++;
        if (no) return { ok: false, reason: "rejected" };
        const which = id ?? [...made.keys()][0];
        if (!which || !made.has(which)) return { ok: false, reason: "failed" };
        return { ok: true, id: which, secret: await answerOf(which, passkeySaltOf(signed)) };
      },
    };
    return { port, sayNo: (on: boolean) => (no = on), asks: () => asks };
  }

  let n = 0;
  const differs = async (): Promise<TypedOutcome> => answer(`0x${(++n).toString(16).padStart(2, "0").repeat(65)}` as Hex);
  const fixed = `0x${raiser.address.slice(2).toLowerCase().padStart(64, "0")}${"00".repeat(32)}01` as Hex;
  const notKey = always(fixed);

  test("an account whose answers differ makes a passkey: a master from it, the same on the next visit, and the account is not asked again", async () => {
    fresh();
    const chain = 31351;
    const passkeys = fakePasskeys();
    let walletAsked = 0;
    const wallet = signer(async () => (walletAsked++, differs()));
    expect(await unlock(chain, core, raiser.address, wallet, { passkeys: passkeys.port })).toEqual({ ok: true, unlocked: { repeats: true, notKey: true } });
    expect(walletAsked).toBe(1);
    const made = await makePasskey(chain, core, raiser.address, "aHand 0xf39F…2266", passkeys.port);
    expect(made.ok && made.unlocked.own).toBe("passkey");
    const master = made.ok ? made.unlocked.master : undefined;
    expect(master).toMatch(/^0x[0-9a-f]{64}$/);
    expect(unlockedFor(chain, core, raiser.address)?.master).toBe(master);
    expect((await ownKeyHere(chain, core, raiser.address))?.way).toBe("passkey");

    // The tab closes; next visit the passkey is asked, not the account.
    forgetAccount(raiser.address);
    const again = await unlock(chain, core, raiser.address, wallet, { passkeys: passkeys.port });
    expect(again.ok && again.unlocked.master).toBe(master);
    expect(walletAsked).toBe(1);
    expect(passkeys.asks()).toBe(1);
    // Nothing of the secret is kept: the device holds the credential's id and a mark.
    const book = await bookOf(raiser.address);
    expect(JSON.stringify(book)).not.toContain(master!.slice(2, 20));
  });

  test("a passkey's no leaves the lock, and the account is not asked in its place", async () => {
    fresh();
    const chain = 31352;
    const passkeys = fakePasskeys();
    let walletAsked = 0;
    const wallet = signer(async () => (walletAsked++, differs()));
    await unlock(chain, core, raiser.address, wallet, { passkeys: passkeys.port });
    expect((await makePasskey(chain, core, raiser.address, "label", passkeys.port)).ok).toBe(true);
    forgetAccount(raiser.address);
    passkeys.sayNo(true);
    expect(await unlock(chain, core, raiser.address, wallet, { passkeys: passkeys.port })).toEqual({ ok: false, reason: "rejected" });
    expect(walletAsked).toBe(1);
    expect(unlockRefusedFor(chain, core, raiser.address)).toBe(true);
  });

  test("only an account with no master of its own may make one, and only once", async () => {
    fresh();
    const chain = 31353;
    const passkeys = fakePasskeys();
    // Not unlocked yet: nothing is made.
    expect(await makePasskey(chain, core, raiser.address, "label", passkeys.port)).toEqual({ ok: false, reason: "keyed" });
    // A plain key's account: its keys come from its confirmation.
    await unlock(chain, core, raiser.address, keyOf(raiser), { passkeys: passkeys.port });
    expect(await makePasskey(chain, core, raiser.address, "label", passkeys.port)).toEqual({ ok: false, reason: "keyed" });
    expect(await makeKeyFile(chain, core, raiser.address)).toEqual({ ok: false, reason: "keyed" });
    // A smart account's fixed answer: it may, once.
    const other = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d").address;
    await unlock(chain, core, other, notKey, { passkeys: passkeys.port });
    expect((await makePasskey(chain, core, other, "label", passkeys.port)).ok).toBe(true);
    expect(await makePasskey(chain, core, other, "label", passkeys.port)).toEqual({ ok: false, reason: "keyed" });
  });

  test("a key file made on one device opens the same keys on another, and the other device then opens them by itself", async () => {
    fresh();
    const chain = 31354;
    await unlock(chain, core, raiser.address, notKey);
    const made = await makeKeyFile(chain, core, raiser.address);
    expect(made.ok && made.unlocked.own).toBe("file");
    const master = made.ok ? made.unlocked.master : undefined;
    const line = keyFileLineFor(chain, core, raiser.address)!;
    expect(line).toMatch(/^aHand-key\/1 31354 /);

    // Another device: a store of its own, nothing known about the account.
    fresh();
    forgetAccount(raiser.address);
    expect(keyFileLineFor(chain, core, raiser.address)).toBeUndefined();
    // Not before the account is heard on this device: it might be one that makes its own keys.
    expect(await openWithKeyFile(chain, core, raiser.address, line)).toEqual({ ok: false, reason: "keyed" });
    await unlock(chain, core, raiser.address, notKey);
    const opened = await openWithKeyFile(chain, core, raiser.address, `aHand\nwords\n${line}\n`);
    expect(opened.ok && opened.unlocked.master).toBe(master);
    // Next visit on that device: the device keeps the file's secret, so the account is not asked.
    forgetAccount(raiser.address);
    let walletAsked = 0;
    const again = await unlock(chain, core, raiser.address, always(fixed, () => walletAsked++));
    expect(again.ok && again.unlocked.master).toBe(master);
    expect(walletAsked).toBe(0);
  });

  test("a key file of another account, chain or key is refused, and a damaged one is not a key file", async () => {
    fresh();
    const chain = 31355;
    await unlock(chain, core, raiser.address, notKey);
    const made = await makeKeyFile(chain, core, raiser.address);
    expect(made.ok).toBe(true);
    const line = keyFileLineFor(chain, core, raiser.address)!;
    const other = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d").address;
    expect(await openWithKeyFile(chain, core, other, line)).toEqual({ ok: false, reason: "other-account" });
    expect(await openWithKeyFile(chain + 1, core, raiser.address, line)).toEqual({ ok: false, reason: "other-account" });
    expect(await openWithKeyFile(chain, core, raiser.address, line.slice(0, -1) + (line.endsWith("0") ? "1" : "0"))).toEqual({ ok: false, reason: "bad-file" });
    // Another key file for the same account (made elsewhere): not the one this device opens with.
    const elsewhere = keyFileLine(newOwnSecret(), { chainId: chain, core, raiser: raiser.address });
    expect(await openWithKeyFile(chain, core, raiser.address, elsewhere)).toEqual({ ok: false, reason: "other-key" });
  });

  test("a key file opens an account a passkey opens here, without taking the passkey's place or leaving its secret on the device", async () => {
    fresh();
    const chain = 31356;
    const passkeys = fakePasskeys();
    await unlock(chain, core, raiser.address, notKey, { passkeys: passkeys.port });
    const made = await makePasskey(chain, core, raiser.address, "label", passkeys.port);
    const line = keyFileLineFor(chain, core, raiser.address)!;
    forgetAccount(raiser.address);
    // The passkey says no this time; the key file opens the same keys.
    passkeys.sayNo(true);
    expect((await unlock(chain, core, raiser.address, notKey, { passkeys: passkeys.port })).ok).toBe(false);
    passkeys.sayNo(false);
    await unlock(chain, core, raiser.address, notKey, { passkeys: passkeys.port });
    forgetAccount(raiser.address);
    expect(await openWithKeyFile(chain, core, raiser.address, line)).toEqual({ ok: false, reason: "keyed" });
    const opened = await (async () => {
      // Unlocked by the passkey: a key file of the same master may open it too.
      await unlock(chain, core, raiser.address, notKey, { passkeys: passkeys.port });
      return openWithKeyFile(chain, core, raiser.address, line);
    })();
    const master = made.ok ? made.unlocked.master : undefined;
    expect(master).toMatch(/^0x[0-9a-f]{64}$/);
    expect(opened.ok && opened.unlocked.master).toBe(master);
    expect(opened.ok && opened.unlocked.own).toBe("passkey");
    expect((await ownKeyHere(chain, core, raiser.address))?.way).toBe("passkey");
    forgetAccount(raiser.address);
    passkeys.sayNo(true);
    // Nothing opens by itself: the passkey is asked, and said no.
    expect((await unlock(chain, core, raiser.address, notKey, { passkeys: passkeys.port })).ok).toBe(false);
  });

  test("what the device sealed with its own key before opens beside the passkey's, and what is written after is sealed with the passkey's", async () => {
    fresh();
    const chain = 31357;
    const passkeys = fakePasskeys();
    const hand = handKey(chain, core, 9n);
    await unlock(chain, core, raiser.address, notKey, { passkeys: passkeys.port });
    await put("hands", { intent: "raise-9", raiser: raiser.address.toLowerCase(), chainId: chain, core: core.toLowerCase(), book: "0x0123456789abcdef", n: 0, mode: "hidden", title: "Before the passkey", hand, handId: "9" });
    expect((await makePasskey(chain, core, raiser.address, "label", passkeys.port)).ok).toBe(true);
    await put("hands", { intent: "raise-10", raiser: raiser.address.toLowerCase(), chainId: chain, core: core.toLowerCase(), book: "0x0123456789abcdef", n: 1, mode: "hidden", title: "After the passkey", hand: handKey(chain, core, 10n), handId: "10" });
    setWho(raiser.address);
    setWho(undefined);
    expect((await get("hands", "raise-9"))?.title).toBe("");
    expect((await get("hands", "raise-10"))?.title).toBe("");
    expect((await unlock(chain, core, raiser.address, notKey, { passkeys: passkeys.port })).ok).toBe(true);
    expect((await get("hands", "raise-9"))?.title).toBe("Before the passkey");
    expect((await get("hands", "raise-10"))?.title).toBe("After the passkey");
  });
});

describe("a key file someone else made", () => {
  test("never takes the place of the keys an account's own confirmation makes", async () => {
    fresh();
    const chain = 31358;
    const plain = keyOf(raiser);
    const crafted = keyFileLine(newOwnSecret(), { chainId: chain, core, raiser: raiser.address });
    // Not heard yet on this device: refused.
    expect(await openWithKeyFile(chain, core, raiser.address, crafted)).toEqual({ ok: false, reason: "keyed" });
    // Heard: its confirmation makes its keys, so the file is refused, and nothing is kept.
    const own = await unlock(chain, core, raiser.address, plain);
    expect(await openWithKeyFile(chain, core, raiser.address, crafted)).toEqual({ ok: false, reason: "keyed" });
    expect(await ownKeyHere(chain, core, raiser.address)).toBeUndefined();
    forgetAccount(raiser.address);
    const again = await unlock(chain, core, raiser.address, plain);
    const master = own.ok ? own.unlocked.master : undefined;
    expect(master).toMatch(/^0x[0-9a-f]{64}$/);
    expect(again.ok && again.unlocked.master).toBe(master);
  });
});

describe("keys of its own, and the account leaving", () => {
  afterEach(() => setWho(undefined));

  test("a logout that lands while the passkey answers puts nothing back, and the account comes back to its passkey", async () => {
    fresh();
    const chain = 31359;
    const secret = newOwnSecret();
    let leave = false;
    const passkeys: PasskeyPort = {
      make: async () => ({ ok: true, id: "0x01", secret }),
      ask: async () => {
        if (leave) setWho(undefined);
        return { ok: true, id: "0x01", secret };
      },
    };
    const fixed = `0x${raiser.address.slice(2).toLowerCase().padStart(64, "0")}${"00".repeat(32)}01` as Hex;
    setWho(raiser.address);
    await unlock(chain, core, raiser.address, always(fixed), { passkeys });
    expect((await makePasskey(chain, core, raiser.address, "label", passkeys)).ok).toBe(true);
    await put("hands", { intent: "raise-11", raiser: raiser.address.toLowerCase(), chainId: chain, core: core.toLowerCase(), book: "0x0123456789abcdef", n: 0, mode: "hidden", title: "Who has a ladder?", hand: handKey(chain, core, 11n), handId: "11" });
    forgetAccount(raiser.address);

    leave = true;
    expect((await unlock(chain, core, raiser.address, always(fixed), { passkeys })).ok).toBe(false);
    expect(unlockedFor(chain, core, raiser.address)).toBeUndefined();
    expect(storeKeyOwners()).not.toContain(ownerKey(chain, core, raiser.address));
    expect(keyFileLineFor(chain, core, raiser.address)).toBeUndefined();
    expect((await get("hands", "raise-11"))?.title).toBe("");

    leave = false;
    setWho(raiser.address);
    const back = await unlock(chain, core, raiser.address, always(fixed), { passkeys });
    expect(back.ok && back.unlocked.own).toBe("passkey");
    expect((await get("hands", "raise-11"))?.title).toBe("Who has a ladder?");
  });
});

describe("kept unlocks", () => {
  /** A new visit: the tab's memory is gone, and the account comes in again. */
  const visitAgain = async (who: typeof raiser) => {
    setWho(undefined);
    forgetAccount(who.address);
    setWho(who.address);
    for (let i = 0; i < 100 && restoringFor(who.address); i++) await Bun.sleep(10);
  };

  test("an unlock is kept on the device and opens the next visit without a question, store and all", async () => {
    fresh();
    const chain = 31350;
    const asked = { n: 0 };
    const hand = handKey(chain, core, 9n);
    setWho(raiser.address);
    const first = await unlock(chain, core, raiser.address, keyOf(raiser, () => asked.n++));
    expect(first.ok).toBe(true);
    const master = first.ok ? first.unlocked.master : undefined;
    await put("inbox", { id: "0xkept", hand, giveLink: "https://x/#g", firstSeen: 1, words: "the café on the corner" });
    const before = asked.n;

    expect(keptFor(chain, core, raiser.address)).toBe(true);
    await visitAgain(raiser);
    expect(unlockedFor(chain, core, raiser.address)?.master).toBe(master!);
    expect(keptFor(chain, core, raiser.address)).toBe(true);
    expect(asked.n).toBe(before);
    expect((await get("inbox", "0xkept"))?.words).toBe("the café on the corner");
    setWho(undefined);
  });

  test("what is kept is found for its own account, chain and Core only, and gives back the same master", async () => {
    fresh();
    const chain = 31351;
    const other = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
    setWho(raiser.address);
    const outcome = await unlock(chain, core, raiser.address, keyOf(raiser));
    const kept = await keptUnlocksOf(raiser.address);
    expect(kept.map((one) => one.by)).toEqual([ownerKey(chain, core, raiser.address)]);
    expect(kept[0]?.kept.master).toBe(outcome.ok ? outcome.unlocked.master : undefined);
    expect(await keptUnlocksOf(other.address)).toEqual([]);
    setWho(undefined);
  });

  test("a log out takes the account's kept unlock out, and another account's stays", async () => {
    fresh();
    const chain = 31352;
    const other = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
    setWho(other.address);
    expect((await unlock(chain, core, other.address, keyOf(other))).ok).toBe(true);
    setWho(raiser.address);
    expect((await unlock(chain, core, raiser.address, keyOf(raiser))).ok).toBe(true);
    // Another account in this wallet: its unlock does not open for this one.
    expect(unlockedFor(chain, core, other.address)).toBeUndefined();

    await forgetKeptUnlocks(raiser.address);
    await visitAgain(raiser);
    expect(unlockedFor(chain, core, raiser.address)).toBeUndefined();
    await visitAgain(other);
    expect(unlockedFor(chain, core, other.address)?.master).toBeDefined();
    setWho(undefined);
  });

  test("'Ask each visit' takes out every kept unlock and keeps nothing more; back to keeping, what is unlocked now is kept", async () => {
    fresh();
    const chain = 31353;
    setWho(raiser.address);
    expect((await unlock(chain, core, raiser.address, keyOf(raiser))).ok).toBe(true);
    await setAskUnlock(true);
    try {
      expect(await keptUnlocksOf(raiser.address)).toEqual([]);
      expect((await unlock(chain, core, raiser.address, keyOf(raiser))).ok).toBe(true);
      expect(await keptUnlocksOf(raiser.address)).toEqual([]);
      await visitAgain(raiser);
      expect(unlockedFor(chain, core, raiser.address)).toBeUndefined();
      expect((await unlock(chain, core, raiser.address, keyOf(raiser))).ok).toBe(true);
    } finally {
      await setAskUnlock(false);
    }
    expect((await keptUnlocksOf(raiser.address)).length).toBe(1);
    setWho(undefined);
  });

  test("a choice to keep none made in another tab holds here too: nothing is kept, and the screens are not told it is", async () => {
    fresh();
    const chain = 31355;
    setWho(raiser.address);
    await setPref("askUnlock", true);
    try {
      expect((await unlock(chain, core, raiser.address, keyOf(raiser))).ok).toBe(true);
      expect(await keptUnlocksOf(raiser.address)).toEqual([]);
      expect(keptFor(chain, core, raiser.address)).toBe(false);
    } finally {
      await setAskUnlock(false);
    }
    setWho(undefined);
  });

  test("a log out pressed while an unlock is being kept leaves nothing kept", async () => {
    fresh();
    const chain = 31356;
    setWho(raiser.address);
    const unlocking = unlock(chain, core, raiser.address, keyOf(raiser));
    // The log out as the sheet does it, while the confirmation is still being answered and kept.
    await Bun.sleep(1);
    const out = forgetKeptUnlocks(raiser.address);
    setWho(undefined);
    await unlocking;
    await out;
    await Bun.sleep(20);
    expect(await keptUnlocksOf(raiser.address)).toEqual([]);
    expect(keptFor(chain, core, raiser.address)).toBe(false);
    setWho(undefined);
  });

  test("an answer that is not the one this device first saw is not kept: the next visit asks again", async () => {
    fresh();
    const chain = 31354;
    setWho(raiser.address);
    expect((await unlock(chain, core, raiser.address, keyOf(raiser), SURE)).ok).toBe(true);
    await forgetKeptUnlocks(raiser.address);
    forgetAccount(raiser.address);
    setWho(raiser.address);
    // Another key's answer, as a moved or updated signer would give.
    const moved = privateKeyToAccount("0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a");
    const changed = await unlock(chain, core, raiser.address, keyOf(moved));
    expect(changed.ok && changed.unlocked.changed).toBe(true);
    expect(await keptUnlocksOf(raiser.address)).toEqual([]);
    setWho(undefined);
  });

  test("a change of keys is kept with what went before, and an unlock of the turn before opens no visit", async () => {
    fresh();
    const chain = 31357;
    const signed = { chainId: chain, core, raiser: raiser.address };
    const by = ownerKey(chain, core, raiser.address);
    const asked = { n: 0 };
    setWho(raiser.address);
    await unlock(chain, core, raiser.address, keyOf(raiser), SURE);
    const old = (await keptUnlocksOf(raiser.address))[0]!.kept;
    const later = await askTurn(signed, 2, keyOf(raiser));
    expect(later.ok && (await enterTurn(signed, 2, later.master, "0x01"))).toBe(true);
    const opened: number[] = [];
    tellOpenings({ opened: (_signed, session) => void opened.push(session.turn!), forgotten: () => undefined });
    opened.length = 0;
    await visitAgain(raiser);
    const now = unlockedFor(chain, core, raiser.address)!;
    expect(now).toMatchObject({ turn: 2, earlier: { 1: old.master! } });
    expect(masterFor(now, { turn: 1 })).toBe(old.master);
    expect(opened).toEqual([2]);

    // As if another tab had kept the keys of the turn before.
    await keepUnlock(by, old);
    await visitAgain(raiser);
    expect(unlockedFor(chain, core, raiser.address)).toBeUndefined();
    const again = await unlock(chain, core, raiser.address, keyOf(raiser, () => asked.n++), SURE);
    expect(again.ok && again.unlocked.turn).toBe(2);
    expect(asked.n).toBe(1);
    setWho(undefined);
  });

  test("an answer heard once is kept as heard once: a raise asks again, and one that differs is taken out", async () => {
    fresh();
    const chain = 31358;
    const asked = { n: 0 };
    setWho(raiser.address);
    await unlock(chain, core, raiser.address, signer(hedged));
    await visitAgain(raiser);
    expect(unlockedFor(chain, core, raiser.address)).toMatchObject({ once: true, turn: 1 });
    const sure = await unlock(chain, core, raiser.address, signer(async (one) => (asked.n++, hedged(one))), SURE);
    expect(asked.n).toBe(1);
    expect(sure.ok && sure.unlocked.master).toBeUndefined();
    await visitAgain(raiser);
    expect(unlockedFor(chain, core, raiser.address)?.master).toBeUndefined();
    setWho(undefined);
  });

  test("an unlock kept before the text was gives the first form's keys unasked, and stays if the text's answer differs", async () => {
    const chain = 31359;
    const by = ownerKey(chain, core, raiser.address);
    const message = keysTypedData(chain, core, raiser.address);
    const first = await masterOf(await raiser.signTypedData(message), { chainId: chain, core, raiser: raiser.address });
    for (const steady of [true, false]) {
      fresh();
      await setRepeats(raiser.address, true);
      await keepMark(raiser.address, by, await keysMarkOf(first));
      await keepUnlock(by, { master: first, repeats: true });
      await visitAgain(raiser);
      expect(unlockedFor(chain, core, raiser.address)).toBeUndefined();
      const asked: string[] = [];
      const sign = signer(async (one) => (asked.push("text" in one ? "text" : "first form"), steady ? { ...answer(await signs(raiser, one)), kind: "key" } : hedged(one)));
      const outcome = await unlock(chain, core, raiser.address, sign);
      expect(outcome.ok && outcome.unlocked).toMatchObject({ turn: 1, once: true, earlier: { 0: first } });
      const sure = await unlock(chain, core, raiser.address, sign, SURE);
      expect(asked).toEqual(["text", "text"]);
      const kept = (await keptUnlocksOf(raiser.address))[0]!.kept;
      if (steady) {
        expect(sure.ok && sure.unlocked.once).toBeUndefined();
        expect(kept).toMatchObject({ turn: 1, earlier: { 0: first } });
        expect(kept.once).toBeUndefined();
      } else {
        expect(sure.ok && sure.unlocked.changed).toBe(true);
        expect(kept).toEqual({ master: first, repeats: true });
      }
      setWho(undefined);
      forgetAccount(raiser.address);
    }
  });

  test("a second tab that goes over to the same keys keeps the turn it never saw", async () => {
    fresh();
    const chain = 31360;
    const signed = { chainId: chain, core, raiser: raiser.address };
    setWho(raiser.address);
    const other = (await import("./keys.ts?tab=second" as string)) as typeof import("./keys");
    for (const tab of [other, { unlock }]) expect((await tab.unlock(chain, core, raiser.address, keyOf(raiser), SURE)).ok).toBe(true);
    const [second, third] = [await askTurn(signed, 2, keyOf(raiser)), await askTurn(signed, 3, keyOf(raiser))];
    if (!second.ok || !third.ok) throw new Error("not asked");
    await enterTurn(signed, 2, second.master, "0x02");
    await enterTurn(signed, 3, third.master, "0x03");
    expect(await other.enterTurn(signed, 3, third.master, "0x03")).toBe(true);
    await forgetKeptUnlocks(raiser.address);
    await visitAgain(raiser);
    const again = await unlock(chain, core, raiser.address, keyOf(raiser));
    expect(again.ok && again.unlocked.earlier?.[2]).toBe(second.master);
    setWho(undefined);
  });

  test("nothing is kept from the press on 'Log out', whatever opens before the wallet is out", async () => {
    fresh();
    const chain = 31361;
    setWho(raiser.address);
    await unlock(chain, core, raiser.address, keyOf(raiser));
    await forgetKeptUnlocks(raiser.address);
    await provenKeys(ownerKey(chain, core, raiser.address));
    expect(await keptUnlocksOf(raiser.address)).toEqual([]);
    setWho(undefined);
    setWho(raiser.address);
    await unlock(chain, core, raiser.address, keyOf(raiser));
    expect(await keptUnlocksOf(raiser.address)).toHaveLength(1);
    setWho(undefined);
  });

  test("with 'Ask each visit' chosen, an answer that turns out to differ leaves nothing kept", async () => {
    fresh();
    const chain = 31362;
    const by = ownerKey(chain, core, raiser.address);
    const first = await masterOf(await raiser.signTypedData(keysTypedData(chain, core, raiser.address)), { chainId: chain, core, raiser: raiser.address });
    await setRepeats(raiser.address, true);
    await keepMark(raiser.address, by, await keysMarkOf(first));
    await keepUnlock(by, { master: first, repeats: true });
    setWho(raiser.address);
    await unlock(chain, core, raiser.address, signer(hedged));
    await setAskUnlock(true);
    try {
      const sure = await unlock(chain, core, raiser.address, signer(hedged), SURE);
      expect(sure.ok && sure.unlocked.changed).toBe(true);
      expect(await keptUnlocksOf(raiser.address)).toEqual([]);
    } finally {
      await setAskUnlock(false);
    }
    setWho(undefined);
  });
});
