import { afterAll, beforeAll, expect, test } from "bun:test";

import { KEEP_NOW, KEEP_STOP } from "./logic";

/**
 * The worker's own wiring (worker.ts), run against a stand-in worker scope. Activation must wait
 * for nothing but the claim: while the activate work lasts the worker is "activating", and Safari
 * holds every request of the pages it controls until it is "activated", so keeping the build under
 * it left a first visit's page without its files (and "Log in" without Privy) for as long as the
 * whole build took to fetch. The page asks for keeping instead, once the worker is active.
 */

type Listener = (event: { request?: Request; data?: unknown; waitUntil(work: Promise<unknown>): void; respondWith?(answer: Promise<Response>): void }) => void;

const listeners = new Map<string, Listener>();
const asked: string[] = [];
let claimed = 0;
const scope = {
  addEventListener: (type: string, listener: Listener) => void listeners.set(type, listener),
  skipWaiting: async () => undefined,
  clients: { claim: async () => void claimed++ },
  registration: { unregister: async () => true },
  location: { origin: "https://site.test" },
  caches: { keys: async () => [], match: async () => undefined, open: async () => ({ match: async () => undefined, put: async () => undefined }), delete: async () => true },
  // The server takes its time: /build.json and every file of the build stay unanswered.
  fetch: (input: Request | string) => {
    asked.push(new URL(typeof input === "string" ? input : input.url, "https://site.test").pathname);
    return new Promise<Response>(() => undefined);
  },
  crypto,
  navigator: {},
};

const globals = globalThis as Record<string, unknown>;
/** What the build sets in the worker (vite.keep.config.ts). */
const built: Record<string, unknown> = { __AHAND_KEEP__: true, __AHAND_PACKS__: "", __AHAND_HEADERS__: { app: {}, exit: "" } };
const before = { self: globals.self };

beforeAll(async () => {
  globals.self = scope;
  Object.assign(globals, built);
  await import("./worker");
});

afterAll(() => {
  globals.self = before.self;
  for (const name of Object.keys(built)) delete globals[name];
});

test("activation waits for the claim alone, never for keeping the build", async () => {
  let activation: Promise<unknown> | undefined;
  listeners.get("activate")!({ waitUntil: (work) => void (activation = work) });
  const settled = await Promise.race([activation!.then(() => "active"), new Promise((done) => setTimeout(() => done("still activating"), 200))]);
  expect(settled).toBe("active");
  expect(claimed).toBe(1);
  expect(asked).toEqual([]);
});

test("keeping starts when the page asks, under the message's own waitUntil", async () => {
  const kept: Promise<unknown>[] = [];
  listeners.get("message")!({ data: "something else", waitUntil: (work) => void kept.push(work) });
  expect(kept).toHaveLength(0);
  listeners.get("message")!({ data: KEEP_NOW, waitUntil: (work) => void kept.push(work) });
  expect(kept).toHaveLength(1);
});

test("a person who stops keeping while the keeper waits is kept nothing, and no look at the record is made", async () => {
  const work: Promise<unknown>[] = [];
  const tell = (data: unknown) => listeners.get("message")!({ data, waitUntil: (done) => void work.push(done) });
  tell(KEEP_NOW);
  tell(KEEP_STOP);
  await Promise.all(work);
  expect(work).toHaveLength(1);
  expect(asked).toEqual([]);
});

test("a file is answered without starting a keep of its own", async () => {
  const kept: Promise<unknown>[] = [];
  let answered: Promise<Response> | undefined;
  listeners.get("fetch")!({
    request: new Request("https://site.test/assets/app.js"),
    respondWith: (answer) => void (answered = answer),
    waitUntil: (work) => void kept.push(work),
  });
  expect(answered).toBeDefined();
  expect(kept).toHaveLength(0);
  await new Promise((done) => setTimeout(done, 0));
  expect(asked).toEqual(["/assets/app.js"]);
});
