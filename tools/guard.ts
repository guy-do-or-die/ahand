#!/usr/bin/env bun
/**
 * A guarded Hand (the sealed reader) from a clone, against a stand slot whose verifier runs in
 * operator mode (`bun infra/stand/sealed.ts up --slot N`):
 *
 *   bun tools/guard.ts raise  --slot N --question "…" --fact pet_name=Barsik,Барсик --fact apartment_number=12
 *                             [--one-slot] [--public has_contact] [--reward 5] [--deadline 3600] [--asker 1] [--no-award]
 *   bun tools/guard.ts give   --slot N --hand ID --text "…" --field h1=Barsik [--field h2=12] [--helper 4] [--via 2]
 *   bun tools/guard.ts pick   --slot N --hand ID [--give 0x…]
 *   bun tools/guard.ts award  --slot N --hand ID [--jump]
 *   bun tools/guard.ts reveal --slot N --hand ID
 *
 * `raise` builds the rule, describes the Hand with the verifier's keys and the public rule, raises it
 * through the asker's guard clone, seals the rule to N and prints the live link and the asker's page.
 * `give` runs the helper's check (lines 1–8, the SDK's `checkSealTarget`: line 3 is "operator" on a
 * stand only), commits the words, seals them to N and waits for K's Held. `pick` opens the cards with
 * R and signs the owner's Pick, which the verifier relays. `award` asks the verifier to award the best
 * pass after the deadline (`--jump` moves the stand's clock there). `reveal` waits for the paid words
 * on R and checks them against Core's thanks.
 *
 * Keys are the stand's public test accounts. R's secret stays in the slot's own folder, in the Hand's
 * state file, never on a command line or in this output except inside the asker's page link.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { concat, erc20Abi, encodeFunctionData, keccak256, stringToHex, type Abi, type Address, type Hex } from "viem";
import { privateKeyToAddress } from "viem/accounts";

import { WRAP_BACKDATE, nostrTransport, newChatKey, wrapEnvelope } from "../packages/deliver/src/index.ts";
import type { CardsPlain, CardsBody, GuardedGive, HandBody, InfoBody, PublicItem, PublicRule, PublicTemplate, Rule, RulesBody, RulesSealed, Signed, SlotTemplate } from "../packages/judge/src/api.ts";
import { PUBLIC_TEMPLATES, SLOT_TEMPLATES } from "../packages/judge/src/api.ts";
import { httpAuth, listen, newNostrKey, openPayload, openWrap, sealPayload } from "../packages/judge/src/nostr.ts";
import { checkRule, publicOf } from "../packages/judge/src/rule.ts";
import {
  PICK_TYPES,
  aHandGuardAbi,
  aHandGuardFactoryAbi,
  answerData,
  answerSalt,
  checkGive,
  checkQuote,
  checkSealTarget,
  describeGuarded,
  encodeGive,
  encodeLive,
  fetchHeld,
  fixtureEns,
  guardDomain,
  guardedWords,
  isAnswerOf,
  keyOfSeed,
  newSeed,
  openAddress,
  openSigned,
  packAttachments,
  readHand,
  readThank,
  signGive,
  signGiveWithKey,
  slotValue,
  toAddress,
  type CheckLine,
  type Give,
  type SealCheck,
} from "../packages/sdk/src/index.ts";
import { pathsOf } from "../infra/stand/ports.ts";
import { check, flagValue, raisedIn, standFrom, World } from "../infra/stand/seed.ts";

export const GUARD_USAGE = `bun tools/guard.ts raise|give|pick|award|reveal --slot N … (see the head of tools/guard.ts)`;

const say = (line: string) => console.log(line);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Every value of a repeatable flag. */
function flagValues(argv: string[], name: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) if (argv[i] === name && argv[i + 1] !== undefined) out.push(argv[++i]);
  return out;
}

/** What `bun infra/stand/sealed.ts up` leaves in the slot's folder. */
interface JudgeFile {
  url: string;
  factory: Address;
  usdc: Address;
  jid: Address;
}

/** What `raise` keeps for the later commands: in the slot's folder, never in the repository. */
interface HandState {
  handId: string;
  chainId: number;
  guard: Address;
  asker: number;
  address: string;
  rSecret: string;
  rPub: Hex;
  k: Address;
  n: Hex;
  deadline: number;
  raisedAt: number;
}

