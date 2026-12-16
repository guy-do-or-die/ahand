/**
 * Measures how long a page that listens on many keys waits for every relay's read, in Chromium:
 *
 *   bun packages/deliver/scripts/fanout.ts [keys=45] [relay…]
 *
 * With the transport's own settings, as the app runs it (time limit 3 s); FANOUT_TIMEOUT_MS sets
 * another time limit.
 * One transport over the recommended relays (or those given), `keys` fresh keys listened on at
 * once, as a page with that many open Hands and chat keys does. For each relay it prints how many
 * WebSockets the page opened to it and when the reads were complete (EOSE): the first key, the
 * median and the last, in seconds from the first `listen`. Fresh keys have nothing stored, so the
 * time is the connections and the relay's answer, not the data. Reads only; publishes nothing.
 */
import { chromium } from "@playwright/test";
import { RECOMMENDED_RELAYS } from "../src/relays.ts";

const keys = Number(process.argv[2] ?? 45);
const timeoutMs = process.env.FANOUT_TIMEOUT_MS ? Number(process.env.FANOUT_TIMEOUT_MS) : undefined;
const relays = process.argv.length > 3 ? process.argv.slice(3) : RECOMMENDED_RELAYS.map((relay) => relay.url);
if (!Number.isInteger(keys) || keys < 1) {
  console.error("usage: bun packages/deliver/scripts/fanout.ts [keys] [relay…]");
  process.exit(2);
}

const built = await Bun.build({ entrypoints: [`${import.meta.dir}/../src/index.ts`], target: "browser", format: "esm", minify: false });
if (!built.success) throw new Error(built.logs.join("\n"));
const bundle = await built.outputs[0]!.text();

type Result = { url: string; sockets: number; read: number[]; failed: number; opens: number[] };

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto("about:blank");
  const results: Result[] = await page.evaluate(
    async ({ bundle, keys, relays, timeoutMs }) => {
      const mod = await import(URL.createObjectURL(new Blob([bundle], { type: "text/javascript" })));
      const opens = new Map<string, number[]>();
      const t0 = performance.now();
      const Base = WebSocket;
      class Counted extends Base {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols);
          const at = String(url);
          if (!opens.has(at)) opens.set(at, []);
          this.addEventListener("open", () => opens.get(at)!.push((performance.now() - t0) / 1000));
        }
      }
      const transport = mod.nostrTransport(relays, { WebSocket: Counted, pingMs: 0, ...(timeoutMs ? { timeoutMs } : {}) });
      const read = new Map<string, number[]>(relays.map((url: string) => [url, []]));
      const failed = new Map<string, number>(relays.map((url: string) => [url, 0]));
      const stops: Array<() => void> = [];
      for (let i = 0; i < keys; i++) {
        const done = new Set<string>();
        stops.push(
          transport.listen(mod.newChatKey().secret, () => undefined, undefined, {
            onRelay: (r: { url: string; state: string }) => {
              if (r.state === "read" && !done.has(r.url)) {
                done.add(r.url);
                read.get(r.url)!.push((performance.now() - t0) / 1000);
              } else if (r.state === "failed") failed.set(r.url, failed.get(r.url)! + 1);
            },
          }),
        );
      }
      const deadline = performance.now() + 90_000;
      while (performance.now() < deadline && [...read.values()].some((times) => times.length < keys)) await new Promise((r) => setTimeout(r, 100));
      stops.forEach((stop) => stop());
      return relays.map((url: string) => ({ url, sockets: opens.get(url)?.length ?? 0, read: read.get(url)!, failed: failed.get(url)!, opens: opens.get(url) ?? [] }));
    },
    { bundle, keys, relays, timeoutMs },
  );
  const at = (times: number[], q: number) => (times.length ? [...times].sort((a, b) => a - b)[Math.min(times.length - 1, Math.floor(q * times.length))]!.toFixed(1) : "-");
  console.log(`${keys} keys, Chromium ${browser.version()}`);
  console.log("relay | sockets opened | keys read | first / median / last read, s");
  for (const r of results) console.log(`${r.url} | ${r.sockets} | ${r.read.length} of ${keys}${r.failed ? ` (${r.failed} failed marks)` : ""} | ${at(r.read, 0)} / ${at(r.read, 0.5)} / ${at(r.read, 1)}`);
  const all = results.flatMap((r) => r.read);
  console.log(`every key read on every relay by ${all.length === keys * results.length ? Math.max(...all).toFixed(1) : "never (see above)"} s`);
} finally {
  await browser.close();
}
