import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";

import { aHandGuardAbi, checkQuote, isGuarded, MOD_SHARE_BPS, openAddress, readGuardDescription, readHand, type Call, type QuoteCheck } from "@ahand/sdk";
import { createTestClient, createWalletClient, decodeFunctionData, erc20Abi, getAddress, http, parseAbi, zeroAddress, type Abi, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount, privateKeyToAddress } from "viem/accounts";
import { foundry } from "viem/chains";

import { ANVIL_KEYS, startChain, type Chain } from "../../../../../packages/sdk/tests/helpers/anvil";
import { SLOT_KINDS as MOD_SLOT_KINDS, type Rule } from "../../../../../apps/mod/src/api";
import { checkField, compileSlot } from "../../../../../apps/mod/src/fields";
import { checkRule, hiddenInText, publicOf as modPublicOf } from "../../../../../apps/mod/src/rule";
import type { SendResult, StepInfo } from "../../wallet";
import type { Draft } from "./flow";
import {
  AUTO_ASKS,
  AWARD_WINDOW_SECONDS,
  gateProblem,
  guardedTerms,
  MIN_AWARD_WINDOW_SECONDS,
  MIN_CLAIM_BPS,
  nextAsk,
  PAYOUT_GAS_K,
  raiseGuarded,
  raiserPage,
  sendProblem,
  sendRule,
  suggestChecks,
  type GuardedContext,
  type GuardedForm,
  type AskState,
  type GuardedStep,
} from "./guarded";
import { buildRule, factIn, factKind, publicOf, ruleProblem, SLOT_KINDS, withFacts, type ModForm, type RuleForm } from "./rule";
import { sendingOf, type Pieces } from "./send";
import { publicPartOf, ruleOfPart } from "../guarded/mod";

/**
 * /raise with its Mod piece: the rule, what the swipe sends with the piece off and on, and the
 * guarded raise's transaction sequence. The rule is held to the mod's own check
 * (apps/mod/src/rule.ts); the sequence runs against anvil with the guard factory of this tree
 * (no name reader), the stand's relay and the mod in operator mode with its stand-in model as
 * child processes, the wallet's send stood in for by a key that sends each call and waits for its
 * receipt. The mod's quote is the SDK's check (operator mode, taken as on a stand) or a stand-in for a TEE's.
 */

const REPO = join(import.meta.dir, "../../../../..");
/** The test asks the mod itself (the app does it only through guarded.ts, with the fetch it is handed). */
const askMod: typeof globalThis.fetch = globalThis.fetch;
const R = `0x${"ab".repeat(32)}` as Hex;
const QUESTION = "Looking for Martina, my neighbour at Rua Augusta 12 in São Paulo";
const form = (over: Partial<RuleForm> = {}): RuleForm => ({
  question: QUESTION,
  checks: ["Says how to reach her or someone close to her", "Fits the years the request states"],
  contact: true,
  facts: [{ label: "What was her dog called?", value: "Bandit" }],
  deadline: 1_900_000_000,
  autoAward: true,
  ...over,
});

