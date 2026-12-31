import { afterEach, describe, expect, test } from "bun:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

import type { Checked, CoreEvent, HandNow } from "../check.ts";
import { MAX_BODY, domainOf, pagesOf, publicDoor, type Doors } from "../http.ts";
import { Bucket, remembered } from "../limits.ts";
import { TELL_MS, teller } from "../tell.ts";
import { boardOf, handAt, keepSaid, MOST, placeKey, saidOf, threadOf, whyHolds, whyNotSaid, whySaid, WHY_MARK, type Talk } from "../talk.ts";
import { keccak256, stringToBytes } from "viem";
import { watcher, type Kept, type Post } from "../watch.ts";

describe("limits", () => {
  test("a bucket gives its size at once, then one every so often, each asker its own", () => {
    let now = 0;
    const bucket = new Bucket(2, 1_000, () => now);
    expect([bucket.take("a"), bucket.take("a"), bucket.take("a"), bucket.take("b")]).toEqual([true, true, false, true]);
    now = 999;
    expect(bucket.take("a")).toBe(false);
    now = 1_000;
    expect([bucket.take("a"), bucket.take("a")]).toEqual([true, false]);
  });

  test("the same question is asked once for a while; an answer that does not last, and a failure, are asked again", async () => {
    let now = 0;
    let asked = 0;
    const ask = remembered(async (question: string) => (asked++, question === "throw" ? Promise.reject(new Error("no")) : question), 100, (answer) => answer !== "busy", 10, () => now);
    expect(await Promise.all([ask("a"), ask("a")])).toEqual(["a", "a"]);
    expect(asked).toBe(1);
    now = 100;
    await ask("a");
    expect(asked).toBe(2);
    await ask("busy");
    await ask("busy");
    expect(asked).toBe(4);
    await ask("throw").catch(() => undefined);
    await ask("throw").catch(() => undefined);
    expect(asked).toBe(6);
  });
});