function judgeOf(slot: number): JudgeFile {
  const file = join(pathsOf(slot).dir, "mod.json");
  if (!existsSync(file)) throw new Error(`no mod on slot ${slot}: run bun infra/stand/sealed.ts up --slot ${slot}`);
  return JSON.parse(readFileSync(file, "utf8")) as JudgeFile;
}

const stateFile = (slot: number, handId: string) => join(pathsOf(slot).dir, `guard-${handId}.json`);

function stateOf(slot: number, argv: string[]): HandState {
  const handId = flagValue(argv, "--hand");
  if (!handId) throw new Error("--hand ID is required");
  const file = stateFile(slot, handId);
  if (!existsSync(file)) throw new Error(`no state for Hand ${handId} on slot ${slot}: it was not raised by this tool`);
  return JSON.parse(readFileSync(file, "utf8")) as HandState;
}

function encodeCall(abi: readonly unknown[], functionName: string, args: unknown[]): Hex {
  return encodeFunctionData({ abi: abi as Abi, functionName, args });
}

const post = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** A body the verifier signed; K is the Hand's (`terms.verifier`), or for /v1/info the body's own. */
async function signedCall<T>(url: string, k: Address | "own", init?: RequestInit): Promise<T> {
  const answer = await fetch(url, init);
  if (!answer.ok) throw new Error(`${url}: ${answer.status} ${await answer.text()}`);
  const signed = (await answer.json()) as Signed<T>;
  const own = k === "own" ? (JSON.parse(signed.body) as { k: Address }).k : k;
  const body = await openSigned<T>(signed, own);
  if (!body) throw new Error(`${url}: the body is not K's`);
  return body;
}

function printLines(lines: CheckLine[]): void {
  for (const line of lines) {
    const facts = Object.entries(line.facts).map(([key, value]) => `${key}=${value}`).join(" ");
    say(`  ${line.n}. ${line.name.padEnd(8)} ${line.state.padEnd(8)}${line.why ? ` ${line.why}` : ""}${line.at ? ` @${line.at.chain}:${line.at.block}` : ""}${facts ? `  ${facts}` : ""}`);
  }
}

/* ------------------------------------------------------------------ raise */

function factOf(text: string, id: "h1" | "h2"): Rule["slots"][number] {
  const [template, values] = text.split("=", 2);
  check(SLOT_TEMPLATES.includes(template as SlotTemplate), `--fact ${template}: one of ${SLOT_TEMPLATES.join(", ")}`);
  const [value, ...variants] = (values ?? "").split(",").map((v) => slotValue(v)).filter(Boolean);
  check(value && Array.from(value).length <= 32, `--fact ${template}: one value of up to 32 characters`);
  return { id, template: template as SlotTemplate, value, variants };
}

