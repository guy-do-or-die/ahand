#!/usr/bin/env bun
/**
 * A flood of junk answers to a guarded Hand's verifier, on the stand's relay or a fork's, never on
 * a public relay (the script refuses any relay that is not on this machine).
 *
 *   bun tools/sealed/flood.ts --relay ws://127.0.0.1:18547 --judge http://127.0.0.1:8080 \
 *       --chain 31337 --core 0x… --hand 1 [--count 200]
 *   bun tools/sealed/flood.ts --relay ws://127.0.0.1:18547 --to 0x<N, x-only> [--count 200]
 *
 * Each answer is a NIP-17 gift wrap to the verifier's inbox key N from a fresh, throwaway chat
 * key, so nothing ties two of them together. The mix is what a spammer can send without a live
 * link of the Hand, in five kinds, so every cheap stage of the sieve (READER.md §7.4) has work:
 *
 *   wrong-hand   a give for another Hand id                         → dropped: route
 *   no-link      a give whose link is not a link                    → dropped: route
 *   copy         one text, the same junk link, sent again and again → dropped: dup (after the first)
 *   oversize     a text past the 4 KB limit                         → dropped: size
 *   noise        a give of random characters                        → dropped: junk or route
 *
 * None of them reaches the model: a give that does not check against Core is dropped before any
 * hidden fact is compared. With --judge the script prints the Hand's public counters before and
 * after, from the verifier's signed answer. Then it reads the relay as the verifier's key would
 * be addressed (#p = N) and as the asker's would: the relay holds every wrap for N and none for
 * the asker, and the asker's key opens none of them (asker-cannot-open.ts shows that one alone).
 */
import { newChatKey, nostrTransport, type Envelope, type HandRef, type Hex } from "@ahand/deliver";

import type { HandBody } from "../../packages/judge/src/api.ts";
import { bare, flagsOf, getSigned, infoOf, line, opened, optional, readRelay, requireLocal, text } from "./lib.ts";

const KINDS = ["wrong-hand", "no-link", "copy", "oversize", "noise"] as const;
type Kind = (typeof KINDS)[number];

const flags = flagsOf(process.argv.slice(2), ["relay", "judge", "to", "chain", "core", "hand", "count"]);
const relay = text(flags, "relay");
requireLocal(relay, "--relay");
const judge = optional(flags, "judge");
const count = Number(text(flags, "count", "200"));
if (!Number.isSafeInteger(count) || count < 1 || count > 10_000) throw new Error("--count: 1 to 10000");

const info = judge ? await infoOf(judge) : undefined;
const to = (optional(flags, "to") ?? info?.n) as Hex | undefined;
if (!to) throw new Error("give --judge (its N is read from /v1/info) or --to <N>");

const hand: HandRef = {
  chainId: Number(text(flags, "chain", "31337")),
  core: text(flags, "core", "0x0000000000000000000000000000000000000001") as Hex,
  handId: text(flags, "hand", "1"),
};

async function counts(): Promise<HandBody["counts"] | undefined> {
  if (!judge || !info || !optional(flags, "hand")) return undefined;
  const body = await opened(await getSigned<HandBody>(judge, `/v1/hands/${hand.chainId}/${hand.handId}`), info.k);
  return body.counts;
}

function junk(kind: Kind, i: number): Omit<Envelope, "replyTo"> {
  const base = { v: 1 as const, kind: "give" as const, hand };
  switch (kind) {
    case "wrong-hand":
      return { ...base, hand: { ...hand, handId: String(BigInt(hand.handId) + 1000n + BigInt(i)) }, giveLink: `junk-${i}`, text: `I know her, call me #${i}` };
    case "no-link":
      return { ...base, giveLink: `not-a-link-${i}`, text: `She moved to Astana, the dog is Rex #${i}` };
    case "copy":
      return { ...base, giveLink: "same-junk-link", text: "try google, it's easy" };
    case "oversize":
      return { ...base, giveLink: `big-${i}`, text: "x".repeat(4 * 1024 + 1) };
    case "noise":
      return { ...base, giveLink: `n-${i}`, text: Array.from({ length: 80 }, () => String.fromCharCode(33 + Math.floor(Math.random() * 90))).join("") };
  }
}

const before = await counts();
if (before) line("counters before", JSON.stringify(before));

const transport = nostrTransport([relay]);
const sent: Record<Kind, number> = { "wrong-hand": 0, "no-link": 0, copy: 0, oversize: 0, noise: 0 };
let acked = 0;
const started = performance.now();
const BATCH = 20;
for (let i = 0; i < count; i += BATCH) {
  const batch = await Promise.all(
    Array.from({ length: Math.min(BATCH, count - i) }, async (_, k) => {
      const kind = KINDS[(i + k) % KINDS.length]!;
      sent[kind]++;
      const from = newChatKey();
      return transport.send(to, junk(kind, i + k), from.secret);
    }),
  );
  acked += batch.filter((s) => s.relays.some((a) => a.ok)).length;
}
const ms = Math.round(performance.now() - started);
line("junk answers sent", `${count} in ${ms} ms (${JSON.stringify(sent)})`);
line("accepted by the relay", String(acked));

const askerKey = newChatKey();
const [toN, toAsker] = await Promise.all([
  readRelay(relay, { kinds: [1059], "#p": [bare(to)], limit: count + 50 }),
  readRelay(relay, { kinds: [1059], "#p": [bare(askerKey.pub)], limit: 10 }),
]);
line("wraps the relay holds for N", String(toN.length));
line("wraps the relay holds for an asker's key", String(toAsker.length));

if (judge) {
  // The verifier drops junk as it arrives; give it a moment to read the relay.
  await new Promise((r) => setTimeout(r, 3_000));
  const after = await counts();
  if (after) {
    line("counters after", JSON.stringify(after));
    const dropped = Object.values(after.dropped).reduce((a, b) => a + b, 0);
    line("received · dropped", `${after.received} received · ${dropped} dropped`);
  }
}
process.exit(0);