describe("the watcher", () => {
  const post = (handId: string, more: Partial<Post> = {}): Post => ({ handId, cid: `cid${handId}`, link: "", state: "open", expiry: 1_000, ...more });
  function world(kept: Kept, start: { block: bigint; time?: number }) {
    const w = { block: start.block, time: start.time ?? 0, events: [] as (CoreEvent & { at: bigint })[], hands: {} as Record<string, HandNow>, calls: [] as string[], closed: [] as string[], closes: true };
    const hands = {
      latest: async () => ({ number: w.block, timestamp: w.time }),
      now: async (handId: string) => (w.calls.push(`now ${handId}`), w.hands[handId] ?? { state: "open" as const, expiry: 1_000, block: String(w.block) }),
      events: async (from: bigint, to: bigint) => (w.calls.push(`events ${from}-${to}`), w.events.filter(({ at }) => at >= from && at <= to)),
    };
    const watch = watcher(hands, kept, async (closing, now) => (w.closed.push(`${closing.handId} ${now.state}`), w.closes), () => undefined);
    return { w, watch };
  }
  const thanked: HandNow = { state: "thanked", expiry: 1_000, block: "9" };

  test("a thanked Hand's post is closed once, though the RPC names the event before its state shows it", async () => {
    const kept: Kept = { posts: { a: post("1"), b: post("2") }, lastBlock: "100" };
    const { w, watch } = world(kept, { block: 110n });
    w.events.push({ handId: "1", event: "Thanked", at: 105n });
    await watch.round();
    expect(w.closed).toEqual([]);
    w.hands["1"] = thanked;
    await watch.round();
    await watch.round();
    expect(w.closed).toEqual(["1 thanked"]);
    expect(kept.posts.a!.state).toBe("thanked");
    expect(kept.posts.b!.state).toBe("open");
  });

  test("a node that never read Core starts at the latest block and reads on from there", async () => {
    const kept: Kept = { posts: { a: post("1") } };
    const { w, watch } = world(kept, { block: 100n });
    await watch.round();
    expect(kept.lastBlock).toBe("100");
    w.block = 105n;
    w.events.push({ handId: "1", event: "Thanked", at: 103n });
    w.hands["1"] = thanked;
    await watch.round();
    expect(w.calls).toEqual(["events 101-105", "now 1"]);
    expect(w.closed).toEqual(["1 thanked"]);
  });

  test("a post that could not be closed is tried again", async () => {
    const kept: Kept = { posts: { a: post("1") }, lastBlock: "100" };
    const { w, watch } = world(kept, { block: 110n });
    w.events.push({ handId: "1", event: "Thanked", at: 105n });
    w.hands["1"] = thanked;
    w.closes = false;
    await watch.round();
    expect(kept.posts.a!.state).toBe("open");
    w.closes = true;
    await watch.round();
    expect(w.closed).toEqual(["1 thanked", "1 thanked"]);
    expect(kept.posts.a!.state).toBe("thanked");
  });

  test("time runs out by the chain's clock; an extended Hand stays; a thank after that still closes", async () => {
    const kept: Kept = { posts: { a: post("1"), b: post("2") }, lastBlock: "100" };
    const { w, watch } = world(kept, { block: 110n, time: 1_000 });
    w.events.push({ handId: "2", event: "Extended", expiry: 5_000, at: 101n });
    w.hands["1"] = { state: "expired", expiry: 1_000, block: "110" };
    await watch.round();
    expect(w.closed).toEqual(["1 expired"]);
    expect(kept.posts.b).toMatchObject({ state: "open", expiry: 5_000 });
    w.block = 120n;
    w.events.push({ handId: "1", event: "Refunded", at: 115n });
    w.hands["1"] = { state: "refunded", expiry: 1_000, block: "115" };
    await watch.round();
    expect(w.closed).toEqual(["1 expired", "1 refunded"]);
  });

  test("after a long stop it reads the open Hands, not every block missed", async () => {
    const kept: Kept = { posts: { a: post("1"), done: post("3", { state: "thanked" }), gone: post("4", { state: "removed" }) }, lastBlock: "100" };
    const { w, watch } = world(kept, { block: 1_000_000n });
    w.hands["1"] = thanked;
    await watch.round();
    expect(w.calls).toEqual(["now 1"]);
    expect(w.closed).toEqual(["1 thanked"]);
    expect(kept.lastBlock).toBe("1000000");
  });

  test("a short gap is read in windows of 200 blocks, and a post just taken is read once", async () => {
    const kept: Kept = { posts: { a: post("1") }, lastBlock: "100" };
    const { w, watch } = world(kept, { block: 450n });
    watch.added("a");
    await watch.round();
    await watch.round();
    expect(w.calls).toEqual(["events 101-300", "events 301-450", "now 1"]);
  });
});

const talk = (more: Partial<Talk> = {}): Talk => ({
  posts: {
    "84532/0xc0/1": { handId: "1", cid: "QmOne", link: "https://site.example/AbCdEfGhIjKl", address: "/1?d=x", state: "open" },
    "84532/0xc0/2": { handId: "2", cid: "QmTwo", link: "https://site.example/2?d=y#zz", address: "/2?d=y", state: "open" },
    "84532/0xc0/3": { handId: "3", cid: "QmOver", link: "https://site.example/3?d=z", address: "/3?d=z", state: "thanked" },
    "84532/0xc0/4": { handId: "4", cid: "QmOut", link: "https://site.example/4?d=z", address: "/4?d=z", state: "removed" },
  },
  comments: { QmOne: [{ id: "a", publication: { content: "hi" }, raiser: "0x1" }, { id: "b", publication: { content: "rude" }, gone: true }], QmOver: [{ id: "c", publication: {} }] },
  ...more,
});

