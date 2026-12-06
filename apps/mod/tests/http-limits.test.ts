/** Unsigned endpoints check every length before work that grows with the body (attack 11 of the mod review). */
import { describe, expect, test } from "bun:test";

import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import { keysWith } from "../src/keys.ts";
import type { Mod } from "../src/main.ts";
import { MAX_PRECHECK_SEALED, route } from "../src/http.ts";
import { newNostrKey, sealPayload } from "../src/nostr.ts";

const keys = keysWith(privateKeyToAccount(generatePrivateKey()));
const h = { publicRule: { contact: true, slots: [{ id: "h1", label: "The cat's name?", kind: "name" }] } };
const mod = { keys, served: () => h, config: { chain: { chainId: 84532 } } } as unknown as Mod;
const handle = route(mod);
const helper = newNostrKey();

async function precheck(value: unknown, sealed?: string): Promise<{ status: number; ms: number; problems?: string[] }> {
  const payload = { chainId: 84532, handId: "7", from: helper.pub, sealed: sealed ?? sealPayload(helper.secret, keys.n, value) };
  const t0 = performance.now();
  const r = await handle(new Request("http://x/v1/precheck", { method: "POST", body: JSON.stringify(payload) }));
  const ms = performance.now() - t0;
  if (r.status !== 200) return { status: r.status, ms };
  const out = (await r.json()) as { body: string };
  return { status: 200, ms, problems: (JSON.parse(out.body) as { problems: string[] }).problems };
}

describe("POST /v1/precheck", () => {
  test("a body near its 64 KB limit, whose text would hold the contact pattern for seconds, is answered in under 50 ms, unopened", async () => {
    for (const text of ["a".repeat(40_000), "1.".repeat(20_000), `${"a".repeat(39_998)}@b`]) {
      const r = await precheck({ text, fields: { h1: "Barsik" } });
      expect(r.status).not.toBe(200);
      expect(r.ms).toBeLessThan(50);
    }
  });
  test("a 20 KB text that opens is too long, and the pattern never runs over it", async () => {
    for (const text of ["a".repeat(20_000), "1.".repeat(10_000), `${"a".repeat(19_998)}@b`]) {
      const r = await precheck({ text, fields: { h1: "Barsik" } });
      expect(r.status).toBe(200);
      expect(r.problems).toEqual(["text_too_long"]);
      expect(r.ms).toBeLessThan(50);
    }
  });
  test("the worst text at the 4 KB limit is still answered in under 50 ms, with the contact looked for", async () => {
    const r = await precheck({ text: "a".repeat(4096), fields: { h1: "Barsik" } });
    expect(r.problems).toEqual(["no_contact"]);
    expect(r.ms).toBeLessThan(50);
    expect((await precheck({ text: "It is me, call +7 701 555 12 34", fields: { h1: "Barsik" } })).problems).toEqual([]);
  });
  test("a field far over its 32 characters is too long without being counted", async () => {
    const r = await precheck({ text: "write to me@example.com", fields: { h1: "Б".repeat(8_000) } });
    expect(r.problems).toEqual(["field_too_long"]);
    expect(r.ms).toBeLessThan(50);
    expect((await precheck({ text: "write to me@example.com", fields: { h1: "🐈".repeat(32) } })).problems).toEqual([]);
  });
  test("a sealed text over its limit, or not a string, is a bad request before it is opened", async () => {
    expect((await precheck(undefined, "A".repeat(MAX_PRECHECK_SEALED + 1))).status).toBe(400);
    const payload = { chainId: 84532, handId: "7", from: helper.pub, sealed: 12 };
    expect((await handle(new Request("http://x/v1/precheck", { method: "POST", body: JSON.stringify(payload) }))).status).toBe(400);
  });
});

describe("POST /v1/pick", () => {
  test("a signature over 2 KB is refused before it is recovered or sent to the owner's code", async () => {
    let asked = 0;
    const pickMod = {
      keys,
      served: () => ({ chainId: 84532, handId: 7n, guard: keys.k.address, owner: keys.k.address, published: new Set(), answers: new Map() }),
      chain: { signerCodeSays: async () => (asked++, false) },
      config: { chain: { chainId: 84532 } },
    } as unknown as Mod;
    const pick = async (sig: string) => {
      const body = { chainId: 84532, handId: "7", giveHash: `0x${"cc".repeat(32)}`, cardsHash: `0x${"dd".repeat(32)}`, sig };
      const r = await route(pickMod)(new Request("http://x/v1/pick", { method: "POST", body: JSON.stringify(body) }));
      return JSON.parse(((await r.json()) as { body: string }).body) as { refused?: string };
    };
    expect((await pick(`0x${"ab".repeat(20_000)}`)).refused).toBe("bad-sig");
    expect(asked).toBe(0);
    expect((await pick(`0x${"ab".repeat(2048)}`)).refused).toBe("bad-sig");
    expect(asked).toBe(1);
  });
});
