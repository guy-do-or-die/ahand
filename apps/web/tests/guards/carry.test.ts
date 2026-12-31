import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";

/**
 * The opened link carried across a social login (link-carry.ts): written only as the page leaves
 * while the login window is open on a screen holding a link, erased on every load and whenever the
 * login ends on the page, used only on the way back from Google, Apple or X within `CARRY_MS`, and
 * never a throw where storage refuses. Run in a happy-dom window, whose session storage stands in
 * for the tab's; the last test hides it behind a getter that throws, as a private window or blocked
 * site data does. The answer typed on /give goes with the link under a second key, for its own Hand
 * only. Of which Hands every link of the tab came from an open list is kept beside them.
 */

const SITE = "http://127.0.0.1:18312";
const LINK = "AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA-carried_text";
const RETURN = "?privy_oauth_code=one-time&privy_oauth_state=st&privy_oauth_provider=google";
const KEY = "ahand-link-carry";
const DRAFT_KEY = "ahand-give-draft";
const T0 = 1_800_000_000_000;
const CORE = "0x65aC000000000000000000000000000000002309";
const HAND = { chainId: 84532, core: CORE, handId: "8" };
const DRAFT = "A long answer, typed before logging in.\nSecond line.";

let carry: typeof import("../../src/link-carry");
let memory: typeof import("../../src/store/memory");
let byList: typeof import("../../src/store/by-list");
const logs: unknown[][] = [];

