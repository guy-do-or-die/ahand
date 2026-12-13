import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { aHandCoreAbi } from "@ahand/abi";
import { signedWatch, storeBlobs, thanksMaterial, wrapEnvelope, type Hex } from "@ahand/deliver";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { bytesToHex } from "nostr-tools/utils";
import { encodeAbiParameters, encodeEventTopics, getAbiItem, type Address } from "viem";

import { chainThanks, thanksIn, type Thanks } from "../src/chain.ts";
import { checkDetails, sendNote, webhookEventOf } from "../src/farcaster.ts";
import { API, notifyFunction, WATCH_SECONDS, type NotifyConfig } from "../src/notify.ts";
import { indexOf, seal, unseal } from "../src/seal.ts";
import { memoryStore, upstashStore } from "../src/store.ts";
import { WORDS } from "../src/words.ts";
import { fakeClient, spawnRelay, type RelayProcess } from "./helpers.ts";

const SITE = "https://ahand.test";
const CLIENT = "https://api.farcaster.xyz/v1/frame-notifications";
const CORE = "0xA04fBac5B6e3DB6f4a2e077A79452C8C460eb9A7" as Address;
const HAND = { chainId: 84532, core: CORE, handId: "12" };
// The server's clock is this machine's: a gift wrap's own time is (back-dated up to two days from now).
const NOW = Math.floor(Date.now() / 1000);

const keyPair = () => {
  const sk = generateSecretKey();
  return { secret: `0x${bytesToHex(sk)}` as Hex, pub: getPublicKey(sk) };
};

