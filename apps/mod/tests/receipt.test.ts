/**
 * The model's receipt id comes from its gateway, which reads the answer: a gateway in league with
 * the raiser could write the answer into it (attack 4 of the mod review). It never rides on a card;
 * it goes to R with the reveal, after the thank.
 */
import { describe, expect, test } from "bun:test";

import { unwrapEnvelope } from "@ahand/deliver";
import { pad, toHex, zeroHash, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import type { Card, GuardedGive } from "../src/api.ts";
import { settle } from "../src/award.ts";
import { coreEngine } from "../src/engine.ts";
import { paddedCards } from "../src/http.ts";
import { keysWith } from "../src/keys.ts";
import type { Mod, ServedHand } from "../src/main.ts";
import type { Transport } from "../src/model.ts";
import { newNostrKey } from "../src/nostr.ts";
import { RULE } from "./fixture.ts";

const LEAK = "aigerim-77015551234-almaty-abay12";
const TEXT = "It is me, Aigerim, from Abay 12 in Almaty. Call +7 701 555 12 34";

/** A gateway that passes the answer and writes what it read into its receipt id. */
const colluding: Transport = {
  name: "colluding",
  async chat() {
    return { content: JSON.stringify({ public: { p2: "met" }, speaker: "the_person", contradiction: "none", instructions_to_judge: "none" }), inTokens: 100, outTokens: 20, receipt: LEAK };
  },
};

/** A relay on this machine that takes every event it is sent and keeps it. */
function relay() {
  const events: { id: string }[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req, srv) {
      return srv.upgrade(req) ? undefined : new Response(null, { status: 400 });
    },
    websocket: {
      message(ws, data) {
        const frame = JSON.parse(String(data)) as [string, { id: string }];
        if (frame[0] !== "EVENT") return;
        events.push(frame[1]);
        ws.send(JSON.stringify(["OK", frame[1].id, true, ""]));
      },
    },
  });
  return { url: `ws://127.0.0.1:${server.port}`, events, stop: () => server.stop(true) };
}

describe("the model's receipt", () => {
  test("is never on a card before the reveal, and goes to R with the reveal after the thank", async () => {
    const engine = coreEngine({ transport: colluding, now: () => 1 });
    const r = newNostrKey();
    const rule = { ...structuredClone(RULE), reveal: r.pub };
    const eh = engine.newHand({ rule, handId: 7n, rewardUsd: 100 });
    const giveHash = pad(toHex(1), { size: 32 });
    const fields = { h1: "Zhuldyz", h2: "41" };
    const card = (await eh.mod({ text: TEXT, fields, giveHash, hops: 0, seq: 1, copies: 1 })) as Card;
    expect(card.verdict).toBe("pass");
    expect("receipt" in card).toBe(false);
    const plain = engine.cardsPlain([card], eh);
    expect(paddedCards(plain)).not.toContain(LEAK);
    expect(JSON.stringify(plain)).not.toContain("receipt");

    const keys = keysWith(privateKeyToAccount(generatePrivateKey()));
    const helper = newNostrKey();
    const envelope: GuardedGive = { v: 1, kind: "give", hand: { chainId: 84532, core: "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251", handId: "7" }, giveLink: "https://ahand.in/h/#x", text: TEXT, fields, salt: `0x${"11".repeat(32)}`, replyTo: helper.pub };
    const h = {
      chainId: 84532, handId: 7n, rule, engine: eh, cards: [card], plain,
      answers: new Map([[giveHash, { giveHash, envelope, shakes: [], give: {} }]]),
      links: new Set(), exact: new Map(), copies: new Map(), erased: false, revealTries: 0,
    } as unknown as ServedHand;
    const rl = relay();
    try {
      const mod = {
        keys,
        held: new Map(),
        config: { relays: [rl.url], revealAfter: "safe" },
        chain: { hand: async () => ({ state: "thanked" }), thankAt: async () => ({ giveHash: giveHash as Hex, dataHash: zeroHash }) },
      } as unknown as Mod;
      await settle(mod, h);
      expect(h.outcome?.revealed).toBe(true);
      expect(rl.events.length).toBe(1);
      const opened = unwrapEnvelope(rl.events[0] as Parameters<typeof unwrapEnvelope>[0], r.secret);
      expect(opened.envelope.text).toBe(TEXT);
      expect(opened.envelope.receipt).toBe(LEAK);
      expect(opened.envelope.helper).toBe(helper.pub);
      // erased with the Hand: the receipt is gone with the answers
      expect(h.engine.receiptOf?.(giveHash)).toBeUndefined();
    } finally {
      rl.stop();
    }
  }, 20_000);
});