beforeAll(async () => {
  GlobalRegistrator.register({ url: `${SITE}/` });
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    spyOn(console, method).mockImplementation((...args: unknown[]) => void logs.push(args));
  }
  memory = await import("../../src/store/memory");
  carry = await import("../../src/link-carry");
  byList = await import("../../src/store/by-list");
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

afterEach(() => {
  carry.takeCarriedDraft(HAND); // lets go of a draft a test restored and left
  memory.forget();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

/** Opens `fragment` on `path` as link intake would, with a screen holding it; returns the release. */
function onScreen(path: string, fragment = LINK): () => void {
  window.history.replaceState(null, "", path);
  memory.remember({ before: `${SITE}${path}`, fragment, via: "address" });
  return carry.holdLink();
}

const leave = (target: EventTarget) => target.dispatchEvent(new Event("pagehide"));
const stored = () => sessionStorage.getItem(KEY);

describe("of which Hands every link came from an open list (store/by-list.ts)", () => {
  const seventh = { chainId: 31337, core: "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251", handId: "7" } as const;
  const eighth = { ...seventh, handId: "8" };
  const kept = () => JSON.parse(sessionStorage.getItem("ahand-by-list") ?? "null");
  const name = (hand: { handId: string }) => `31337:${seventh.core.toLowerCase()}:${hand.handId}`;

  /** A link of its own to a Hand, with a new secret each time; `listed` as the list's row opens it. */
  async function linkTo(hand: { handId: string }, listed?: true) {
    const { domain, encodeLive, keyOfSeed, newSeed, toText } = await import("@ahand/sdk");
    const { privateKeyToAddress } = await import("viem/accounts");
    const { LINK_OPTIONS } = await import("../../src/chain/paths");
    const seed = newSeed();
    const terms = { handId: BigInt(hand.handId), raiser: seventh.core, token: seventh.core, rootKey: privateKeyToAddress(keyOfSeed(seed)), payoutGasK: 250, minClaimBps: 7_000, dataHash: `0x${"00".repeat(32)}` } as const;
    const fragment = toText(await encodeLive({ domain: domain(31337, seventh.core), hand: terms, signedShakes: [], seed }, LINK_OPTIONS));
    return { before: `${SITE}/${hand.handId}`, fragment, via: "address", ...(listed ? { listed } : {}) } as const;
  }

  test("a Hand's list is asked only while none of its links came from anywhere else, in any order, and nothing of a link is written", async () => {
    const list = await linkTo(seventh, true);
    const friend = await linkTo(seventh);
    expect(byList.onlyByList(seventh)).toBe(false); // no link opened yet
    memory.remember(list);
    memory.remember(list);
    expect(byList.onlyByList(seventh)).toBe(true);
    expect(byList.onlyByList({ ...seventh, core: seventh.core.toLowerCase() as typeof seventh.core })).toBe(true);
    expect(sessionStorage.length).toBe(1);
    expect(kept()).toEqual({ [name(seventh)]: "list" });
    memory.remember(friend);
    expect(kept()).toEqual({ [name(seventh)]: "sent" });
    memory.remember(list); // the same Hand from the list again
    expect(kept()).toEqual({ [name(seventh)]: "sent" });
    expect(byList.onlyByList(seventh)).toBe(false);
  });

  test("another Hand's link, before or after, says nothing of this one", async () => {
    memory.remember(await linkTo(eighth));
    memory.remember(await linkTo(seventh, true));
    memory.remember(await linkTo({ handId: "9" }));
    expect(byList.onlyByList(seventh)).toBe(true);
    expect(byList.onlyByList(eighth)).toBe(false);
    expect(byList.onlyByList({ ...seventh, chainId: 84532 })).toBe(false);
  });

  test("a pasted or a handed-over link of the Hand, and one in the address bar, are from somewhere else", async () => {
    const { intake } = await import("../../src/link-intake");
    const { fragment } = await linkTo(seventh);
    for (const come of [() => memory.rememberText(`${SITE}/7#${fragment}`), () => memory.rememberText(fragment, "handover"), () => memory.rememberText(fragment.slice(0, -4)), () => (window.history.replaceState({ listed: true }, "", `/7?d=AAEC#${fragment}`), intake())]) {
      sessionStorage.clear();
      memory.remember(await linkTo(seventh, true));
      come();
      expect(byList.onlyByList(seventh)).toBe(false);
    }
  });

  test("after a link that names no Hand no list is asked of any; a short one is waited for, and is one of those when no relay gives it", async () => {
    memory.remember(await linkTo(seventh, true));
    const { makeShortRecords, shortAddressOf } = await import("@ahand/sdk");
    memory.rememberText(shortAddressOf(SITE, makeShortRecords(`/h/#${(await linkTo(seventh)).fragment}`, "bare")).link);
    expect(byList.onlyByList(seventh)).toBe(true);
    byList.noteUnread();
    expect(byList.onlyByList(seventh)).toBe(false);
    for (const before of [`${SITE}/8?d=AAEC`, ""]) {
      sessionStorage.clear();
      memory.remember(await linkTo(seventh, true));
      memory.remember({ before, fragment: LINK, via: "address" });
      memory.remember(await linkTo(seventh, true));
      expect(byList.onlyByList(seventh)).toBe(false);
    }
  });

  test("one carried across a social login says where it came from as before", async () => {
    const list = await linkTo(seventh, true);
    onScreen("/7")();
    sessionStorage.clear();
    memory.remember(list);
    const release = carry.holdLink();
    expect(carry.writeCarry(T0)).toBe(true);
    release();
    memory.forget();
    expect(carry.restoreCarriedLink(true, T0)).toBe(true);
    expect(memory.openedLink()).toEqual(list);
    expect(byList.onlyByList(seventh)).toBe(true);
  });

  test("a storage that is full, or holds something else, asks no list", async () => {
    memory.remember(await linkTo(seventh, true));
    const friend = await linkTo(seventh);
    const full = spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    try {
      memory.remember(friend);
    } finally {
      full.mockRestore();
    }
    expect(byList.onlyByList(seventh)).toBe(false);
    sessionStorage.setItem("ahand-by-list", "yes");
    expect(byList.onlyByList(seventh)).toBe(false);
  });
});

describe("writing: only as the page leaves, only with a link on screen", () => {
  test("the login window open on a screen with a link: leaving writes the link, where it stood and when", () => {
    const release = onScreen("/31337/12?d=AAEC");
    const target = new EventTarget();
    const disarm = carry.armLinkCarry(target);
    expect(stored()).toBeNull(); // opening the window writes nothing
    leave(target);
    const written = JSON.parse(stored()!);
    expect(written).toMatchObject({ before: `${SITE}/31337/12?d=AAEC`, fragment: LINK, via: "address", path: "/31337/12" });
    expect(typeof written.at).toBe("number");
    release();
    disarm();
  });

  test("no link in memory, or no screen holding one: nothing is written", () => {
    const target = new EventTarget();
    const disarm = carry.armLinkCarry(target);
    const release = carry.holdLink();
    leave(target); // a screen that holds, but memory is empty
    expect(stored()).toBeNull();
    release();
    memory.remember({ before: `${SITE}/raise`, fragment: LINK, via: "address" });
    leave(target); // a link in memory, but /raise does not hold it
    expect(stored()).toBeNull();
    expect(carry.writeCarry(T0)).toBe(false);
    disarm();
  });

  test("a release twice takes back only its own hold", () => {
    const a = carry.holdLink();
    const b = carry.holdLink();
    a();
    a();
    memory.remember({ before: `${SITE}/give`, fragment: LINK, via: "address" });
    expect(carry.writeCarry(T0)).toBe(true); // b still holds
    b();
    sessionStorage.clear();
    expect(carry.writeCarry(T0)).toBe(false);
  });

  test("the login ends on the page (in, closed, failed): the key is erased and leaving later writes nothing", () => {
    const release = onScreen("/give");
    const target = new EventTarget();
    const disarm = carry.armLinkCarry(target);
    leave(target);
    expect(stored()).not.toBeNull();
    disarm();
    expect(stored()).toBeNull();
    leave(target);
    expect(stored()).toBeNull();
    disarm(); // twice is harmless
    release();
  });

  test("back from the back-forward cache with memory intact: erased; a plain pageshow keeps it", () => {
    const release = onScreen("/shake");
    const target = new EventTarget();
    const disarm = carry.armLinkCarry(target);
    leave(target);
    target.dispatchEvent(new Event("pageshow"));
    expect(stored()).not.toBeNull();
    target.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    expect(stored()).toBeNull();
    leave(target); // forward to the provider again: written again
    expect(stored()).not.toBeNull();
    disarm();
    release();
  });

  test("without a window there is nothing to arm", () => {
    const disarm = carry.armLinkCarry(undefined);
    expect(() => disarm()).not.toThrow();
  });
});

describe("taking it out: erased on every load, used only on the way back and in time", () => {
  const write = (path: string, at: number) => {
    const release = onScreen(path);
    expect(carry.writeCarry(at)).toBe(true);
    release();
    memory.forget(); // the fresh load forgot it
  };

  test("the way back within CARRY_MS: the link comes back and the key is gone", () => {
    write("/give", T0);
    const taken = carry.takeCarried(true, T0 + carry.CARRY_MS - 1);
    expect(taken).toMatchObject({ fragment: LINK, path: "/give", via: "address", at: T0 });
    expect(stored()).toBeNull();
    expect(carry.takeCarried(true, T0 + 1)).toBeUndefined(); // once only
  });

  test("any other load: erased unused", () => {
    write("/give", T0);
    expect(carry.takeCarried(false, T0 + 1)).toBeUndefined();
    expect(stored()).toBeNull();
  });

  test("older than CARRY_MS, or written in the future: erased unused", () => {
    write("/give", T0);
    expect(carry.takeCarried(true, T0 + carry.CARRY_MS)).toBeUndefined();
    expect(stored()).toBeNull();
    write("/give", T0 + 60_000);
    expect(carry.takeCarried(true, T0)).toBeUndefined();
    expect(stored()).toBeNull();
  });

  test("ten minutes: a social trip with a second factor fits, an abandoned one does not", () => {
    expect(carry.CARRY_MS).toBe(10 * 60_000);
  });

  test("anything else under the key: erased unused", () => {
    for (const junk of ["not json", "null", "{}", JSON.stringify({ before: "", fragment: "", via: "address", path: "/", at: T0 }), JSON.stringify({ before: "", fragment: LINK, via: "address", path: "/#x", at: T0 })]) {
      sessionStorage.setItem(KEY, junk);
      expect(carry.takeCarried(true, T0)).toBeUndefined();
      expect(stored()).toBeNull();
    }
  });
});

describe("restoring on load", () => {
  test("back from Google on a numbered Hand: memory holds the link with its old address, not Privy's code", () => {
    const release = onScreen("/31337/12?d=AAEC");
    carry.writeCarry(T0);
    release();
    memory.forget();
    window.history.replaceState(null, "", `/31337/12${RETURN}`);
    expect(carry.restoreCarriedLink(true, T0 + 30_000)).toBe(true);
    expect(memory.openedLink()).toEqual({ before: `${SITE}/31337/12?d=AAEC`, fragment: LINK, via: "address" });
    expect(memory.addressOf()).not.toContain("privy_oauth");
    expect(window.location.hash).toBe(""); // never back in the address bar
    expect(window.location.search).toBe(RETURN); // Privy's query is left for Privy
    expect(stored()).toBeNull();
  });

  test("a bare link on /h/: it comes back on its own path, which is the Hand view", async () => {
    const router = await import("../../src/router");
    const release = onScreen("/h/");
    carry.writeCarry(T0);
    release();
    memory.forget();
    window.history.replaceState(null, "", `/h/${RETURN}`);
    router.refresh();
    expect(carry.restoreCarriedLink(true, T0 + 1)).toBe(true);
    expect(memory.openedLink()?.fragment).toBe(LINK);
    // Privy's cleanup of its query (3.51.3 `Dr()`, 3.52.0 `Kr()`) wipes the entry's state: the path stays the Hand view.
    window.history.replaceState({}, "", "/h/");
    router.refresh();
    expect(router.placeNow().path).toBe("/h/");
  });

  test("the way back landed on another path: erased unused", () => {
    const release = onScreen("/give");
    carry.writeCarry(T0);
    release();
    memory.forget();
    window.history.replaceState(null, "", `/shake${RETURN}`);
    expect(carry.restoreCarriedLink(true, T0 + 1)).toBe(false);
    expect(memory.openedLink()).toBeUndefined();
    expect(stored()).toBeNull();
  });

  test("the address brought a link of its own: that one stays, the carried one is erased", () => {
    const release = onScreen("/give");
    carry.writeCarry(T0);
    release();
    memory.remember({ before: `${SITE}/give`, fragment: "newer-link", via: "address" });
    window.history.replaceState(null, "", `/give${RETURN}`);
    expect(carry.restoreCarriedLink(true, T0 + 1)).toBe(false);
    expect(memory.openedLink()?.fragment).toBe("newer-link");
    expect(stored()).toBeNull();
  });

  test("not the way back from a social login: erased, nothing restored", () => {
    const release = onScreen("/give");
    carry.writeCarry(T0);
    release();
    memory.forget();
    expect(carry.restoreCarriedLink(false, T0 + 1)).toBe(false);
    expect(memory.openedLink()).toBeUndefined();
    expect(stored()).toBeNull();
  });
});

describe("the answer draft on /give: with the link, for its own Hand, once", () => {
  const draftStored = () => sessionStorage.getItem(DRAFT_KEY);

  /** /give with a link and `text` typed for `hand`; returns the release of both holds. */
  function typing(text: string, hand = HAND): () => void {
    const release = onScreen("/give");
    const releaseDraft = carry.holdDraft(hand, text);
    return () => {
      releaseDraft();
      release();
    };
  }

  /** Written as the page left at `at`, then the fresh load on the way back to /give. */
  function leaveAndReturn(text: string, at = T0, hand = HAND): void {
    const release = typing(text, hand);
    expect(carry.writeCarry(at)).toBe(true);
    release();
    memory.forget();
    window.history.replaceState(null, "", `/give${RETURN}`);
  }

  test("leaving while the login window is open writes the draft beside the link, with its Hand and the same time", () => {
    const release = typing(DRAFT);
    const target = new EventTarget();
    const disarm = carry.armLinkCarry(target);
    expect(draftStored()).toBeNull();
    leave(target);
    const link = JSON.parse(stored()!);
    const written = JSON.parse(draftStored()!);
    expect(written).toEqual({ chainId: 84532, core: CORE.toLowerCase(), handId: "8", text: DRAFT, at: link.at });
    disarm();
    release();
  });

  test("an empty or blank field writes no draft, and erases one left from before", () => {
    sessionStorage.setItem(DRAFT_KEY, "left over");
    const release = typing("  \n ");
    expect(carry.writeCarry(T0)).toBe(true);
    expect(stored()).not.toBeNull();
    expect(draftStored()).toBeNull();
    release();
  });

  test("a draft but no link on screen, or no link in memory: nothing at all is written", () => {
    const releaseDraft = carry.holdDraft(HAND, DRAFT);
    memory.remember({ before: `${SITE}/give`, fragment: LINK, via: "address" });
    expect(carry.writeCarry(T0)).toBe(false); // nothing holds the link
    memory.forget();
    const release = carry.holdLink();
    expect(carry.writeCarry(T0)).toBe(false); // nothing in memory
    expect(stored()).toBeNull();
    expect(draftStored()).toBeNull();
    release();
    releaseDraft();
  });

  test("a released draft is not written; an older release leaves the newer draft held", () => {
    const release = onScreen("/give");
    const first = carry.holdDraft(HAND, "first");
    const second = carry.holdDraft(HAND, "second");
    first();
    carry.writeCarry(T0);
    expect(JSON.parse(draftStored()!).text).toBe("second");
    second();
    carry.writeCarry(T0);
    expect(draftStored()).toBeNull();
    release();
  });

  test("the login ends on the page, or the page comes back from the back-forward cache: the draft is erased with the link", () => {
    const release = typing(DRAFT);
    const target = new EventTarget();
    const disarm = carry.armLinkCarry(target);
    leave(target);
    target.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    expect(stored()).toBeNull();
    expect(draftStored()).toBeNull();
    leave(target);
    expect(draftStored()).not.toBeNull();
    disarm();
    expect(stored()).toBeNull();
    expect(draftStored()).toBeNull();
    release();
  });

  test("the way back to /give within CARRY_MS: the same Hand gets the draft once, and both keys are gone", () => {
    leaveAndReturn(DRAFT);
    expect(carry.restoreCarriedLink(true, T0 + 30_000)).toBe(true);
    expect(stored()).toBeNull();
    expect(draftStored()).toBeNull();
    expect(carry.takeCarriedDraft({ chainId: 84532, core: CORE.toLowerCase(), handId: "8" })).toBe(DRAFT);
    expect(carry.takeCarriedDraft(HAND)).toBeUndefined(); // once only
  });

  test("another Hand (another number, Core or chain): nothing, and the draft is let go", () => {
    for (const other of [
      { ...HAND, handId: "9" },
      { ...HAND, core: "0x0000000000000000000000000000000000000001" },
      { ...HAND, chainId: 8453 },
    ]) {
      leaveAndReturn(DRAFT);
      expect(carry.restoreCarriedLink(true, T0 + 1)).toBe(true);
      expect(carry.takeCarriedDraft(other)).toBeUndefined();
      expect(carry.takeCarriedDraft(HAND)).toBeUndefined();
      memory.forget();
    }
  });

  test("memory moved on to another link before /give took it: nothing", () => {
    leaveAndReturn(DRAFT);
    expect(carry.restoreCarriedLink(true, T0 + 1)).toBe(true);
    memory.remember({ before: `${SITE}/give`, fragment: "another-link", via: "paste" });
    expect(carry.takeCarriedDraft(HAND)).toBeUndefined();

    leaveAndReturn(DRAFT);
    expect(carry.restoreCarriedLink(true, T0 + 1)).toBe(true);
    memory.forget();
    expect(carry.takeCarriedDraft(HAND)).toBeUndefined();
  });

  test("not the way back, too late, another path, or a link in the address: both keys erased, no draft", () => {
    leaveAndReturn(DRAFT);
    expect(carry.restoreCarriedLink(false, T0 + 1)).toBe(false);
    expect(draftStored()).toBeNull();
    expect(carry.takeCarriedDraft(HAND)).toBeUndefined();

    leaveAndReturn(DRAFT);
    expect(carry.restoreCarriedLink(true, T0 + carry.CARRY_MS)).toBe(false);
    expect(draftStored()).toBeNull();
    expect(carry.takeCarriedDraft(HAND)).toBeUndefined();

    leaveAndReturn(DRAFT);
    window.history.replaceState(null, "", `/shake${RETURN}`);
    expect(carry.restoreCarriedLink(true, T0 + 1)).toBe(false);
    expect(draftStored()).toBeNull();
    expect(carry.takeCarriedDraft(HAND)).toBeUndefined();

    leaveAndReturn(DRAFT);
    memory.remember({ before: `${SITE}/give`, fragment: "newer-link", via: "address" });
    expect(carry.restoreCarriedLink(true, T0 + 1)).toBe(false);
    expect(draftStored()).toBeNull();
    expect(carry.takeCarriedDraft(HAND)).toBeUndefined();
  });

  test("a draft with no link beside it, from another write, or not of the written shape: erased unused, the link still comes back", () => {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ ...HAND, core: CORE.toLowerCase(), text: DRAFT, at: T0 }));
    expect(carry.takeCarried(true, T0 + 1)).toBeUndefined();
    expect(draftStored()).toBeNull();

    leaveAndReturn(DRAFT);
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ ...HAND, core: CORE.toLowerCase(), text: DRAFT, at: T0 - 1 }));
    expect(carry.restoreCarriedLink(true, T0 + 1)).toBe(true);
    expect(carry.takeCarriedDraft(HAND)).toBeUndefined();
    memory.forget();

    for (const junk of ["not json", "null", "{}", JSON.stringify({ ...HAND, text: DRAFT, at: T0 }), JSON.stringify({ ...HAND, core: CORE.toLowerCase(), text: "x".repeat(carry.DRAFT_MAX_UNITS + 1), at: T0 }), JSON.stringify({ ...HAND, core: CORE.toLowerCase(), handId: "8a", text: DRAFT, at: T0 })]) {
      leaveAndReturn(DRAFT);
      sessionStorage.setItem(DRAFT_KEY, junk);
      expect(carry.restoreCarriedLink(true, T0 + 1)).toBe(true);
      expect(draftStored()).toBeNull();
      expect(carry.takeCarriedDraft(HAND)).toBeUndefined();
      memory.forget();
    }
  });

  test("the longest draft the fields allow fits: a hook of 280 characters and a gist of 1000, two UTF-16 units each at most", async () => {
    const { MAX_HOOK, MAX_WORDS, draftOf, fromDraft } = await import("../../src/screens/give/flow");
    expect(carry.DRAFT_MAX_UNITS).toBe(2 * (MAX_HOOK + MAX_WORDS) + 1);
    const longest = draftOf("😀".repeat(MAX_HOOK), "😀".repeat(MAX_WORDS));
    leaveAndReturn(longest);
    expect(carry.restoreCarriedLink(true, T0 + 1)).toBe(true);
    expect(fromDraft(carry.takeCarriedDraft(HAND)!)).toEqual({ hook: "😀".repeat(MAX_HOOK), gist: "😀".repeat(MAX_WORDS) });
    expect(fromDraft("typed before the gist was a field")).toEqual({ hook: "typed before the gist was a field", gist: "" });
  });

  test("storage refusing only the draft (full): the link still goes, the field comes back empty", () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
    const real = sessionStorage;
    const full = {
      getItem: (key: string) => real.getItem(key),
      removeItem: (key: string) => real.removeItem(key),
      setItem: (key: string, value: string) => {
        if (key === DRAFT_KEY) throw new Error("QuotaExceededError");
        real.setItem(key, value);
      },
    };
    Object.defineProperty(globalThis, "sessionStorage", { configurable: true, get: () => full });
    try {
      leaveAndReturn(DRAFT);
    } finally {
      if (descriptor) Object.defineProperty(globalThis, "sessionStorage", descriptor);
    }
    expect(draftStored()).toBeNull();
    expect(carry.restoreCarriedLink(true, T0 + 1)).toBe(true);
    expect(carry.takeCarriedDraft(HAND)).toBeUndefined();
  });

  test("refusing to read the link key: the draft key is still erased", () => {
    leaveAndReturn(DRAFT);
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
    const real = sessionStorage;
    const partial = {
      getItem: (key: string) => {
        if (key === KEY) throw new Error("SecurityError");
        return real.getItem(key);
      },
      removeItem: (key: string) => real.removeItem(key),
      setItem: (key: string, value: string) => real.setItem(key, value),
    };
    Object.defineProperty(globalThis, "sessionStorage", { configurable: true, get: () => partial });
    try {
      expect(carry.takeCarried(true, T0 + 1)).toBeUndefined();
    } finally {
      if (descriptor) Object.defineProperty(globalThis, "sessionStorage", descriptor);
    }
    expect(draftStored()).toBeNull();
  });
});

