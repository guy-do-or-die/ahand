/**
 * A Hand with a mod on a stand slot: the guard factory beside the slot's Core, the mod in
 * operator mode (no TEE: the stand only, READER.md §7.1), and a whole guarded round driven from here.
 *
 *   bun infra/stand/mod.ts up    --slot N [--compose FILE]   deploy the guard factory, start the mod
 *                                                (detached; with --compose, the CVM's compose under docker)
 *   bun infra/stand/mod.ts round --slot N     one Hand paid by the owner's Pick, one by K's Award
 *   bun infra/stand/mod.ts down  --slot N     stop the mod
 *
 * The slot's chain and relay must be up (`bun infra/stand/stand.ts up --slot N --no-view`).
 * The mod runs the stand-in model; with STAND_MODEL=aci, the real one through the gateway, as the
 * enclave does (`modelEnv`: STAND_MODEL_ID, and the key from ACI_KEY_FILE or ~/.config/ahand-demo/aci-key).
 * `up` records the model in the slot's mod.json; `round` uses the running mod of `up` when there is
 * one (and stops if it runs another model than STAND_MODEL asks), else starts one in this process.
 *
 * The stand's rule is version 2: two checks, a contact and two hidden facts. Round one has four
 * answers: every check met with the facts right, one check met (the stand-in model's "(no c2)"), a
 * hidden fact wrong and none given; the owner picks the first. Round two is paid by K's award.
 *
 * Keys: anvil's public test accounts (the asker is account 1, the passer 2, helpers 3 to 6); the
 * factory is deployed by `forge script --unlocked` from account 0, no key on a command line, with
 * no name reader (guard-factory.ts). J_id is the stand's public one (guard-factory.ts
 * `STAND_JID_KEY`), the one the stand's configuration pins; it reaches the detached mod only
 * through its environment and is funded with anvil_setBalance. R is drawn at random per run.
 */
import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import {
  MOD_NAME,
  PICK_TYPES,
  answerData,
  answerSalt,
  checkGive,
  dataHashOf,
  encodeGive,
  encodeGuardedLive,
  guardDomain,
  isAnswerOf,
  keyOfSeed,
  MOD_SHARE_BPS,
  newSeed,
  openAddress,
  readHand,
  readThank,
  signGive,
  signGiveWithKey,
  textValue,
  toAddress,
  type Give,
  type Statement,
} from "@ahand/sdk";
import { nostrTransport, newChatKey, unwrapEnvelope } from "@ahand/deliver";
import {
  concat,
  erc20Abi,
  keccak256,
  pad,
  encodeFunctionData,
  type Abi,
  recoverTypedDataAddress,
  stringToHex,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount, privateKeyToAddress } from "viem/accounts";

import { aHandGuardAbi, aHandGuardFactoryAbi } from "../../packages/sdk/src/abi-guard.ts";
import type { Card, CardsPlain, GateBody, GuardedGive, HiddenFields, Rule, RulesBody, RulesSealed } from "../../apps/mod/src/api.ts";
import { awardsAs } from "../../apps/mod/src/cards.ts";
import { bodySigner } from "../../apps/mod/src/keys.ts";
import { guardedWords, start } from "../../apps/mod/src/main.ts";
import { httpAuth, listen, newNostrKey, openPayload, openWrap, sealPayload, sealTo, type NostrEvent } from "../../apps/mod/src/nostr.ts";
import { publicOf } from "../../apps/mod/src/rule.ts";
import { deployStandGuard, NO_NAMES, STAND_JID, STAND_JID_KEY } from "./guard-factory.ts";
import { modelName, sameModel, standModel, type StandModel } from "./model.ts";
import { modPortOf, pathsOf, portsOf, REPO_ROOT } from "./ports.ts";
import { check, flagValue, raisedIn, standFrom, World, type StandFacts } from "./seed.ts";

const ASKER = 1;
const PASSER = 2;
const HELPER = 4;
const WRONG_HELPER = 5;
const SILENT_HELPER = 3;
const PARTIAL_HELPER = 6;

/** The mod's port on slot N (ports.ts `modPortOf`). */
export const modPort = (slot: number) => modPortOf(portsOf(slot));

