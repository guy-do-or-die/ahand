import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";

import { aHandGuardAbi, checkQuote, isGuarded, MOD_SHARE_BPS, openAddress, readHand, type Call, type QuoteCheck } from "@ahand/sdk";
import { createTestClient, createWalletClient, decodeFunctionData, erc20Abi, getAddress, http, parseAbi, zeroAddress, type Abi, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount, privateKeyToAddress } from "viem/accounts";
import { foundry } from "viem/chains";

import { ANVIL_KEYS, startChain, type Chain } from "../../../../../packages/sdk/tests/helpers/anvil";
import { PUBLIC_TEMPLATES, SLOT_TEMPLATES, type Rule } from "../../../../../apps/mod/src/api";
import { checkRule, publicOf as modPublicOf } from "../../../../../apps/mod/src/rule";
import type { SendResult, StepInfo } from "../../wallet";
import { AWARD_WINDOW_SECONDS, MIN_CLAIM_BPS, PAYOUT_GAS_K, raiseGuarded, raiserPage, sendProblem, sendRule, type GuardedContext, type GuardedStep } from "./flow";
import { FACT_KINDS, ITEMS, buildRule, publicOf, ruleProblem, type RuleForm } from "./rule";

/**
 * /raise/guarded's rule and its transaction sequence. The rule is held to the mod's own check
 * (apps/mod/src/rule.ts); the sequence runs against anvil with the guard factory of this tree
 * (no name reader), the stand's relay and the mod in operator mode as child processes, the
 * wallet's send stood in for by a key that sends each call and waits for its receipt. The mod's
 * quote is the SDK's check (operator mode, taken as on a stand) or a stand-in for a TEE's.
 */

const REPO = join(import.meta.dir, "../../../../..");
/** The test asks the mod itself (the app does it only through flow.ts, with the fetch it is handed). */
const askMod: typeof globalThis.fetch = globalThis.fetch;
const R = `0x${"ab".repeat(32)}` as Hex;
const form = (over: Partial<RuleForm> = {}): RuleForm => ({
  question: "Looking for Aigerim, my neighbour at Abai Avenue 12 in Almaty",
  facts: [{ kind: "pet_name", value: "Baitik" }],
  items: ["has_contact"],
  deadline: 1_900_000_000,
  autoAward: true,
  ...over,
});