describe("storage that refuses", () => {
  test("a private window or blocked site data: nothing written, nothing restored, nothing thrown", () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      get() {
        throw new Error("SecurityError");
      },
    });
    try {
      const release = onScreen("/give");
      const releaseDraft = carry.holdDraft(HAND, DRAFT);
      const target = new EventTarget();
      const disarm = carry.armLinkCarry(target);
      expect(() => leave(target)).not.toThrow();
      expect(carry.writeCarry(T0)).toBe(false);
      expect(() => disarm()).not.toThrow();
      expect(() => carry.eraseCarry()).not.toThrow();
      releaseDraft();
      release();
      memory.forget();
      expect(carry.takeCarried(true, T0)).toBeUndefined();
      expect(carry.restoreCarriedLink(true, T0)).toBe(false);
      expect(memory.openedLink()).toBeUndefined(); // the old way: open the link once more
      expect(carry.takeCarriedDraft(HAND)).toBeUndefined(); // and type the answer again
    } finally {
      if (descriptor) Object.defineProperty(globalThis, "sessionStorage", descriptor);
    }
  });

  test("nothing of the link or the draft reached the console", () => {
    expect(JSON.stringify(logs).includes(LINK)).toBe(false);
    expect(JSON.stringify(logs).includes("typed before logging in")).toBe(false);
    expect(logs).toEqual([]);
  });
});
