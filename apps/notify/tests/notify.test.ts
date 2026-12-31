import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { aHandCoreAbi, aHandTipAbi } from "@ahand/abi";
import { bellOf, newChatKey, openWatch, readMark, signWatch, storeBlobs, wrapEnvelope, type ChatKey, type Hex, type NostrEvent, type FarcasterTo, type NotifyTo, type Watch, type WebPushTo } from "@ahand/deliver";
import { encodeAbiParameters, encodeEventTopics, getAbiItem, type Address } from "viem";

import { chainPaid, thanksIn, tipsIn, type Thanks, type Tipped } from "../src/chain.ts";
import { configOf } from "../src/config.ts";
import { checkDetails, sendNote, webhookEventOf, webhookShapeOf } from "../src/farcaster.ts";
import { AGAIN_SLACK_MS, API, FRESH_SECONDS, LIMITED_AGAIN_MS, notifyFunction, RELAYS_MS, THANKS_SECONDS, type NotifyConfig } from "../src/notify.ts";
import type { ReadSaid, SaidUnder } from "../src/said.ts";
import { WORDS } from "../src/words.ts";
import { checkPush, PUSH_TTL_SECONDS, vapidOf } from "../src/push.ts";
import { fakeBrowser, fakeClient, freePort, spawnRelay, type RelayProcess } from "./helpers.ts";

const SITE = "https://ahand.test";
const CLIENT = "https://api.farcaster.xyz/v1/frame-notifications";
const CORE = "0x313469E9EC48AaEAE9470496841c50446E28dB49" as Address;
const TIP = "0x3333333333333333333333333333333333333333" as Address;
const HAND = { chainId: 84532, core: CORE, handId: "12" };
// The server's clock is this machine's: a gift wrap's own time is (back-dated up to two days from now).
const NOW = Math.floor(Date.now() / 1000);

const post = (path: string, body: unknown) => new Request(`${SITE}${API}/${path}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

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
    // No answer, none in time or a failing one may pass in a moment; a refusal or a reason of the client's own is not tried so.
    expect(await sendNote({ url: CLIENT, tokens: ["a"] }, note, down)).toEqual({ successful: [], invalid: [], rateLimited: [], failed: "TypeError", again: true });
    const slow = (async () => {
      throw new DOMException("timed out", "TimeoutError");
    }) as unknown as typeof fetch;
    expect(await sendNote({ url: CLIENT, tokens: ["a"] }, note, slow)).toMatchObject({ failed: "TimeoutError", again: true });
    const junk = (async () => new Response("<html>", { status: 500 })) as unknown as typeof fetch;
    expect(await sendNote({ url: CLIENT, tokens: ["a"] }, note, junk)).toMatchObject({ failed: "answer 500", again: true });
    const refused = (async () => new Response("{}", { status: 400 })) as unknown as typeof fetch;
    expect((await sendNote({ url: CLIENT, tokens: ["a"] }, note, refused)).again).toBeUndefined();
  });

  it("follows no redirect: the post goes to the client's host or nowhere", async () => {
    let elsewhere = 0;
    const other = Bun.serve({ port: freePort(), hostname: "127.0.0.1", fetch: () => (elsewhere++, Response.json({ successfulTokens: ["a"], invalidTokens: [], rateLimitedTokens: [] })) });
    const host = Bun.serve({ port: freePort(), hostname: "127.0.0.1", fetch: () => Response.redirect(`http://127.0.0.1:${other.port}/`, 307) });
    try {
      const sent = await sendNote({ url: `http://127.0.0.1:${host.port}/`, tokens: ["a"] }, { id: "n1", title: "t", body: "b", targetUrl: SITE });
      expect([sent.successful, Boolean(sent.failed), elsewhere]).toEqual([[], true, 0]);
    } finally {
      await Promise.all([other.stop(true), host.stop(true)]);
    }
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

  const tipLog = (address: Address) => {
    const args = { handId: 12n, signer, tipper: signer };
    const data = encodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "bytes32" }], [signer, 5n, dataHash]);
    return { address, topics: encodeEventTopics({ abi: aHandTipAbi, eventName: "GiverTipped", args }) as [Hex, ...Hex[]], data };
  };

  it("names whoever signed the answer a tip went to, from the site's own Tip only", () => {
    const tip = { address: TIP, core: CORE };
    expect(tipsIn([log(CORE, "Thanked", thanked), tipLog(TIP)], 84532, tip)).toEqual([{ chainId: 84532, core: CORE, handId: 12n, signer }]);
    expect(tipsIn([tipLog("0x2222222222222222222222222222222222222222")], 84532, tip)).toEqual([]);
    expect(tipsIn([tipLog(TIP)], 84532, undefined)).toEqual([]);
  });

  it("pairs each Thanked with the Given of the same Hand, from a trusted Core only", () => {
    expect(thanksIn([log(CORE, "Thanked", thanked), log(CORE, "Given", given)], 84532, [CORE])).toEqual([{ chainId: 84532, core: CORE, handId: 12n, signer, dataHash }]);
    const other = "0x2222222222222222222222222222222222222222" as Address;
    expect(thanksIn([log(other, "Thanked", thanked), log(other, "Given", given)], 84532, [CORE])).toEqual([]);
    expect(thanksIn([log(CORE, "Thanked", thanked), log(CORE, "Given", { ...given, handId: 13n })], 84532, [CORE])).toEqual([]);
  });

  it("a node a moment behind or busy is asked again; one that never says is a failure, not a missing transaction; a thanks comes with its block's time", async () => {
    const tx = `0x${"ef".repeat(32)}` as Hex;
    const receipt = { transactionHash: tx, status: "0x1", logs: [] as unknown[], blockNumber: "0x1", gasUsed: "0x1", cumulativeGasUsed: "0x1", effectiveGasPrice: "0x1", transactionIndex: "0x0", type: "0x2" };
    let answers: unknown[] = [];
    const node = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(request) {
        const { id, method } = (await request.json()) as { id: number; method: string };
        if (method === "eth_getBlockByNumber") return Response.json({ jsonrpc: "2.0", id, result: { number: "0x1", timestamp: "0x64", transactions: [] } });
        const next = answers.length > 1 ? answers.shift() : answers[0];
        return next === 429 ? new Response("busy", { status: 429 }) : Response.json({ jsonrpc: "2.0", id, result: next });
      },
    });
    const read = chainPaid([`http://127.0.0.1:${node.port}`], 84532, [CORE], { address: TIP, core: CORE }, 1);
    try {
      answers = [null, receipt];
      expect(await read(tx)).toEqual({ thanks: [], tips: [], at: 0 });
      answers = [429, receipt];
      expect(await read(tx)).toEqual({ thanks: [], tips: [], at: 0 });
      const place = { blockNumber: "0x1", logIndex: "0x0", transactionIndex: "0x0", transactionHash: tx, removed: false };
      answers = [{ ...receipt, logs: [{ ...log(CORE, "Thanked", thanked), ...place }, { ...log(CORE, "Given", given), ...place }] }];
      expect(await read(tx)).toEqual({ thanks: [{ chainId: 84532, core: CORE, handId: 12n, signer, dataHash }], tips: [], at: 100 });
      answers = [{ ...receipt, logs: [{ ...tipLog(TIP), ...place }] }];
      expect(await read(tx)).toEqual({ thanks: [], tips: [{ chainId: 84532, core: CORE, handId: 12n, signer }], at: 100 });
      answers = [null];
      expect(await read(tx)).toBeUndefined();
      answers = [429];
      await expect(read(tx)).rejects.toThrow();
      // Of several nodes, one that takes the call and never answers is passed over.
      const silent = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Promise<Response>(() => undefined) });
      answers = [receipt];
      expect(await chainPaid([`http://127.0.0.1:${silent.port}`, `http://127.0.0.1:${node.port}`], 84532, [CORE])(tx).finally(() => silent.stop(true))).toEqual({ thanks: [], tips: [], at: 0 });
    } finally {
      await node.stop(true);
    }
  });
});