describe("the rule", () => {
  test("its kinds of fact and what the mod also checks are the mod's own templates", () => {
    expect([...FACT_KINDS]).toEqual([...SLOT_TEMPLATES]);
    expect([...ITEMS]).toEqual([...PUBLIC_TEMPLATES]);
  });

  test("every rule the form can build passes the mod's own check, its public part the mod's to the byte", () => {
    const itemSets = [[], ["has_contact"], ["first_person", "has_contact"], [...ITEMS]] as const;
    for (const kind of FACT_KINDS)
      for (const items of itemSets)
        for (const two of [false, true]) {
          const facts = [{ kind, value: kind === "apartment_number" ? "47" : "Zhuldyz" }, ...(two ? [{ kind: "shared_name" as const, value: "Sabina Abenova" }] : [])];
          const rule = buildRule(form({ facts, items: [...items], autoAward: two }), R);
          const checked = checkRule(rule as Rule);
          expect(checked.ok, JSON.stringify({ kind, items, two })).toBe(true);
          expect(JSON.stringify(publicOf(rule))).toBe(JSON.stringify(modPublicOf(rule as Rule)));
        }
  });

  test("ids are in order, items in the mod's order, values folded as a helper's field is", () => {
    const rule = buildRule(form({ facts: [{ kind: "pet_name", value: "  Baitik " }, { kind: "apartment_number", value: "47" }], items: ["no_contradiction", "has_contact"] }), R);
    expect(rule.slots.map((slot) => [slot.id, slot.template, slot.value])).toEqual([
      ["h1", "pet_name", "Baitik"],
      ["h2", "apartment_number", "47"],
    ]);
    expect(rule.public).toEqual([
      { id: "p1", template: "has_contact" },
      { id: "p2", template: "no_contradiction" },
    ]);
    expect(Object.keys(rule)).toEqual(["v", "question", "public", "slots", "reveal", "deadline", "autoAward"]);
  });

  test("what the mod would refuse stops the swipe before anything is sent", () => {
    expect(ruleProblem({ question: " ", facts: [{ kind: "pet_name", value: "Rex" }] })).toBe("raise.swipe.needTitle");
    expect(ruleProblem({ question: "x".repeat(1025), facts: [{ kind: "pet_name", value: "Rex" }] })).toBe("raise-guarded.what.tooLong");
    expect(ruleProblem({ question: "Looking for Ana", facts: [] })).toBe("raise-guarded.check.none");
    expect(ruleProblem({ question: "Looking for Ana", facts: [{ kind: "pet_name", value: "  " }] })).toBe("raise-guarded.check.none");
    expect(ruleProblem({ question: "Looking for Ana", facts: [{ kind: "pet_name", value: "x".repeat(33) }] })).toBe("raise-guarded.check.tooLong");
    expect(ruleProblem({ question: "Looking for Ana", facts: [{ kind: "pet_name", value: "a" }, { kind: "pet_name", value: "b" }, { kind: "pet_name", value: "c" }] })).toBe("raise-guarded.check.none");
    // A fact the question gives away: the mod refuses it as hidden-in-question, the page first.
    const giveaway = form({ question: "Looking for Ana, whose cat is Baitik", facts: [{ kind: "pet_name", value: "baitik" }] });
    expect(ruleProblem(giveaway)).toBe("raise-guarded.check.inQuestion");
    expect(checkRule({ ...buildRule(form({ facts: giveaway.facts }), R), question: giveaway.question } as Rule)).toEqual({ ok: false, error: "hidden-in-question" });
    expect(() => buildRule(giveaway, R)).toThrow(/inQuestion/);
    expect(ruleProblem(form())).toBeUndefined();
  });

  test("the raiser's page is the link tools/guard.ts prints: the mod's origin in ?j=, R after #", () => {
    expect(raiserPage("https://am.ahand.in/", 84532, 12n, "https://abc-8080.dstack-pha1-prod5.phala.network", "0xab12")).toBe(
      "https://am.ahand.in/g/84532/12?j=https%3A%2F%2Fabc-8080.dstack-pha1-prod5.phala.network#r=ab12",
    );
  });

  test("a send that did not go says nothing was sent only when no step left", () => {
    expect(sendProblem({ ok: false, reason: "rejected", step: 0, sent: [] })).toEqual({ id: "common.error.refused" });
    expect(sendProblem({ ok: false, reason: "rejected", step: 1, sent: [`0x${"1".repeat(64)}`] })).toEqual({ id: "raise-guarded.error.send", code: "rejected" });
    expect(sendProblem({ ok: false, reason: "wrong-network", step: 0, sent: [] })).toEqual({ id: "common.error.wrongNetwork" });
  });
});

/* ───────────────────────────────────────────── against a local chain ── */

let chain: Chain;
let relay: ChildProcess | undefined;
let mod: ChildProcess | undefined;
let factory: Address;
let usd: Address;
let jid: Address;
let modUrl: string;

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as { port: number }).port;
      server.close(() => done(port));
    });
  });
}

beforeAll(async () => {
  chain = await startChain();
  usd = chain.tokens.find((token) => token.kind === "usd")!.address;
  const artifact = JSON.parse(readFileSync(join(REPO, "contracts/out/AHandGuardFactory.sol/AHandGuardFactory.json"), "utf8"));
  const deployer = createWalletClient({ account: privateKeyToAccount(ANVIL_KEYS[0]!), chain: foundry, transport: http(chain.rpc) });
  const hash = await deployer.deployContract({ abi: artifact.abi as Abi, bytecode: artifact.bytecode.object as Hex, args: [chain.core, usd, zeroAddress] });
  factory = getAddress((await chain.client.waitForTransactionReceipt({ hash })).contractAddress!);

  const relayPort = await freePort();
  relay = spawn("bun", [join(REPO, "infra/relay/relay.ts")], { env: { ...process.env, PORT: String(relayPort), HOST: "127.0.0.1" }, stdio: "ignore" });
  const jidKey = generatePrivateKey();
  jid = privateKeyToAddress(jidKey);
  await createTestClient({ chain: foundry, mode: "anvil", transport: http(chain.rpc) }).setBalance({ address: jid, value: 10n ** 20n });
  const modPort = await freePort();
  modUrl = `http://127.0.0.1:${modPort}`;
  mod = spawn("bun", [join(REPO, "apps/mod/src/main.ts")], {
    cwd: REPO,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, MOD_MODE: "operator", MODEL: "stub", MOD_ID_KEY: jidKey, CHAIN_ID: String(chain.chainId), RPCS: chain.rpc, CORE: chain.core, GUARD_FACTORY: factory, USDC: usd, RELAYS: `ws://127.0.0.1:${relayPort}`, PORT: String(modPort) },
    stdio: "ignore",
  });
  for (let i = 0; i < 150; i++) {
    if (await askMod(`${modUrl}/v1/info`).then((r) => r.ok, () => false)) return;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error("the mod did not come up");
}, 90_000);

