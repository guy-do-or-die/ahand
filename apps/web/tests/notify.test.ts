import { plugin } from "bun";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkWatch, newChatKey, publicKeyOf, type OutboxEntry } from "@ahand/deliver";

/**
 * Being told without opening the app (src/notify.ts): a page says which wrap it sent and which
 * transaction thanked, and inside a Farcaster client asks the notify server to watch a key, with
 * the details the client gives, signed by that key. The client is a stand-in (its context, its
 * events, its "add" sheet); the server is a stand-in `post` that records what was posted.
 */

const example = readFileSync(join(import.meta.dir, "../src/config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

const { notifier } = await import("../src/notify");

const SITE = "https://ahand.test";
const DETAILS = { url: "https://api.farcaster.xyz/v1/frame-notifications", token: "tok-1" };
type Details = typeof DETAILS;
type Handler = (payload: { notificationDetails?: Details }) => void;

function stand(options: { inside?: boolean; details?: Details; on?: boolean; ready?: boolean } = {}) {
  const handlers = new Map<string, Handler[]>();
  const posted: { path: string; body: Record<string, unknown> }[] = [];
  const state = { adds: 0, answers: [] as boolean[], pauses: [] as number[], ready: options.ready ?? true, addAnswer: {} as { notificationDetails?: Details } | Error, asked: false, nowMs: Date.now(), context: { client: options.details ? { notificationDetails: options.details } : {} } };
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
    ready: async () => state.ready,
    post: async (path, body) => {
      posted.push({ path, body: body as Record<string, unknown> });
      return state.answers.shift() ?? true;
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
  return { notify, posted, state, emit };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
/** Until `count` were posted, however slow the signing is on a busy machine, and a moment more for one too many. */
const postedAll = async (posted: readonly unknown[], count: number) => {
  for (let waited = 0; posted.length < count && waited < 4000; waited += 20) await settle();
  await settle();
};
const secret = () => newChatKey().secret;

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

  test("a thanks' transaction, once, in one spelling", async () => {
    const { notify, posted } = stand({ inside: false });
    notify.toldThanked(`0x${"AB".repeat(32)}`);
    notify.toldThanked(`0x${"ab".repeat(32)}`);
    await settle();
    expect(posted).toEqual([{ path: "/api/notify/thanked", body: { tx: `0x${"ab".repeat(32)}` } }]);
  });

  test("what the server had no answer to is said again after a pause, three times at most", async () => {
    const { notify, posted, state } = stand({ inside: false });
    state.answers = [false, false];
    notify.toldThanked(`0x${"ab".repeat(32)}`);
    await settle();
    notify.toldThanked(`0x${"ab".repeat(32)}`);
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
    notify.toldSent(entry());
    notify.toldThanked(`0x${"ab".repeat(32)}`);
    await notify.watchKey("raiser", secret(), { ask: true });
    await settle();
    expect(posted).toEqual([]);
    expect(state.adds).toBe(0);
  });
});

describe("asking to be told, inside a Farcaster client", () => {
  test("outside a client nothing is asked or sent", async () => {
    const { notify, posted, state } = stand({ inside: false });
    await notify.watchKey("raiser", secret(), { ask: true });
    expect(state.adds).toBe(0);
    expect(posted).toEqual([]);
  });

  test("with the client's details, the watch goes once, signed by its key for the site's own address", async () => {
    const { notify, posted } = stand({ details: DETAILS });
    const inbox = secret();
    await notify.watchKey("raiser", inbox);
    await notify.watchKey("raiser", inbox);
    expect(posted.map((p) => p.path)).toEqual(["/api/notify/watch"]);
    expect(await checkWatch(posted[0]!.body, `${SITE}/api/notify/watch`)).toMatchObject({ ok: true, watch: { key: publicKeyOf(inbox).slice(2).toLowerCase(), to: { via: "farcaster", ...DETAILS }, role: "raiser", lang: "ru" } });
  });

  test("without details nothing goes; once the client turns notifications on, what was asked for goes", async () => {
    const { notify, posted, emit } = stand();
    await notify.watchKey("raiser", secret());
    expect(posted).toEqual([]);
    emit("notificationsEnabled", { notificationDetails: DETAILS });
    await postedAll(posted, 1);
    expect(posted.map((p) => p.path)).toEqual(["/api/notify/watch"]);
  });

  test("a giver's watch names the Give its thanks is for", async () => {
    const { notify, posted, state } = stand({ details: DETAILS });
    const thanks = { chainId: 31337, core: "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251", handId: "1", signer: "0x1111111111111111111111111111111111111111", dataHash: `0x${"ab".repeat(32)}` };
    await notify.watchKey("giver", secret(), { ask: true, thanks });
    expect(state.adds).toBe(0);
    expect(JSON.parse(String(posted[0]!.body.watch))).toMatchObject({ role: "giver", thanks });
  });

  test("with notifications off, the client is asked once on this device to add the app, and its answer's details are used", async () => {
    const { notify, posted, state, emit } = stand();
    state.addAnswer = { notificationDetails: { ...DETAILS, token: "tok-2" } };
    await notify.watchKey("raiser", secret());
    expect(state.adds).toBe(0);
    await notify.watchKey("raiser", secret(), { ask: true });
    await postedAll(posted, 2);
    expect(state.adds).toBe(1);
    // Both keys asked for on this page go with the details the client gave.
    expect(posted.map((p) => JSON.parse(String(p.body.watch)).to.token)).toEqual(["tok-2", "tok-2"]);
    emit("miniAppRemoved");
    await postedAll(posted, 4);
    // What was watched for that token is taken back, each by its own key.
    const back = posted.slice(2);
    expect(back.map((p) => JSON.parse(String(p.body.watch))).map(({ stop, to }) => [stop, to.token])).toEqual([[true, "tok-2"], [true, "tok-2"]]);
    expect(await Promise.all(back.map((p) => checkWatch(p.body, `${SITE}/api/notify/watch`).then((checked) => checked.ok)))).toEqual([true, true]);
    const before = posted.length;
    await notify.watchKey("raiser", secret(), { ask: true });
    expect(state.adds).toBe(1);
    expect(posted.length).toBe(before);
  });

  test("a server that can keep no watch: the person is asked for nothing, and is asked once it can", async () => {
    const { notify, state } = stand({ ready: false });
    await notify.watchKey("raiser", secret(), { ask: true });
    expect(state.adds).toBe(0);
    expect(state.asked).toBe(false);
    state.ready = true;
    await notify.watchKey("raiser", secret(), { ask: true });
    expect(state.adds).toBe(1);
  });

  test("a client that refuses to add the app changes nothing and is not asked again", async () => {
    const { notify, posted, state } = stand();
    state.addAnswer = new Error("rejected_by_user");
    await notify.watchKey("raiser", secret(), { ask: true });
    await notify.watchKey("giver", secret(), { ask: true });
    expect(state.adds).toBe(1);
    expect(posted).toEqual([]);
  });
});
