import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { NostrEvent } from "nostr-tools/pure";

import { MAX_PLACES, MAX_READ, WATCH_KIND, WATCH_SECONDS, WATCH_SPREAD, WRAP_BACKDATE, bellOf, blobUntil, commentsBellOf, joinedMarks, newChatKey, newestOf, openWatch, placeOf, readMark, readWatch, signDeletion, signWatch, storeBlobs, wouldBeSeen, type Watch } from "../src/index.ts";
import { fixtureRelay, freePort, spawnRelay, type RelayProcess } from "./helpers.ts";

const NOW = Math.floor(Date.now() / 1000);
const TO = { via: "farcaster" as const, url: "https://api.farcaster.xyz/v1/frame-notifications", token: "tok-secret", lang: "ru", site: "https://ahand.test" };
// The longest push service address seen so far is Windows' (several hundred characters): the size has room for four of them.
const PUSH = { via: "webpush" as const, endpoint: `https://wns2-par02p.notify.windows.com/w/?token=${"A".repeat(560)}`, p256dh: `B${"a".repeat(86)}`, auth: "c".repeat(22), lang: "en", site: "https://ahand.test" };
const THANKS = { chainId: 84532, core: "0x313469E9EC48AaEAE9470496841c50446E28dB49", handId: "12", signer: "0x1111111111111111111111111111111111111111", dataHash: `0x${"AB".repeat(32)}` };
const watch = (over: Partial<Watch> = {}): Watch => ({ v: 1, role: "raiser", to: [TO], read: [], ...over });
const server = newChatKey();
const dOf = (event: NostrEvent) => event.tags.find((tag) => tag[0] === "d")![1]!;

