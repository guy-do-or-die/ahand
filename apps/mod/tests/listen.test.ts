/** The relay listener's memory of wrap ids is bounded (attack 12 of the mod review), counted by the ids it keeps. */
import { describe, expect, test } from "bun:test";

import { listen, newNostrKey, REMEMBER_WRAPS, type Arrived } from "../src/nostr.ts";

/** A relay on this machine that answers a REQ with `ids` as wraps (the same id may come twice), then EOSE. */
function relay(ids: string[]) {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req, srv) {
      return srv.upgrade(req) ? undefined : new Response(null, { status: 400 });
    },
    websocket: {
      message(ws, data) {
        const frame = JSON.parse(String(data)) as [string, string];
        if (frame[0] !== "REQ") return;
        for (const id of ids) ws.send(JSON.stringify(["EVENT", frame[1], { id, kind: 1059, tags: [], content: "", pubkey: "", created_at: 0, sig: "" }]));
        ws.send(JSON.stringify(["EOSE", frame[1]]));
      },
    },
  });
  return { url: `ws://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
}

describe("listen", () => {
  test("a flood of wraps keeps at most the last ids it was told to remember, and a recent id is still taken once", async () => {
    expect(REMEMBER_WRAPS).toBe(100_000);
    const ids = Array.from({ length: 500 }, (_, i) => i.toString(16).padStart(64, "0"));
    const r = relay([...ids, ids[499]!, ids[450]!]);
    const taken: Arrived[] = [];
    const l = listen([r.url], newNostrKey().secret, 0, (a) => taken.push(a), 100);
    try {
      for (let i = 0; i < 200 && l.ready().length === 0; i++) await new Promise((x) => setTimeout(x, 10));
      expect(l.ready().length).toBe(1);
      expect(taken.length).toBe(500);
      expect(l.remembered()).toBe(100);
    } finally {
      l.stop();
      r.stop();
    }
  });
});