describe("the rule", () => {
  test("its kinds of fact are the mod's own", () => {
    expect([...SLOT_KINDS]).toEqual([...MOD_SLOT_KINDS]);
  });

  test("every rule the piece can build passes the mod's own check, its public part the mod's to the byte", () => {
    const checkSets = [["Says how to reach her", "Fits the years the request states"], ["Says how to reach her", "Names a place to buy the exact panel OR a monitor to rent in December"], ["a", "b", "c", "d", "e"].map((x) => `Check ${x} holds`)];
    const factSets = [[], [{ label: "What was the dog called?", value: "Zhuldyz" }], [{ label: "Which flat number was hers?", value: "47" }, { label: "Our teacher's word for us?", value: "Sabina Alves" }]];
    for (const checks of checkSets)
      for (const facts of factSets)
        for (const contact of [false, true])
          for (const seeksPerson of [undefined, false, true]) {
            const rule = buildRule(form({ checks, facts, contact, autoAward: facts.length > 0, ...(seeksPerson === undefined ? {} : { seeksPerson }) }), R);
            const checked = checkRule(rule as Rule);
            expect(checked.ok, JSON.stringify({ checks, facts, contact, seeksPerson })).toBe(true);
            expect(JSON.stringify(publicOf(rule))).toBe(JSON.stringify(modPublicOf(rule as Rule)));
          }
  });

  test("a request the raiser marks as seeking a person says so in the rule and, last, in its public part; unmarked, neither has the key", () => {
    const marked = buildRule(form({ seeksPerson: true }), R);
    expect(Object.keys(marked).at(-1)).toBe("seeksPerson");
    expect(Object.keys(publicOf(marked)).at(-1)).toBe("seeksPerson");
    expect(JSON.stringify(publicOf(marked))).toBe(JSON.stringify(modPublicOf(marked as Rule)));
    expect(JSON.stringify(publicOf(marked)).endsWith(`"autoAward":true,"seeksPerson":true}`)).toBe(true);
    for (const seeksPerson of [undefined, false]) {
      const rule = buildRule(form(seeksPerson === undefined ? {} : { seeksPerson }), R);
      expect("seeksPerson" in rule).toBe(false);
      expect("seeksPerson" in publicOf(rule)).toBe(false);
    }
  });

  test("a control question's kind is read from its answer: a number only where the answer is one or a flat's or a house's, a name where each word has a capital", () => {
    const kinds: [string, (typeof SLOT_KINDS)[number]][] = [
      ["47", "number"],
      [" 047 ", "number"],
      ["кв. 47", "number"],
      ["№41", "number"],
      ["#9", "number"],
      ["12б", "number"],
      ["701 555 0142", "number"],
      ["Bandit", "name"],
      ["Sabina Alves", "name"],
      ["Жұлдыз", "name"],
      ["O'Neill", "name"],
      ["bandit", "word"],
      ["RTX 3090", "word"],
      ["кв 47", "number"],
      ["квартира 47", "number"],
      ["flat 47", "number"],
      ["Flat 47", "number"],
      ["дом 12", "number"],
      ["Руа Аугуста 12", "word"],
      ["the blue one", "word"],
      ["", "word"],
    ];
    for (const [typed, kind] of kinds) expect(factKind(typed), typed).toBe(kind);
  });

  test("with the kind read from the answer, the mod takes the spellings a right helper writes and no other", () => {
    // [the raiser's answer, what a helper may write and is taken, what is not taken]
    const cases: [string, string[], string[]][] = [
      ["47", ["47", "047", "№47", "кв. 47", "kv47"], ["470", "4 7 0", "48"]],
      ["кв. 47", ["47", "кв 47", "№ 47"], ["48"]],
      ["кв 47", ["47", "квартира 47", "кв. 47", "flat 47"], ["48", "470"]],
      ["Авенида Паулиста 12", ["авенида паулиста 12", "Avenida Paulista 12"], ["12", "Руа Аугуста 12"]],
      ["12б", ["12б", "12 б", "12b"], ["12", "12в"]],
      ["Bandit", ["bandit", "Бандит", "BANDIT", "Ban-dit"], ["Bandit2", "Rex"]],
      ["Sabina Alves", ["sabina alves", "Сабина Алвес"], ["Sabina"]],
      ["RTX 3090", ["rtx 3090", "RTX3090"], ["GTX 3090", "3090"]],
      ["the blue one", ["The Blue One"], ["blue"]],
    ];
    for (const [typed, taken, refused] of cases) {
      const slot = compileSlot("h1", factKind(typed), [buildRule(form({ facts: [{ label: "Which?", value: typed }] }), R).slots[0]!.value]);
      for (const given of taken) expect(checkField(slot, given), `${typed} <- ${given}`).toBe("all_right");
      for (const given of refused) expect(checkField(slot, given), `${typed} <- ${given}`).toBe("wrong");
    }
  });

  test("ids are in order, empty lines left out, labels on one line, values folded as a helper's field is", () => {
    const rule = buildRule(form({ checks: ["  Says how to reach her ", "", "Fits the\nyears the request states"], facts: [{ label: " What was the dog\ncalled? ", value: "  Bandit " }, { label: "Flat?", value: "47" }] }), R);
    expect(rule.checks).toEqual([
      { id: "c1", text: "Says how to reach her" },
      { id: "c2", text: "Fits the years the request states" },
    ]);
    expect(rule.slots.map((slot) => [slot.id, slot.label, slot.kind, slot.value])).toEqual([
      ["h1", "What was the dog called?", "name", "Bandit"],
      ["h2", "Flat?", "number", "47"],
    ]);
    expect(Object.keys(rule)).toEqual(["v", "question", "checks", "contact", "slots", "reveal", "deadline", "autoAward"]);
  });

  test("what the mod would refuse stops the swipe before anything is sent, under the item it is about", () => {
    expect(ruleProblem(form({ question: " " }))).toEqual({ id: "raise.swipe.needTitle" });
    expect(ruleProblem(form({ question: "x".repeat(1025) }))).toEqual({ id: "raise.mod.tooLong", item: "question" });
    expect(ruleProblem(form({ checks: [] }))).toEqual({ id: "raise.mod.checks.none" });
    expect(ruleProblem(form({ checks: ["  ", ""] }))).toEqual({ id: "raise.mod.checks.none" });
    expect(ruleProblem(form({ checks: ["Names a shop in Toronto that has the panel"] }))).toEqual({ id: "raise.mod.checks.none" });
    expect(ruleProblem(form({ checks: ["ok check", "x".repeat(161)] }))).toEqual({ id: "raise.mod.checks.tooLong", item: "c2" });
    expect(ruleProblem(form({ checks: ["Says how", "says  HOW"] }))).toEqual({ id: "raise.mod.checks.same", item: "c2" });
    expect(ruleProblem(form({ checks: ["1", "2", "3", "4", "5", "6"].map((n) => `check ${n}`) }))).toEqual({ id: "raise.mod.checks.tooLong", item: "c5" });
    expect(ruleProblem(form({ facts: [{ label: "", value: "Rex" }] }))).toEqual({ id: "raise.mod.fact.fill", item: "h1" });
    expect(ruleProblem(form({ facts: [{ label: "Dog?", value: " " }] }))).toEqual({ id: "raise.mod.fact.fill", item: "h1" });
    expect(ruleProblem(form({ facts: [{ label: "x".repeat(81), value: "Rex" }] }))).toEqual({ id: "raise.mod.fact.labelLong", item: "h1" });
    expect(ruleProblem(form({ facts: [{ label: "Dog?", value: "x".repeat(33) }] }))).toEqual({ id: "raise.mod.fact.tooLong", item: "h1" });
    expect(ruleProblem(form({ facts: [], autoAward: true }))).toEqual({ id: "raise.mod.award.needsFact" });
    expect(ruleProblem(form({ facts: [], autoAward: false }))).toBeUndefined();
    expect(ruleProblem(form())).toBeUndefined();
  });

  test("a hidden value in the request, a check or a label is refused where the mod would refuse it, after the raise", () => {
    const fact = { label: "What was the dog called?", value: "Bandit" };
    // In another script, as the mod folds it.
    expect(ruleProblem(form({ question: "Ищу Мартину, у неё был пёс Бандит", facts: [fact] }))).toEqual({ id: "raise.mod.fact.given", item: "question" });
    expect(ruleProblem(form({ checks: ["Mentions bandit", "Says how to reach her"], facts: [fact] }))).toEqual({ id: "raise.mod.fact.given", item: "c1" });
    expect(ruleProblem(form({ facts: [{ ...fact, label: "Was it Bandit?" }] }))).toEqual({ id: "raise.mod.fact.given", item: "h1" });
    const flat = { label: "Her flat number?", value: "кв. 47" };
    expect(ruleProblem(form({ question: "Neighbours from flat 47", facts: [flat] }))).toEqual({ id: "raise.mod.fact.given", item: "question" });
    // A short number counts as a whole word only, so a year does not hit it.
    expect(ruleProblem(form({ question: "We lost touch in 1947", facts: [flat] }))).toBeUndefined();
  });

  test("the page finds a hidden value wherever the mod's own check finds it", () => {
    const texts = ["Looking for Martina, born 1998", "Ищу Бандита", "Ban-dit was the dog", "flat 47, Rua Augusta 12", "flat 470", "Sabina A.", "Sa bi na", "Жұлдыз", "zhuldyz is here", "kv41", "№41", "Ana", "an a", "banana"];
    const facts = [
      { kind: "name" as const, value: "Bandit" },
      { kind: "number" as const, value: "47" },
      { kind: "number" as const, value: "кв. 41" },
      { kind: "word" as const, value: "Zhuldyz" },
      { kind: "name" as const, value: "Ana" },
      { kind: "name" as const, value: "Sabina" },
    ];
    for (const text of texts)
      for (const fact of facts) {
        const mod = hiddenInText(text, [compileSlot("h1", fact.kind, [fact.value])]).length > 0;
        expect(factIn(text, fact), JSON.stringify({ text, fact })).toBe(mod);
      }
  });

  test("the raiser's page is the link tools/guard.ts prints, with the hand's public part after #", () => {
    expect(raiserPage("https://am.ahand.in/", 84532, 12n, "https://abc-8080.dstack-pha1-prod5.phala.network", "0xab12")).toBe(
      "https://am.ahand.in/g/84532/12?j=https%3A%2F%2Fabc-8080.dstack-pha1-prod5.phala.network#r=ab12",
    );
    expect(raiserPage("https://am.ahand.in", 84532, 12n, "https://mod.example", "0xab12", new Uint8Array([1, 2, 3]))).toBe("https://am.ahand.in/g/84532/12?j=https%3A%2F%2Fmod.example#r=ab12&d=AQID");
  });

  test("a send that did not go says nothing was sent only when no step left", () => {
    expect(sendProblem({ ok: false, reason: "rejected", step: 0, sent: [] })).toEqual({ id: "common.error.refused" });
    expect(sendProblem({ ok: false, reason: "rejected", step: 1, sent: [`0x${"1".repeat(64)}`] })).toEqual({ id: "raise.mod.error.send", code: "rejected" });
    expect(sendProblem({ ok: false, reason: "wrong-network", step: 0, sent: [] })).toEqual({ id: "common.error.wrongNetwork" });
  });

  test("the gate's refusals stand under their item with the mod's reason", () => {
    expect(gateProblem("check-reveals:c2", "It names a street")).toEqual({ id: "raise.mod.error.reveals", item: "c2", reason: "It names a street", code: "check-reveals:c2" });
    expect(gateProblem("fact-probe:h1")).toEqual({ id: "raise.mod.error.probe", item: "h1", code: "fact-probe:h1" });
    expect(gateProblem("instruction:question")).toEqual({ id: "raise.mod.error.instruction", item: "question", code: "instruction:question" });
    expect(gateProblem("hidden-in:c1")).toEqual({ id: "raise.mod.error.given", item: "c1", code: "hidden-in:c1" });
    expect(gateProblem("award-needs-fact")).toEqual({ id: "raise.mod.award.needsFact", code: "award-needs-fact" });
    expect(gateProblem("gate-unavailable")).toEqual({ id: "raise.mod.error.busy", code: "gate-unavailable" });
    // the code's own English line stays off the screen: the page says it in its own words
    expect(gateProblem("few-checks", "Fewer than two checks are left without c2")).toEqual({ id: "raise.mod.error.fewChecks", code: "few-checks" });
    expect(gateProblem("rule-shape")).toEqual({ id: "raise.mod.error.refused", code: "rule-shape" });
  });
});