describe("a watch", () => {
  it("is the watched key's own event, for ninety days at most, opened by its two sides alone and naming nothing in the clear", async () => {
    const key = newChatKey();
    const said = watch({ role: "giver", thanks: THANKS, read: [readMark("AB".repeat(32))] });
    const event = await signWatch(key.secret, server.pub, said, { now: NOW });
    expect([event.kind, `0x${event.pubkey}`]).toEqual([WATCH_KIND, key.pub]);
    expect(event.tags).toEqual([["d", expect.stringMatching(/^[0-9a-f]{64}$/)], ["expiration", expect.stringMatching(/^[0-9]+$/)]]);
    expect(NOW + WATCH_SECONDS - blobUntil(event)!).toBeWithin(0, WATCH_SPREAD);
    expect(NOW - event.created_at).toBeWithin(0, WRAP_BACKDATE);
    expect(openWatch(event, server.secret, key.pub)).toEqual(said);
    expect(openWatch(event, key.secret, server.pub)).toEqual(said);
    expect(openWatch(event, newChatKey().secret, key.pub)).toBeUndefined();
    expect(JSON.stringify(event)).not.toMatch(/tok-secret|farcaster|ahand/);
  });

  it("stands in one place whatever it says and whichever server it is for, and in another for another key", async () => {
    const key = newChatKey();
    const first = await signWatch(key.secret, server.pub, watch(), { now: NOW });
    const empty = await signWatch(key.secret, newChatKey().pub, undefined, { now: NOW, after: first });
    expect(dOf(empty)).toBe(dOf(first));
    expect(empty.content).toBe("");
    expect(openWatch(empty, server.secret, key.pub)).toBeUndefined();
    expect(dOf(await signWatch(newChatKey().secret, server.pub, watch(), { now: NOW }))).not.toBe(dOf(first));
  });

  it("ties none of a person's keys together: neither its time, its end nor its size says who wrote it, or when", async () => {
    const full = { role: "giver" as const, thanks: THANKS, read: Array.from({ length: MAX_READ }, () => "ab".repeat(8)), said: undefined };
    const said = [watch(), watch({ role: "giver", thanks: THANKS }), watch({ to: Array.from({ length: MAX_PLACES }, () => TO), read: full.read }), watch({ to: [PUSH] }), watch({ ...full, to: Array.from({ length: MAX_PLACES }, () => PUSH) })];
    const burst = await Promise.all(Array.from({ length: 12 }, (_, n) => signWatch(newChatKey().secret, server.pub, said[n % said.length], { now: NOW })));
    expect(new Set(burst.map((event) => event.created_at)).size).toBeGreaterThan(9);
    for (const end of [(event: NostrEvent) => blobUntil(event), (event: NostrEvent) => blobUntil(event)! - event.created_at]) expect(new Set(burst.map(end)).size).toBeGreaterThan(9);
    expect(new Set(burst.map((event) => event.content.length)).size).toBe(1);

    const key = newChatKey();
    const first = await signWatch(key.secret, server.pub, watch(), { now: NOW });
    const later = await signWatch(key.secret, server.pub, watch({ read: ["ab".repeat(8)] }), { now: NOW + 5 * 24 * 3600, after: first });
    expect([later.created_at, blobUntil(later)]).toEqual([first.created_at + 1, blobUntil(first)]);
    // Near its end it starts again, and still takes the place of the one before, whatever that one's clock said.
    const end = NOW + 40 * 24 * 3600;
    const anew = await signWatch(key.secret, server.pub, watch(), { now: end, after: later, anew: true });
    expect(end - anew.created_at).toBeWithin(0, WRAP_BACKDATE);
    expect(end + WATCH_SECONDS - blobUntil(anew)!).toBeWithin(0, WATCH_SPREAD);
    const ahead = await signWatch(key.secret, server.pub, watch(), { now: NOW + 10 * 24 * 3600 });
    expect((await signWatch(key.secret, server.pub, watch(), { now: NOW, after: ahead, anew: true })).created_at).toBe(ahead.created_at + 1);
  });

  it("tells a browser's push subscription beside a Farcaster client, each place by its own token or address", async () => {
    const key = newChatKey();
    const both = watch({ to: [TO, PUSH] });
    expect(openWatch(await signWatch(key.secret, server.pub, both, { now: NOW }), server.secret, key.pub)).toEqual(both);
    expect([placeOf(TO), placeOf(PUSH)]).toEqual([TO.token, PUSH.endpoint]);
  });

  it("is refused when it names no place, an unknown way, a raiser's thanks or a thanks in part", async () => {
    const key = newChatKey();
    const bad: unknown[] = [
      watch({ to: [] }),
      watch({ to: [TO, TO, TO, TO, TO] }),
      watch({ to: [{ ...TO, via: "pigeon" } as never] }),
      watch({ to: [null as never] }),
      watch({ to: [{ ...PUSH, endpoint: "http://fcm.googleapis.com/fcm/send/x" }] }),
      watch({ to: [{ ...PUSH, p256dh: "short" }] }),
      watch({ to: [{ ...PUSH, auth: "c".repeat(21) + "=" }] }),
      watch({ to: [{ ...PUSH, endpoint: `https://fcm.googleapis.com/${"x".repeat(1024)}` }] }),
      watch({ to: [{ ...PUSH, site: undefined } as never] }),
      watch({ role: "someone" as never }),
      watch({ thanks: THANKS }),
      watch({ role: "giver", thanks: { ...THANKS, dataHash: "0x12" } }),
      watch({ read: ["words"] }),
      watch({ read: Array.from({ length: MAX_READ + 1 }, () => "ab".repeat(8)) }),
      { ...watch(), v: 2 },
      watch({ said: "" }),
      watch({ role: "giver", said: "QmOne" }),
      "text",
    ];
    for (const one of bad) expect(openWatch(await signWatch(key.secret, server.pub, one as Watch, { now: NOW }), server.secret, key.pub)).toBeUndefined();
  });
});

describe("the id of a notification", () => {
  it("is one for both sides, changes with what was read and not with its order, and is a thanks' own by its transaction", async () => {
    const key = newChatKey();
    const [a, b] = ["aa".repeat(8), "bb".repeat(8)];
    const bell = (read: string[], tx?: string) => bellOf(watch({ read }), server.secret, key.pub, tx);
    expect(await bell([a!, b!])).toBe(await bellOf(watch({ read: [b!, a!] }), key.secret, server.pub));
    expect(new Set([await bell([]), await bell([a!]), await bell([a!, b!]), await bell([], "cd".repeat(32))]).size).toBe(4);
    expect(await bell([a!], "cd".repeat(32))).toBe(await bell([], "cd".repeat(32)));
    expect(await bellOf(watch(), server.secret, newChatKey().pub)).not.toBe(await bell([]));
  });
});

describe("the id of a notification of comments", () => {
  it("changes with the last comment seen, not with what was read, and is never an answer's", async () => {
    const key = newChatKey();
    const bell = (over: Partial<Watch>) => commentsBellOf(watch(over), server.secret, key.pub);
    expect(await bell({ said: "QmOne" })).toBe(await commentsBellOf(watch({ said: "QmOne", read: ["aa".repeat(8)] }), key.secret, server.pub));
    expect(new Set([await bell({}), await bell({ said: "QmOne" }), await bell({ said: "QmTwo" }), await bellOf(watch(), server.secret, key.pub)]).size).toBe(4);
  });
});