const say = (line: string) => console.log(`[sealed] ${line}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ guard */

/**
 * The guard factory over the slot's Core and its test USD (guard-factory.ts), the one the stand's
 * configuration pins: `stand.ts up` deployed it, and this finds it (or deploys it on a slot
 * brought up before). It has no name reader: `names` is the zero address, and the mod's award
 * checks no name.
 */
export async function deployGuard(stand: StandFacts): Promise<{ factory: Address; usdc: Address; names: Address }> {
  const usdc = stand.tokens.find((t) => t.kind === "usd")?.address as Address | undefined;
  if (!usdc) throw new Error("the stand has no usd token");
  return { factory: await deployStandGuard(stand.rpc, stand.core, usdc), usdc, names: NO_NAMES };
}

/* --------------------------------------------------------------- mod */

/** The default file of the model gateway's key for STAND_MODEL=aci (ACI_KEY_FILE overrides it). */
const ACI_KEY_DEFAULT = join(homedir(), ".config/ahand-demo/aci-key");

/**
 * The stand's model: the stand-in (MODEL=stub) by default; with STAND_MODEL=aci the real one
 * through the gateway, as the enclave runs it: MODEL_ID from STAND_MODEL_ID (unset: the mod's
 * default, the first of ACI_MODELS), and the key read here from ACI_KEY_FILE or the default file.
 * The key goes only into the mod's own environment, which deletes it at start (main.ts).
 */
function modelEnv(): Record<string, string> {
  if (standModel().model !== "aci") return { MODEL: "stub" };
  const file = process.env.ACI_KEY_FILE ?? ACI_KEY_DEFAULT;
  if (!existsSync(file)) throw new Error(`STAND_MODEL=aci: no model gateway key file at ${file.replace(homedir(), "~")} (set ACI_KEY_FILE)`);
  const key = readFileSync(file, "utf8").trim();
  if (!key) throw new Error(`STAND_MODEL=aci: the key file ${file.replace(homedir(), "~")} is empty`);
  return { MODEL: "aci", ...(process.env.STAND_MODEL_ID ? { MODEL_ID: process.env.STAND_MODEL_ID } : {}), ACI_KEY: key };
}

function modEnv(stand: StandFacts, factory: Address, usdc: Address, jidKey: Hex, port: number): Record<string, string> {
  return {
    MOD_MODE: "operator",
    ...modelEnv(),
    MOD_ID_KEY: jidKey,
    CHAIN_ID: String(stand.chainId),
    RPCS: stand.rpc,
    CORE: stand.core,
    GUARD_FACTORY: factory,
    USDC: usdc,
    RELAYS: stand.relay!,
    PORT: String(port),
    // C5a: a rule that names a person reads mainnet (or a mainnet fork) read only.
    ...(process.env.MAINNET_RPC ? { MAINNET_RPC: process.env.MAINNET_RPC } : {}),
  };
}

interface ModFile extends StandModel {
  url: string;
  pid: number;
  factory: Address;
  usdc: Address;
  /** The guard's `names`: the zero address, the stand's factory has no name reader. */
  names: Address;
  jid: Address;
}

const modFile = (slot: number) => join(pathsOf(slot).dir, "mod.json");

/**
 * The CVM's own compose (apps/mod/scripts/compose.ts), run by docker on this machine with the
 * stand's literals laid over it: operator mode, the slot's chain and relay, no ENS, host network.
 * The code is the same bundle in the same pinned image as in the CVM.
 */
async function upDocker(slot: number, composeFile: string, stand: StandFacts, factory: Address, usdc: Address, jidKey: Hex, port: number): Promise<number> {
  const env = modEnv(stand, factory, usdc, jidKey, port);
  const sock = join(pathsOf(slot).dir, "no-dstack");
  if (!existsSync(sock)) mkdirSync(sock, { recursive: true });
  const override = join(pathsOf(slot).dir, "mod.override.yml");
  // The two secrets reach the container through its environment, never the override file.
  const literals = Object.entries(env).filter(([k]) => k !== "MOD_ID_KEY" && k !== "ACI_KEY");
  writeFileSync(
    override,
    [
      "services:",
      "  mod:",
      "    network_mode: host",
      "    ports: !reset []",
      "    volumes: !override",
      `      - ${sock}:/var/run/dstack-none`,
      "    environment:",
      ...literals.map(([k, v]) => `      ${k}: "${v}"`),
      '      ENS: "off"',
      '      REVEAL_AFTER: "safe"',
      "",
    ].join("\n"),
  );
  const run = spawnSync("docker", ["compose", "-p", `ahand-mod-${slot}`, "-f", composeFile, "-f", override, "up", "-d"], {
    env: { ...process.env, MOD_ID_KEY: jidKey, ACI_KEY: env.ACI_KEY ?? "" },
    stdio: "inherit",
  });
  if (run.status !== 0) throw new Error("docker compose up failed");
  return -1;
}

async function up(slot: number, composeFile?: string): Promise<ModFile> {
  const stand = standFrom(["--slot", String(slot)]);
  if (!stand.relay) throw new Error("the slot has no relay");
  const { factory, usdc, names } = await deployGuard(stand);
  const world = new World(stand);
  const jidKey = STAND_JID_KEY;
  const jid = STAND_JID;
  await world.test.setBalance({ address: jid, value: 10n ** 20n });
  const port = modPort(slot);
  const log = join(pathsOf(slot).logs, "mod.log");
  let pid: number;
  if (composeFile) {
    pid = await upDocker(slot, composeFile, stand, factory, usdc, jidKey, port);
  } else {
    const out = openSync(log, "a");
    const child = spawn("bun", [join(REPO_ROOT, "apps/mod/src/main.ts")], {
      cwd: REPO_ROOT,
      env: { ...process.env, ...modEnv(stand, factory, usdc, jidKey, port) },
      detached: true,
      stdio: ["ignore", out, out],
    });
    child.unref();
    closeSync(out);
    pid = child.pid!;
  }
  const url = `http://127.0.0.1:${port}`;
  // The stand-in answers in a moment; the real model's transport first checks the gateway, which
  // has taken twenty seconds: wait for the mod for up to a minute.
  let answered = false;
  for (let i = 0; i < 600 && !answered; i++) {
    try {
      answered = (await fetch(`${url}/v1/info`)).ok;
    } catch {
      /* not yet */
    }
    if (!answered) await sleep(100);
  }
  if (!answered) say(`the mod does not answer on ${url} yet: see ${log}`);
  const record: ModFile = { url, pid, factory, usdc, names, jid, ...standModel() };
  writeFileSync(modFile(slot), JSON.stringify(record, null, 2));
  say(pid < 0 ? `mod (operator mode, docker compose project ahand-mod-${slot}) on ${url}` : `mod (operator mode) on ${url}, pid ${pid}, log ${log}`);
  say(`guard factory ${factory}`);
  return record;
}