afterAll(async () => {
  mod?.kill("SIGTERM");
  relay?.kill("SIGTERM");
  await chain?.stop();
});

/** The wallet's send, stood in for: each call sent by the key and waited for, as useSend's steps are. */
function keySender(key: Hex) {
  const account = privateKeyToAccount(key);
  const wallet = createWalletClient({ account, chain: foundry, transport: http(chain.rpc) });
  const seen: { calls: Call[]; steps: StepInfo[] }[] = [];
  const send = async (calls: readonly Call[], steps: readonly StepInfo[]): Promise<SendResult> => {
    seen.push({ calls: [...calls], steps: [...steps] });
    const hashes: Hex[] = [];
    let receipt;
    for (const call of calls) {
      const hash = await wallet.sendTransaction({ to: call.to, data: call.data, gas: 3_000_000n });
      hashes.push(hash);
      receipt = await chain.client.waitForTransactionReceipt({ hash, pollingInterval: 50 });
      if (receipt.status !== "success") return { ok: false, reason: "reverted", step: hashes.length - 1, sent: hashes.slice(0, -1), hash };
    }
    return { ok: true, atomic: false, step: calls.length - 1, of: calls.length, hashes, receipt: receipt!, settled: Promise.resolve("final") };
  };
  return { account, send, seen };
}

function context(over: Partial<GuardedContext> = {}): GuardedContext {
  return {
    client: chain.client,
    chainId: chain.chainId,
    core: chain.core,
    token: usd,
    factory,
    endpoint: modUrl,
    jId: jid,
    site: "http://127.0.0.1:15299",
    options: { canonicalCore: chain.core, siteChain: chain.chainId },
    quote: (endpoint) => checkQuote({ endpoint, ens: {}, fetch: askMod }),
    stand: true,
    ...over,
  };
}

async function funded(): Promise<{ key: Hex; address: Address }> {
  const key = generatePrivateKey();
  const address = privateKeyToAddress(key);
  await createTestClient({ chain: foundry, mode: "anvil", transport: http(chain.rpc) }).setBalance({ address, value: 10n ** 18n });
  const minter = createWalletClient({ account: privateKeyToAccount(ANVIL_KEYS[0]!), chain: foundry, transport: http(chain.rpc) });
  const hash = await minter.writeContract({ address: usd, abi: parseAbi(["function mint(address to, uint256 amount)"]), functionName: "mint", args: [address, 100_000_000n] });
  await chain.client.waitForTransactionReceipt({ hash });
  return { key, address };
}

const names = (calls: Call[]) =>
  calls.map((call) => {
    for (const abi of [parseAbi(["function create(address owner) returns (address)"]), erc20Abi, aHandGuardAbi] as Abi[]) {
      try {
        return decodeFunctionData({ abi, data: call.data }).functionName;
      } catch {
        // another contract's call
      }
    }
    return "?";
  });