describe("the server", () => {
  const server = newChatKey();
  let relay: RelayProcess;
  beforeAll(async () => {
    relay = await spawnRelay();
  });
  afterAll(async () => {
    await relay?.stop();
  });

  /**
   * The host's side of what runs past the answer: it holds the work, and each pause lasts until
   * `run` lets it go, as half a minute passing would.
   */
  const hostOf = () => {
    const work: Promise<unknown>[] = [];
    const waits: { ms: number; go: () => void }[] = [];
    return {
      work,
      waits,
      later: (job: Promise<unknown>) => void work.push(job),
      pause: (ms: number) => new Promise<void>((go) => void waits.push({ ms, go })),
      /** Lets every pause go and waits for all the work. */
      async run() {
        for (const { go } of waits.splice(0)) go();
        await Promise.all(work.splice(0));
      },
    };
  };

  /** A server as each call meets it on the host: made anew, with nothing but its configuration. The client alone remembers. */
  const serverWith = (over: Partial<NotifyConfig> = {}, client = fakeClient()) => {
    const lines: string[] = [];
    const thanks: { thanks: Thanks[]; tips: Tipped[]; at: number } = { thanks: [], tips: [], at: NOW };
    const host = hostOf();
    const handle = (request: Request) =>
      notifyFunction({ relays: [relay.url], key: server.secret, readPaid: async () => thanks, fetch: client.fetch, now: () => NOW, log: (line) => lines.push(line), later: host.later, pause: host.pause, ...over })(request);
    return { handle, client, lines, thanks, host };
  };

  /** A function that stays, as the host runs one for a while: one handler for every call. */
  const runningWith = (over: Partial<NotifyConfig> = {}) => {
    let room = false;
    const client = fakeClient((tokens) => ({ successfulTokens: room ? tokens : [], invalidTokens: [], rateLimitedTokens: room ? [] : tokens }));
    const lines: string[] = [];
    const thanks: { thanks: Thanks[]; tips: Tipped[]; at: number } = { thanks: [], tips: [], at: NOW };
    const host = hostOf();
    const handle = notifyFunction({ relays: [relay.url], key: server.secret, readPaid: async () => thanks, fetch: client.fetch, now: () => NOW, log: (line) => lines.push(line), later: host.later, pause: host.pause, ...over });
    return {
      handle,
      client,
      lines,
      thanks,
      host,
      /** Whether the client takes a notification now, or has had one for the token within 30 s. */
      room: (value: boolean) => void (room = value),
    };
  };

  const place = (token: string, over: Partial<FarcasterTo> = {}): NotifyTo => ({ via: "farcaster", url: CLIENT, token, lang: "en", site: SITE, ...over });
  const last = new Map<string, NostrEvent>();
  /** Puts a key's watch on a relay in the place of its last one. */
  const put = async (key: ChatKey, watch: Watch | undefined, to = server.pub) => {
    const event = await signWatch(key.secret, to, watch, { now: NOW, after: last.get(key.pub) });
    last.set(key.pub, event);
    expect((await storeBlobs([relay.url], [event])).ok).toBe(true);
  };
  /** The page's side: a watch for the server's key, on the relay. */
  const ask = async (key: ChatKey, over: Partial<Watch> = {}, to = server.pub) => {
    const watch: Watch = { v: 1, role: "raiser", to: [place("tok")], read: [], ...over };
    await put(key, watch, to);
    return watch;
  };
  const send = async (to: string, kind: "give" | "note" = "give") => {
    const sender = newChatKey();
    const { wrap } = wrapEnvelope(to, { v: 1, kind, hand: HAND, ...(kind === "give" ? { giveLink: "https://ahand.test/84532/12#give" } : { text: "more" }), replyTo: sender.pub }, sender.secret);
    expect((await storeBlobs([relay.url], [wrap])).ok).toBe(true);
    return wrap;
  };
  /** Says it, and what came of it: the answer's status, and how many places were told. A good answer is the same whatever came. */
  const say = async ({ handle, client }: Pick<ReturnType<typeof serverWith>, "handle" | "client">, path: string, body: unknown) => {
    const before = client.posted.length;
    const answer = await handle(post(path, body));
    const said = await answer.json();
    if (answer.ok) expect(said).toEqual({ ok: true });
    return [answer.status, client.posted.length - before];
  };

  it("tells a raiser of an answer, from the wrap and the watch on the relays, and logs neither", async () => {
    const on = serverWith();
    const { client, lines } = on;
    const inbox = newChatKey();
    const watch = await ask(inbox);
    const wrap = await send(inbox.pub);
    expect(await say(on, "sent", { id: wrap.id, to: inbox.pub, kind: "give" })).toEqual([200, 1]);
    expect(client.posted).toEqual([{ url: CLIENT, body: { notificationId: `ahand-${await bellOf(watch, server.secret, inbox.pub)}`, ...WORDS.en.answer, targetUrl: `${SITE}/my/raised`, tokens: ["tok"] } }]);
    for (const line of lines) expect(line.includes(inbox.pub.slice(2)) || line.includes(wrap.id) || line.includes("tok")).toBe(false);
  });

  it("whatever comes rings once, under one id, until the person has read something; then once more", async () => {
    const on = serverWith();
    const { client } = on;
    const inbox = newChatKey();
    await ask(inbox);
    const first = await send(inbox.pub);
    for (const wrap of [first, first, await send(inbox.pub), await send(inbox.pub, "note")]) await say(on, "sent", { id: wrap.id, to: inbox.pub, kind: "give" });
    const ids = () => new Set(client.posted.map((p) => p.body.notificationId));
    expect([client.posted.length, ids().size]).toEqual([4, 1]);
    await ask(inbox, { read: [readMark(first.id)] });
    // What the page has read itself is not told any more, however late it is said.
    expect(await say(on, "sent", { id: first.id, to: inbox.pub, kind: "give" })).toEqual([200, 0]);
    for (const wrap of [await send(inbox.pub), await send(inbox.pub)]) await say(on, "sent", { id: wrap.id, to: inbox.pub, kind: "give" });
    expect([client.posted.length, ids().size]).toEqual([6, 2]);
  });

  it("tells a raiser of a message and a giver of a reply, each place in its own language", async () => {
    const on = serverWith();
    const { client } = on;
    const [inbox, chat] = [newChatKey(), newChatKey()];
    await ask(inbox, { to: [place("tok-r", { lang: "ru" }), place("tok-e", { lang: "kk" })] });
    await ask(chat, { role: "giver", to: [place("tok-g")] });
    expect(await say(on, "sent", { id: (await send(inbox.pub, "note")).id, to: inbox.pub, kind: "note" })).toEqual([200, 2]);
    await say(on, "sent", { id: (await send(chat.pub, "note")).id, to: chat.pub, kind: "note" });
    expect(client.posted.map((p) => [p.body.title, p.body.targetUrl, p.body.tokens])).toEqual([
      [WORDS.ru.message.title, `${SITE}/my/raised`, ["tok-r"]],
      [WORDS.en.message.title, `${SITE}/my/raised`, ["tok-e"]],
      [WORDS.en.reply.title, `${SITE}/my/given`, ["tok-g"]],
    ]);
  });

  it("tells nothing for a key nobody watches, a wrap no relay has or one too old, or a watch for another server or taken back", async () => {
    const on = serverWith();
    const { client } = on;
    const inbox = newChatKey();
    const wrap = await send(inbox.pub);
    const sent = { id: wrap.id, to: inbox.pub, kind: "give" };
    expect(await say(on, "sent", sent)).toEqual([200, 0]);
    await ask(inbox, {}, newChatKey().pub);
    expect(await say(on, "sent", sent)).toEqual([200, 0]);
    await ask(inbox);
    expect(await say(on, "sent", { ...sent, id: "ab".repeat(32) })).toEqual([404, 0]);
    expect(await say(serverWith({ now: () => NOW + 4 * 24 * 3600 }, client), "sent", sent)).toEqual([200, 0]);
    await put(inbox, undefined);
    expect(await say(on, "sent", sent)).toEqual([200, 0]);
    expect(client.posted).toEqual([]);
  });

  it("posts only to a known client's host and opens only a site's own origin, whatever a watch says", async () => {
    const on = serverWith();
    const { client } = on;
    const inbox = newChatKey();
    await ask(inbox, { to: [place("a", { url: "https://evil.example/n" }), place("b", { url: "https://api.farcaster.xyz.evil.example/n" }), place("c", { site: "https://ahand.test/elsewhere?" }), place("d", { site: "javascript:alert(1)" })] });
    const wrap = await send(inbox.pub);
    expect(await say(on, "sent", { id: wrap.id, to: inbox.pub, kind: "give" })).toEqual([200, 0]);
    expect(client.posted).toEqual([]);
  });

  it("answers one and the same for a wrap the relays have: whether nobody watches, the message was read, the client took it, had too many at once or did not answer", async () => {
    const [unread, read, none] = [newChatKey(), newChatKey(), newChatKey()];
    const wraps = [await send(unread.pub), await send(read.pub), await send(none.pub)] as const;
    await ask(unread);
    await ask(read, { read: [readMark(wraps[1].id)] });
    const answers = new Set<string>();
    for (const client of [
      fakeClient(),
      fakeClient((tokens) => ({ successfulTokens: [], invalidTokens: [], rateLimitedTokens: tokens })),
      fakeClient((tokens) => ({ successfulTokens: [], invalidTokens: tokens, rateLimitedTokens: [] })),
      { fetch: (async () => new Response("", { status: 503 })) as unknown as typeof fetch },
    ]) {
      const { handle } = serverWith({ fetch: client.fetch });
      for (const [n, key] of [unread, read, none].entries()) {
        for (let time = 0; time < 2; time++) {
          const answer = await handle(post("sent", { id: wraps[n]!.id, to: key.pub, kind: "give" }));
          answers.add(`${answer.status} ${await answer.text()}`);
        }
      }
    }
    expect([...answers]).toEqual(['200 {"ok":true}']);
  });

  it("running on, it posts a notification the client took once and no more that day, and one the client had no room for again", async () => {
    let clock = NOW;
    let room = false;
    const client = fakeClient((tokens) => ({ successfulTokens: room ? tokens : [], invalidTokens: [], rateLimitedTokens: room ? [] : tokens }));
    // The function ends before any second try is due.
    const handle = notifyFunction({ relays: [relay.url], key: server.secret, readPaid: async () => undefined, fetch: client.fetch, now: () => clock, pause: () => new Promise<void>(() => undefined) });
    const inbox = newChatKey();
    await ask(inbox);
    const on = { handle, client };
    const body = { id: (await send(inbox.pub)).id, to: inbox.pub, kind: "give" };
    expect(await say(on, "sent", body)).toEqual([200, 1]);
    room = true;
    expect(await say(on, "sent", body)).toEqual([200, 1]);
    for (let time = 0; time < 5; time++) expect(await say(on, "sent", body)).toEqual([200, 0]);
    // Once something was read, the next one is another notification; a day later the client has forgotten the first.
    const watch = await ask(inbox, { read: ["ab".repeat(8)] });
    expect(await say(on, "sent", body)).toEqual([200, 1]);
    expect(client.posted.at(-1)!.body.notificationId).toBe(`ahand-${await bellOf(watch, server.secret, inbox.pub)}`);
    clock += 24 * 3600 + 1;
    expect(await say(on, "sent", body)).toEqual([200, 1]);
  });

  it("tries a thanks the client had no room for once more after it answered, half a minute on, when the page that said it may be closed", async () => {
    const on = runningWith();
    const { client, lines, thanks, host } = on;
    const chat = newChatKey();
    const signer = "0x1111111111111111111111111111111111111111" as Address;
    const dataHash = `0x${"cd".repeat(32)}` as Hex;
    const tx = `0x${"ef".repeat(32)}`;
    await ask(chat, { role: "giver", to: [place("tok-g")], thanks: { chainId: 84532, core: CORE, handId: "12", signer, dataHash } });
    thanks.thanks.push({ chainId: 84532, core: CORE, handId: 12n, signer, dataHash });
    // The raiser wrote back a moment ago, so the client has no room for the thanks: the answer is the usual one, and nothing more is posted yet.
    expect(await say(on, "thanked", { tx, to: chat.pub })).toEqual([200, 1]);
    expect([client.posted.length, host.waits.map((wait) => wait.ms)]).toEqual([1, [LIMITED_AGAIN_MS]]);
    on.room(true);
    await host.run();
    expect(client.posted.length).toBe(2);
    expect(client.posted[1]).toEqual(client.posted[0]!);
    expect(lines).toEqual(["notify: told at 0 of 1", "notify: told at 1 of 1 on a second try"]);
    // Taken now: said again by the page, it is not posted again.
    expect(await say(on, "thanked", { tx, to: chat.pub })).toEqual([200, 0]);
    for (const line of lines) expect(line.includes(chat.pub.slice(2)) || line.includes(tx.slice(2)) || line.includes("tok")).toBe(false);
  });

  /** A giver's chat key watched for the thanks of its Give, `n` apart from any other, and that thanks in the next receipt read. */
  const thankedGiver = async (on: { thanks: { thanks: Thanks[] } }, token: string, n: number) => {
    const chat = newChatKey();
    const signer = "0x1111111111111111111111111111111111111111" as Address;
    const dataHash = `0x${(n + 1).toString(16).padStart(2, "0").repeat(32)}` as Hex;
    const give = { chainId: 84532, core: CORE, handId: "12", signer, dataHash };
    await ask(chat, { role: "giver", to: [place(token)], thanks: give });
    on.thanks.thanks.push({ ...give, handId: 12n });
    return { chat, give, body: { tx: `0x${(n + 1).toString(16).padStart(2, "0").repeat(32)}`, to: chat.pub } };
  };

  it("an answer or a message the client had no room for gets no second try in the function: anyone could make one, and the page says it again", async () => {
    const on = runningWith();
    const { client, lines, host } = on;
    const inbox = newChatKey();
    await ask(inbox);
    expect(await say(on, "sent", { id: (await send(inbox.pub)).id, to: inbox.pub, kind: "give" })).toEqual([200, 1]);
    expect(await say(on, "sent", { id: (await send(inbox.pub, "note")).id, to: inbox.pub, kind: "note" })).toEqual([200, 1]);
    expect([host.waits.length, host.work.length]).toEqual([0, 0]);
    on.room(true);
    await host.run();
    expect(client.posted.length).toBe(2);
    expect(lines).toEqual(["notify: told at 0 of 1", "notify: told at 0 of 1"]);
  });

  it("posts nothing on the second try that the page's own repeat told first, and tries once however often it is said meanwhile", async () => {
    const on = runningWith();
    const { client, lines, host } = on;
    const { body } = await thankedGiver(on, "tok-g", 0);
    for (let time = 0; time < 5; time++) expect(await say(on, "thanked", body)).toEqual([200, 1]);
    expect(host.waits.length).toBe(1);
    on.room(true);
    expect(await say(on, "thanked", body)).toEqual([200, 1]);
    await host.run();
    expect(client.posted.length).toBe(6);
    expect(lines.filter((line) => line.includes("second try"))).toEqual([]);
  });

  it("tries a second time only: a client still without room then is not posted to a third time", async () => {
    const on = runningWith();
    const { client, lines, host } = on;
    const { body } = await thankedGiver(on, "tok-g", 0);
    expect(await say(on, "thanked", body)).toEqual([200, 1]);
    await host.run();
    expect([client.posted.length, host.waits.length, host.work.length]).toEqual([2, 0, 0]);
    expect(lines.at(-1)).toBe("notify: told at 0 of 1 on a second try");
  });

  it("reads the watch anew before the second try: a watch that waits for another Give or another place meanwhile is not told; with no relay to ask, it is", async () => {
    const relays = [relay.url];
    const on = runningWith({ relays });
    const { client, host } = on;
    const changed = await thankedGiver(on, "tok-c", 0);
    const gone = await thankedGiver(on, "tok-o", 1);
    const unheard = await thankedGiver(on, "tok-u", 2);
    for (const giver of [changed, gone, unheard]) expect(await say(on, "thanked", giver.body)).toEqual([200, 1]);
    await ask(changed.chat, { role: "giver", to: [place("tok-c")], thanks: { ...changed.give, dataHash: `0x${"99".repeat(32)}` } });
    await ask(gone.chat, { role: "giver", to: [place("another")], thanks: gone.give });
    on.room(true);
    await host.run();
    expect(client.posted.map((p) => p.body.tokens)).toEqual([["tok-c"], ["tok-o"], ["tok-u"], ["tok-u"]]);
    expect(await say(on, "thanked", unheard.body)).toEqual([200, 0]);
    // The client is full again, and by the second try no relay answers.
    on.room(false);
    const other = await thankedGiver(on, "tok-n", 3);
    expect(await say(on, "thanked", other.body)).toEqual([200, 1]);
    relays.length = 0;
    on.room(true);
    await host.run();
    expect(client.posted.length).toBe(6);
  });

  it("makes no second try that comes later than it should, as from a function the host held still during the pause", async () => {
    let clock = NOW;
    const on = runningWith({ now: () => clock });
    const { client, lines, host, thanks } = on;
    thanks.at = NOW;
    const late = await thankedGiver(on, "tok", 0);
    const due = await thankedGiver(on, "tok-d", 1);
    expect(await say(on, "thanked", late.body)).toEqual([200, 1]);
    on.room(true);
    clock += (LIMITED_AGAIN_MS + AGAIN_SLACK_MS) / 1000 + 1;
    await host.run();
    expect(client.posted.length).toBe(1);
    expect(lines.at(-1)).toBe("notify: a second try came too late, not made");
    // On time, a few seconds after the half minute, it is made.
    on.room(false);
    expect(await say(on, "thanked", due.body)).toEqual([200, 1]);
    on.room(true);
    clock += LIMITED_AGAIN_MS / 1000 + 3;
    await host.run();
    expect(client.posted.map((p) => p.body.tokens)).toEqual([["tok"], ["tok-d"], ["tok-d"]]);
  });

  it("makes no second try of a thanks that grew too old to be told during the pause", async () => {
    let clock = NOW;
    const on = runningWith({ now: () => clock });
    const { client, lines, thanks, host } = on;
    const chat = newChatKey();
    const signer = "0x1111111111111111111111111111111111111111" as Address;
    const dataHash = `0x${"cd".repeat(32)}` as Hex;
    await ask(chat, { role: "giver", to: [place("tok-g")], thanks: { chainId: 84532, core: CORE, handId: "12", signer, dataHash } });
    thanks.thanks.push({ chainId: 84532, core: CORE, handId: 12n, signer, dataHash });
    // Just young enough when it is said.
    thanks.at = NOW - THANKS_SECONDS;
    expect(await say(on, "thanked", { tx: `0x${"ef".repeat(32)}`, to: chat.pub })).toEqual([200, 1]);
    on.room(true);
    clock += LIMITED_AGAIN_MS / 1000;
    await host.run();
    expect(client.posted.length).toBe(1);
    expect(lines).toEqual(["notify: told at 0 of 1"]);
  });

  it("tries once more a post the client did not answer or answered with a failure of its own (5xx), once each, and not one it refused", async () => {
    const taken = fakeClient();
    /** What the client does with each post in turn: no answer, a status, or, when nothing is left, takes it. */
    const outcomes: ("none" | number)[] = [];
    let posts = 0;
    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      posts++;
      const next = outcomes.shift();
      if (next === "none") throw new TypeError("fetch failed");
      return next === undefined ? taken.fetch(input, init) : new Response("", { status: next });
    }) as typeof fetch;
    const on = runningWith({ fetch: fetchFn });
    const { lines, host } = on;
    const givers = [await thankedGiver(on, "tok-s", 0), await thankedGiver(on, "tok-f", 1), await thankedGiver(on, "tok-r", 2)];
    for (const [n, outcome] of (["none", 503, 400] as const).entries()) {
      outcomes.push(outcome);
      expect((await on.handle(post("thanked", givers[n]!.body))).status).toBe(200);
    }
    // Said again meanwhile, and again no answer: still one try.
    outcomes.push("none");
    await on.handle(post("thanked", givers[0]!.body));
    expect([posts, host.waits.length]).toEqual([4, 2]);
    await host.run();
    expect([posts, taken.posted.length]).toEqual([6, 2]);
    expect(lines.filter((line) => line.includes("second try"))).toEqual(Array(2).fill("notify: told at 1 of 1 on a second try"));
  });

  it("with two dead relays beside a live one a call ends when their time is up; with none alive it is said again", async () => {
    const silent = Bun.serve({ port: freePort(), hostname: "127.0.0.1", fetch: (request, srv) => (srv.upgrade(request) ? undefined : new Response("no")), websocket: { message() {} } });
    const dead = [`ws://127.0.0.1:${silent.port}`, "ws://127.0.0.1:1"];
    try {
      const inbox = newChatKey();
      await ask(inbox);
      const sent = { id: (await send(inbox.pub)).id, to: inbox.pub, kind: "give" };
      const started = Date.now();
      expect(await say(serverWith({ relays: [...dead, relay.url] }), "sent", sent)).toEqual([200, 1]);
      expect(Date.now() - started).toBeLessThan(RELAYS_MS + 1_000);
      expect(await say(serverWith({ relays: dead }), "sent", sent)).toEqual([502, 0]);
    } finally {
      await silent.stop(true);
    }
  }, 15_000);

  it("tells a giver of the thanks for their own Give alone, by the transaction and not by what was read, and only while it is fresh", async () => {
    const on = serverWith();
    const { client, thanks } = on;
    const [chat, other] = [newChatKey(), newChatKey()];
    const signer = "0x1111111111111111111111111111111111111111" as Address;
    const dataHash = `0x${"cd".repeat(32)}` as Hex;
    const tx = `0x${"ef".repeat(32)}`;
    const give = { chainId: 84532, core: CORE.toLowerCase(), handId: "12", signer, dataHash };
    await ask(chat, { role: "giver", to: [place("tok-g", { lang: "ru" })], thanks: give });
    await ask(other, { role: "giver", to: [place("tok-o")], thanks: { ...give, signer: "0x2222222222222222222222222222222222222222" } });
    expect(await say(on, "thanked", { tx, to: chat.pub })).toEqual([200, 0]);
    thanks.thanks.push({ chainId: 84532, core: CORE, handId: 12n, signer, dataHash: `0x${"CD".repeat(32)}` });
    expect(await say(on, "thanked", { tx, to: other.pub })).toEqual([200, 0]);
    expect(await say(on, "thanked", { tx, to: chat.pub })).toEqual([200, 1]);
    await ask(chat, { role: "giver", to: [place("tok-g", { lang: "ru" })], thanks: give, read: ["ab".repeat(8)] });
    await say(on, "thanked", { tx, to: chat.pub });
    expect(client.posted.map((p) => [p.body.title, p.body.targetUrl, p.body.tokens])).toEqual(Array(2).fill([WORDS.ru.thanks.title, `${SITE}/my/given`, ["tok-g"]]));
    expect(new Set(client.posted.map((p) => p.body.notificationId)).size).toBe(1);
    expect(client.posted[0]!.body.notificationId).not.toContain(tx.slice(2));
    // Past a client's memory of it, the same thanks must not ring again.
    thanks.at = NOW - THANKS_SECONDS - 1;
    expect(await say(on, "thanked", { tx, to: chat.pub })).toEqual([200, 0]);
    expect(await say(serverWith({ readPaid: async () => undefined }), "thanked", { tx, to: chat.pub })).toEqual([404, 0]);
  });

  it("tells a giver of each tip for their answer, whatever became of the Hand, and nobody whose answer it did not pay", async () => {
    const on = serverWith();
    const { client, thanks } = on;
    const [chat, other] = [newChatKey(), newChatKey()];
    const signer = "0x1111111111111111111111111111111111111111" as Address;
    const give = { chainId: 84532, core: CORE.toLowerCase(), handId: "12", signer, dataHash: `0x${"cd".repeat(32)}` };
    await ask(chat, { role: "giver", to: [place("tok-g", { lang: "ru" })], thanks: give });
    await ask(other, { role: "giver", to: [place("tok-o")], thanks: { ...give, signer: "0x2222222222222222222222222222222222222222" } });
    const [first, second] = ["ef", "fe"].map((byte) => `0x${byte.repeat(32)}`);
    expect(await say(on, "tipped", { tx: first, to: chat.pub })).toEqual([200, 0]);
    // A tip on another Hand is not this answer's.
    thanks.tips.push({ chainId: 84532, core: CORE, handId: 13n, signer });
    expect(await say(on, "tipped", { tx: first, to: chat.pub })).toEqual([200, 0]);
    thanks.tips.push({ chainId: 84532, core: CORE, handId: 12n, signer });
    expect(await say(on, "tipped", { tx: first, to: other.pub })).toEqual([200, 0]);
    // A tip is no thanks: said as one, it tells nobody.
    expect(await say(on, "thanked", { tx: first, to: chat.pub })).toEqual([200, 0]);
    // Each tip rings, and said twice it is the same notification.
    for (const tx of [first, first, second]) expect(await say(on, "tipped", { tx, to: chat.pub })).toEqual([200, 1]);
    expect(client.posted.map((p) => [p.body.title, p.body.body, p.body.targetUrl, p.body.tokens])).toEqual(Array(3).fill([WORDS.ru.tip.title, WORDS.ru.tip.body, `${SITE}/my/given`, ["tok-g"]]));
    const ids = client.posted.map((p) => p.body.notificationId);
    expect([ids[0] === ids[1], ids[0] === ids[2]]).toEqual([true, false]);
    thanks.at = NOW - THANKS_SECONDS - 1;
    expect(await say(on, "tipped", { tx: first, to: chat.pub })).toEqual([200, 0]);
  });

  it("says its public key, and without a key says so to all but the client's webhook", async () => {
    const ready = new Request(`${SITE}${API}/ready`);
    const answer = await serverWith().handle(ready);
    const said = (await answer.json()) as { key: string };
    expect([answer.status, said.key, answer.headers.get("cache-control")]).toEqual([200, server.pub, "no-store"]);
    const inbox = newChatKey();
    expect(openWatch(await signWatch(inbox.secret, said.key, { v: 1, role: "raiser", to: [place("t")], read: [] }, { now: NOW }), server.secret, inbox.pub)).toBeDefined();
    const { handle } = serverWith({ key: undefined });
    expect((await handle(ready)).status).toBe(503);
    expect((await handle(post("sent", { id: "ab".repeat(32), to: inbox.pub, kind: "give" }))).status).toBe(503);
    const event = { header: "h", payload: Buffer.from(JSON.stringify({ event: "miniapp_added", notificationDetails: { url: CLIENT, token: "t" } })).toString("base64url"), signature: "s" };
    expect((await handle(post("farcaster", event))).status).toBe(200);
    expect((await handle(post("farcaster", { nope: 1 }))).status).toBe(200);
    expect(webhookShapeOf({ header: "h", payload: Buffer.from(JSON.stringify({ event: "frame_added", notificationDetails: { token: "secret" } })).toString("base64url"), signature: "s" })).toBe("fields header,payload,signature, event frame_added");
    expect(webhookShapeOf({ event: "miniapp_added", fid: 1 })).toBe("fields event,fid, payload absent");
  });

  const LISTED = `84532/${CORE.toLowerCase()}/12`;
  const commentsOf = (inbox: ChatKey, over: Partial<SaidUnder> = {}) => {
    const ids = ["QmFirst0000", "QmSecond000", "QmThird0000"];
    const readSaid: ReadSaid = async (hand, id) => (hand === LISTED && ids.includes(id) ? { to: inbox.pub, own: false, at: NOW, ids, ...over } : undefined);
    return { readSaid, ids };
  };

  it("tells a raiser of a comment once until they have seen a newer one, and never in an answer's place", async () => {
    const inbox = newChatKey();
    const { readSaid, ids } = commentsOf(inbox);
    const on = serverWith({ readSaid });
    const watch = await ask(inbox);
    for (const id of ids.slice(0, 2)) expect(await say(on, "commented", { hand: LISTED, id })).toEqual([200, 1]);
    expect(on.client.posted[0]!.body).toMatchObject({ ...WORDS.en.comment, targetUrl: `${SITE}/my/raised` });
    const bells = () => on.client.posted.map((p) => p.body.notificationId);
    expect(new Set(bells()).size).toBe(1);
    expect(bells()[0]).not.toBe(`ahand-${await bellOf(watch, server.secret, inbox.pub)}`);
    await ask(inbox, { said: ids[1]! });
    expect(await say(on, "commented", { hand: LISTED, id: ids[0] })).toEqual([200, 0]);
    expect(await say(on, "commented", { hand: LISTED, id: ids[1] })).toEqual([200, 0]);
    expect(await say(on, "commented", { hand: LISTED, id: ids[2] })).toEqual([200, 1]);
    expect(new Set(bells()).size).toBe(2);
  });

  it("the raiser's own comment, an old one, and one nobody waits for ring nothing; one no list has is said again", async () => {
    const inbox = newChatKey();
    const named = { hand: LISTED, id: "QmFirst0000" };
    expect(await say(serverWith({ readSaid: commentsOf(inbox).readSaid }), "commented", named)).toEqual([200, 0]);
    await ask(inbox);
    expect(await say(serverWith({ readSaid: commentsOf(inbox, { own: true }).readSaid }), "commented", named)).toEqual([200, 0]);
    expect(await say(serverWith({ readSaid: commentsOf(inbox, { at: NOW - FRESH_SECONDS - 1 }).readSaid }), "commented", named)).toEqual([200, 0]);
    const on = serverWith({ readSaid: commentsOf(inbox).readSaid });
    expect(await say(on, "commented", { ...named, id: "QmNobodys00" })).toEqual([404, 0]);
    expect(await say(serverWith(), "commented", named)).toEqual([404, 0]);
    expect(await say(on, "commented", { ...named, hand: "../../secret" })).toEqual([400, 0]);
    expect(await say(serverWith({ readSaid: async () => Promise.reject(new Error("no answer")) }), "commented", named)).toEqual([502, 0]);
  });

  it("takes its key from NOTIFY_KEY, and one that is no key for none, saying so", () => {
    const settings = { relays: [relay.url], chainId: 84532, rpcs: ["http://127.0.0.1:1"], cores: [CORE] };
    const lines: string[] = [];
    const key = (value?: string) => configOf(settings, value === undefined ? {} : { NOTIFY_KEY: value }, (line) => lines.push(line)).key;
    expect([key(server.secret.slice(2)), key(`${server.secret}\n`), key()]).toEqual([server.secret, server.secret, undefined]);
    expect(lines).toEqual([]);
    expect([key("a password"), key("00".repeat(32))]).toEqual([undefined, undefined]);
    expect(lines).toEqual(Array(2).fill("notify: NOTIFY_KEY is not 32 bytes of hex"));
  });

  it("speaks POST and JSON only, at its addresses, and GET at the one that gives its key", async () => {
    const { handle } = serverWith();
    expect((await handle(post("ready", {}))).status).toBe(405);
    expect((await handle(new Request(`${SITE}${API}/sent`))).status).toBe(405);
    expect((await handle(post("watch", {}))).status).toBe(404);
    expect((await handle(new Request(`${SITE}${API}/sent`, { method: "POST", body: "{" }))).status).toBe(400);
    expect((await handle(new Request(`${SITE}${API}/sent`, { method: "POST", body: JSON.stringify({ pad: "x".repeat(9000) }) }))).status).toBe(413);
    expect((await handle(post("sent", { id: "zz", to: "x", kind: "give" }))).status).toBe(400);
    expect((await handle(post("sent", null))).status).toBe(400);
    expect((await handle(post("thanked", { tx: "ab".repeat(32) }))).status).toBe(400);
  });

  describe("in a browser, by Web Push", () => {
    const FCM = "https://fcm.googleapis.com/fcm/send/dK3-abc:APA91b";
    const pushPlace = (browser: ReturnType<typeof fakeBrowser>, over: Partial<WebPushTo> = {}): WebPushTo => ({ via: "webpush", endpoint: browser.endpoint, p256dh: browser.p256dh, auth: browser.auth, lang: "en", site: SITE, ...over });
    /** One fetch for both: Farcaster's client by its host, the browser's push service by every other. */
    const both = (client: ReturnType<typeof fakeClient>, browser: ReturnType<typeof fakeBrowser>) => ((input: RequestInfo | URL, init?: RequestInit) => (new URL(String(input)).hostname === "api.farcaster.xyz" ? client.fetch(input, init) : browser.fetch(input, init))) as typeof fetch;

    it("draws one VAPID key from the server's own, the same each time, and says it beside the server's key", async () => {
      expect(vapidOf(server.secret)).toEqual(vapidOf(server.secret));
      expect(vapidOf(server.secret).publicKey).not.toBe(vapidOf(newChatKey().secret).publicKey);
      expect([Buffer.from(vapidOf(server.secret).publicKey, "base64url").length, Buffer.from(vapidOf(server.secret).privateKey, "base64url").length]).toEqual([65, 32]);
      const said = (await (await serverWith().handle(new Request(`${SITE}${API}/ready`))).json()) as { push: string };
      expect(said.push).toBe(vapidOf(server.secret).publicKey);
    });

    it("posts only to the push services of the list, over https, on their own port", () => {
      const browser = fakeBrowser(FCM);
      for (const endpoint of [FCM, "https://updates.push.services.mozilla.com/wpush/v2/gAAA", "https://web.push.apple.com/QGv", "https://wns2-par02p.notify.windows.com/w/?token=x"]) expect(checkPush(pushPlace(browser, { endpoint }))).toBeDefined();
      for (const endpoint of ["https://evil.example/fcm/send/x", "https://notify.windows.com.evil.example/w", "https://notify.windows.com/w", "https://fcm.googleapis.com:8443/fcm/send/x", "https://u:p@fcm.googleapis.com/fcm/send/x", "http://fcm.googleapis.com/fcm/send/x", "not a url"]) expect(checkPush(pushPlace(browser, { endpoint }))).toBeUndefined();
      expect(checkPush(pushPlace(browser, { endpoint: "https://push.test/x" }), ["push.test"])).toBeDefined();
    });

    it("tells a raiser of an answer in their browser beside their Farcaster client: encrypted to the browser's keys, signed by the server's VAPID key, opening their list", async () => {
      const browser = fakeBrowser(FCM);
      const client = fakeClient();
      const on = serverWith({ fetch: both(client, browser) }, client);
      const inbox = newChatKey();
      const watch = await ask(inbox, { to: [place("tok"), pushPlace(browser, { lang: "ru" })] });
      const wrap = await send(inbox.pub);
      expect(await say(on, "sent", { id: wrap.id, to: inbox.pub, kind: "give" })).toEqual([200, 1]);
      expect(browser.pushed.map((p) => p.url)).toEqual([FCM]);
      const [pushed] = browser.pushed;
      const bell = await bellOf(watch, server.secret, inbox.pub);
      expect(browser.open(pushed!.body)).toEqual({ ...WORDS.ru.answer, url: `${SITE}/my/raised`, tag: `ahand-${bell}` });
      expect(pushed!.headers).toMatchObject({ "content-encoding": "aes128gcm", ttl: String(PUSH_TTL_SECONDS), urgency: "high", topic: bell.slice(-32) });
      const claims = browser.vapid(pushed!.headers.authorization!, vapidOf(server.secret).publicKey);
      expect(claims).toMatchObject({ aud: "https://fcm.googleapis.com", sub: SITE });
      // What the push service sees names no Hand, no words and no key.
      expect(Buffer.from(pushed!.body).toString("latin1")).not.toMatch(/aHand|ответ|my\/raised/);
      expect(JSON.stringify(pushed!.headers)).not.toContain(inbox.pub.slice(2));
      expect(on.lines.some((line) => line.includes(FCM) || line.includes(browser.auth))).toBe(false);
    });

    it("tells no push service outside the list, and no subscription with no VAPID key to sign by", async () => {
      const browser = fakeBrowser("https://push.evil.example/send/x");
      const on = serverWith({ fetch: browser.fetch });
      const inbox = newChatKey();
      await ask(inbox, { to: [pushPlace(browser)] });
      const wrap = await send(inbox.pub);
      await on.handle(post("sent", { id: wrap.id, to: inbox.pub, kind: "give" }));
      expect(browser.pushed).toEqual([]);
      const stand = fakeBrowser("https://push.test/send/x");
      const other = newChatKey();
      await ask(other, { to: [pushPlace(stand)] });
      const again = await send(other.pub);
      await serverWith({ fetch: stand.fetch, pushHosts: ["push.test"] }).handle(post("sent", { id: again.id, to: other.pub, kind: "give" }));
      expect(stand.pushed.length).toBe(1);
    });

    it("says one thing to a browser once on a running function, and a thanks the push service had no room for once more, half a minute later", async () => {
      let status = 201;
      const browser = fakeBrowser(FCM, () => status);
      const run = runningWith({ fetch: browser.fetch });
      const inbox = newChatKey();
      await ask(inbox, { to: [pushPlace(browser)] });
      const wrap = await send(inbox.pub);
      for (let n = 0; n < 3; n++) await run.handle(post("sent", { id: wrap.id, to: inbox.pub, kind: "give" }));
      expect(browser.pushed.length).toBe(1);
      // Gone (410): not tried again, and nothing is deleted: the server keeps nothing, the page takes it out.
      const gone = newChatKey();
      await ask(gone, { to: [pushPlace(browser)] });
      status = 410;
      await run.handle(post("sent", { id: (await send(gone.pub)).id, to: gone.pub, kind: "give" }));
      await run.host.run();
      expect(browser.pushed.length).toBe(2);
      // Over the limit for a thanks: once more, after the pause.
      const chat = newChatKey();
      const signer = "0x1111111111111111111111111111111111111111";
      const dataHash = `0x${"ab".repeat(32)}`;
      await ask(chat, { role: "giver", to: [pushPlace(browser)], thanks: { ...HAND, signer, dataHash } });
      run.thanks.thanks.push({ chainId: HAND.chainId, core: CORE, handId: 12n, signer, dataHash } as unknown as Thanks);
      status = 429;
      await run.handle(post("thanked", { tx: "cd".repeat(32), to: chat.pub }));
      status = 201;
      await run.host.run();
      expect(browser.pushed.length).toBe(4);
      expect(browser.open(browser.pushed[3]!.body)).toMatchObject({ ...WORDS.en.thanks, url: `${SITE}/my/given` });
    });
  });
});