describe("the board and its comments", () => {
  test("the board is the open Hands, the newest first, with what is still said under them", () => {
    expect(boardOf(talk())).toEqual([
      { hand: "84532/0xc0/2", post: "QmTwo", link: "/2?d=y#zz", address: "/2?d=y", comments: 0 },
      { hand: "84532/0xc0/1", post: "QmOne", link: "/AbCdEfGhIjKl", address: "/1?d=x", comments: 1 },
    ]);
  });

  test("the thanked Hands are given apart from the open ones, and one taken out is in neither", () => {
    expect(boardOf(talk(), "thanked")).toEqual([{ hand: "84532/0xc0/3", post: "QmOver", link: "/3?d=z", address: "/3?d=z", comments: 1 }]);
  });

  test("a thread is read while its post stands, and written while its Hand is open and the keeper lets it", () => {
    expect(threadOf(talk(), "84532/0xc0/1")).toEqual({ listed: true, post: "QmOne", open: true, comments: [{ id: "a", publication: { content: "hi" }, raiser: "0x1" }] });
    expect(threadOf(talk(), "84532/0xc0/3")).toMatchObject({ listed: true, open: false, comments: [{ id: "c" }] });
    expect(threadOf(talk({ quiet: true }), "84532/0xc0/1")).toMatchObject({ open: false });
    for (const other of ["84532/0xc0/4", "84532/0xc0/9", "", "constructor"]) expect(threadOf(talk(), other)).toEqual({ listed: false });
  });

  test("a comment is words alone, short, under an open Hand's post", () => {
    const why = (more: Record<string, unknown>, kept = talk()) => whyNotSaid(kept, { postCid: "QmOne", content: "ok", ...more });
    expect(why({})).toBeUndefined();
    expect(why({ postCid: "QmNone" })).toBe("no-such-post");
    expect([why({ postCid: "QmOver" }), why({ postCid: "QmOut" }), why({}, talk({ quiet: true }))]).toEqual(["comments-closed", "comments-closed", "comments-closed"]);
    expect([why({ content: " \n" }), why({ content: undefined }), why({ content: "x".repeat(1_001) })]).toEqual(["no-words", "no-words", "too-long"]);
    expect([why({ link: "https://a.example" }), why({ title: "" }), why({ gallery: [] })]).toEqual(["words-only", "words-only", "words-only"]);
    expect(why({}, talk({ comments: { QmOne: Array.from({ length: MOST }, (_, n) => ({ id: String(n), publication: {} })) } }))).toBe("thread-full");
  });

  test("under an ended Hand's post only a 👎's why is taken, proven by its Down; 👎 without a proof is taken nowhere", () => {
    const why = (more: Record<string, unknown>, proven = false, kept = talk()) => whyNotSaid(kept, { postCid: "QmOver", content: `${WHY_MARK}ghosted`, ...more }, proven);
    expect(why({}, true)).toBeUndefined();
    expect(why({})).toBe("down-unproven");
    expect(why({ content: "thanks all" }, false)).toBe("comments-closed");
    expect(why({ postCid: "QmOut" }, true)).toBe("comments-closed");
    expect(why({}, true, talk({ quiet: true }))).toBe("comments-closed");
    expect(whyNotSaid(talk(), { postCid: "QmOne", content: "👎 not proven" })).toBe("down-unproven");
    expect(whyNotSaid(talk(), { postCid: "QmOne", content: "👍 fine" })).toBeUndefined();
    // A mark of format or a space of another kind before the 👎 hides it from nobody.
    for (const lead of ["\u200B", "\u200E", "\u2060", "\uFEFF", "\u00A0", "\u3000 ", "\uFE0F", "\uFE0E", "\u{E0100}", "\u034F", "\u3164", "\uFFA0", "\u115F", "\u1160", "\u2800", "\u0085"]) expect(whyNotSaid(talk(), { postCid: "QmOne", content: `${lead}👎 ghosted` })).toBe("down-unproven");
    expect(handAt(talk(), "QmOver")).toBe("84532/0xc0/3");
    expect(handAt(talk(), "QmNone")).toBeUndefined();
  });

  test("a why holds for the Down of its own Hand whose textHash is the bare hash of the words after the mark", () => {
    const textHash = keccak256(stringToBytes("ghosted"));
    expect(whyHolds({ handId: 3n, textHash }, "84532/0xc0/3", `${WHY_MARK}ghosted`)).toBe(true);
    expect(whyHolds({ handId: 3n, textHash }, "84532/0xc0/3", `${WHY_MARK}ghosted!`)).toBe(false);
    expect(whyHolds({ handId: 4n, textHash }, "84532/0xc0/3", `${WHY_MARK}ghosted`)).toBe(false);
    expect(whyHolds({ handId: 3n, textHash }, "84532/0xc0/3", "ghosted")).toBe(false);
    expect(whyHolds({ handId: 3n, textHash: `0x${"0".repeat(64)}` }, "84532/0xc0/3", WHY_MARK)).toBe(false);
    expect(whyHolds(undefined, "84532/0xc0/3", `${WHY_MARK}ghosted`)).toBe(false);
  });

  test("a 👎's why stands once under its post, however often its words come again", () => {
    const place = { tx: `0x${"ab".repeat(32)}`, log: 2 };
    const kept = talk({ comments: { QmOver: [{ id: "w", publication: {}, down: place }] } });
    expect(whySaid(kept, "QmOver", place)).toBe(true);
    expect(whySaid(kept, "QmOver", { ...place, tx: place.tx.toUpperCase().replace("0X", "0x") })).toBe(true);
    expect(whySaid(kept, "QmOver", { ...place, log: 3 })).toBe(false);
    expect(whySaid(kept, "QmOne", place)).toBe(false);
  });

  test("a copy of a 👎's why that comes while the first is still on its way is the same why again", () => {
    const place = { tx: `0x${"AB".repeat(32)}`, log: 2 };
    const going = new Set([placeKey(place)]);
    expect(whySaid(talk(), "QmOver", place, going)).toBe(true);
    expect(whySaid(talk(), "QmOver", { ...place, tx: place.tx.toLowerCase() }, going)).toBe(true);
    expect(whySaid(talk(), "QmOver", { ...place, log: 3 }, going)).toBe(false);
    expect(whySaid(talk(), "QmOver", place)).toBe(false);
  });

  test("a comment that comes twice is kept once", () => {
    const kept = talk({ comments: undefined });
    for (const _ of [1, 2]) keepSaid(kept, "d", { postCid: "QmTwo", content: "once" });
    expect(kept.comments).toEqual({ QmTwo: [{ id: "d", publication: { postCid: "QmTwo", content: "once" } }] });
    expect(saidOf(kept, "d")?.publication.content).toBe("once");
    expect(saidOf(kept, "e")).toBeUndefined();
  });
});