function down(slot: number): void {
  const file = modFile(slot);
  if (!existsSync(file)) return say("no mod on this slot");
  const { pid } = JSON.parse(readFileSync(file, "utf8")) as ModFile;
  if (pid < 0) {
    spawnSync("docker", ["compose", "-p", `ahand-mod-${slot}`, "down"], { stdio: "inherit" });
    rmSync(file, { force: true });
    return say("stopped the docker mod");
  }
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      /* gone */
    }
  }
  rmSync(file, { force: true });
  say(`stopped mod ${pid}`);
}

/* ------------------------------------------------------------------ client */

interface SignedBody {
  body: string;
  sig: Hex;
}

/** GET or POST and check the body is K's. */
async function call<T>(url: string, k: Address | undefined, init?: RequestInit): Promise<{ status: number; value?: T }> {
  const r = await fetch(url, init);
  if (r.status !== 200) return { status: r.status };
  const s = (await r.json()) as SignedBody;
  const signer = await bodySigner(s.body, s.sig);
  const value = JSON.parse(s.body) as T & { k?: Address };
  if (k) check(signer === k, `${url}: body not signed by K`);
  else check(signer === value.k, `${url}: info not signed by its own K`);
  return { status: 200, value };
}

const post = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/* ------------------------------------------------------------------- round */

interface GuardedHand {
  handId: bigint;
  guard: Address;
  address: string;
  rSecret: string;
  rPub: Hex;
  deadline: number;
  rule: Rule;
}

const RULE_CHECKS: Rule["checks"] = [
  { id: "c1", text: "Says how to reach Martina or someone close to her" },
  { id: "c2", text: "Agrees with what the request says about Rua Augusta 12" },
];

const RULE_SLOTS: Rule["slots"] = [
  { id: "h1", label: "What was the dog called?", kind: "name", value: "Leon", variants: ["Леон"] },
  { id: "h2", label: "What was their flat number?", kind: "number", value: "47", variants: ["forty-seven"] },
];