const post = (path: string, body: unknown) => new Request(`${SITE}${API}/${path}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

async function watchBody(secret: Hex, token: string, extra: Partial<Parameters<typeof signedWatch>[2]> = {}, url = `${SITE}${API}/watch`, now = NOW) {
  return signedWatch(url, secret, { to: { via: "farcaster", url: CLIENT, token }, lang: "en", role: "raiser", ...extra }, now);
}

describe("store", () => {
  it("memory: a value lives its time, a claim is taken once", async () => {
    let ms = 0;
    const store = memoryStore(() => ms);
    await store.set("a", "x", 10);
    expect(await store.get("a")).toBe("x");
    expect(await store.claim("c", 5)).toBe(true);
    expect(await store.claim("c", 5)).toBe(false);
    ms = 6_000;
    expect(await store.claim("c", 5)).toBe(true);
    ms = 11_000;
    expect(await store.get("a")).toBeUndefined();
  });

  it("upstash: each operation is one POST of the command, with the token", async () => {
    const calls: { url: string; auth: string | null; body: unknown }[] = [];
    const answers: unknown[] = ["v", "OK", null, 1];
    const store = upstashStore({
      url: "https://db.upstash.io/",
      token: "t0k",
      fetch: (async (url: string, init: RequestInit) => {
        calls.push({ url, auth: new Headers(init.headers).get("authorization"), body: JSON.parse(String(init.body)) });
        return new Response(JSON.stringify({ result: answers.shift() }));
      }) as typeof fetch,
    });
    expect(await store.get("k")).toBe("v");
    expect(await store.claim("k", 9.5)).toBe(true);
    expect(await store.claim("k", 9)).toBe(false);
    await store.del("k");
    expect(calls.map((c) => c.body)).toEqual([["GET", "k"], ["SET", "k", "1", "NX", "EX", 10], ["SET", "k", "1", "NX", "EX", 9], ["DEL", "k"]]);
    expect(calls.every((c) => c.url === "https://db.upstash.io" && c.auth === "Bearer t0k")).toBe(true);
    const failing = upstashStore({ url: "https://db.upstash.io", token: "t", fetch: (async () => new Response(JSON.stringify({ error: "WRONGPASS" }), { status: 401 })) as unknown as typeof fetch });
    await expect(failing.get("k")).rejects.toThrow("upstash: GET failed (401: WRONGPASS)");
    expect(() => upstashStore({ url: "http://db", token: "t" })).toThrow("https");
  });
});

describe("seal", () => {
  it("opens only with the material it was sealed by, and the index is not the material", async () => {
    const sealed = await seal("key-a", "hello");
    expect(await unseal("key-a", sealed)).toBe("hello");
    expect(await unseal("key-b", sealed)).toBeUndefined();
    expect(await unseal("key-a", `${sealed.slice(0, -2)}AA`)).toBeUndefined();
    expect(await seal("key-a", "hello")).not.toBe(sealed);
    const index = await indexOf("key", "key-a");
    expect(index).toMatch(/^[0-9a-f]{64}$/);
    expect(index).not.toBe(await indexOf("thanks", "key-a"));
  });
});

describe("farcaster", () => {
  it("takes notification details only from a known client's https URL", () => {
    expect(checkDetails({ url: CLIENT, token: "abc" })).toEqual({ url: CLIENT, token: "abc" });
    expect(checkDetails({ url: "http://api.farcaster.xyz/v1/x", token: "abc" })).toBeUndefined();
    expect(checkDetails({ url: "https://evil.example/v1/x", token: "abc" })).toBeUndefined();
    expect(checkDetails({ url: "https://api.farcaster.xyz:8443/v1/x", token: "abc" })).toBeUndefined();
    expect(checkDetails({ url: "https://u:p@api.farcaster.xyz/v1/x", token: "abc" })).toBeUndefined();
    expect(checkDetails({ url: CLIENT, token: "" })).toBeUndefined();
    expect(checkDetails({ url: CLIENT, token: "a b" })).toBeUndefined();
    expect(checkDetails({ url: "https://other.client/n", token: "abc" }, ["other.client"])).toEqual({ url: "https://other.client/n", token: "abc" });
  });

  it("reads the client's answer at the top or under result, and as gone only a token refused for itself or its domain", async () => {
    const note = { id: "n1", title: "A title much longer than thirty-two characters", body: "b", targetUrl: `${SITE}/my/raised` };
    const flat = (async () => new Response(JSON.stringify({ successfulTokens: ["a"], invalidTokens: ["b"], rateLimitedTokens: ["c"] }))) as unknown as typeof fetch;
    expect(await sendNote({ url: CLIENT, tokens: ["a", "b", "c"] }, note, flat)).toEqual({ successful: ["a"], invalid: ["b"], rateLimited: ["c"] });
    const { fetch: wrapped, posted } = fakeClient((tokens) => ({ successfulTokens: [], invalidTokens: [], rateLimitedTokens: [], failedTokens: tokens.map((token) => ({ token, reason: token })) }));
    expect(await sendNote({ url: CLIENT, tokens: ["invalid_token", "domain_mismatch"] }, note, wrapped)).toEqual({ successful: [], invalid: ["invalid_token", "domain_mismatch"], rateLimited: [] });
    // A client that still holds a manifest with no webhook URL, or the like: the token may work in a moment.
    for (const reason of ["no_webhook_url", "target_url_mismatch", "unknown"]) expect(await sendNote({ url: CLIENT, tokens: [reason] }, note, wrapped)).toEqual({ successful: [], invalid: [], rateLimited: [], failed: reason });
    expect((await sendNote({ url: CLIENT, tokens: ["words of its own"] }, note, wrapped)).failed).toBe("unknown");
    expect(posted[0]!.body.title.length).toBeLessThanOrEqual(32);
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    expect((await sendNote({ url: CLIENT, tokens: ["a"] }, note, down)).failed).toBe("TypeError");
    const junk = (async () => new Response("<html>", { status: 500 })) as unknown as typeof fetch;
    expect((await sendNote({ url: CLIENT, tokens: ["a"] }, note, junk)).failed).toBe("answer 500");
  });

  it("names a webhook event and nothing else", () => {
    const signed = (event: unknown) => ({ header: "h", payload: Buffer.from(JSON.stringify(event)).toString("base64url"), signature: "s" });
    expect(webhookEventOf(signed({ event: "notifications_enabled", notificationDetails: { url: CLIENT, token: "t" } }))).toBe("notifications_enabled");
    expect(webhookEventOf(signed({ event: "frame_added" }))).toBeUndefined();
    expect(webhookEventOf({ payload: "x" })).toBeUndefined();
  });
});

describe("thanks in a receipt", () => {
  const log = (address: Address, name: "Thanked" | "Given", args: Record<string, unknown>) => {
    const item = getAbiItem({ abi: aHandCoreAbi, name }) as { inputs: readonly { name: string; type: string; indexed?: boolean }[] };
    const data = encodeAbiParameters(
      item.inputs.filter((i) => !i.indexed),
      item.inputs.filter((i) => !i.indexed).map((i) => args[i.name]),
    );
    return { address, topics: encodeEventTopics({ abi: aHandCoreAbi, eventName: name, args: args as never }) as [Hex, ...Hex[]], data };
  };
  const signer = "0x1111111111111111111111111111111111111111" as Address;
  const dataHash = `0x${"ab".repeat(32)}` as Hex;
  const given = { handId: 12n, signer, payee: signer, amount: 5n, claimBps: 7000, routeHash: `0x${"00".repeat(32)}`, dataHash };
  const thanked = { handId: 12n, token: signer, reward: 10n, dataHash: `0x${"00".repeat(32)}` };

  it("pairs each Thanked with the Given of the same Hand, from a trusted Core only", () => {
    expect(thanksIn([log(CORE, "Thanked", thanked), log(CORE, "Given", given)], 84532, [CORE])).toEqual([{ chainId: 84532, core: CORE, handId: 12n, signer, dataHash }]);
    const other = "0x2222222222222222222222222222222222222222" as Address;
    expect(thanksIn([log(other, "Thanked", thanked), log(other, "Given", given)], 84532, [CORE])).toEqual([]);
    expect(thanksIn([log(CORE, "Thanked", thanked), log(CORE, "Given", { ...given, handId: 13n })], 84532, [CORE])).toEqual([]);
  });

  it("a node a moment behind or busy is asked again; one that never says is a failure, not a missing transaction", async () => {
    const tx = `0x${"ef".repeat(32)}` as Hex;
    const receipt = { transactionHash: tx, status: "0x1", logs: [], blockNumber: "0x1", gasUsed: "0x1", cumulativeGasUsed: "0x1", effectiveGasPrice: "0x1", transactionIndex: "0x0", type: "0x2" };
    let answers: unknown[] = [];
    const node = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(request) {
        const { id } = (await request.json()) as { id: number };
        const next = answers.length > 1 ? answers.shift() : answers[0];
        return next === 429 ? new Response("busy", { status: 429 }) : Response.json({ jsonrpc: "2.0", id, result: next });
      },
    });
    const read = chainThanks(`http://127.0.0.1:${node.port}`, 84532, [CORE], 1);
    try {
      answers = [null, 429, receipt];
      expect(await read(tx)).toEqual([]);
      answers = [null];
      expect(await read(tx)).toBeUndefined();
      answers = [429];
      await expect(read(tx)).rejects.toThrow();
    } finally {
      await node.stop(true);
    }
  });
});