describe("raising a guarded hand against a local chain", () => {
  test("the first raise makes the guard, approves and raises through it; the mod takes the rule; the links open", async () => {
    const raiser = await funded();
    const sender = keySender(raiser.key);
    const steps: GuardedStep[] = [];
    const now = Number((await chain.client.getBlock()).timestamp);
    const outcome = await raiseGuarded({ ...form({ deadline: now + 86_400 }), reward: 5_000_000n }, context(), { owner: raiser.address, send: sender.send, onStep: (step) => steps.push(step) });
    expect(outcome.ok ? "ok" : outcome.problem.id + " " + outcome.problem.code).toBe("ok");
    if (!outcome.ok) return;
    expect(steps).toEqual(["mod", "send", "rule"]);
    expect(sender.seen).toHaveLength(1);
    expect(names(sender.seen[0]!.calls)).toEqual(["create", "approve", "raise"]);
    expect(sender.seen[0]!.steps.map((step) => step.action)).toEqual(["setup", "approve", "raise"]);
    const { up } = outcome;
    expect(up.ruleTaken).toBe(true);

    // The guard is the raiser's clone; its terms name the mod's K, the deadline and the expiry after the award window.
    const guard = (await chain.client.readContract({ address: factory, abi: parseAbi(["function guardOf(address) view returns (address)"]), functionName: "guardOf", args: [raiser.address] })) as Address;
    expect(up.guard).toBe(guard);
    const terms = (await chain.client.readContract({ address: guard, abi: aHandGuardAbi, functionName: "terms", args: [up.handId] })) as { mod: Address; deadline: number; autoAward: boolean };
    expect(terms.mod).toBe(up.letter.k);
    expect(terms.deadline).toBe(now + 86_400);
    expect(terms.autoAward).toBe(true);
    const { coreHand } = await readHand(chain.client, chain.core, up.handId);
    expect(coreHand.raiser).toBe(guard);
    expect(Number(coreHand.expiry)).toBe(now + 86_400 + AWARD_WINDOW_SECONDS);
    expect(Number(coreHand.payoutGasK)).toBe(PAYOUT_GAS_K);
    expect(Number(coreHand.minClaimBps)).toBe(MIN_CLAIM_BPS);
    expect(coreHand.reward).toBe(5_000_000n);

    // The mod says the rule is in, signed by K.
    const status = await (await askMod(`${modUrl}/v1/hands/${chain.chainId}/${up.handId}`)).json();
    expect(JSON.parse(status.body).ruleAccepted).toBe(true);

    // The helper link opens as a guarded hand; the raiser's page carries R after #.
    const opened = await openAddress(up.live, async () => (await readHand(chain.client, chain.core, up.handId)).hand, { canonicalCore: chain.core, siteChain: chain.chainId });
    expect(isGuarded(opened)).toBe(true);
    // Passed on once from the root key to the mod's J_id, which keeps its 1%: helpers answer at the next key.
    expect(opened.signedShakes.map(({ shake }) => ({ payee: shake.payee, claimBps: shake.claimBps, nextClaimBps: shake.nextClaimBps }))).toEqual([{ payee: jid, claimBps: 10_000, nextClaimBps: 10_000 - MOD_SHARE_BPS }]);
    expect(opened.signedShakes[0]!.shake.nextKey).not.toBe(coreHand.rootKey);
    expect(up.raiserPage).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:15299/g/${chain.chainId}/${up.handId}\\?j=${encodeURIComponent(modUrl).replace(/[.]/g, "\\.")}#r=[0-9a-f]{64}$`));

    // The same letter sent again: the mod has the rule, and a second time is no harm to the hand.
    expect(typeof (await sendRule(up.letter))).toBe("boolean");

    // A second raise by the same person: the guard is there, the allowance was spent: approve and raise.
    const again = await raiseGuarded({ ...form({ deadline: now + 3 * 86_400, autoAward: false, question: "Looking for Rustam from school 5 in Lagos", facts: [{ kind: "shared_name", value: "Ngozi" }] }), reward: 5_000_000n }, context(), { owner: raiser.address, send: sender.send, onStep: () => undefined });
    expect(again.ok ? "ok" : again.problem.id + " " + again.problem.code).toBe("ok");
    expect(names(sender.seen[1]!.calls)).toEqual(["approve", "raise"]);
  }, 120_000);

  test("a receipt that carries another raise's log first, as a bundle does: the Hand is this guard's own", async () => {
    const now = Number((await chain.client.getBlock()).timestamp);
    // Someone else's guarded raise, its receipt kept.
    const other = await funded();
    const otherSender = keySender(other.key);
    let otherLogs: Extract<SendResult, { ok: true }>["receipt"]["logs"] = [];
    const first = await raiseGuarded({ ...form({ deadline: now + 86_400 }), reward: 5_000_000n }, context(), {
      owner: other.address,
      send: async (calls, steps) => {
        const sent = await otherSender.send(calls, steps);
        if (sent.ok) otherLogs = sent.receipt.logs;
        return sent;
      },
      onStep: () => undefined,
    });
    expect(first.ok).toBe(true);
    expect(otherLogs.length).toBeGreaterThan(0);

    // This raiser's receipt with the other raise's logs in front of its own.
    const raiser = await funded();
    const sender = keySender(raiser.key);
    const bundled = async (calls: readonly Call[], steps: readonly StepInfo[]): Promise<SendResult> => {
      const sent = await sender.send(calls, steps);
      return sent.ok ? { ...sent, receipt: { ...sent.receipt, logs: [...otherLogs, ...sent.receipt.logs] } } : sent;
    };
    const outcome = await raiseGuarded({ ...form({ deadline: now + 86_400 }), reward: 5_000_000n }, context(), { owner: raiser.address, send: bundled, onStep: () => undefined });
    expect(outcome.ok ? "ok" : outcome.problem.id).toBe("ok");
    if (!outcome.ok || !first.ok) return;
    expect(outcome.up.handId).not.toBe(first.up.handId);
    const { coreHand } = await readHand(chain.client, chain.core, outcome.up.handId);
    expect(coreHand.raiser).toBe(outcome.up.guard);
    expect(outcome.up.letter.body.handId).toBe(outcome.up.handId.toString());
  }, 120_000);

  test("a mod that names another J_id than the pinned one: nothing is sent", async () => {
    const raiser = await funded();
    const sender = keySender(raiser.key);
    const now = Number((await chain.client.getBlock()).timestamp);
    const outcome = await raiseGuarded({ ...form({ deadline: now + 86_400 }), reward: 5_000_000n }, context({ jId: privateKeyToAddress(generatePrivateKey()) }), { owner: raiser.address, send: sender.send, onStep: () => undefined });
    expect(outcome).toEqual({ ok: false, problem: { id: "raise-guarded.error.otherMod", code: jid } });
    expect(sender.seen).toHaveLength(0);
  });

  test("a mod in operator mode off a stand: nothing is sent", async () => {
    const raiser = await funded();
    const sender = keySender(raiser.key);
    const now = Number((await chain.client.getBlock()).timestamp);
    const outcome = await raiseGuarded({ ...form({ deadline: now + 86_400 }), reward: 5_000_000n }, context({ stand: false }), { owner: raiser.address, send: sender.send, onStep: () => undefined });
    expect(outcome).toEqual({ ok: false, problem: { id: "raise-guarded.error.otherMod", code: "quote: operator" } });
    expect(sender.seen).toHaveLength(0);
  });

  test("a quote that fails, names other keys than the mod's /v1/info, or does not come: nothing is sent", async () => {
    const raiser = await funded();
    const sender = keySender(raiser.key);
    const now = Number((await chain.client.getBlock()).timestamp);
    const real = await checkQuote({ endpoint: modUrl, ens: {}, fetch: askMod });
    const as = (quote: Partial<QuoteCheck>) => context({ stand: false, quote: async () => ({ ...real, state: "pass", facts: {}, ...quote }) });
    const raiseWith = (ctx: GuardedContext) => raiseGuarded({ ...form({ deadline: now + 86_400 }), reward: 5_000_000n }, ctx, { owner: raiser.address, send: sender.send, onStep: () => undefined });
    expect(await raiseWith(as({ state: "fail", why: "tcb" }))).toEqual({ ok: false, problem: { id: "raise-guarded.error.otherMod", code: "quote: tcb" } });
    // Any server can answer /v1/info with the pinned J_id and keys of its own: the quote's keys must be the ones the Hand will name.
    expect(await raiseWith(as({ k: privateKeyToAddress(generatePrivateKey()) }))).toEqual({ ok: false, problem: { id: "raise-guarded.error.otherMod", code: "quote: other keys" } });
    expect(await raiseWith(as({ n: `0x${"cd".repeat(32)}` }))).toEqual({ ok: false, problem: { id: "raise-guarded.error.otherMod", code: "quote: other keys" } });
    expect(await raiseWith(as({ jId: privateKeyToAddress(generatePrivateKey()) }))).toEqual({ ok: false, problem: { id: "raise-guarded.error.otherMod", code: "quote: other keys" } });
    const silent = await raiseWith(context({ stand: false, quote: () => Promise.reject(new Error("attest: 502")) }));
    expect(silent).toEqual({ ok: false, problem: { id: "raise-guarded.error.mod", code: "attest: 502" } });
    expect(sender.seen).toHaveLength(0);
    // The same mod's keys in a passing quote: the raise goes.
    const passed = await raiseWith(as({}));
    expect(passed.ok ? "ok" : passed.problem.id + " " + passed.problem.code).toBe("ok");
  }, 120_000);

  test("a mod that does not answer, or an account short of the reward: nothing is sent", async () => {
    const raiser = await funded();
    const sender = keySender(raiser.key);
    const now = Number((await chain.client.getBlock()).timestamp);
    const gone = await raiseGuarded({ ...form({ deadline: now + 86_400 }), reward: 5_000_000n }, context({ endpoint: `http://127.0.0.1:${await freePort()}` }), { owner: raiser.address, send: sender.send, onStep: () => undefined });
    expect(gone.ok ? undefined : gone.problem.id).toBe("raise-guarded.error.mod");
    const poor = await raiseGuarded({ ...form({ deadline: now + 86_400 }), reward: 500_000_000n }, context(), { owner: raiser.address, send: sender.send, onStep: () => undefined });
    expect(poor).toEqual({ ok: false, problem: { id: "raise-guarded.error.short" } });
    expect(sender.seen).toHaveLength(0);
  });
});