/** A card as the round prints it: the verdict, each check's result, contact, facts, who speaks. */
function cardText(c: Card): string {
  const checks = c.checks ? ` ${c.met}/${Object.keys(c.checks).length} met (${Object.entries(c.checks).map(([id, state]) => `${id} ${state}`).join(", ")})` : "";
  const reasons = c.reasons.length > 0 ? ` [${c.reasons.join(",")}]` : "";
  return `${c.verdict}${checks}${reasons}; contact ${c.contact}; facts ${c.facts}; ${c.speaker ?? "-"}; hops ${c.hops}; #${c.order}`;
}

async function raiseGuarded(world: World, mod: { url: string; k: Address; n: Hex; jId: Address }, factory: Address, usdc: Address, deadlineIn: number): Promise<GuardedHand> {
  const o = world.account(ASKER);
  let guard = (await world.client.readContract({ address: factory, abi: aHandGuardFactoryAbi, functionName: "guardOf", args: [o.address] })) as Address;
  const code = await world.client.getCode({ address: guard });
  if (!code || code === "0x") {
    await world.send(ASKER, { to: factory, data: encodeCall(aHandGuardFactoryAbi, "create", [o.address]) });
  }
  const r = newNostrKey();
  const rPub = r.pub;
  const now = await world.now();
  const deadline = now.timestamp + deadlineIn;
  const expiry = deadline + 7 * 3600;
  const rule: Rule = {
    v: 2,
    question: "Find Martina, my neighbour from Rua Augusta 12 in São Paulo, born 1998.",
    checks: RULE_CHECKS.map((c) => ({ ...c })),
    contact: true,
    slots: RULE_SLOTS.map((s) => ({ ...s, variants: [...s.variants] })),
    reveal: rPub,
    deadline,
    autoAward: true,
  };
  // The probe gate before anything is raised, on the public rule exactly as it will stand.
  const publicText = JSON.stringify(publicOf(rule));
  const gated = await call<GateBody>(`${mod.url}/v1/gate`, mod.k, post({ rule: publicText }));
  check(gated.value?.ok === true && gated.value.gate === "stub", `the gate refused the rule: ${JSON.stringify(gated.value ?? gated.status)}`);
  const ruleText = JSON.stringify(rule);
  const ruleSalt = answerSalt();
  const ruleHash = keccak256(concat([ruleSalt, stringToHex(ruleText)]));
  const seed = newSeed();
  const rootKey = privateKeyToAddress(keyOfSeed(seed));
  const word = (a: Address) => pad(a.toLowerCase() as Hex, { size: 32 });
  const statements: Statement[] = [
    { name: "inbox.n1", value: mod.n },
    { name: "mod.k1", value: word(mod.k) },
    { name: "reveal.n1", value: rPub },
    { name: "guard", value: word(guard) },
    { name: "mod", value: textValue(MOD_NAME) },
    { name: "rule.hash", value: ruleHash },
    { name: "rule.public", value: textValue(publicText) },
    { name: "author", value: word(o.address) },
  ];
  const dataHash = dataHashOf(statements);
  const reward = 5_000_000n;
  await world.send(ASKER, { to: usdc, data: encodeCall(erc20Abi, "approve", [guard, reward]) });
  const receipt = await world.send(ASKER, {
    to: guard,
    data: encodeCall(aHandGuardAbi, "raise", [
      { token: usdc, reward, expiry, rootKey, payoutGasK: 250, minClaimBps: 8000, dataHash },
      { mod: mod.k, deadline, autoAward: true, ruleHash },
    ]),
  });
  const handId = raisedIn(receipt, world.core);
  const sealed: RulesSealed = { rule: ruleText, ruleSalt, statements };
  const res = await call<RulesBody>(`${mod.url}/v1/rules`, mod.k, post({
    chainId: world.stand.chainId,
    handId: handId.toString(),
    from: rPub,
    sealed: sealPayload(r.secret, mod.n, sealed),
  }));
  check(res.value?.ok === true && res.value.gate === "stub", `rule refused: ${res.value && !res.value.ok ? res.value.error : res.status}`);
  const { hand } = await readHand(world.client, world.core, handId);
  // Passed on once to the mod's J_id, which keeps its share, as the site and tools/guard.ts publish it.
  const link = await encodeGuardedLive({ domain: world.domain, hand, seed, jId: mod.jId }, world.options);
  const address = toAddress({ site: world.site, link, shape: "bare" }, world.options);
  say(`Hand ${handId} raised by guard ${guard}, rule accepted, deadline in ${deadlineIn}s`);
  return { handId, guard, address, rSecret: r.secret, rPub, deadline, rule };
}

