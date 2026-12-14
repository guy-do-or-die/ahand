/**
 * The count server for a stand's site brought up with `--count`: the app's requests to /api/count
 * are answered by the server's own handler (apps/count) over a store in memory, and each body is
 * kept for the spec to read.
 */
import type { BrowserContext } from "@playwright/test";

import { countFunction } from "../../../apps/count/src/count.ts";
import type { CountEvent } from "../../../apps/count/src/shape.ts";
import { memoryStore } from "../../../apps/count/tests/store.ts";
import { readStand, standSlot } from "./stand";

export interface Counts {
  /** Every body sent, as it was sent, with the address it went to, the status it got and the request's headers. */
  sent: { path: string; body: string; status: number; headers: Record<string, string> }[];
  /** The bodies sent to /api/count, read as JSON. */
  events: () => CountEvent[];
  store: ReturnType<typeof memoryStore>;
}

/** The build's mark in the stand's page, or undefined where the stand counts nothing. */
export async function countedBuild(site: string): Promise<string | undefined> {
  const page = await fetch(`${site}/`).then((answer) => answer.text());
  return /<meta name="ahand-build" content="([0-9a-f]{12})" \/>/.exec(page)?.[1];
}

export const NO_COUNTS = `the stand in slot ${standSlot()} counts nothing: bun infra/stand/stand.ts up --slot ${standSlot()} --count`;

/** Answers /api/count and /api/count/details for everything `context` opens. Without a store, as a host that has none. */
export async function serveCounts(context: BrowserContext, build: string | undefined, into?: Counts, options: { store?: false } = {}): Promise<Counts> {
  const counts: Counts = into ?? { sent: [], events: () => counts.sent.filter(({ path }) => path === "/api/count").map(({ body }) => JSON.parse(body) as CountEvent), store: memoryStore() };
  const record = (await fetch(`${readStand().site}/build.json`).then((answer) => answer.json())) as { files: { path: string }[] };
  const scripts = record.files.map(({ path }) => path).filter((path) => /^assets\/.*\.js$/.test(path));
  const handle = countFunction({ build: build ?? "", scripts, store: options.store === false ? undefined : counts.store.command });
  await context.route(/\/api\/count(?:\/|$)/, async (route) => {
    const request = route.request();
    const body = request.postData() ?? "";
    const answer = await handle(new Request(request.url(), { method: request.method(), ...(request.method() === "POST" ? { body } : {}) }));
    counts.sent.push({ path: new URL(request.url()).pathname, body, status: answer.status, headers: await request.allHeaders() });
    await route.fulfill({ status: answer.status, headers: { "cache-control": answer.headers.get("cache-control") ?? "" } });
  });
  return counts;
}
