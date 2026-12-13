import { plugin } from "bun";
import { afterAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MAX_READ, newChatKey, newestOf, openWatch, publicKeyOf, readMark, readWatch, signWatch, storeBlobs, type Hex, type NostrEvent, type OutboxEntry, type Watch } from "@ahand/deliver";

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

const { notifier, RENEW_SECONDS } = await import("../src/notify");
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

function stand(options: { inside?: boolean; details?: Details; on?: boolean; server?: string; relays?: string[]; store?: Map<string, NostrEvent>; nowMs?: number } = {}) {
  const handlers = new Map<string, Handler[]>();
  const posted: { path: string; body: Record<string, unknown> }[] = [];
  const store = options.store ?? new Map<string, NostrEvent>();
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
    keep: async (event) => {
      state.kept++;
      store.set(event.pubkey, event);
    },
    origin: () => SITE,
    lang: () => "ru",
    now: () => state.nowMs,
    pause: async (ms) => void state.pauses.push(ms),
    asked: async () => state.asked,
    markAsked: async () => {
      state.asked = true;
    },
  });
  const emit = (name: string, payload: Parameters<Handler>[0] = {}) => {
    for (const handler of handlers.get(name) ?? []) handler(payload);
  };
  return { notify, posted, state, store, emit };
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
  test("a wrap a relay took in the last ten minutes, once, with its id, recipient and kind", async () => {
    const { notify, posted } = stand({ inside: false });
    notify.toldSent(entry({ acks: 0 }));
    notify.toldSent(entry({ wrap: undefined }));
    notify.toldSent(entry({ lastTry: Math.floor(Date.now() / 1000) - 700 }));
    notify.toldSent(entry());
    notify.toldSent(entry({ acks: 3 }));
    await settle();
    expect(posted).toEqual([{ path: "/api/notify/sent", body: { id: "cc".repeat(32), to: `0x${"aa".repeat(32)}`, kind: "give" } }]);
  });

  test("a thanks' transaction and whose answer it was for, once, in one spelling", async () => {
    const { notify, posted } = stand({ inside: false });
    notify.toldThanked(`0x${"AB".repeat(32)}`, CHAT);
    notify.toldThanked(`0x${"ab".repeat(32)}`, CHAT);
    // A pasted answer names no chat key: there is nobody to tell.
    notify.toldThanked(`0x${"ef".repeat(32)}`, undefined);
    await settle();
    expect(posted).toEqual([{ path: "/api/notify/thanked", body: { tx: `0x${"ab".repeat(32)}`, to: CHAT } }]);
  });

  test("what the server had no answer to is said again after a pause, three times at most", async () => {
    const { notify, posted, state } = stand({ inside: false });
    state.answers = [false, false];
    notify.toldThanked(`0x${"ab".repeat(32)}`, CHAT);
    await settle();
    notify.toldThanked(`0x${"ab".repeat(32)}`, CHAT);
    await settle();
    expect(posted.length).toBe(3);
    expect(state.pauses).toEqual([5_000, 30_000]);

    state.answers = [false, false, false];
    notify.toldSent(entry());
    await settle();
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
  test("outside a client nothing is asked or written", async () => {
    const { notify, state } = stand({ inside: false });
    const inbox = secret();
    await notify.watchKey("raiser", inbox, { ask: true, read: "ab".repeat(32) });
    expect([state.adds, state.kept, await onRelays(inbox)]).toEqual([0, 0, undefined]);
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
    const past = stand({ details: DETAILS, nowMs: Date.now() - (RENEW_SECONDS + 60) * 1000 });
    const inbox = secret();
    await past.notify.watchKey("raiser", inbox, { read: "ab".repeat(32) });
    const before = await standing(inbox);
    await stand({ details: DETAILS, store: past.store }).notify.watchKey("raiser", inbox);
    expect((await standing(inbox))!.created_at).toBeGreaterThan(before!.created_at + RENEW_SECONDS);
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
    expect((await onRelays(inbox))!.read).toEqual([3, 2, 1].map((n) => readMark(wrap(n))));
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
    const ahead = await signWatch(inbox, server.pub, { v: 1, role: "raiser", to: [placeOf()], read: [] }, Math.floor(Date.now() / 1000) + 600);
    await storeBlobs(URLS, [ahead]);
    await stand({ details: DETAILS }).notify.watchKey("raiser", inbox, { read: wrap(1) });
    expect((await onRelays(inbox))!.read).toEqual([readMark(wrap(1))]);
  });
});