async function raise(world: World, slot: number, argv: string[]): Promise<void> {
  const judge = judgeOf(slot);
  const info = await signedCall<InfoBody>(`${judge.url}/v1/info`, "own");
  const asker = Number(flagValue(argv, "--asker") ?? "1");
  const owner = world.account(asker);
  const question = flagValue(argv, "--question");
  check(question, "--question is required");
  const facts = flagValues(argv, "--fact");
  check(facts.length >= 1 && facts.length <= 2, "one or two --fact template=value[,variant…]");
  const items = flagValues(argv, "--public");
  check(items.length <= 5 && items.every((item) => PUBLIC_TEMPLATES.includes(item as PublicTemplate)), `--public: up to five of ${PUBLIC_TEMPLATES.join(", ")}`);
  const reward = BigInt(Math.round(Number(flagValue(argv, "--reward") ?? "5") * 1e6));
  const deadlineIn = Number(flagValue(argv, "--deadline") ?? "3600");

  // The guard clone: made once per owner.
  const guard = (await world.client.readContract({ address: judge.factory, abi: aHandGuardFactoryAbi, functionName: "guardOf", args: [owner.address] })) as Address;
  const code = await world.client.getCode({ address: guard });
  if (!code || code === "0x") await world.send(asker, { to: judge.factory, data: encodeCall(aHandGuardFactoryAbi, "create", [owner.address]) });

  const r = newNostrKey();
  const now = await world.now();
  const deadline = now.timestamp + deadlineIn;
  const expiry = deadline + 7 * 3600;
  const rule: Rule = {
    v: 1,
    question,
    public: items.map((template, i): PublicItem => ({ id: `p${i + 1}` as PublicItem["id"], template: template as PublicTemplate })),
    slots: facts.map((fact, i) => factOf(fact, i === 0 ? "h1" : "h2")),
    reveal: r.pub,
    deadline,
    autoAward: !argv.includes("--no-award"),
  };
  // The mod's own rule check, before anything is raised: refusing at POST /v1/rules would come after the money is in.
  const ruled = checkRule(rule, { requireTwoSlots: !argv.includes("--one-slot") });
  if (!ruled.ok) throw new Error(`the rule is refused: ${ruled.error}${ruled.error === "slot-template" && rule.slots.length < 2 ? " (two --fact are required; --one-slot allows one)" : ""}`);
  for (const warning of ruled.warnings) say(`warning: ${warning}`);
  const publicRule: PublicRule = publicOf(rule);
  const ruleText = JSON.stringify(rule);
  const ruleSalt = answerSalt();
  const ruleHash = keccak256(concat([ruleSalt, stringToHex(ruleText)]));
  const described = describeGuarded({ title: question, guard, k: info.k, inbox: info.n, reveal: r.pub, ruleHash, rulePublicText: JSON.stringify(publicRule), author: owner.address });

  const seed = newSeed();
  const rootKey = privateKeyToAddress(keyOfSeed(seed));
  await world.send(asker, { to: judge.usdc, data: encodeCall(erc20Abi, "approve", [guard, reward]) });
  const receipt = await world.send(asker, {
    to: guard,
    data: encodeCall(aHandGuardAbi, "raise", [
      { token: judge.usdc, reward, expiry, rootKey, payoutGasK: 250, minClaimBps: 8000, dataHash: described.dataHash },
      { verifier: info.k, deadline, autoAward: rule.autoAward, ruleHash },
    ]),
  });
  const handId = raisedIn(receipt, world.core);

  const sealed: RulesSealed = { rule: ruleText, ruleSalt, statements: described.statements };
  const accepted = await signedCall<RulesBody>(`${judge.url}/v1/rules`, info.k, post({ chainId: world.stand.chainId, handId: handId.toString(), from: r.pub, sealed: sealPayload(r.secret, info.n, sealed) }));
  check(accepted.ok, `the verifier refused the rule: ${"error" in accepted ? accepted.error : "?"}`);

  const { hand } = await readHand(world.client, world.core, handId);
  const publicPart = packAttachments(described.publicPart);
  const link = await encodeLive({ domain: world.domain, hand, signedShakes: [], seed }, { ...world.options, publicPart });
  const address = toAddress({ site: world.site, link, shape: "described", publicPart: described.publicPart }, world.options);

  const state: HandState = { handId: handId.toString(), chainId: world.stand.chainId, guard, asker, address, rSecret: r.secret, rPub: r.pub, k: info.k, n: info.n, deadline, raisedAt: now.timestamp };
  writeFileSync(stateFile(slot, state.handId), JSON.stringify(state, null, 2), { mode: 0o600 });
  say(`Hand ${handId} raised by guard ${guard} for ${owner.address}; rule accepted by K ${info.k}`);
  say(`deadline ${new Date(deadline * 1000).toISOString()}, reward ${Number(reward) / 1e6} USD, auto-award ${rule.autoAward}`);
  say(`live link:   ${address}`);
  say(`asker page:  ${world.site.replace(/\/$/, "")}/g/${world.stand.chainId}/${handId}?j=${encodeURIComponent(judge.url)}#r=${r.secret.replace(/^0x/, "")}`);
}

/* ------------------------------------------------------------------- give */