describe("telling the site of a comment", () => {
  const run = async (statuses: number[], worth = () => true) => {
    const [asked, pauses, lines]: [string[], number[], unknown[]] = [[], [], []];
    const fetch = (async (url: string, init: RequestInit) => {
      asked.push(`${url} ${String(init.body)}`);
      const status = statuses.shift() ?? 200;
      return status === 0 ? Promise.reject(new Error("no answer")) : new Response("{}", { status });
    }) as unknown as typeof globalThis.fetch;
    await teller({ fetch, pause: async (ms) => void pauses.push(ms), log: (...line) => void lines.push(line) })("https://ahand.in/LalDNKuqgY6s", "84532/0xab/62", "QmOne", worth);
    return { asked, pauses, lines };
  };

  test("it names the Hand and the comment to the site the Hand's link is on", async () => {
    const { asked, lines } = await run([200]);
    expect(asked).toEqual(['https://ahand.in/api/notify/commented {"hand":"84532/0xab/62","id":"QmOne"}']);
    expect(lines).toEqual([["told", { status: 200 }]]);
  });

  test("said again while nobody answers, not where the site has no such address, and never of the raiser's own", async () => {
    expect((await run([0, 502, 200])).pauses).toEqual([...TELL_MS]);
    expect((await run([0, 0, 0, 200])).asked).toHaveLength(3);
    expect((await run([404])).asked).toHaveLength(1);
    expect((await run([200], () => false)).asked).toHaveLength(0);
  });
});

