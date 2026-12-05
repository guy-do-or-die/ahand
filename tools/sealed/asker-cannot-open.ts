#!/usr/bin/env bun
/**
 * The shot "invalid MAC": the asker's own key cannot open an answer sealed to the verifier.
 *
 *   bun tools/sealed/asker-cannot-open.ts --relay ws://127.0.0.1:18547 --judge http://127.0.0.1:8080 \
 *       [--reveal-key-file <file with { "secret": "0x…" }>] [--limit 20]
 *   bun tools/sealed/asker-cannot-open.ts --relay ws://127.0.0.1:18547 --to 0x<N> --self-test
 *
 * It reads from the relay every gift wrap addressed to the verifier's inbox key N (N from the
 * verifier's /v1/info, or --to), then tries to open each one with the asker's reveal key R, the
 * key the asker holds and the page keeps in its address fragment. Each try ends in NIP-44's
 * `invalid MAC`: the wrap's outer layer is encrypted to N, and only N's secret, which exists only
 * in the enclave's RAM, opens it. With --judge it then shows the verifier did open them: the
 * Hand's public `received` counter (pass --chain and --hand).
 *
 * --self-test needs no verifier: it makes a throwaway N, seals one answer to it, shows R failing
 * and N opening. That is the control: the same code opens the wrap with the right key.
 *
 * R: from --reveal-key-file (JSON `{ "secret": "0x…" }`), else a fresh key (any key but N's gives
 * the same result; the asker's real R is no better than a stranger's).
 */
import { readFileSync } from "node:fs";

import { newChatKey, nostrTransport, publicKeyOf, unwrapEnvelope, type HandRef, type Hex } from "@ahand/deliver";

import type { HandBody } from "../../packages/judge/src/api.ts";
import { bare, flagsOf, getSigned, infoOf, line, opened, optional, readRelay, text, type RawEvent } from "./lib.ts";

const flags = flagsOf(process.argv.slice(2), ["relay", "judge", "to", "reveal-key-file", "limit", "self-test", "chain", "hand"]);
const relay = text(flags, "relay");
const judge = optional(flags, "judge");
const limit = Number(text(flags, "limit", "20"));
const selfTest = flags["self-test"] === true;

function revealKey(): { secret: Hex; pub: Hex } {
  const path = optional(flags, "reveal-key-file");
  if (!path) return newChatKey();
  const parsed = JSON.parse(readFileSync(path, "utf8")) as { secret?: string };
  if (!parsed.secret || !/^0x[0-9a-fA-F]{64}$/.test(parsed.secret)) throw new Error("--reveal-key-file: no secret");
  return { secret: parsed.secret as Hex, pub: publicKeyOf(parsed.secret) };
}

const R = revealKey();
let N: Hex;
let nSecret: Hex | undefined;
if (selfTest) {
  const k = newChatKey();
  N = k.pub;
  nSecret = k.secret;
  const hand: HandRef = { chainId: 31337, core: "0x0000000000000000000000000000000000000001", handId: "1" };
  const helper = newChatKey();
  await nostrTransport([relay]).send(N, { v: 1, kind: "give", hand, giveLink: "self-test", text: "Zhuldyz, flat 14, the dog is Barsik" }, helper.secret);
} else {
  const info = judge ? await infoOf(judge) : undefined;
  const to = optional(flags, "to") ?? info?.n;
  if (!to) throw new Error("give --judge, --to <N> or --self-test");
  N = to as Hex;
}

const wraps: RawEvent[] = await readRelay(relay, { kinds: [1059], "#p": [bare(N)], limit });
line("gift wraps to N on the relay", String(wraps.length));
if (wraps.length === 0) {
  console.log("nothing to open: send an answer first (scenario.ts or flood.ts)");
  process.exit(1);
}

const errors = new Map<string, number>();
let askerOpened = 0;
for (const wrap of wraps) {
  try {
    unwrapEnvelope(wrap as Parameters<typeof unwrapEnvelope>[0], R.secret);
    askerOpened++;
  } catch (e) {
    const msg = (e as Error).message;
    errors.set(msg, (errors.get(msg) ?? 0) + 1);
  }
}
line("opened with the asker's key R", `${askerOpened} of ${wraps.length}`);
for (const [msg, n] of errors) line("  error", `${msg} ×${n}`);

if (nSecret) {
  const first = unwrapEnvelope(wraps[wraps.length - 1] as Parameters<typeof unwrapEnvelope>[0], nSecret);
  line("opened with N's secret (control)", `yes: "${first.envelope.text}"`);
} else if (judge && optional(flags, "hand")) {
  const info = await infoOf(judge);
  const body = await opened(await getSigned<HandBody>(judge, `/v1/hands/${text(flags, "chain", "84532")}/${text(flags, "hand")}`), info.k);
  line("opened in the enclave (public counter)", `received ${body.counts.received}`);
}
process.exit(askerOpened === 0 ? 0 : 2);