describe("asking the mod for checks", () => {
  const A = "Lost my dog Bandit";
  const B = "Lost my dog Bandit near Rua Augusta 12";
  const at = (part: Partial<AskState>): AskState => ({ on: true, question: A, titled: true, justOn: false, edited: false, failed: false, suggestedFor: undefined, autoAsks: 0, ...part });

  test("switched on with a request: asked at once; a press on the switch already on, or a request already asked about, asks nothing", () => {
    expect(nextAsk(at({ justOn: true }))).toBe("now");
    expect(nextAsk(at({ justOn: true, suggestedFor: A, autoAsks: 1 }))).toBe("none");
    expect(nextAsk(at({ suggestedFor: A, autoAsks: 1 }))).toBe("none");
  });

  test("off, without a title or with nothing written, never asked", () => {
    expect(nextAsk(at({ on: false, justOn: true }))).toBe("none");
    expect(nextAsk(at({ titled: false, justOn: true }))).toBe("none");
    expect(nextAsk(at({ question: " ", justOn: true }))).toBe("none");
  });

  test("the request changed after the mod's checks: asked again once the typing settles, then only by the raiser's press", () => {
    expect(nextAsk(at({ question: B, suggestedFor: A, autoAsks: 1 }))).toBe("settle");
    expect(nextAsk(at({ question: B, suggestedFor: A, autoAsks: AUTO_ASKS }))).toBe("offer");
    // The switch turned off and on again is the raiser's own press: asked at once.
    expect(nextAsk(at({ question: B, suggestedFor: A, autoAsks: AUTO_ASKS, justOn: true }))).toBe("now");
    expect(AUTO_ASKS).toBeLessThan(6 - 1);
  });

  test("the raiser's own checks stand: never asked over them, an action offers to ask again", () => {
    expect(nextAsk(at({ question: B, suggestedFor: A, autoAsks: 1, edited: true }))).toBe("offer");
    expect(nextAsk(at({ question: B, suggestedFor: A, autoAsks: 1, edited: true, justOn: true }))).toBe("offer");
    expect(nextAsk(at({ suggestedFor: A, autoAsks: 1, edited: true }))).toBe("none");
  });

  test("after a failure (limited, unavailable, budget) never asked by itself again: an action offers it once the request changed", () => {
    expect(nextAsk(at({ suggestedFor: A, autoAsks: 1, failed: true }))).toBe("none");
    expect(nextAsk(at({ question: B, suggestedFor: A, autoAsks: 1, failed: true }))).toBe("offer");
  });

  test("a kept draft with the mod's checks for its request asks nothing on reload", () => {
    expect(nextAsk(at({ suggestedFor: A }))).toBe("none");
    expect(nextAsk(at({ suggestedFor: A, edited: true }))).toBe("none");
  });

  test("the first control question turns on the mod's own thanks, the last one removed turns it off, a choice in between stays", () => {
    const start: ModForm = { checks: [], contact: false, facts: [], autoAward: false };
    const one = withFacts(start, [{ label: "", value: "" }]);
    expect(one.autoAward).toBe(true);
    const off = { ...one, autoAward: false };
    expect(withFacts(off, [...off.facts, { label: "", value: "" }]).autoAward).toBe(false);
    expect(withFacts({ ...one, facts: [one.facts[0]!, one.facts[0]!] }, [one.facts[0]!]).autoAward).toBe(true);
    expect(withFacts(one, []).autoAward).toBe(false);
  });
});

