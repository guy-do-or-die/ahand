#!/usr/bin/env bun
/**
 * The people of a demo Hand answer it: each one signs a Give on the Hand's live link, with the
 * words and the hidden-fact fields it commits to, and seals the answer to the mod's inbox
 * key N. The mod answers each with a Held receipt (order of arrival, block of the Hands' chain), signed by K
 * before any hidden fact is compared.
 *
 *   bun tools/mod/scenario.ts --data martina --link '<live address or link>' --rpc <the Hands' chain RPC> \
 *       --relay ws://127.0.0.1:18547 [--mod http://127.0.0.1:8080] [--only martina,impostor]
 *
 * --data names a file in tools/mod/hands/ (martina, lima) or a path. The Hand is raised from
 * the same file's rule with tools/guard.ts raise; this script only answers it. Each person gets a
 * fresh key, which signs the Give and is its payee; nobody here needs gas. N is read from the
 * Hand's own description (`inbox.n1`), never from the mod, so a mod that swapped its
 * key could not catch the answers. With --mod it waits for each Held receipt, checks K signed
 * it, and prints the Hand's public counters at the end. Cards, Pick and the reveal are the
 * asker's: the page /g/, or tools/guard.ts pick and reveal.
 *
 * --core names the Core when the link leaves it out (the stand, a fork).
 *
 * Needs the SDK's guardedWords and the give envelope's fields and salt (packages/sdk/src/guard.ts,
 * packages/deliver/src/envelope.ts).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { newChatKey, nostrTransport, type Envelope, type Hex } from "@ahand/deliver";
import * as sdk from "@ahand/sdk";
import {
  GUARD_STATEMENT,
  answerData,
  answerSalt,
  encodeGive,
  fromText,
  openLink,
  readHand,
  signGiveWithKey,
  toText,
  type Give,
  type SignedGive,
} from "@ahand/sdk";
import { openAddress } from "../../packages/sdk/src/address.ts";
import { createPublicClient, hashTypedData, http, recoverAddress, type Address, type PublicClient } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import type { HandBody, HeldBody, InfoBody, Signed } from "../../apps/mod/src/api.ts";
import { flagsOf, getSigned, infoOf, line, opened, optional, text } from "./lib.ts";

interface Persona {
  id: string;
  who: string;
  text: string;
  fields: Record<string, string>;
  /** "checked": the model reads it, every hidden fact right; "fail": a fact wrong; "cant_verify": no facts given. */
  expect: "checked" | "fail" | "cant_verify";
}
interface HandData {
  id: string;
  title: string;
  personas: Persona[];
}

const guardedWords = (sdk as unknown as { guardedWords?: (text: string, fields: Record<string, string>) => string }).guardedWords;
if (!guardedWords) throw new Error("this SDK has no guardedWords yet: merge the guarded give (packages/sdk/src/guard.ts) first");

const flags = flagsOf(process.argv.slice(2), ["data", "link", "rpc", "relay", "mod", "only", "core"]);
const dataName = text(flags, "data");
const dataPath = dataName.includes("/") || dataName.endsWith(".json") ? dataName : join(import.meta.dirname, "hands", `${dataName}.json`);
const data = JSON.parse(readFileSync(dataPath, "utf8")) as HandData;
const only = optional(flags, "only")?.split(",");
const people = data.personas.filter((p) => !only || only.includes(p.id));

const client = createPublicClient({ transport: http(text(flags, "rpc")) }) as PublicClient;
const chainId = await client.getChainId();
const relays = text(flags, "relay").split(",");
const mod = optional(flags, "mod");
const info: InfoBody | undefined = mod ? await infoOf(mod) : undefined;