function encodeCall(abi: readonly unknown[], functionName: string, args: unknown[]): Hex {
  return encodeFunctionData({ abi: abi as Abi, functionName, args });
}

interface Sent {
  giveHash: Hex;
  replyTo: Hex;
  wrap: NostrEvent;
}

/** A helper answers: the Give commits to the guarded words, the envelope goes sealed to N. */
async function answer(world: World, mod: { url: string; k: Address; n: Hex }, h: GuardedHand, live: string, helper: number, text: string, fields: HiddenFields): Promise<Sent> {
  const account = world.account(helper);
  const opened = await openAddress(live, world.getHand, world.options);
  const salt = answerSalt();
  const words = guardedWords(text, fields);
  const give: Give = {
    signer: account.address,
    payee: account.address,
    claimBps: opened.end.claimBps,
    routeHash: opened.end.routeHash,
    dataHash: answerData(words, salt).dataHash,
  };
  const keySig = await signGiveWithKey(opened.linkKey!, opened.domain, opened.hand, give);
  const giverSig = await signGive(account, "key", opened.domain, opened.hand, give);
  const signedGive = { give, keySig, giverSig };
  const giveHash = await checkGive(opened.domain, opened.hand, opened.signedShakes, signedGive);
  const link = await encodeGive({ domain: opened.domain, hand: opened.hand, signedShakes: opened.signedShakes, signedGive }, world.options);
  const giveLink = toAddress({ site: world.site, link, shape: "bare" }, world.options);
  const chat = newChatKey();
  const envelope: GuardedGive = {
    v: 1,
    kind: "give",
    hand: { chainId: world.stand.chainId, core: world.core, handId: h.handId.toString() },
    giveLink,
    text,
    fields,
    salt,
    replyTo: chat.pub,
  };
  const { wrap } = sealTo(mod.n, envelope, chat.secret.slice(2));
  const answers = await nostrTransport([world.stand.relay!]).publish(wrap);
  check(answers.some((a) => a.ok), "the relay refused the answer");
  return { giveHash, wrap, replyTo: chat.pub };
}

async function heldOf(mod: { url: string; k: Address }, h: GuardedHand, chainId: number, giveHash: Hex): Promise<number> {
  for (let i = 0; i < 100; i++) {
    const r = await call<{ held: { seq: number; baseBlock: number; giveHash: Hex; handId: string }; heldSig: Hex; guard: Address }>(`${mod.url}/v1/held/${giveHash}`, mod.k);
    if (r.status === 200 && r.value) {
      const { held, heldSig, guard } = r.value;
      const signer = await recoverTypedDataAddress({
        domain: guardDomain(chainId, guard),
        types: { Held: [{ name: "handId", type: "uint256" }, { name: "giveHash", type: "bytes32" }, { name: "seq", type: "uint64" }, { name: "baseBlock", type: "uint64" }] },
        primaryType: "Held",
        message: { handId: BigInt(held.handId), giveHash: held.giveHash, seq: BigInt(held.seq), baseBlock: BigInt(held.baseBlock) },
        signature: heldSig,
      });
      check(signer === mod.k && guard.toLowerCase() === h.guard.toLowerCase(), "Held not K's in the guard's domain");
      return held.seq;
    }
    await sleep(100);
  }
  throw new Error(`no Held for ${giveHash}`);
}

async function cardsOf(mod: { url: string; k: Address; n: Hex }, h: GuardedHand, chainId: number): Promise<CardsPlain> {
  const url = `${mod.url}/v1/hands/${chainId}/${h.handId}/cards`;
  const outsider = await fetch(url);
  check(outsider.status === 401, "cards served without R's signature");
  const r = await call<{ sealed: string; n: Hex }>(url, mod.k, { headers: { authorization: httpAuth(h.rSecret, url) } });
  check(r.value, "no cards");
  return openPayload<CardsPlain>(h.rSecret, mod.n, r.value!.sealed);
}