describe("the server", () => {
  let relay: RelayProcess;
  beforeAll(async () => {
    relay = await spawnRelay();
  });
  afterAll(async () => {
    await relay?.stop();
  });

  const serverWith = (over: Partial<NotifyConfig> = {}) => {
    const store = memoryStore(() => NOW * 1000);
    const client = fakeClient();
    const lines: string[] = [];
    const thanks: Thanks[] = [];
    const handle = notifyFunction({
      relays: [relay.url],
      cores: [CORE],
      store,
      readThanks: async () => thanks,
      fetch: client.fetch,
      now: () => NOW,
      log: (line) => lines.push(line),
      ...over,
    });
    return { handle, store, client, lines, thanks };
  };

  const sendGive = async (to: string, kind: "give" | "note" = "give") => {
    const sender = keyPair();
    const envelope = kind === "give" ? { v: 1 as const, kind, hand: HAND, giveLink: "https://ahand.test/84532/12#give", replyTo: `0x${sender.pub}` as Hex } : { v: 1 as const, kind, hand: HAND, text: "more", replyTo: `0x${sender.pub}` as Hex };
    const { wrap } = wrapEnvelope(`0x${to}`, envelope, sender.secret);
    expect((await storeBlobs([relay.url], [wrap], { need: 1 })).ok).toBe(true);
    return wrap;
  };

  it("tells a raiser of an answer once, after reading the wrap from a relay, and keeps nothing in the clear", async () => {
    const { handle, client, lines } = serverWith();
    const inbox = keyPair();
    const watch = await handle(post("watch", await watchBody(inbox.secret, "tok-raiser")));
    expect(watch.status).toBe(200);
    const wrap = await sendGive(inbox.pub);
    const first = await handle(post("sent", { id: wrap.id, to: inbox.pub, kind: "give" }));
    expect(await first.json()).toEqual({ ok: true, told: 1 });
    expect(client.posted).toEqual([{ url: CLIENT, body: { notificationId: `ahand-${wrap.id}`, ...WORDS.en.answer, targetUrl: `${SITE}/my/raised`, tokens: ["tok-raiser"] } }]);
    expect(await (await handle(post("sent", { id: wrap.id, to: `0x${inbox.pub}`, kind: "give" }))).json()).toMatchObject({ told: 0, why: "already told" });
    expect(client.posted.length).toBe(1);
    for (const line of lines) expect(line.includes(inbox.pub) || line.includes(wrap.id) || line.includes("tok-raiser")).toBe(false);
  });

  it("keeps only sealed values: the token, key and URL are nowhere in the store", async () => {
    const values: string[] = [];
    const inner = memoryStore(() => NOW * 1000);
    const spy = { ...inner, set: async (k: string, v: string, ttl: number) => (values.push(k, v), inner.set(k, v, ttl)) };
    const { handle } = serverWith({ store: spy });
    const inbox = keyPair();
    expect((await handle(post("watch", await watchBody(inbox.secret, "tok-secret")))).status).toBe(200);
    const all = values.join("\n");
    expect(all).not.toContain("tok-secret");
    expect(all).not.toContain(inbox.pub);
    expect(all).not.toContain("farcaster");
  });

  it("tells a raiser of a later message, a giver of a reply, in the watch's language", async () => {
    const { handle, client } = serverWith();
    const inbox = keyPair();
    const chat = keyPair();
    await handle(post("watch", await watchBody(inbox.secret, "tok-r", { lang: "ru" })));
    await handle(post("watch", await watchBody(chat.secret, "tok-g", { role: "giver" })));
    const note = await sendGive(inbox.pub, "note");
    await handle(post("sent", { id: note.id, to: inbox.pub, kind: "note" }));
    const reply = await sendGive(chat.pub, "note");
    await handle(post("sent", { id: reply.id, to: chat.pub, kind: "note" }));
    expect(client.posted.map((p) => [p.body.title, p.body.targetUrl, p.body.tokens])).toEqual([
      [WORDS.ru.message.title, `${SITE}/my/raised`, ["tok-r"]],
      [WORDS.en.reply.title, `${SITE}/my/given`, ["tok-g"]],
    ]);
  });

  it("reads no relay for a key nobody watches, and tells nothing for a wrap no relay has or one too old", async () => {
    let reads = 0;
    const { handle, client } = serverWith({
      readWrap: async () => {
        reads++;
        return undefined;
      },
    });
    const nobody = keyPair();
    expect(await (await handle(post("sent", { id: "ab".repeat(32), to: nobody.pub, kind: "give" }))).json()).toEqual({ ok: true, told: 0 });
    expect(reads).toBe(0);
    const inbox = keyPair();
    await handle(post("watch", await watchBody(inbox.secret, "tok")));
    expect((await handle(post("sent", { id: "ab".repeat(32), to: inbox.pub, kind: "give" }))).status).toBe(404);
    expect(reads).toBe(1);
    const later = NOW + 4 * 24 * 3600;
    const old = serverWith({ now: () => later });
    await old.handle(post("watch", await watchBody(inbox.secret, "tok", {}, undefined, later)));
    const stale = await sendGive(inbox.pub);
    expect(await (await old.handle(post("sent", { id: stale.id, to: inbox.pub, kind: "give" }))).json()).toMatchObject({ told: 0, why: "too old" });
    expect(client.posted.length + old.client.posted.length).toBe(0);
  });

  it("refuses a watch not signed by its key, signed for another address or long ago, or for an unknown client", async () => {
    const { handle } = serverWith();
    const inbox = keyPair();
    const other = keyPair();
    const good = await watchBody(inbox.secret, "tok");
    const forged = { ...good, auth: (await watchBody(other.secret, "tok")).auth };
    expect((await handle(post("watch", forged))).status).toBe(401);
    expect((await handle(post("watch", await watchBody(inbox.secret, "tok", {}, "https://elsewhere.test/api/notify/watch")))).status).toBe(401);
    expect((await handle(post("watch", await watchBody(inbox.secret, "tok", {}, undefined, NOW - 600)))).status).toBe(401);
    const tampered = { ...good, watch: good.watch.replace('"tok"', '"tok2"') };
    expect(await (await handle(post("watch", tampered))).json()).toMatchObject({ why: "signed for another watch" });
    const foreign = await signedWatch(`${SITE}${API}/watch`, inbox.secret, { to: { via: "farcaster", url: "https://evil.example/n", token: "t" }, lang: "en", role: "raiser" }, NOW);
    expect((await handle(post("watch", foreign))).status).toBe(400);
    expect((await handle(post("watch", good))).status).toBe(200);
  });

  it("drops a token the client says is gone, and the watch with its last token", async () => {
    const client = fakeClient((tokens) => ({ successfulTokens: [], invalidTokens: tokens, rateLimitedTokens: [] }));
    const { handle, store } = serverWith({ fetch: client.fetch });
    const inbox = keyPair();
    await handle(post("watch", await watchBody(inbox.secret, "tok")));
    const index = await indexOf("key", inbox.pub);
    expect(await store.get(index)).toBeDefined();
    const wrap = await sendGive(inbox.pub);
    expect(await (await handle(post("sent", { id: wrap.id, to: inbox.pub, kind: "give" }))).json()).toEqual({ ok: true, told: 0 });
    expect(await store.get(index)).toBeUndefined();
  });

  it("what a client did not answer to is not counted as told: the next call tells it", async () => {
    let up = false;
    const client = fakeClient();
    const { handle } = serverWith({ fetch: ((...args: Parameters<typeof fetch>) => (up ? client.fetch(...args) : Promise.resolve(new Response("", { status: 503 })))) as typeof fetch });
    const inbox = keyPair();
    await handle(post("watch", await watchBody(inbox.secret, "tok")));
    const wrap = await sendGive(inbox.pub);
    expect((await handle(post("sent", { id: wrap.id, to: inbox.pub, kind: "give" }))).status).toBe(502);
    up = true;
    expect(await (await handle(post("sent", { id: wrap.id, to: inbox.pub, kind: "give" }))).json()).toEqual({ ok: true, told: 1 });
    expect(client.posted.length).toBe(1);
  });

  it("drops a watch its own key takes back, for that token alone", async () => {
    const { handle, client, store } = serverWith();
    const inbox = keyPair();
    await handle(post("watch", await watchBody(inbox.secret, "tok-a")));
    await handle(post("watch", await watchBody(inbox.secret, "tok-b")));
    const back = await watchBody(inbox.secret, "tok-a", { stop: true });
    expect((await handle(post("watch", { ...back, auth: (await watchBody(keyPair().secret, "tok-a", { stop: true })).auth }))).status).toBe(401);
    expect((await handle(post("watch", back))).status).toBe(200);
    const wrap = await sendGive(inbox.pub);
    await handle(post("sent", { id: wrap.id, to: inbox.pub, kind: "give" }));
    expect(client.posted.map((p) => p.body.tokens)).toEqual([["tok-b"]]);
    await handle(post("watch", await watchBody(inbox.secret, "tok-b", { stop: true })));
    expect(await store.get(await indexOf("key", inbox.pub))).toBeUndefined();
  });

  it("a watch lasts ninety days from when it was asked for, whatever is written beside it", async () => {
    let at = NOW;
    const store = memoryStore(() => at * 1000);
    const lives: number[] = [];
    const { handle, client } = serverWith({ store: { ...store, set: (k, v, ttl) => (lives.push(ttl), store.set(k, v, ttl)) }, now: () => at, readWrap: async (_relays, id) => ({ id, pubkey: "", created_at: at, kind: 1059, tags: [], content: "", sig: "" }) });
    const inbox = keyPair();
    await handle(post("watch", await watchBody(inbox.secret, "old")));
    at += 60 * 24 * 3600;
    await handle(post("watch", await watchBody(inbox.secret, "young", {}, undefined, at)));
    at += 40 * 24 * 3600;
    await handle(post("sent", { id: "ab".repeat(32), to: inbox.pub, kind: "give" }));
    expect(client.posted.map((p) => p.body.tokens)).toEqual([["young"]]);
    await handle(post("watch", await watchBody(inbox.secret, "new", {}, undefined, at)));
    await handle(post("watch", await watchBody(inbox.secret, "new", { stop: true }, undefined, at)));
    expect(lives).toEqual([WATCH_SECONDS, WATCH_SECONDS, WATCH_SECONDS, WATCH_SECONDS - 40 * 24 * 3600]);
  });

  it("tells a giver of the thanks for their Give, read from the transaction, once", async () => {
    const { handle, client, thanks, store } = serverWith();
    const chat = keyPair();
    const signer = "0x1111111111111111111111111111111111111111" as Address;
    const dataHash = `0x${"cd".repeat(32)}` as Hex;
    const tx = `0x${"ef".repeat(32)}`;
    await handle(post("watch", await watchBody(chat.secret, "tok-g", { role: "giver", lang: "ru", thanks: { chainId: 84532, core: CORE.toLowerCase(), handId: "12", signer, dataHash } })));
    expect(await (await handle(post("thanked", { tx }))).json()).toEqual({ ok: true, told: 0, why: "no thanks in it" });
    thanks.push({ chainId: 84532, core: CORE, handId: 12n, signer: "0x1111111111111111111111111111111111111111", dataHash: dataHash.toUpperCase().replace("0X", "0x") as Hex });
    const index = await indexOf("thanks", thanksMaterial({ chainId: 84532, core: CORE, handId: "12", signer, dataHash }));
    expect(await store.get(index)).toBeDefined();
    expect(await (await handle(post("thanked", { tx }))).json()).toEqual({ ok: true, told: 1 });
    // The chain says from now on what that watch was sealed by: nothing is left for it to open.
    expect(await store.get(index)).toBeUndefined();
    expect(client.posted.map((p) => [p.body.notificationId, p.body.title, p.body.targetUrl])).toEqual([[`ahand-thanks-${tx}`, WORDS.ru.thanks.title, `${SITE}/my/given`]]);
    expect(await (await handle(post("thanked", { tx }))).json()).toMatchObject({ told: 0, why: "already told" });
    const unknown = serverWith({ readThanks: async () => undefined });
    expect((await unknown.handle(post("thanked", { tx }))).status).toBe(404);
  });

  it("answers the client's webhook and keeps nothing of it; without a store, answers only that", async () => {
    const { handle, store } = serverWith({ store: undefined });
    const event = { header: "h", payload: Buffer.from(JSON.stringify({ event: "miniapp_added", notificationDetails: { url: CLIENT, token: "t" } })).toString("base64url"), signature: "s" };
    expect((await handle(post("farcaster", event))).status).toBe(200);
    expect(store).toBeDefined();
    expect((await handle(post("farcaster", { nope: 1 }))).status).toBe(400);
    const inbox = keyPair();
    expect((await handle(post("watch", await watchBody(inbox.secret, "tok")))).status).toBe(503);
    const kept = serverWith();
    await kept.handle(post("farcaster", event));
    expect((kept.store as unknown as { size(): number }).size()).toBe(0);
  });

  it("says whether it can keep a watch: with a store that answers, and not without one or with one that fails", async () => {
    const ask = (over: Partial<NotifyConfig> = {}) => serverWith(over).handle(new Request(`${SITE}${API}/ready`)).then((answer) => answer.status);
    expect(await ask()).toBe(200);
    expect(await ask({ store: undefined })).toBe(503);
    const refused = { ...memoryStore(), get: () => Promise.reject(new Error("upstash: GET failed (401)")) };
    expect(await ask({ store: refused })).toBe(502);
  });

  it("speaks POST and JSON only, at its four addresses, and GET at the fifth", async () => {
    const { handle } = serverWith();
    expect((await handle(post("ready", {}))).status).toBe(405);
    expect((await handle(new Request(`${SITE}${API}/watch`))).status).toBe(405);
    expect((await handle(post("other", {}))).status).toBe(404);
    expect((await handle(new Request(`${SITE}${API}/sent`, { method: "POST", body: "{" }))).status).toBe(400);
    expect((await handle(new Request(`${SITE}${API}/sent`, { method: "POST", body: JSON.stringify({ pad: "x".repeat(9000) }) }))).status).toBe(413);
    expect((await handle(post("sent", { id: "zz", to: "x", kind: "give" }))).status).toBe(400);
  });
});