// The Hand, from its live link, read against the chain.
const linkText = text(flags, "link");
const getHand = async (head: { core: Address; handId: bigint }) => (await readHand(client, head.core, head.handId)).hand;
// A link may leave out the canonical Core; on the stand or a fork, name it with --core.
const core = optional(flags, "core") as Address | undefined;
const options = core ? { canonicalCore: core, siteChain: chainId } : { siteChain: chainId };
const live = linkText.includes("#") ? await openAddress(linkText, getHand, options) : await openLink(fromText(linkText), getHand, options);
if (!live.linkKey) throw new Error("--link must be a live link (one that carries its key)");
const inbox = live.ofHand.statements.flat().find((s) => s.name === GUARD_STATEMENT.inbox)?.value;
if (!inbox) throw new Error(`the Hand's description has no ${GUARD_STATEMENT.inbox}: not a guarded Hand`);
if (info && info.n.toLowerCase() !== inbox.toLowerCase()) line("warning", `the mod's N (${info.n}) is not the Hand's inbox.n1: answers go to the Hand's`);
const handRef = { chainId, core: live.domain.verifyingContract, handId: live.hand.handId.toString() };
line("Hand", `${data.title}: ${handRef.handId} on Core ${handRef.core} (chain ${chainId})`);
line("sealed to N (inbox.n1)", inbox);

const transport = nostrTransport(relays);
const sent: { persona: Persona; giveHash: Hex }[] = [];
for (const persona of people) {
  const key = generatePrivateKey();
  const giver = privateKeyToAccount(key);
  const salt = answerSalt();
  const words = guardedWords(persona.text, persona.fields);
  const give: Give = {
    signer: giver.address,
    payee: giver.address,
    claimBps: live.end.claimBps,
    routeHash: live.end.routeHash,
    dataHash: answerData(words, salt).dataHash,
  };
  const signedGive: SignedGive = {
    give,
    keySig: await signGiveWithKey(live.linkKey, live.domain, live.hand, give),
    giverSig: await signGiveWithKey(key, live.domain, live.hand, give),
  };
  const giveHash = sdk.giveHash(live.hand, give);
  const giveLink = toText(await encodeGive({ domain: live.domain, hand: live.hand, signedShakes: live.signedShakes, signedGive }, options));
  const chat = newChatKey();
  // An answer with no hidden fact carries no fields: the envelope refuses an empty set.
  const fields = Object.keys(persona.fields).length > 0 ? { fields: persona.fields } : {};
  const envelope = { v: 1, kind: "give", hand: handRef, giveLink, text: persona.text, ...fields, salt } as unknown as Omit<Envelope, "replyTo">;
  const result = await transport.send(inbox as Hex, envelope, chat.secret);
  const acks = result.relays.filter((r) => r.ok).length;
  sent.push({ persona, giveHash });
  line(`${persona.id} (${persona.who})`, `sent to ${acks}/${relays.length} relays, give ${giveHash.slice(0, 10)}…, expect ${persona.expect}`);
}

if (mod && info) {
  // Held: K's receipt of arrival, before any hidden fact is compared.
  for (const { persona, giveHash } of sent) {
    let held: HeldBody | undefined;
    for (let i = 0; i < 20 && !held; i++) {
      try {
        held = await opened(await getSigned<HeldBody>(mod, `/v1/held/${giveHash}`), info.k);
      } catch {
        await new Promise((r) => setTimeout(r, 1_000));
      }
    }
    if (!held) {
      line(`  held ${persona.id}`, "no receipt after 20 s");
      continue;
    }
    const digest = hashTypedData({
      domain: sdk.guardDomain(chainId, held.guard),
      types: sdk.HELD_TYPES,
      primaryType: "Held",
      message: { handId: BigInt(held.held.handId), giveHash: held.held.giveHash, seq: BigInt(held.held.seq), baseBlock: BigInt(held.held.baseBlock) },
    });
    const signer = await recoverAddress({ hash: digest, signature: held.heldSig });
    line(`  held ${persona.id}`, `#${held.held.seq} at block ${held.held.baseBlock}, ${signer.toLowerCase() === info.k.toLowerCase() ? "signed by K" : `signed by ${signer}, NOT K`}`);
  }
  const body = await opened(await getSigned<HandBody>(mod, `/v1/hands/${chainId}/${handRef.handId}`) as Signed<HandBody>, info.k);
  const dropped = Object.values(body.counts.dropped).reduce((a, b) => a + b, 0);
  line("public counters", `${body.counts.received} received · ${dropped} dropped · status ${body.status}`);
}
const expected = people.reduce<Record<string, number>>((acc, p) => ({ ...acc, [p.expect]: (acc[p.expect] ?? 0) + 1 }), {});
line("the asker's cards should read", `${expected.checked ?? 0} checked (each check met, not met or unclear) · ${expected.fail ?? 0} did not pass · ${expected.cant_verify ?? 0} cannot be checked`);
process.exit(0);