describe("what the swipe sends", () => {
  const CAP = 180 * 86_400;
  const NOW = 1_800_000_000;
  const pieces = (over: Partial<Pieces> = {}): Pieces => ({ title: "A monitor for December", content: "In Toronto, any 27-inch", reward: 20_000_000n, days: 30, mode: "unlisted", minClaimBps: 5000, payoutGasK: 250, ...over });
  const MOD = { checks: ["Says where to rent one"], contact: true, facts: [{ label: "Dog?", value: "Rex" }], autoAward: true };

  test("with the Mod piece off: exactly the draft the plain raise has always sent, and nothing of the piece", () => {
    for (const over of [{}, { reward: 0n, mode: "hidden" as const, days: 7 }, { minClaimBps: 10_000, payoutGasK: 200, mode: "public" as const }, { content: "", days: 90 }]) {
      const given = pieces(over);
      const sent = sendingOf(given, undefined, { now: NOW, cap: CAP });
      // The draft as the swipe built it before the Mod piece existed (index.tsx: `{ title, content, reward, days, mode, minClaimBps, payoutGasK }`).
      const today: Draft = { title: given.title, content: given.content, reward: given.reward, days: given.days, mode: given.mode, minClaimBps: given.minClaimBps, payoutGasK: given.payoutGasK };
      expect(sent).toEqual({ path: "plain", draft: today });
      if (sent.path === "plain") expect(Object.keys(sent.draft)).toEqual(["title", "content", "reward", "days", "mode", "minClaimBps", "payoutGasK"]);
    }
  });

  test("with it on: the guard's floors cannot be lowered, whatever the pieces hold", () => {
    for (const minClaimBps of [0, 5000, 7000, 7999, 8000, 9000, 10_000])
      for (const payoutGasK of [0, 200, 249, 250, 300])
        for (const days of [1, 7, 30, 90, 180, 365]) {
          const sent = sendingOf(pieces({ minClaimBps, payoutGasK, days }), MOD, { now: NOW, cap: CAP });
          if (sent.path !== "guarded") throw new Error("the Mod piece on sends a guarded raise");
          const { terms } = sent.form;
          expect(terms.minClaimBps).toBe(Math.max(minClaimBps, MIN_CLAIM_BPS));
          expect(terms.payoutGasK).toBe(Math.max(payoutGasK, PAYOUT_GAS_K));
          expect(terms.expiry - terms.deadline).toBeGreaterThanOrEqual(MIN_AWARD_WINDOW_SECONDS);
          expect(terms.deadline).toBeGreaterThan(NOW);
          expect(terms.expiry).toBeLessThanOrEqual(NOW + CAP);
          expect(terms.reward).toBe(20_000_000n);
        }
  });

  test("with it on: the words, the checks and the control question go as they are, the deadline the days chosen", () => {
    const sent = sendingOf(pieces(), MOD, { now: NOW, cap: CAP });
    expect(sent).toEqual({
      path: "guarded",
      form: { title: "A monitor for December", content: "In Toronto, any 27-inch", ...MOD, terms: { reward: 20_000_000n, minClaimBps: 8000, payoutGasK: 250, deadline: NOW + 30 * 86_400, expiry: NOW + 30 * 86_400 + AWARD_WINDOW_SECONDS } },
    });
    expect(guardedTerms({ reward: 1n, days: 1, minClaimBps: 9000, payoutGasK: 300 }, NOW, CAP).minClaimBps).toBe(9000);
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

/** A guarded raise as the screen hands it over, at the guard's floors. */
const guardedForm = (deadline: number, reward: bigint, over: Partial<GuardedForm> = {}): GuardedForm => ({
  title: "Looking for Martina",
  content: "My neighbour at Rua Augusta 12 in São Paulo, born 1998. We lost touch in 2015.",
  checks: ["Says how to reach her or someone close to her", "Agrees with what the request says about the years"],
  contact: true,
  facts: [{ label: "What was her dog called?", value: "Bandit" }],
  autoAward: true,
  terms: { reward, minClaimBps: MIN_CLAIM_BPS, payoutGasK: PAYOUT_GAS_K, deadline, expiry: deadline + AWARD_WINDOW_SECONDS },
  ...over,
});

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
    const outcome = await raiseGuarded(guardedForm(now + 86_400, 5_000_000n), context(), { owner: raiser.address, send: sender.send, onStep: (step) => steps.push(step) });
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
    // Unmarked, whether the request seeks a person is the gate's reading, the one the mod's status then says.
    expect(up.seeksPerson).toBe(false);
    expect(JSON.parse(status.body).seeksPerson).toBe(false);

    // The helper link opens as a guarded hand; the raiser's page carries R after #.
    const opened = await openAddress(up.live, async () => (await readHand(chain.client, chain.core, up.handId)).hand, { canonicalCore: chain.core, siteChain: chain.chainId });
    expect(isGuarded(opened)).toBe(true);
    // Passed on once from the root key to the mod's J_id, which keeps its 1%: helpers answer at the next key.
    expect(opened.signedShakes.map(({ shake }) => ({ payee: shake.payee, claimBps: shake.claimBps, nextClaimBps: shake.nextClaimBps }))).toEqual([{ payee: jid, claimBps: 10_000, nextClaimBps: 10_000 - MOD_SHARE_BPS }]);
    expect(opened.signedShakes[0]!.shake.nextKey).not.toBe(coreHand.rootKey);
    expect(up.raiserPage).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:15299/g/${chain.chainId}/${up.handId}\\?j=${encodeURIComponent(modUrl).replace(/[.]/g, "\\.")}#r=[0-9a-f]{64}&d=[A-Za-z0-9_-]+$`));
    // The public part after # is the helper link's own `d`: the raiser's page reads each check's words from it.
    expect(up.raiserPage.split("&d=")[1]).toBe(new URL(up.live).searchParams.get("d")!);
    // The raiser's page reads the same rule from its own fragment.
    const fromPage = ruleOfPart(publicPartOf(up.raiserPage.split("#")[1]), (await readHand(chain.client, chain.core, up.handId)).hand);
    expect(fromPage?.checks.map((check) => check.id)).toEqual(["c1", "c2"]);
    const rule = readGuardDescription(opened);
    if ("missing" in rule) throw new Error(rule.missing);
    expect(rule.rulePublic.checks.map((check) => check.text)).toEqual(["Says how to reach her or someone close to her", "Agrees with what the request says about the years"]);
    expect(rule.rulePublic.slots).toEqual([{ id: "h1", label: "What was her dog called?", kind: "name" }]);
    expect(rule.rulePublic.question).toBe("Looking for Martina\n\nMy neighbour at Rua Augusta 12 in São Paulo, born 1998. We lost touch in 2015.");

    // The same letter sent again: the mod has the rule, and a second time is no harm to the hand.
    expect(typeof (await sendRule(up.letter))).toBe("boolean");

    // A second raise by the same person: the guard is there, the allowance was spent: approve and raise.
    // Marked as seeking a person: the public rule says so, and so do the gate and the mod's status.
    const again = await raiseGuarded(guardedForm(now + 3 * 86_400, 5_000_000n, { autoAward: false, title: "Looking for Chinedu from school 5 in Lagos", content: "", contact: false, facts: [{ label: "Our class teacher's name?", value: "Ngozi" }], seeksPerson: true }), context(), { owner: raiser.address, send: sender.send, onStep: () => undefined });
    expect(again.ok ? "ok" : again.problem.id + " " + again.problem.code).toBe("ok");
    expect(names(sender.seen[1]!.calls)).toEqual(["approve", "raise"]);
    if (!again.ok) return;
    expect(again.up.seeksPerson).toBe(true);
    expect(JSON.parse((await (await askMod(`${modUrl}/v1/hands/${chain.chainId}/${again.up.handId}`)).json()).body).seeksPerson).toBe(true);
    const marked = readGuardDescription(await openAddress(again.up.live, async () => (await readHand(chain.client, chain.core, again.up.handId)).hand, { canonicalCore: chain.core, siteChain: chain.chainId }));
    if ("missing" in marked) throw new Error(marked.missing);
    expect(marked.rulePublic.seeksPerson).toBe(true);
  }, 120_000);

  test("a receipt that carries another raise's log first, as a bundle does: the Hand is this guard's own", async () => {
    const now = Number((await chain.client.getBlock()).timestamp);
    // Someone else's guarded raise, its receipt kept.
    const other = await funded();
    const otherSender = keySender(other.key);
    let otherLogs: Extract<SendResult, { ok: true }>["receipt"]["logs"] = [];
    const first = await raiseGuarded(guardedForm(now + 86_400, 5_000_000n), context(), {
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
    const outcome = await raiseGuarded(guardedForm(now + 86_400, 5_000_000n), context(), { owner: raiser.address, send: bundled, onStep: () => undefined });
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
    const outcome = await raiseGuarded(guardedForm(now + 86_400, 5_000_000n), context({ jId: privateKeyToAddress(generatePrivateKey()) }), { owner: raiser.address, send: sender.send, onStep: () => undefined });
    expect(outcome).toEqual({ ok: false, problem: { id: "raise.mod.error.otherMod", code: jid } });
    expect(sender.seen).toHaveLength(0);
  });

  test("a mod in operator mode off a stand: nothing is sent", async () => {
    const raiser = await funded();
    const sender = keySender(raiser.key);
    const now = Number((await chain.client.getBlock()).timestamp);
    const outcome = await raiseGuarded(guardedForm(now + 86_400, 5_000_000n), context({ stand: false }), { owner: raiser.address, send: sender.send, onStep: () => undefined });
    expect(outcome).toEqual({ ok: false, problem: { id: "raise.mod.error.otherMod", code: "quote: operator" } });
    expect(sender.seen).toHaveLength(0);
  });

  test("a quote that fails, names other keys than the mod's /v1/info, or does not come: nothing is sent", async () => {
    const raiser = await funded();
    const sender = keySender(raiser.key);
    const now = Number((await chain.client.getBlock()).timestamp);
    const real = await checkQuote({ endpoint: modUrl, ens: {}, fetch: askMod });
    const as = (quote: Partial<QuoteCheck>) => context({ stand: false, quote: async () => ({ ...real, state: "pass", facts: {}, ...quote }) });
    const raiseWith = (ctx: GuardedContext) => raiseGuarded(guardedForm(now + 86_400, 5_000_000n), ctx, { owner: raiser.address, send: sender.send, onStep: () => undefined });
    expect(await raiseWith(as({ state: "fail", why: "tcb" }))).toEqual({ ok: false, problem: { id: "raise.mod.error.otherMod", code: "quote: tcb" } });
    // Any server can answer /v1/info with the pinned J_id and keys of its own: the quote's keys must be the ones the Hand will name.
    expect(await raiseWith(as({ k: privateKeyToAddress(generatePrivateKey()) }))).toEqual({ ok: false, problem: { id: "raise.mod.error.otherMod", code: "quote: other keys" } });
    expect(await raiseWith(as({ n: `0x${"cd".repeat(32)}` }))).toEqual({ ok: false, problem: { id: "raise.mod.error.otherMod", code: "quote: other keys" } });
    expect(await raiseWith(as({ jId: privateKeyToAddress(generatePrivateKey()) }))).toEqual({ ok: false, problem: { id: "raise.mod.error.otherMod", code: "quote: other keys" } });
    const silent = await raiseWith(context({ stand: false, quote: () => Promise.reject(new Error("attest: 502")) }));
    expect(silent).toEqual({ ok: false, problem: { id: "raise.mod.error.mod", code: "attest: 502" } });
    expect(sender.seen).toHaveLength(0);
    // The same mod's keys in a passing quote: the raise goes.
    const passed = await raiseWith(as({}));
    expect(passed.ok ? "ok" : passed.problem.id + " " + passed.problem.code).toBe("ok");
  }, 120_000);

  test("the gate refuses a check that would say what the answer holds, under its item: nothing is sent", async () => {
    const raiser = await funded();
    const sender = keySender(raiser.key);
    const now = Number((await chain.client.getBlock()).timestamp);
    // a street the request does not name (Rua Augusta, which it names, would only restate it), beside the two checks the gate passes, so few-checks does not answer first
    const checks = [...guardedForm(0, 0n).checks, "The shop is on Dostyk Avenue"];
    const outcome = await raiseGuarded(guardedForm(now + 86_400, 5_000_000n, { checks }), context(), { owner: raiser.address, send: sender.send, onStep: () => undefined });
    expect(outcome.ok ? undefined : { ...outcome.problem, reason: typeof outcome.problem.reason }).toEqual({ id: "raise.mod.error.reveals", item: "c3", reason: "string", code: "check-reveals:c3" });
    const probe = await raiseGuarded(guardedForm(now + 86_400, 5_000_000n, { facts: [{ label: "Which city is she in now?", value: "Toronto" }] }), context(), { owner: raiser.address, send: sender.send, onStep: () => undefined });
    expect(probe.ok ? undefined : [probe.problem.id, probe.problem.item]).toEqual(["raise.mod.error.probe", "h1"]);
    expect(sender.seen).toHaveLength(0);
  });

  test("the mod suggests checks after its quote passed, its answer K's", async () => {
    const got = await suggestChecks("Looking for a 27-inch monitor to buy or rent in Toronto in December", context());
    expect(got.ok ? got.checks.length : got.problem).toBe(3);
    const other = await suggestChecks("Looking for a monitor", context({ jId: privateKeyToAddress(generatePrivateKey()) }));
    expect(other.ok ? "ok" : other.problem.id).toBe("raise.mod.error.otherMod");
  });

  test("a mod that does not answer, or an account short of the reward: nothing is sent", async () => {
    const raiser = await funded();
    const sender = keySender(raiser.key);
    const now = Number((await chain.client.getBlock()).timestamp);
    const gone = await raiseGuarded(guardedForm(now + 86_400, 5_000_000n), context({ endpoint: `http://127.0.0.1:${await freePort()}` }), { owner: raiser.address, send: sender.send, onStep: () => undefined });
    expect(gone.ok ? undefined : gone.problem.id).toBe("raise.mod.error.mod");
    const poor = await raiseGuarded(guardedForm(now + 86_400, 500_000_000n), context(), { owner: raiser.address, send: sender.send, onStep: () => undefined });
    expect(poor).toEqual({ ok: false, problem: { id: "raise.mod.error.short" } });
    expect(sender.seen).toHaveLength(0);
  });
});
