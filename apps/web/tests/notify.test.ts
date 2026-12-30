import { plugin } from "bun";
import { afterAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { blobUntil, MAX_READ, newChatKey, newestOf, openWatch, publicKeyOf, readMark, readWatch, signWatch, storeBlobs, WATCH_SECONDS, type Hex, type NostrEvent, type OutboxEntry, type Watch } from "@ahand/deliver";

/**
 * Being told without opening the app (src/notify.ts): a page says which wrap it sent and which
 * transaction thanked, and inside a Farcaster client keeps a watch for a key on the relays, with
 * the details the client gives, for the notify server alone. The client is a stand-in (its context,
 * its events, its "add" sheet), the server a stand-in `post` that records what was posted and a key,
 * the relays the stand's own (infra/relay/relay.ts). Each `stand()` is one device with a store of its own.
 */

const example = readFileSync(join(import.meta.dir, "../src/config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

const { notifier, AGAIN_MS, RENEW_LEFT_SECONDS } = await import("../src/notify");
type PushSub = import("../src/notify").PushSub;
type Kept = import("../src/store/db").WatchRecord;
const { startRelay } = (await import(`${import.meta.dir}/../../../infra/relay/relay.ts`)) as { startRelay(options: { port: number; log?: (line: string) => void }): { url: string; stop(): Promise<void> } };

const relays = [0, 1].map(() => startRelay({ port: 0, log: () => undefined }));
afterAll(async () => void (await Promise.all(relays.map((relay) => relay.stop()))));
const URLS = relays.map((relay) => relay.url);
const server = newChatKey();

const SITE = "https://ahand.test";
const DETAILS = { url: "https://api.farcaster.xyz/v1/frame-notifications", token: "tok-1" };
type Details = typeof DETAILS;
type Handler = (payload: { notificationDetails?: Details }) => void;
const placeOf = (token = "tok-1", lang = "ru") => ({ via: "farcaster" as const, ...DETAILS, token, lang, site: SITE });

/** What the relays hold for a key, as the server opens it. */
async function standing(secret: Hex, urls = URLS): Promise<NostrEvent | undefined> {
  return newestOf((await readWatch(urls, publicKeyOf(secret))).values());
}
async function onRelays(secret: Hex, urls = URLS): Promise<Watch | undefined> {
  const event = await standing(secret, urls);
  return event && openWatch(event, server.secret, publicKeyOf(secret));
}

/** What a browser keeps of its push subscription: the subscription now, and the one its watches named last. */
type PushPlace = { now?: PushSub; before?: string; gone?: string[] };
const SUB: PushSub = { endpoint: "https://fcm.googleapis.com/fcm/send/laptop-1", p256dh: `B${"a".repeat(86)}`, auth: "c".repeat(22) };
const pushPlaceOf = (sub = SUB, lang = "ru") => ({ via: "webpush" as const, ...sub, lang, site: SITE });

function stand(options: { inside?: boolean; details?: Details; on?: boolean; server?: string; relays?: string[]; store?: Map<string, Kept>; nowMs?: number; push?: PushPlace } = {}) {
  const handlers = new Map<string, Handler[]>();
  const posted: { path: string; body: Record<string, unknown> }[] = [];
  const store = options.store ?? new Map<string, Kept>();
  const state = { adds: 0, kept: 0, answers: [] as boolean[], pauses: [] as number[], server: "server" in options ? options.server : server.pub, addAnswer: {} as { notificationDetails?: Details } | Error, asked: false, nowMs: options.nowMs ?? Date.now(), context: { client: options.details ? { notificationDetails: options.details } : {} } };
  const client = {
    get context() {
      return Promise.resolve(state.context);
    },
    on(name: string, handler: Handler) {
      handlers.set(name, [...(handlers.get(name) ?? []), handler]);
    },
    actions: {
      async addMiniApp() {
        state.adds++;
        if (state.addAnswer instanceof Error) throw state.addAnswer;
        return state.addAnswer;
      },
    },
  };
  const notify = notifier({
    on: options.on ?? true,
    client: async () => ((options.inside ?? true) ? (client as never) : undefined),
    server: async () => state.server,
    post: async (path, body) => {
      posted.push({ path, body: body as Record<string, unknown> });
      return state.answers.shift() ?? true;
    },
    relays: options.relays ?? URLS,
    kept: async (key) => store.get(key),
    keep: async (key, change) => {
      const was = store.get(key) ?? { pubkey: key, read: [] };
      const next = change(was);
      if (next?.event?.id !== was.event?.id) state.kept++;
      if (next) store.set(key, next);
      else store.delete(key);
    },
    origin: () => SITE,
    lang: () => "ru",
    now: () => state.nowMs,
    pause: async (ms) => {
      state.pauses.push(ms);
      await settle();
    },
    asked: async () => state.asked,
    markAsked: async () => {
      state.asked = true;
    },
    pushed: async () => options.push?.now,
    pushedBefore: async () => options.push?.before,
    markPushed: async (endpoint) => {
      if (options.push) options.push.before = endpoint;
    },
    pushGone: async () => options.push?.gone,
    markPushGone: async (endpoints) => {
      if (options.push) options.push.gone = endpoints;
    },
  });
  const emit = (name: string, payload: Parameters<Handler>[0] = {}) => {
    for (const handler of handlers.get(name) ?? []) handler(payload);
  };
  return { notify, posted, state, store, emit };
}

/** A relay that says nothing while `slow.on`: what it was asked then is lost. */
function lateRelay(url: string, slow: { on: boolean }): { url: string; stop(): Promise<void> } {
  const door = Bun.serve<{ up: WebSocket; waiting: string[] }, never>({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request, server) => (server.upgrade(request, { data: { up: new WebSocket(url), waiting: [] } }) ? undefined : new Response("no")),
    websocket: {
      open(ws) {
        const { up, waiting } = ws.data;
        up.onopen = () => waiting.splice(0).forEach((message) => up.send(message));
        up.onmessage = (message) => void (slow.on || ws.send(String(message.data)));
      },
      message(ws, message) {
        const { up, waiting } = ws.data;
        if (up.readyState === 1) up.send(String(message));
        else waiting.push(String(message));
      },
      close: (ws) => ws.data.up.close(),
    },
  });
  return { url: `ws://127.0.0.1:${door.port}`, stop: () => door.stop(true) };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
/** Until it holds, however slow a busy machine is, and a moment more for one thing too many. */
const until = async (holds: () => boolean | Promise<boolean>) => {
  for (let waited = 0; !(await holds()) && waited < 4000; waited += 20) await settle();
  await settle();
};
const secret = () => newChatKey().secret;
const CHAT = `0x${"cd".repeat(32)}`;

const entry = (over: Partial<OutboxEntry> = {}): OutboxEntry => ({
  key: "e1",
  to: `0x${"aa".repeat(32)}`,
  envelope: { v: 1, kind: "give", hand: { chainId: 31337, core: "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251", handId: "1" }, giveLink: "x", replyTo: `0x${"bb".repeat(32)}` },
  at: 1,
  relays: {},
  acks: 1,
  of: 5,
  tries: 1,
  lastTry: Math.floor(Date.now() / 1000),
  wrap: { id: "cc".repeat(32), pubkey: "dd".repeat(32), created_at: 1, kind: 1059, tags: [], content: "", sig: "ee".repeat(64) },
  ...over,
});

describe("what a page says it sent", () => {
  test("a wrap a relay took in the last ten minutes, with its id, recipient and kind: at once, and once more since the answer tells nothing", async () => {
    const { notify, posted, state } = stand({ inside: false });
    notify.toldSent(entry({ acks: 0 }));
    notify.toldSent(entry({ wrap: undefined }));
    notify.toldSent(entry({ lastTry: Math.floor(Date.now() / 1000) - 700 }));
    notify.toldSent(entry());
    notify.toldSent(entry({ acks: 3 }));
    await until(() => posted.length === 2);
    expect(posted).toEqual(Array(2).fill({ path: "/api/notify/sent", body: { id: "cc".repeat(32), to: `0x${"aa".repeat(32)}`, kind: "give" } }));
    expect(state.pauses).toEqual([AGAIN_MS[2]]);
  });

  test("a thanks' transaction and whose answer it was for, in one spelling", async () => {
    const { notify, posted } = stand({ inside: false });
    notify.toldThanked(`0x${"AB".repeat(32)}`, CHAT);
    notify.toldThanked(`0x${"ab".repeat(32)}`, CHAT);
    // A pasted answer names no chat key: there is nobody to tell.
    notify.toldThanked(`0x${"ef".repeat(32)}`, undefined);
    await until(() => posted.length === 2);
    expect(posted).toEqual(Array(2).fill({ path: "/api/notify/thanked", body: { tx: `0x${"ab".repeat(32)}`, to: CHAT } }));
  });

  test("a tip's transaction and whose answer it was for", async () => {
    const { notify, posted } = stand({ inside: false });
    notify.toldTipped(`0x${"AB".repeat(32)}`, CHAT);
    notify.toldTipped(`0x${"ab".repeat(32)}`, CHAT);
    notify.toldTipped(`0x${"ef".repeat(32)}`, undefined);
    await until(() => posted.length === 2);
    expect(posted).toEqual(Array(2).fill({ path: "/api/notify/tipped", body: { tx: `0x${"ab".repeat(32)}`, to: CHAT } }));
  });

  test("what the server had no answer to is said again after a pause, three times at most", async () => {
    const { notify, posted, state } = stand({ inside: false });
    state.answers = [false, false];
    notify.toldThanked(`0x${"ab".repeat(32)}`, CHAT);
    await until(() => posted.length === 3);
    notify.toldThanked(`0x${"ab".repeat(32)}`, CHAT);
    await settle();
    expect(posted.length).toBe(3);
    expect(state.pauses).toEqual([5_000, 30_000]);

    state.answers = [false, false, false];
    notify.toldSent(entry());
    await until(() => posted.length === 6);
    expect(posted.length).toBe(6);
  });

  test("a site with no notify server says nothing", async () => {
    const { notify, posted, state } = stand({ on: false, details: DETAILS });
    const key = secret();
    notify.toldSent(entry());
    notify.toldThanked(`0x${"ab".repeat(32)}`, CHAT);
    await notify.watchKey("raiser", key, { ask: true });
    await settle();
    expect(posted).toEqual([]);
    expect(state.adds).toBe(0);
    expect(await onRelays(key)).toBeUndefined();
  });
});

describe("asking to be told, inside a Farcaster client", () => {
  test("outside a client nothing is asked, and a key nobody watches stays so: nothing of what was read is kept", async () => {
    const { notify, state, store } = stand({ inside: false });
    const inbox = secret();
    await notify.watchKey("raiser", inbox, { ask: true, read: "ab".repeat(32) });
    expect([state.adds, state.kept, store.size, await onRelays(inbox)]).toEqual([0, 0, 0, undefined]);
  });

  test("with the client's details, the watch stands on the relays for the server, and opening the page again writes nothing anew", async () => {
    const first = stand({ details: DETAILS });
    const inbox = secret();
    await first.notify.watchKey("raiser", inbox);
    expect(await onRelays(inbox)).toEqual({ v: 1, role: "raiser", to: [placeOf()], read: [] });
    const event = await standing(inbox);
    await first.notify.watchKey("raiser", inbox);
    // A reload, and a list opened again: a new page over the same store.
    const second = stand({ details: DETAILS, store: first.store });
    await second.notify.watchKey("raiser", inbox);
    expect((await standing(inbox))?.id).toBe(event!.id);
    expect([first.state.kept, second.state.kept]).toEqual([1, 0]);
  });

  test("a relay that lost the watch is given the very same one again", async () => {
    const first = stand({ details: DETAILS, relays: [URLS[0]!] });
    const inbox = secret();
    await first.notify.watchKey("raiser", inbox);
    expect(await standing(inbox, [URLS[1]!])).toBeUndefined();
    await stand({ details: DETAILS, store: first.store }).notify.watchKey("raiser", inbox);
    expect((await standing(inbox, [URLS[1]!]))?.id).toBe((await standing(inbox, [URLS[0]!]))!.id);
  });

  test("a watch nearer its end is written anew, with all it said", async () => {
    const past = stand({ details: DETAILS, nowMs: Date.now() - (WATCH_SECONDS - RENEW_LEFT_SECONDS) * 1000 });
    const inbox = secret();
    await past.notify.watchKey("raiser", inbox, { read: "ab".repeat(32) });
    const before = await standing(inbox);
    await stand({ details: DETAILS, store: past.store }).notify.watchKey("raiser", inbox);
    expect(blobUntil((await standing(inbox))!)! - blobUntil(before!)!).toBeGreaterThan(15 * 24 * 3600);
    expect((await onRelays(inbox))!.read).toEqual([readMark("ab".repeat(32))]);
  });

  test("without details nothing is written; once the client turns notifications on, what was asked for is", async () => {
    const { notify, state, emit } = stand();
    const inbox = secret();
    await notify.watchKey("raiser", inbox);
    expect(state.kept).toBe(0);
    emit("notificationsEnabled", { notificationDetails: DETAILS });
    await until(async () => (await onRelays(inbox)) !== undefined);
    expect((await onRelays(inbox))?.to).toEqual([placeOf()]);
  });

  test("a giver's watch names the Give its thanks is for, keeps it where the network does not say, and drops it once no thanks can come", async () => {
    const { notify, state } = stand({ details: DETAILS });
    const chat = secret();
    const thanks = { chainId: 31337, core: "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251", handId: "1", signer: "0x1111111111111111111111111111111111111111", dataHash: `0x${"ab".repeat(32)}` };
    await notify.watchKey("giver", chat, { ask: true, thanks });
    expect(state.adds).toBe(0);
    expect(await onRelays(chat)).toMatchObject({ role: "giver", thanks });
    await stand({ details: DETAILS }).notify.watchKey("giver", chat);
    expect(await onRelays(chat)).toMatchObject({ thanks });
    await notify.watchKey("giver", chat, { thanks: null });
    expect((await onRelays(chat))!.thanks).toBeUndefined();
  });

  test("with notifications off, the client is asked once on this device to add the app, and its answer's details are used; taken back, the watch is empty", async () => {
    const { notify, state, emit } = stand();
    state.addAnswer = { notificationDetails: { ...DETAILS, token: "tok-2" } };
    const [one, two] = [secret(), secret()];
    await notify.watchKey("raiser", one);
    expect(state.adds).toBe(0);
    await notify.watchKey("raiser", two, { ask: true });
    // Both keys asked for on this page go with the details the client gave.
    await until(async () => Boolean((await onRelays(one)) && (await onRelays(two))));
    expect(state.adds).toBe(1);
    expect([(await onRelays(one))?.to, (await onRelays(two))?.to]).toEqual([[placeOf("tok-2")], [placeOf("tok-2")]]);
    emit("miniAppRemoved");
    await until(async () => !(await onRelays(one)) && !(await onRelays(two)));
    expect([(await standing(one))?.content, (await standing(two))?.content]).toEqual(["", ""]);
    const kept = state.kept;
    await notify.watchKey("raiser", secret(), { ask: true });
    expect([state.adds, state.kept]).toEqual([1, kept]);
    // Switched on again, the same watches come back.
    emit("notificationsEnabled", { notificationDetails: DETAILS });
    await until(async () => Boolean((await onRelays(one)) && (await onRelays(two))));
    expect((await onRelays(one))?.to).toEqual([placeOf()]);
  });

  test("a server with no key: the person is asked for nothing, and is asked once it has one", async () => {
    const { notify, state } = stand({ server: undefined });
    await notify.watchKey("raiser", secret(), { ask: true });
    expect([state.adds, state.asked]).toEqual([0, false]);
    state.server = server.pub;
    await notify.watchKey("raiser", secret(), { ask: true });
    expect(state.adds).toBe(1);
  });

  test("a server whose key was changed: the watch is written for the new one when its page opens", async () => {
    const inbox = secret();
    const before = stand({ details: DETAILS, server: newChatKey().pub });
    await before.notify.watchKey("raiser", inbox);
    expect([Boolean(await standing(inbox)), await onRelays(inbox)]).toEqual([true, undefined]);
    await stand({ details: DETAILS, store: before.store }).notify.watchKey("raiser", inbox);
    expect((await onRelays(inbox))?.to).toEqual([placeOf()]);
  });

  test("a client that refuses to add the app changes nothing and is not asked again", async () => {
    const { notify, state } = stand();
    state.addAnswer = new Error("rejected_by_user");
    await notify.watchKey("raiser", secret(), { ask: true });
    await notify.watchKey("giver", secret(), { ask: true });
    expect([state.adds, state.kept]).toEqual([1, 0]);
  });
});

describe("asking to be told, in an ordinary browser", () => {
  const wrap = (n: number) => (n + 0x100).toString(16).padStart(4, "0").repeat(16);
  test("nothing is written until the person turns it on, then every key the page wants, with this browser's subscription", async () => {
    const browser: PushPlace = {};
    const { notify } = stand({ inside: false, push: browser });
    const [inbox, chat] = [secret(), secret()];
    await notify.watchKey("raiser", inbox, { ask: true });
    await notify.watchKey("giver", chat, { ask: true });
    expect([await onRelays(inbox), await onRelays(chat)]).toEqual([undefined, undefined]);
    browser.now = SUB;
    await notify.pushOn(SUB);
    expect(await onRelays(inbox)).toEqual({ v: 1, role: "raiser", to: [pushPlaceOf()], read: [] });
    expect((await onRelays(chat))?.to).toEqual([pushPlaceOf()]);
    expect(browser.before).toBe(SUB.endpoint);
    // The next page in this browser gives the same: nothing is written anew.
    const event = await standing(inbox);
    await stand({ inside: false, push: browser }).notify.watchKey("raiser", inbox);
    expect((await standing(inbox))?.id).toBe(event!.id);
  });

  test("a browser beside a phone in a Farcaster client: both are told, each at its own place", async () => {
    const inbox = secret();
    const phone = stand({ details: DETAILS });
    await phone.notify.watchKey("raiser", inbox, { read: wrap(1) });
    const browser: PushPlace = {};
    const laptop = stand({ inside: false, push: browser });
    await laptop.notify.watchKey("raiser", inbox);
    browser.now = SUB;
    await laptop.notify.pushOn(SUB);
    expect(await onRelays(inbox)).toMatchObject({ to: [pushPlaceOf(), placeOf()], read: [readMark(wrap(1))] });
    // The phone opens again and keeps the browser's place.
    await stand({ details: DETAILS, store: phone.store }).notify.watchKey("raiser", inbox, { read: wrap(2) });
    expect((await onRelays(inbox))?.to).toEqual([pushPlaceOf(), placeOf()]);
  });

  test("a subscription gone since the last page is taken out, and one made anew takes its place; the phone's stays", async () => {
    const inbox = secret();
    await stand({ details: DETAILS }).notify.watchKey("raiser", inbox);
    const browser: PushPlace = { now: SUB };
    const laptop = stand({ inside: false, push: browser });
    await laptop.notify.pushOn(SUB);
    await laptop.notify.watchKey("raiser", inbox);
    await until(async () => (await onRelays(inbox))?.to.length === 2);
    // The person blocked notifications in the browser's settings: the next page has no subscription.
    browser.now = undefined;
    await stand({ inside: false, push: browser, store: laptop.store }).notify.watchKey("raiser", inbox);
    await until(async () => (await onRelays(inbox))?.to.length === 1);
    expect((await onRelays(inbox))?.to).toEqual([placeOf()]);
    expect(browser.before).toBeUndefined();
    // Allowed again, a new subscription.
    const anew = { ...SUB, endpoint: "https://fcm.googleapis.com/fcm/send/laptop-2" };
    browser.now = anew;
    const later = stand({ inside: false, push: browser, store: laptop.store });
    await later.notify.watchKey("raiser", inbox);
    await later.notify.pushOn(anew);
    expect((await onRelays(inbox))?.to).toEqual([pushPlaceOf(anew), placeOf()]);
  });

  test("turned off, the subscription is taken out of the watches this page wants at once, and of each other this device kept once its page opens; the phone's stays", async () => {
    const [inbox, chat] = [secret(), secret()];
    await stand({ details: DETAILS }).notify.watchKey("raiser", inbox);
    const browser: PushPlace = { now: SUB };
    const laptop = stand({ inside: false, push: browser });
    await laptop.notify.watchKey("raiser", inbox);
    await laptop.notify.watchKey("giver", chat);
    await laptop.notify.pushOn(SUB);
    await until(async () => (await onRelays(inbox))?.to.length === 2 && (await onRelays(chat))?.to.length === 1);
    // A page that knows only the inbox key: the person turns notifications off there.
    const page = stand({ inside: false, push: browser, store: laptop.store });
    await page.notify.watchKey("raiser", inbox);
    browser.now = undefined;
    await page.notify.pushOff();
    expect((await onRelays(inbox))?.to).toEqual([placeOf()]);
    expect((await onRelays(chat))?.to).toEqual([pushPlaceOf()]);
    expect([browser.before, browser.gone]).toEqual([undefined, [SUB.endpoint]]);
    // The giver's page opens later in this browser and takes it out of the chat key's watch: no place is left.
    const later = stand({ inside: false, push: browser, store: laptop.store });
    await later.notify.watchKey("giver", chat);
    await until(async () => (await onRelays(chat)) === undefined);
    expect(await onRelays(chat)).toBeUndefined();
    // A watch that no longer names it is not written again.
    const event = await standing(inbox);
    await stand({ inside: false, push: browser, store: laptop.store }).notify.watchKey("raiser", inbox);
    expect((await standing(inbox))?.id).toBe(event!.id);
    // Turned on again, a new subscription takes its place, and the old one stays remembered for the watches not opened yet.
    const anew = { ...SUB, endpoint: "https://fcm.googleapis.com/fcm/send/laptop-2" };
    browser.now = anew;
    const again = stand({ inside: false, push: browser, store: laptop.store });
    await again.notify.watchKey("raiser", inbox);
    await again.notify.pushOn(anew);
    expect((await onRelays(inbox))?.to).toEqual([pushPlaceOf(anew), placeOf()]);
    expect(browser.gone).toEqual([SUB.endpoint]);
  });

  test("a site with no notify server subscribes nothing and writes nothing", async () => {
    const browser: PushPlace = { now: SUB };
    const { notify } = stand({ inside: false, on: false, push: browser });
    const inbox = secret();
    await notify.watchKey("raiser", inbox, { ask: true });
    await notify.pushOn(SUB);
    expect(await onRelays(inbox)).toBeUndefined();
  });
});

describe("what was read lets the bell ring again", () => {
  const wrap = (n: number) => n.toString(16).padStart(4, "0").repeat(16);

  test("each genuine message read marks the watch, the newest first, up to what it holds", async () => {
    const { notify } = stand({ details: DETAILS });
    const inbox = secret();
    await notify.watchKey("raiser", inbox);
    await notify.watchKey("raiser", inbox, { read: wrap(1) });
    expect((await onRelays(inbox))!.read).toEqual([readMark(wrap(1))]);
    const more = Array.from({ length: MAX_READ + 1 }, (_, n) => wrap(n + 2));
    await Promise.all(more.map((read) => notify.watchKey("raiser", inbox, { read })));
    expect((await onRelays(inbox))!.read).toEqual(more.reverse().slice(0, MAX_READ).map(readMark));
  });

  test("a page closed before the relays heard of it: the next one gives them what was read", async () => {
    const first = stand({ details: DETAILS });
    const inbox = secret();
    await first.notify.watchKey("raiser", inbox);
    const offline = stand({ details: DETAILS, store: first.store, relays: ["ws://127.0.0.1:1"] });
    await offline.notify.watchKey("raiser", inbox, { read: wrap(1) });
    expect((await onRelays(inbox))!.read).toEqual([]);
    await stand({ details: DETAILS, store: first.store }).notify.watchKey("raiser", inbox);
    expect((await onRelays(inbox))!.read).toEqual([readMark(wrap(1))]);
  });

  test("a second device with the same token leaves the watch as it is, and reading the same message there changes nothing", async () => {
    const inbox = secret();
    const [phone, laptop] = [stand({ details: DETAILS }), stand({ details: DETAILS })];
    await phone.notify.watchKey("raiser", inbox, { read: wrap(1) });
    const event = await standing(inbox);
    await laptop.notify.watchKey("raiser", inbox);
    await laptop.notify.watchKey("raiser", inbox, { read: wrap(1) });
    expect((await standing(inbox))!.id).toBe(event!.id);
    // What only the laptop read counts for both, and the phone, behind with its own copy, goes on from it.
    await laptop.notify.watchKey("raiser", inbox, { read: wrap(2) });
    await stand({ details: DETAILS, store: phone.store }).notify.watchKey("raiser", inbox, { read: wrap(3) });
    expect(new Set((await onRelays(inbox))!.read)).toEqual(new Set([3, 2, 1].map((n) => readMark(wrap(n)))));
  });

  test("a second device with another token is told too, and taking one back leaves the other", async () => {
    const inbox = secret();
    const [phone, laptop] = [stand({ details: DETAILS }), stand({ details: { ...DETAILS, token: "tok-2" } })];
    await phone.notify.watchKey("raiser", inbox, { read: wrap(1) });
    await laptop.notify.watchKey("raiser", inbox);
    expect(await onRelays(inbox)).toMatchObject({ to: [placeOf("tok-2"), placeOf("tok-1")], read: [readMark(wrap(1))] });
    await stand({ details: DETAILS, store: phone.store }).notify.watchKey("raiser", inbox, { read: wrap(2) });
    expect((await onRelays(inbox))!.to).toHaveLength(2);
    laptop.emit("notificationsDisabled");
    await until(async () => (await onRelays(inbox))!.to.length === 1);
    expect(await onRelays(inbox)).toMatchObject({ to: [placeOf("tok-1")], read: [readMark(wrap(2)), readMark(wrap(1))] });
  });

  test("a watch from a clock that runs ahead is still replaced", async () => {
    const inbox = secret();
    const ahead = await signWatch(inbox, server.pub, { v: 1, role: "raiser", to: [placeOf()], read: [] }, { now: Math.floor(Date.now() / 1000) + 3 * 24 * 3600 });
    await storeBlobs(URLS, [ahead]);
    await stand({ details: DETAILS }).notify.watchKey("raiser", inbox, { read: wrap(1) });
    expect((await onRelays(inbox))!.read).toEqual([readMark(wrap(1))]);
  });

  test("read in an ordinary browser, or where notifications are off, it counts for the phone that is told", async () => {
    const inbox = secret();
    await stand({ details: DETAILS }).notify.watchKey("raiser", inbox);
    const browser = stand({ inside: false });
    await browser.notify.watchKey("raiser", inbox);
    expect(browser.state.kept).toBe(0);
    await browser.notify.watchKey("raiser", inbox, { read: wrap(1) });
    expect(await onRelays(inbox)).toMatchObject({ to: [placeOf()], read: [readMark(wrap(1))] });
    await stand().notify.watchKey("raiser", inbox, { read: wrap(2) });
    expect(await onRelays(inbox)).toMatchObject({ to: [placeOf()], read: [2, 1].map((n) => readMark(wrap(n))) });
  });

  test("the last comment seen is said in the watch that stands, from any page, and stays when another says something else", async () => {
    const inbox = secret();
    const browser = stand({ inside: false });
    await browser.notify.watchKey("raiser", inbox, { said: "QmOne" });
    expect(await onRelays(inbox)).toBeUndefined();
    await stand({ details: DETAILS }).notify.watchKey("raiser", inbox);
    await stand({ inside: false }).notify.watchKey("raiser", inbox, { said: "QmTwo" });
    expect(await onRelays(inbox)).toMatchObject({ to: [placeOf()], said: "QmTwo" });
    await stand({ details: DETAILS }).notify.watchKey("raiser", inbox, { read: wrap(1) });
    expect(await onRelays(inbox)).toMatchObject({ said: "QmTwo", read: [readMark(wrap(1))] });
  });

  test("what was read is the device's before anything is waited for, and the next page says it, in a client or not", async () => {
    for (const inside of [true, false]) {
      const inbox = secret();
      await stand({ details: DETAILS }).notify.watchKey("raiser", inbox);
      const store = new Map<string, Kept>();
      // Another watch holds the line, and the server has not said its key yet: the page closes there.
      const closed = stand({ ...(inside ? { details: DETAILS } : { inside }), store, relays: ["ws://127.0.0.1:1"] });
      void closed.notify.watchKey("raiser", secret(), { read: wrap(9) });
      void closed.notify.watchKey("raiser", inbox, { read: wrap(1) });
      expect(store.get(publicKeyOf(inbox).slice(2))?.read).toEqual([readMark(wrap(1))]);
      await stand({ ...(inside ? { details: DETAILS } : { inside }), store }).notify.watchKey("raiser", inbox);
      expect((await onRelays(inbox))!.read).toEqual([readMark(wrap(1))]);
      expect(store.get(publicKeyOf(inbox).slice(2))?.read).toEqual([]);
    }
  });

  test("what one device read with no relay in reach is not lost when another writes meanwhile", async () => {
    const inbox = secret();
    const phone = stand({ details: DETAILS });
    await phone.notify.watchKey("raiser", inbox);
    await stand({ details: DETAILS, store: phone.store, relays: ["ws://127.0.0.1:1"] }).notify.watchKey("raiser", inbox, { read: wrap(1) });
    // The page's own memory of it is gone too: only the watch it signed names it.
    phone.store.set(publicKeyOf(inbox).slice(2), { ...phone.store.get(publicKeyOf(inbox).slice(2))!, read: [] });
    const other = stand({ details: { ...DETAILS, token: "tok-2" } });
    await other.notify.watchKey("raiser", inbox, { read: wrap(2) });
    await stand({ details: DETAILS, store: phone.store }).notify.watchKey("raiser", inbox);
    const both = (await onRelays(inbox))!;
    expect([both.to.length, new Set(both.read)]).toEqual([2, new Set([1, 2].map((n) => readMark(wrap(n))))]);
    // And there it stands: neither device has anything to add.
    const event = await standing(inbox);
    for (const store of [other.store, phone.store]) await stand({ details: { ...DETAILS, token: store === phone.store ? "tok-1" : "tok-2" }, store }).notify.watchKey("raiser", inbox);
    expect((await standing(inbox))!.id).toBe(event!.id);
  });

  test("a device with no watch of its own does not take a slow relay's silence, or one empty relay's answer, for there being none", async () => {
    const inbox = secret();
    // Older than any watch the laptop could make, so one written blindly would take its place.
    const phone = stand({ details: DETAILS, nowMs: Date.now() - 5 * 24 * 3600 * 1000 });
    await phone.notify.watchKey("raiser", inbox, { read: wrap(1) });
    const before = await standing(inbox);
    const slow = { on: true };
    const late = URLS.map((url) => lateRelay(url, slow));
    const empty = startRelay({ port: 0, log: () => undefined });
    try {
      const laptop = stand({ details: { ...DETAILS, token: "tok-2" }, relays: [empty.url, ...late.map((relay) => relay.url)] });
      await laptop.notify.watchKey("raiser", inbox);
      expect((await standing(inbox))!.id).toBe(before!.id);
      // It tries again by itself, and goes on from what stands.
      slow.on = false;
      await until(async () => (await onRelays(inbox))!.to.length === 2);
      expect(await onRelays(inbox)).toMatchObject({ to: [placeOf("tok-2"), placeOf()], read: [readMark(wrap(1))] });
      // A Hand raised here just now is nobody else's yet: its first watch waits for no proof.
      const own = secret();
      slow.on = true;
      await stand({ details: DETAILS, relays: [URLS[0]!, ...late.map((relay) => relay.url)] }).notify.watchKey("raiser", own, { ask: true });
      expect(await onRelays(own, [URLS[0]!])).toBeDefined();
    } finally {
      await Promise.all([empty.stop(), ...late.map((relay) => relay.stop())]);
    }
  }, 40_000);

  test("the watches one page writes together share neither a time nor an end", async () => {
    const { notify } = stand({ details: DETAILS });
    const keys = Array.from({ length: 6 }, secret);
    await Promise.all(keys.map((key) => notify.watchKey("raiser", key)));
    const events = await Promise.all(keys.map((key) => standing(key)));
    expect(new Set(events.map((event) => event!.created_at)).size).toBeGreaterThan(4);
    expect(new Set(events.map((event) => blobUntil(event!))).size).toBeGreaterThan(4);
  });
});