describe("two devices' copies", () => {
  it("read together are both's marks, and neither brings back what the other has let go", () => {
    expect(joinedMarks([], ["a"])).toEqual(["a"]);
    expect(joinedMarks(["b", "a"], ["c", "a"])).toEqual(["c", "b", "a"]);
    expect(joinedMarks(["c", "b", "a"], ["c", "a"])).toEqual(["c", "b", "a"]);
    const marks = Array.from({ length: MAX_READ + 1 }, (_, n) => `m${MAX_READ - n}`);
    const [newer, older] = [marks.slice(0, MAX_READ), marks.slice(1)];
    expect(joinedMarks(newer, older)).toEqual(newer);
    expect(joinedMarks(newer, ["long ago"])).toEqual(newer);
    expect(joinedMarks(newer, ["just read", ...older])).toEqual(["just read", ...newer].slice(0, MAX_READ));
  });

  it("would have been seen only when fewer relays are silent than a watch stands on", () => {
    const five = ["a", "b", "c", "d", "e"];
    const answered = (...urls: string[]) => new Map(urls.map((url) => [url, undefined]));
    expect([wouldBeSeen(five, answered("a")), wouldBeSeen(five, answered("a", "b", "c")), wouldBeSeen(five, answered("a", "b", "c", "d"))]).toEqual([false, false, true]);
    expect([wouldBeSeen(["a"], answered()), wouldBeSeen(["a"], answered("a"))]).toEqual([false, true]);
  });
});

describe("a watch on relays", () => {
  let one: RelayProcess;
  let two: RelayProcess;
  beforeAll(async () => {
    [one, two] = [await spawnRelay(freePort()), await spawnRelay(freePort())];
  });
  afterAll(async () => {
    await Promise.all([one?.stop(), two?.stop()]);
  });

  it("is read from every relay, the newest standing over one a relay still has, and nothing a relay forged or that ran out", async () => {
    const key = newChatKey();
    const old = await signWatch(key.secret, server.pub, watch(), { now: NOW });
    const young = await signWatch(key.secret, server.pub, watch({ read: ["ab".repeat(8)] }), { now: NOW, after: old });
    const gone = await signWatch(key.secret, server.pub, watch(), { now: NOW - WATCH_SECONDS });
    expect((await storeBlobs([one.url, two.url], [old])).ok).toBe(true);
    expect((await storeBlobs([two.url], [young])).ok).toBe(true);
    const stranger = await signWatch(newChatKey().secret, server.pub, watch(), { now: NOW });
    const liar = fixtureRelay({
      onMessage(ws, message) {
        if (message[0] !== "REQ") return;
        for (const event of [{ ...young, created_at: NOW + 60 }, stranger, gone]) ws.send(["EVENT", message[1], event]);
        ws.send(["EOSE", message[1]]);
      },
    });
    const silent = fixtureRelay({});
    try {
      const started = Date.now();
      const held = await readWatch([one.url, two.url, liar.url, silent.url, "ws://127.0.0.1:1"], key.pub, { timeoutMs: 1500 });
      expect(Date.now() - started).toBeLessThan(4_000);
      expect([held.get(one.url)?.id, held.get(two.url)?.id, held.has(liar.url), held.get(liar.url), held.has(silent.url)]).toEqual([old.id, young.id, true, undefined, false]);
      expect(newestOf(held.values())?.id).toBe(young.id);
      // The relay is not told whose app asks.
      expect(JSON.stringify(silent.received)).not.toContain("ahand");
    } finally {
      await Promise.all([liar.stop(), silent.stop()]);
    }
  });

  it("is taken back by an empty one in its place, and a relay that heeds a request to delete has nothing left of it", async () => {
    const key = newChatKey();
    const asked = await signWatch(key.secret, server.pub, watch(), { now: NOW });
    const empty = await signWatch(key.secret, server.pub, undefined, { now: NOW, after: asked });
    await storeBlobs([one.url, two.url], [asked]);
    await storeBlobs([one.url], [empty]);
    await storeBlobs([two.url], [signDeletion(key.secret, [asked.id], NOW + 1)]);
    const held = await readWatch([one.url, two.url], key.pub);
    expect([held.get(one.url)?.id, held.get(two.url)]).toEqual([empty.id, undefined]);
  });
});