async function give(world: World, slot: number, argv: string[]): Promise<void> {
  const judge = judgeOf(slot);
  const state = stateOf(slot, argv);
  const helper = Number(flagValue(argv, "--helper") ?? "4");
  const text = flagValue(argv, "--text") ?? "";
  const fields = Object.fromEntries(flagValues(argv, "--field").map((field) => {
    const [slotId, value] = field.split("=", 2);
    return [slotId, slotValue(value ?? "")];
  }));
  let address = state.address;
  const via = flagValue(argv, "--via");
  if (via) address = (await world.shake(address, { payee: world.address(Number(via)), marginBps: 1000 })).address;
  const opened = await openAddress(address, world.getHand, world.options);

  // Lines 1–8, as the helper's app runs them; on a stand, ENS is the stand's own records.
  const ens = fixtureEns({ core: world.core, token: judge.usdc, jId: judge.jid, endpoint: judge.url, factory: judge.factory, factoryChain: world.stand.chainId });
  const checked: SealCheck = await checkSealTarget({ opened, base: world.client, ens, quote: (endpoint, records) => checkQuote({ endpoint, ens: records }), stand: true });
  say("check before sealing:");
  printLines(checked.lines);
  if (!checked.ok || !checked.target) throw new Error("not checked, not sent");
  const target = checked.target;
  for (const slotId of target.slots) check(fields[slotId], `--field ${slotId}=value is required`);

  const account = world.account(helper);
  const words = guardedWords(text, fields);
  const answer = answerData(words);
  const giveData: Give = { signer: account.address, payee: account.address, claimBps: opened.end.claimBps, routeHash: opened.end.routeHash, dataHash: answer.dataHash };
  const keySig = await signGiveWithKey(opened.linkKey!, opened.domain, opened.hand, giveData);
  const giverSig = await signGive(account, "key", opened.domain, opened.hand, giveData);
  const signedGive = { give: giveData, keySig, giverSig };
  const giveHash = await checkGive(opened.domain, opened.hand, opened.signedShakes, signedGive);
  const link = await encodeGive({ domain: opened.domain, hand: opened.hand, signedShakes: opened.signedShakes, signedGive }, world.options);
  const giveLink = toAddress({ site: world.site, link, shape: "bare" }, world.options);

  const chat = newChatKey();
  const envelope: GuardedGive = { v: 1, kind: "give", hand: { chainId: target.chainId, core: target.core, handId: target.handId.toString() }, giveLink, text, fields, salt: answer.salt, replyTo: chat.pub };
  const { wrap } = wrapEnvelope(target.inbox, envelope, chat.secret);
  const answers = await nostrTransport([world.stand.relay!]).publish(wrap);
  check(answers.some((a) => a.ok), "the relay refused the answer");
  say(`sealed to N ${target.inbox.slice(0, 12)}…, giveHash ${giveHash}`);
  for (let i = 0; i < 100; i++) {
    const held = await fetchHeld(target, giveHash).catch(() => undefined);
    if (held) {
      say(`  8. seal     pass     Held by K, seq ${held.held.seq}, Base block ${held.held.baseBlock}`);
      return;
    }
    await sleep(200);
  }
  throw new Error("no Held from the verifier: the outbox would send again");
}

/* ------------------------------------------------------------------- pick */

async function cardsOf(world: World, judge: JudgeFile, state: HandState): Promise<CardsPlain> {
  // Only R may ask for the cards: a NIP-98 header signed by R for this URL.
  const url = `${judge.url}/v1/hands/${state.chainId}/${state.handId}/cards`;
  const body = await signedCall<CardsBody>(url, state.k, { headers: { authorization: httpAuth(state.rSecret, url) } });
  check(body.chainId === state.chainId && body.handId === state.handId, "cards for another Hand");
  return openPayload<CardsPlain>(state.rSecret, state.n, body.sealed);
}

async function pick(world: World, slot: number, argv: string[]): Promise<void> {
  const judge = judgeOf(slot);
  const state = stateOf(slot, argv);
  const plain = await cardsOf(world, judge, state);
  for (const card of plain.cards) say(`card ${card.giveHash.slice(0, 12)}… ${card.verdict} [${card.reasons.join(", ")}] contact ${card.contact} hops ${card.hops} #${card.order} copies ${card.copies} wrong-before ${card.wrongGuessesBefore} ${card.mode}`);
  say(`${plain.failed} more did not pass, ${plain.cantVerify} cannot be checked, ${plain.wrongGuesses} wrong guesses; cardsHash ${plain.cardsHash}`);
  const chosen = (flagValue(argv, "--give") as Hex | undefined) ?? plain.cards.find((card) => card.verdict === "pass")?.giveHash;
  check(chosen, "no card passed: name one with --give 0x…");
  const owner = world.account(state.asker);
  const sig = await owner.signTypedData({ domain: guardDomain(state.chainId, state.guard), types: PICK_TYPES, primaryType: "Pick", message: { handId: BigInt(state.handId), giveHash: chosen, cardsHash: plain.cardsHash } });
  const picked = await signedCall<{ txHash?: Hex; refused?: string }>(`${judge.url}/v1/pick`, state.k, post({ chainId: state.chainId, handId: state.handId, giveHash: chosen, cardsHash: plain.cardsHash, sig }));
  check(picked.txHash, `the verifier refused the Pick: ${picked.refused}`);
  await world.test.mine({ blocks: 1 }).catch(() => undefined);
  const receipt = await world.client.waitForTransactionReceipt({ hash: picked.txHash, pollingInterval: 200 });
  check(receipt.status === "success", "thankPicked reverted");
  say(`Pick by ${owner.address} relayed by J_id: tx ${picked.txHash}`);
}