/** Waits for the reveal on R and opens it as the page does, with @ahand/deliver's unwrapEnvelope. */
async function revealOf(world: World, h: GuardedHand, modN: Hex, since: number): Promise<GuardedGive & { helper?: Hex }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      l.stop();
      reject(new Error("no reveal within 60 s"));
    }, 60_000);
    const l = listen([world.stand.relay!], h.rSecret, since, async (a) => {
      try {
        const opened = unwrapEnvelope(a.wrap, `0x${h.rSecret}`);
        if (opened.from.toLowerCase() !== modN.toLowerCase()) return;
        if (opened.envelope.hand.handId !== h.handId.toString()) return;
        const raw = openWrap(a.wrap, h.rSecret).content as { helper?: Hex };
        clearTimeout(timer);
        l.stop();
        resolve({ ...(opened.envelope as unknown as GuardedGive), fields: opened.envelope.fields ?? {}, helper: raw.helper });
      } catch {
        /* not ours */
      }
    });
  });
}

async function round(slot: number): Promise<void> {
  const stand = standFrom(["--slot", String(slot)]);
  if (!stand.relay) throw new Error("the slot has no relay");
  const world = new World(stand);
  let stopInProcess: (() => void) | undefined;
  let jf: ModFile;
  if (existsSync(modFile(slot))) {
    jf = JSON.parse(readFileSync(modFile(slot), "utf8"));
    if (!sameModel(jf, standModel())) throw new Error(`the running mod on slot ${slot} reads with ${modelName(jf)}, STAND_MODEL asks for ${modelName(standModel())}: bun infra/stand/mod.ts down --slot ${slot}`);
    say(`using the running mod ${jf.url}`);
  } else {
    const { factory, usdc, names } = await deployGuard(stand);
    const jidKey = STAND_JID_KEY;
    await world.test.setBalance({ address: STAND_JID, value: 10n ** 20n });
    const port = modPort(slot);
    const started = await start(modEnv(stand, factory, usdc, jidKey, port));
    stopInProcess = started.stop;
    jf = { url: `http://127.0.0.1:${started.port}`, pid: process.pid, factory, usdc, names, jid: STAND_JID, ...standModel() };
    say(`mod started in this process on ${jf.url}`);
  }
  try {
    const info = await call<{ k: Address; n: Hex; jId: Address; mode: string; boot: number }>(`${jf.url}/v1/info`, undefined);
    check(info.value, "no info");
    const mod = { url: jf.url, k: info.value!.k, n: info.value!.n, jId: info.value!.jId };
    check(info.value!.mode === "operator", "the stand runs the operator mode");
    const att = await call<{ report_data: Hex; quote: Hex }>(`${jf.url}/v1/attest?nonce=0x${"ab".repeat(32)}`, mod.k);
    check(att.value?.report_data.endsWith("ab".repeat(32)) && att.value.quote === "0x", "attest in operator mode: report_data bound to the nonce, no quote");
    say(`info: K ${mod.k} N ${mod.n.slice(0, 10)}… J_id ${info.value!.jId} mode ${info.value!.mode}`);

    // The gate refuses a check whose result would tell what the answer says, naming it, before any raise
    // (with three checks, so that two stay without it: two would be refused as too few instead).
    const leaky = { v: 2, question: "Find Martina", checks: [{ id: "c1", text: "Says how to reach her" }, { id: "c2", text: "The flat is on Augusta Avenue" }, { id: "c3", text: "Says when they last saw Martina" }], contact: false, slots: [], deadline: 2_000_000_000, autoAward: false };
    const refused = await call<GateBody>(`${jf.url}/v1/gate`, mod.k, post({ rule: JSON.stringify(leaky) }));
    check(refused.value?.ok === false && refused.value.error === "check-reveals:c2", `the gate let a revealing check through: ${JSON.stringify(refused.value)}`);
    say(`gate: refused ${refused.value.error} (${refused.value.reason})`);

    /* ---------- round 1: paid by the owner's Pick */
    const since = Math.floor(Date.now() / 1000) - 60;
    const h1 = await raiseGuarded(world, mod, jf.factory, jf.usdc, 3600);
    const passed = await world.shake(h1.address, { payee: world.address(PASSER), marginBps: 1000 });
    const right = await answer(world, mod, h1, passed.address, HELPER, "It is me, Martina. Call +1 416 555 0134.", { h1: "Леон", h2: "47" });
    const wrong = await answer(world, mod, h1, h1.address, WRONG_HELPER, "I am her, write to martina98@example.com", { h1: "Rocky", h2: "47" });
    const silent = await answer(world, mod, h1, h1.address, SILENT_HELPER, "My cousin knows her, ask on @martina_sp", {});
    // The stand-in model meets every check but one the answer marks "(no cN)": here a sister who has the facts but not the years.
    const partial = await answer(world, mod, h1, h1.address, PARTIAL_HELPER, "I am her sister, write to me at dana.k@example.org (no c2)", { h1: "Leon", h2: "47" });
    const seqs = [];
    for (const sent of [right, wrong, silent, partial]) seqs.push(await heldOf(mod, h1, stand.chainId, sent.giveHash));
    say(`Held receipts, K-signed, seq ${seqs.join(", ")}`);
    const status0 = await call<{ counts: { received: number } }>(`${jf.url}/v1/hands/${stand.chainId}/${h1.handId}`, mod.k);
    check(status0.value?.counts.received === 4, `received ${status0.value?.counts.received}`);

    // the asker's own key cannot open what the helper sealed to N
    let askerOpened = true;
    try {
      openWrap(right.wrap, h1.rSecret);
    } catch {
      askerOpened = false;
    }
    check(!askerOpened, "R opened a wrap sealed to N");
    say("R cannot open an answer sealed to N (invalid MAC)");

    const plain = await cardsOf(mod, h1, stand.chainId);
    const [top, second] = plain.cards;
    check(top?.giveHash === right.giveHash && awardsAs(top) && top.met === 2 && top.speaker === "the_person", `the top card is not the right answer with every check met: ${top && cardText(top)}`);
    check(second?.giveHash === partial.giveHash && second.verdict === "checked" && second.met === 1 && second.checks?.c2 === "not_met" && !awardsAs(second), `the second card is not the sister's, one check met: ${second && cardText(second)}`);
    // Every held answer is listed (checked first, then can't check, then fail), the counts beside them.
    check(plain.cards.length === 4 && plain.failed === 1 && plain.cantVerify === 1, `cards: four listed, one fail, one cant_verify, not ${plain.cards.length}, ${plain.failed} and ${plain.cantVerify}`);
    check(plain.cards[2]?.verdict === "cant_verify" && plain.cards[3]?.verdict === "fail", `cards: can't check then fail after the checked ones, not ${plain.cards.map((c) => c.verdict).join(", ")}`);
    for (const c of plain.cards) say(`card ${cardText(c)}`);
    say(`${plain.failed} did not pass, ${plain.cantVerify} cannot be checked, wrong guesses ${plain.wrongGuesses}`);

    // Pick: too early for award first
    const early = await call<{ refused?: string }>(`${jf.url}/v1/award/${stand.chainId}/${h1.handId}`, mod.k, { method: "POST" });
    check(early.value?.refused === "too-early", "award before the deadline is refused");

    const helperBefore = await world.balance(jf.usdc, world.address(HELPER));
    const passerBefore = await world.balance(jf.usdc, world.address(PASSER));
    const modBefore = await world.balance(jf.usdc, mod.jId);
    const asker = world.account(ASKER);
    const pickSig = await asker.signTypedData({
      domain: guardDomain(stand.chainId, h1.guard),
      types: PICK_TYPES,
      primaryType: "Pick",
      message: { handId: h1.handId, giveHash: right.giveHash, cardsHash: plain.cardsHash },
    });
    const revealed1 = revealOf(world, h1, mod.n, since);
    const picked = await call<{ txHash?: Hex; refused?: string }>(`${jf.url}/v1/pick`, mod.k, post({
      chainId: stand.chainId,
      handId: h1.handId.toString(),
      giveHash: right.giveHash,
      cardsHash: plain.cardsHash,
      sig: pickSig,
    }));
    check(picked.value?.txHash, `pick refused: ${picked.value?.refused}`);
    await world.test.mine({ blocks: 1 });
    const rc = await world.client.waitForTransactionReceipt({ hash: picked.value!.txHash!, pollingInterval: 100 });
    check(rc.status === "success", "thankPicked reverted");
    const thank = await readThank(world.client, world.core, h1.handId);
    check(thank.giveHash.toLowerCase() === right.giveHash.toLowerCase(), "Core thanked another Give");
    const paidHelper = (await world.balance(jf.usdc, world.address(HELPER))) - helperBefore;
    const paidPasser = (await world.balance(jf.usdc, world.address(PASSER))) - passerBefore;
    const paidMod = (await world.balance(jf.usdc, mod.jId)) - modBefore;
    say(`Pick relayed by J_id: tx ${picked.value!.txHash}; mod +${paidMod}, passer +${paidPasser}, helper +${paidHelper} (test USD units)`);
    // The mod's share comes first on the route, then the passer's 10% of the reward, the helper the rest.
    const reward = 5_000_000n;
    const modShare = (reward * BigInt(MOD_SHARE_BPS)) / 10_000n;
    check(paidMod === modShare && paidPasser === reward / 10n && paidHelper === reward - modShare - reward / 10n, "the route was not paid its shares");

    const env = await revealed1;
    const reopened = await openAddress(env.giveLink, world.getHand, world.options);
    check(isAnswerOf(reopened.signedGive!.give.dataHash, guardedWords(env.text, env.fields), env.salt), "revealed words do not match the fingerprint");
    check(env.helper === right.replyTo, "the reveal does not name the helper's chat key");
    say(`reveal to R (opened by deliver's unwrapEnvelope): "${env.text}" ${JSON.stringify(env.fields)} matches the fingerprint on chain; helper reachable at ${env.helper!.slice(0, 10)}…`);
    await sleep(500);
    const after = await call<{ status: string; outcome?: { by: string; revealed: boolean } }>(`${jf.url}/v1/hands/${stand.chainId}/${h1.handId}`, mod.k);
    check(after.value?.status === "paid" && after.value.outcome?.by === "pick" && after.value.outcome.revealed, `status after pick: ${JSON.stringify(after.value)}`);
    say(`status: ${after.value!.status}, outcome by ${after.value!.outcome!.by}`);

    /* ---------- round 2: the asker is gone; K awards the earliest pass after the deadline */
    const h2 = await raiseGuarded(world, mod, jf.factory, jf.usdc, 120);
    const r2 = await answer(world, mod, h2, h2.address, HELPER, "This is Martina, +1 416 555 0134", { h1: "leon", h2: "forty-seven" });
    await heldOf(mod, h2, stand.chainId, r2.giveHash);
    const plain2 = await cardsOf(mod, h2, stand.chainId);
    check(plain2.cards[0] !== undefined && awardsAs(plain2.cards[0]), `round 2: no card with every check met: ${plain2.cards[0] && cardText(plain2.cards[0])}`);
    const revealed2 = revealOf(world, h2, mod.n, since);
    const helperBefore2 = await world.balance(jf.usdc, world.address(HELPER));
    const modBefore2 = await world.balance(jf.usdc, mod.jId);
    await world.jumpTo(h2.deadline + 1);
    const awarded = await call<{ txHash?: Hex; refused?: string; awardSig?: Hex }>(`${jf.url}/v1/award/${stand.chainId}/${h2.handId}`, mod.k, { method: "POST" });
    check(awarded.value?.txHash, `award refused: ${awarded.value?.refused}`);
    await world.test.mine({ blocks: 1 });
    const rc2 = await world.client.waitForTransactionReceipt({ hash: awarded.value!.txHash!, pollingInterval: 100 });
    check(rc2.status === "success", "award reverted");
    const paidMod2 = (await world.balance(jf.usdc, mod.jId)) - modBefore2;
    const paidHelper2 = (await world.balance(jf.usdc, world.address(HELPER))) - helperBefore2;
    say(`award paid: mod +${paidMod2}, helper +${paidHelper2} (test USD units)`);
    check(paidMod2 === modShare && paidHelper2 === reward - modShare, "the award did not pay the mod its share and the helper the rest");
    const env2 = await revealed2;
    check(env2.fields.h1 === "leon", "round 2 reveal");
    await sleep(500);
    const after2 = await call<{ status: string; outcome?: { by: string } }>(`${jf.url}/v1/hands/${stand.chainId}/${h2.handId}`, mod.k);
    check(after2.value?.outcome?.by === "award", `round 2 outcome ${JSON.stringify(after2.value)}`);
    say(`award after the deadline: tx ${awarded.value!.txHash}, revealed, outcome by award`);
    say("ROUND PASSED");
  } finally {
    stopInProcess?.();
  }
}

/* -------------------------------------------------------------------- main */

async function main(argv: string[]): Promise<number> {
  const [command] = argv;
  const slot = Number(flagValue(argv, "--slot") ?? process.env.STAND_SLOT ?? "0");
  if (command === "up") await up(slot, flagValue(argv, "--compose"));
  else if (command === "down") down(slot);
  else if (command === "round") await round(slot);
  else {
    console.error("usage: bun infra/stand/mod.ts up|round|down --slot N");
    return 2;
  }
  return 0;
}

if (import.meta.main) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      console.error(error instanceof Error ? error.stack ?? error.message : error);
      process.exit(1);
    },
  );
}