describe("the public door", () => {
  let server: Server | undefined;
  afterEach(() => void server?.close());
  const site = "https://site.example";
  const publication = { communityPublicKey: "12D3Koo", title: "A", link: `${site}/AbCdEfGhIjKl`, signature: {} };
  async function open(more: Partial<Doors> = {}, limit?: Bucket) {
    const asked: unknown[] = [];
    server = publicDoor(
      {
        from: pagesOf(site, false),
        community: "12D3Koo",
        paused: () => false,
        check: async (post): Promise<Checked> => (asked.push(post), { ok: true, key: "k", handId: "1", expiry: 1, block: "1", raiser: "0x0000000000000000000000000000000000000001", address: "/1?d=x" }),
        publish: async () => ({ ok: true, cid: "Qm" }),
        say: async (publication, raiser, down) => (asked.push({ publication, raiser, ...(down ? { down } : {}) }), { ok: true, cid: "QmSaid" }),
        board: (state) => boardOf(talk(), state),
        thread: (hand) => threadOf(talk(), hand),
        health: () => ({ ok: true }),
        log: () => undefined,
        ...more,
      },
      limit,
    ).listen(0, "127.0.0.1");
    await new Promise((done) => server!.once("listening", done));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const post = (body: unknown, headers: Record<string, string> = {}) => fetch(`${base}/relay`, { method: "POST", headers: { "content-type": "application/json", origin: site, ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
    const reason = async (answer: Promise<Response>) => [(await answer).status, ((await (await answer).json()) as { reason?: string }).reason];
    return { base, post, reason, asked };
  }

  test("a test site's node hears its neighbours' pages too, a branch's preview; a live site's hears its own alone", () => {
    const test = pagesOf("https://test.ahand.in", true);
    for (const ours of ["https://test.ahand.in", "https://exp-some-branch.ahand.in", "https://www.ahand.in"]) expect(test(ours)).toBe(true);
    for (const other of ["http://exp.ahand.in", "https://ahand.in.example", "https://evilahand.in", "https://a.b.ahand.in", "https://x@y.ahand.in", "https://.ahand.in", "null", ""]) expect(test(other)).toBe(false);
    const live = pagesOf("https://ahand.in", false);
    expect([live("https://ahand.in"), live("https://exp.ahand.in"), live("https://other.in")]).toEqual([true, false, false]);
    expect(pagesOf("https://ahand.in", true)("https://other.in")).toBe(false);
    expect([domainOf("https://test.ahand.in"), domainOf("https://ahand.in"), domainOf("http://127.0.0.1:28402")]).toEqual(["https://ahand.in", undefined, undefined]);
  });

  test("a post goes through, its words to the check, and only the site's pages may read the answer", async () => {
    const { base, post, asked } = await open();
    const answer = await post({ publication });
    expect(answer.status).toBe(201);
    expect(await answer.json()).toEqual({ ok: true, cid: "Qm" });
    expect(answer.headers.get("access-control-allow-origin")).toBe(site);
    expect(asked).toEqual([{ link: publication.link, title: "A", content: "" }]);
    const other = await fetch(`${base}/relay`, { method: "OPTIONS", headers: { origin: "https://other.example" } });
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
    expect((await fetch(`${base}/health`)).status).toBe(200);
  });

  test("what is refused before the chain is read: another community, no post, too large, not JSON, every other path", async () => {
    const { base, post, reason, asked } = await open();
    expect(await reason(post({ publication: { ...publication, communityPublicKey: "12D3Other" } }))).toEqual([422, "other-community"]);
    expect(await reason(post({ publication: { ...publication, title: 5 } }))).toEqual([400, "not-a-post"]);
    expect(await reason(post({}))).toEqual([400, "not-a-post"]);
    expect(await reason(post("{"))).toEqual([400, "not-json"]);
    expect(await reason(post({ publication }, { "content-type": "text/plain" }))).toEqual([415, "not-json"]);
    expect(await reason(post({ publication: { ...publication, content: "x".repeat(MAX_BODY) } }))).toEqual([413, "too-large"]);
    for (const path of ["/moderate", "/posts", "/community", "/"]) expect((await fetch(base + path, { method: "POST" })).status).toBe(404);
    expect(asked).toEqual([]);
  });

  test("the board and a thread are read, a comment goes through with the raiser's mark, each held to a limit", async () => {
    const { base, asked } = await open({}, new Bucket(2, 60_000));
    const read = async (path: string) => (await fetch(base + path, { headers: { origin: site } })).json();
    const board = (await read("/hands")) as { hands: unknown[]; thanked: unknown[] };
    expect([board.hands.length, board.thanked.length]).toEqual([2, 1]);
    expect(await read("/comments?hand=84532%2F0xC0%2F1")).toMatchObject({ listed: true, post: "QmOne" });
    expect(await read("/comments")).toEqual({ listed: false });
    const say = async (body: unknown) => {
      const answer = await fetch(`${base}/comment`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      return [answer.status, ((await answer.json()) as { reason?: string }).reason];
    };
    const comment = { communityPublicKey: "12D3Koo", postCid: "QmOne", content: "hi" };
    const raiser = `0x${"ab".repeat(64)}`;
    expect(await say({ publication: comment, raiser })).toEqual([201, undefined]);
    expect(await say({ publication: { ...comment, communityPublicKey: "other" } })).toEqual([422, "other-community"]);
    expect(await say({ publication: comment })).toEqual([429, "too-many"]);
    expect(asked).toEqual([{ publication: comment, raiser }]);
  });

  test("a comment's 👎 goes to the node with its place, and a place that is not one is dropped", async () => {
    const { base, asked } = await open();
    const say = (body: unknown) => fetch(`${base}/comment`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const comment = { communityPublicKey: "12D3Koo", postCid: "QmOver", content: `${WHY_MARK}ghosted` };
    const tx = `0x${"ab".repeat(32)}`;
    expect((await say({ publication: comment, down: { tx, log: 2 } })).status).toBe(201);
    expect((await say({ publication: comment, down: { tx: "0x12", log: 2 } })).status).toBe(201);
    expect((await say({ publication: comment, down: { tx, log: -1 } })).status).toBe(201);
    expect(asked).toEqual([{ publication: comment, down: { tx, log: 2 } }, { publication: comment }, { publication: comment }]);
  });

  test("the check's reason is told, its detail is not; a chain that does not answer is the node's fault", async () => {
    const refused = await open({ check: async () => ({ ok: false, reason: "title-mismatch", detail: "inside" }) });
    const answer = await refused.post({ publication });
    expect([answer.status, await answer.json()]).toEqual([422, { ok: false, reason: "title-mismatch" }]);
    server!.close();
    const unread = await open({ check: async () => ({ ok: false, reason: "chain-unreachable" }) });
    expect(await unread.reason(unread.post({ publication }))).toEqual([503, "chain-unreachable"]);
    server!.close();
    const broken = await open({ publish: () => Promise.reject(new Error("/secret/path")) });
    expect(await broken.reason(broken.post({ publication }))).toEqual([500, "broken"]);
  });

  test("one address is held to its limit, by what the proxy saw last; paused takes nothing", async () => {
    const { post, reason } = await open({}, new Bucket(1, 60_000));
    const from = (address: string) => reason(post({ publication }, { "x-forwarded-for": address }));
    expect(await from("made-up, 192.0.2.1")).toEqual([201, undefined]);
    expect(await from("another, 192.0.2.1")).toEqual([429, "too-many"]);
    expect(await from("192.0.2.2")).toEqual([201, undefined]);
    server!.close();
    const paused = await open({ paused: () => true });
    expect(await paused.reason(paused.post({ publication }))).toEqual([503, "paused"]);
  });
});