/* ------------------------------------------------------------------ award */

async function award(world: World, slot: number, argv: string[]): Promise<void> {
  const judge = judgeOf(slot);
  const state = stateOf(slot, argv);
  if (argv.includes("--jump")) await world.jumpTo(state.deadline + 1);
  const body = await signedCall<{ txHash?: Hex; refused?: string; giveHash?: Hex }>(`${judge.url}/v1/award/${state.chainId}/${state.handId}`, state.k, { method: "POST" });
  if (!body.txHash) {
    say(`award refused: ${body.refused}`);
    process.exitCode = 1;
    return;
  }
  await world.test.mine({ blocks: 1 }).catch(() => undefined);
  const receipt = await world.client.waitForTransactionReceipt({ hash: body.txHash, pollingInterval: 200 });
  check(receipt.status === "success", "award reverted");
  say(`awarded ${body.giveHash} by K, sent by J_id: tx ${body.txHash}`);
}

/* ----------------------------------------------------------------- reveal */

async function reveal(world: World, slot: number, argv: string[]): Promise<void> {
  const judge = judgeOf(slot);
  const state = stateOf(slot, argv);
  const status = await signedCall<HandBody>(`${judge.url}/v1/hands/${state.chainId}/${state.handId}`, state.k);
  say(`status ${status.status}${status.outcome ? `, paid by ${status.outcome.by}, revealed ${status.outcome.revealed}` : ""}`);
  const thank = await readThank(world.client, world.core, BigInt(state.handId));
  check(thank.giveHash !== `0x${"0".repeat(64)}`, "Core has not thanked this Hand");
  const envelope = await new Promise<GuardedGive>((resolve, reject) => {
    const timer = setTimeout(() => (listener.stop(), reject(new Error("no reveal on R within 60 s"))), 60_000);
    // Relays filter by the wrap's own time, the sender machine's clock backdated up to WRAP_BACKDATE: never the chain's.
    const listener = listen([world.stand.relay!], state.rSecret, Math.floor(Date.now() / 1000) - WRAP_BACKDATE - 600, (arrived: { wrap: Parameters<typeof openWrap>[0] }) => {
      try {
        const opened = openWrap(arrived.wrap, state.rSecret);
        if (opened.from.toLowerCase() !== state.n.toLowerCase()) return;
        const content = opened.content as GuardedGive;
        if (content.hand?.handId !== state.handId) return;
        clearTimeout(timer);
        listener.stop();
        resolve(content);
      } catch {
        // not for this Hand
      }
    });
  });
  const reopened = await openAddress(envelope.giveLink, world.getHand, world.options);
  const sameGive = reopened.signedGive && (await checkGive(reopened.domain, reopened.hand, reopened.signedShakes, reopened.signedGive)).toLowerCase() === thank.giveHash.toLowerCase();
  const matches = !!reopened.signedGive && isAnswerOf(reopened.signedGive.give.dataHash, guardedWords(envelope.text, envelope.fields), envelope.salt);
  check(sameGive, "the revealed Give is not the one Core thanked");
  check(matches, "the revealed words are not the Give's fingerprint");
  say(`revealed to R: ${JSON.stringify(envelope.text)} ${JSON.stringify(envelope.fields)}`);
  say("matches the fingerprint on chain");
}

/* ------------------------------------------------------------------- main */

export async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  const slot = Number(flagValue(rest, "--slot") ?? process.env.STAND_SLOT ?? "0");
  const commands: Record<string, (world: World, slot: number, argv: string[]) => Promise<void>> = { raise, give, pick, award, reveal };
  const run = command ? commands[command] : undefined;
  if (!run) {
    console.error(GUARD_USAGE);
    return 2;
  }
  const world = new World(standFrom(["--slot", String(slot)]));
  check(world.stand.relay, "the slot has no relay");
  await run(world, slot, rest);
  return process.exitCode === 1 ? 1 : 0;
}

if (import.meta.main) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      console.error(`guard: ${error instanceof Error ? error.message : String(error)}`);
      process.exit(1);
    },
  );
}
