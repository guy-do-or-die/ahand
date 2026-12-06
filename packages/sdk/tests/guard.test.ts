import { describe, expect, test } from "vitest";
import { encodeAbiParameters, encodeFunctionResult, getAddress, hashTypedData, isAddressEqual, keccak256, stringToBytes, zeroAddress, zeroHash, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount, privateKeyToAddress } from "viem/accounts";

import type { HandBody, HeldBody, PublicRule } from "../../../apps/mod/src/api.ts";
import { CORE_ABI } from "../src/tx.js";
import {
  answerData,
  checkHeld,
  checkSealTarget,
  cloneCodeOf,
  describeGuarded,
  encodeGuardedLive,
  GUARD_LIMITS,
  guardedWords,
  keyOfSeed,
  MOD_SHARE_BPS,
  newSeed,
  openLink,
  packAttachments,
  heldTypedData,
  isAnswerOf,
  isGuarded,
  openSigned,
  THANK_TAG,
  thankTypedData,
  pinnedEns,
  readGuardDescription,
  ruleHashOf,
  slotValue,
  cardFields,
  disclosureBits,
  DISCLOSURE_CAP_BITS,
  parsePublicRule,
  type GuardEns,
  type HandNameRecords,
  type ModRecords,
  type QuoteCheck,
  type SealCheckInput,
} from "../src/index.js";

const K = privateKeyToAccount(`0x${"11".repeat(32)}`);
const OTHER = privateKeyToAccount(`0x${"22".repeat(32)}`);
const OWNER = privateKeyToAccount(`0x${"33".repeat(32)}`);
const CORE: Address = "0x62B2000000000000000000000000000000008251";
const GUARD: Address = "0x6000000000000000000000000000000000000006";
const FACTORY: Address = "0xFAC0000000000000000000000000000000000000";
const IMPL: Address = "0x1111000000000000000000000000000000001111";
const USDC: Address = "0x036C000000000000000000000000000000000E7e";
const J_ID: Address = "0x7000000000000000000000000000000000000007";
const SPAWNER: Address = "0x5000000000000000000000000000000000000005";
const N: Hex = `0x${"4e".repeat(32)}`;
const R: Hex = `0x${"52".repeat(32)}`;
const CHAIN = 84532;
const HAND_ID = 7n;
const NOW = 1_800_000_000;
const DEADLINE = NOW + 3600;
const EXPIRY = DEADLINE + 24 * 3600;

const RULE: PublicRule = {
  v: 2,
  question: "Where is my school friend Zhuldyz?",
  checks: [
    { id: "c1", text: "Says how to reach Zhuldyz or someone close to her" },
    { id: "c2", text: "Names the city she lives in now or says it is unknown" },
  ],
  contact: true,
  slots: [{ id: "h1", label: "What was our cat called?", kind: "name" }],
  deadline: DEADLINE,
  autoAward: true,
};
const RULE_TEXT = JSON.stringify(RULE);
const RULE_SALT: Hex = `0x${"aa".repeat(32)}`;
const RULE_HASH = ruleHashOf(RULE_SALT, JSON.stringify({ ...RULE, slots: [{ ...RULE.slots[0], value: "Barsik", variants: [] }] }));

const described = describeGuarded({ title: "Where is Zhuldyz?", guard: GUARD, k: K.address, inbox: N, reveal: R, ruleHash: RULE_HASH, rulePublicText: RULE_TEXT, author: OWNER.address });

const opened = {
  domain: { name: "aHand", version: "core", chainId: CHAIN, verifyingContract: CORE },
  hand: { handId: HAND_ID, raiser: GUARD, token: USDC, rootKey: zeroAddress, payoutGasK: 250, minClaimBps: 8000, dataHash: described.dataHash },
  ofHand: { statements: described.publicPart.statements ?? [], texts: described.publicPart.texts ?? [] },
};

describe("a guarded answer's words", () => {
  test("are the text, a blank line, then one line per slot in order", () => {
    expect(guardedWords("He lives by the lake.", { h2: "Barsik", h1: "Zhuldyz" })).toBe("He lives by the lake.\n\n[h1] Zhuldyz\n[h2] Barsik");
  });

  test("are hashed under the salt the envelope carries, so the mod can check them", () => {
    const words = guardedWords("Е\u0308лка", { h1: "Барсик" });
    const answer = answerData(words);
    expect(isAnswerOf(answer.dataHash, guardedWords("Ёлка".normalize("NFD"), { h1: "Барсик" }), answer.salt)).toBe(true);
    expect(isAnswerOf(answer.dataHash, guardedWords("Ёлка", { h1: "Барсек" }), answer.salt)).toBe(false);
  });

  test("a typed value becomes one trimmed line", () => {
    expect(slotValue("  Bar\n sik ")).toBe("Bar sik");
  });
});

describe("a guarded Hand's description", () => {
  test("is read back whole from the list Core keeps the hash of", () => {
    expect(isGuarded(opened)).toBe(true);
    const said = readGuardDescription(opened);
    if ("missing" in said) throw new Error(said.missing);
    expect(said).toMatchObject({ guard: GUARD, modIsOurs: true, k: K.address, inbox: N, reveal: R, ruleHash: RULE_HASH, author: OWNER.address });
    expect(said.rulePublic).toEqual(RULE);
  });

  test("an ordinary Hand is not guarded", () => {
    expect(isGuarded({ hand: { ...opened.hand, dataHash: zeroHash }, ofHand: { statements: [], texts: [] } })).toBe(false);
  });

  test("without its public rule's text it is not read", () => {
    expect(readGuardDescription({ ...opened, ofHand: { ...opened.ofHand, texts: opened.ofHand.texts.slice(0, 1) } })).toEqual({ missing: "rule.public" });
  });

  test("the card's fields name every check of the rule, the contact and the facts when it has them", () => {
    expect(cardFields(RULE)).toEqual(["verdict", { check: RULE.checks[0] }, { check: RULE.checks[1] }, "contact", "facts", "speaker", "commands", "whereabouts", "hops", "order", "copies", "wrongGuesses", "mode"]);
    expect(cardFields({ ...RULE, contact: false, slots: [] })).toEqual(["verdict", { check: RULE.checks[0] }, { check: RULE.checks[1] }, "speaker", "commands", "whereabouts", "hops", "order", "copies", "wrongGuesses", "mode"]);
  });

  test("another person's whereabouts are a field only on a rule that seeks a person, by the mod's status or the raiser's mark", () => {
    expect(cardFields(RULE, false)).not.toContain("whereabouts");
    expect(cardFields(RULE, true)).toContain("whereabouts");
    expect(cardFields({ ...RULE, seeksPerson: true }, false)).toContain("whereabouts");
  });
});

describe("a public rule, version 2", () => {
  test("is parsed with its checks, its contact and its labels", () => {
    expect(parsePublicRule(RULE_TEXT)).toEqual(RULE);
    expect(parsePublicRule(JSON.stringify({ ...RULE, slots: [] })).slots).toEqual([]);
    expect(parsePublicRule(JSON.stringify({ ...RULE, consent: true })).consent).toBe(true);
    expect(parsePublicRule(JSON.stringify({ ...RULE, seeksPerson: true })).seeksPerson).toBe(true);
  });
  test.each([
    ["the template rule", { v: 1, question: "q", public: [], slots: [{ id: "h1", template: "pet_name" }], deadline: DEADLINE, autoAward: true }],
    ["no check", { ...RULE, checks: [] }],
    ["six checks", { ...RULE, checks: Array.from({ length: 6 }, (_, i) => ({ id: `c${i + 1}`, text: "x" })) }],
    ["a check out of order", { ...RULE, checks: [{ id: "c2", text: "x" }] }],
    ["a check over 160 characters", { ...RULE, checks: [{ id: "c1", text: "x".repeat(161) }] }],
    ["no contact field", { ...RULE, contact: undefined }],
    ["three hidden facts", { ...RULE, slots: [1, 2, 3].map((i) => ({ id: `h${i}`, label: "x", kind: "name" })) }],
    ["an unknown kind", { ...RULE, slots: [{ id: "h1", label: "x", kind: "pet_name" }] }],
    ["a label over 80 characters", { ...RULE, slots: [{ id: "h1", label: "x".repeat(81), kind: "word" }] }],
    ["seeksPerson other than true", { ...RULE, seeksPerson: false }],
  ])("refuses %s", (_, rule) => {
    expect(() => parsePublicRule(JSON.stringify(rule))).toThrow(/public rule/);
  });
  test("the bound in bits on what a card tells: each check three ways, who speaks four, the contact and the facts two", () => {
    expect(disclosureBits(RULE)).toBeCloseTo(Math.log2((9 * 4 + 8) * 2 * 2), 10);
    expect(disclosureBits({ ...RULE, checks: [RULE.checks[0]!], contact: false, slots: [] })).toBeCloseTo(Math.log2(20), 10);
    const five = Array.from({ length: 5 }, (_, i) => ({ id: `c${i + 1}` as "c1", text: "x" }));
    expect(disclosureBits({ checks: five, contact: true, slots: RULE.slots, consent: true })).toBeLessThanOrEqual(DISCLOSURE_CAP_BITS);
  });
});

describe("the link a guarded Hand is published with", () => {
  const seed = newSeed();
  // The fixture's made-up addresses carry no checksum: a link is signed over real ones.
  const domain = { ...opened.domain, verifyingContract: getAddress(CORE) };
  const hand = { ...opened.hand, raiser: getAddress(GUARD), token: getAddress(USDC), rootKey: privateKeyToAddress(keyOfSeed(seed)) };
  const publicPart = packAttachments(described.publicPart);

  test("is the root link passed on once to the mod's J_id, which keeps MOD_SHARE_BPS", async () => {
    const link = await encodeGuardedLive({ domain, hand, seed, jId: J_ID }, { publicPart });
    const live = await openLink(link, async () => hand, { publicPart });
    expect(MOD_SHARE_BPS).toBe(100);
    expect(live.signedShakes).toHaveLength(1);
    const [{ shake }] = live.signedShakes;
    expect(shake).toMatchObject({ payee: J_ID, claimBps: 10_000, nextClaimBps: 9_900, dataHash: zeroHash });
    expect(live.end.claimBps).toBe(9_900);
    expect(live.end.claimBps).toBeGreaterThanOrEqual(GUARD_LIMITS.minClaimFloorBps);
    // The published link holds the next key's seed, never the root's.
    expect(live.seed).not.toBe(seed);
    expect(isAddressEqual(shake.nextKey, privateKeyToAddress(keyOfSeed(live.seed!)))).toBe(true);
    expect(isGuarded({ hand, ofHand: live.ofHand })).toBe(true);
  });

  test("is refused with a seed that is not the Hand's root key", async () => {
    await expect(encodeGuardedLive({ domain, hand, seed: newSeed(), jId: J_ID }, { publicPart })).rejects.toThrow();
  });
});

describe("the mod's signatures", () => {
  const body: HandBody = { chainId: CHAIN, handId: "7", status: "open", ruleAccepted: true, deadline: DEADLINE, counts: { received: 0, dropped: { size: 0, route: 0, commit: 0, dup: 0, late: 0, junk: 0 } } };

  test("a body K signed opens; another key's does not", async () => {
    const text = JSON.stringify(body);
    expect(await openSigned({ body: text, sig: await K.signMessage({ message: text }) }, K.address, { chainId: CHAIN, handId: HAND_ID })).toEqual(body);
    expect(await openSigned({ body: text, sig: await OTHER.signMessage({ message: text }) }, K.address)).toBeUndefined();
  });

  test("a signed body about another Hand is refused", async () => {
    const text = JSON.stringify({ ...body, handId: "8" });
    expect(await openSigned({ body: text, sig: await K.signMessage({ message: text }) }, K.address, { chainId: CHAIN, handId: HAND_ID })).toBeUndefined();
  });

  test("Held is K's EIP-712 receipt in the guard's domain", async () => {
    const giveHash = keccak256(stringToBytes("give"));
    const held = { handId: "7", giveHash, seq: 3, baseBlock: 100 };
    const heldSig = await K.signTypedData(heldTypedData(CHAIN, GUARD, { handId: HAND_ID, giveHash, seq: 3n, baseBlock: 100n }));
    const heldBody: HeldBody = { chainId: CHAIN, handId: "7", guard: GUARD, held, heldSig };
    const expect_ = { chainId: CHAIN, guard: GUARD, handId: HAND_ID, giveHash, k: K.address };
    expect(await checkHeld(heldBody, expect_)).toBe(true);
    expect(await checkHeld(heldBody, { ...expect_, k: OTHER.address })).toBe(false);
    expect(await checkHeld({ ...heldBody, held: { ...held, seq: 4 } }, expect_)).toBe(false);
  });

  test("Thank names the guard's domain, guard", () => {
    const typed = thankTypedData(CHAIN, GUARD, { handId: HAND_ID, giveHash: zeroHash, cardsHash: zeroHash });
    expect(typed.domain).toEqual({ name: "aHand", version: "guard", chainId: CHAIN, verifyingContract: GUARD });
    expect(typed.primaryType).toBe("Thank");
    expect(hashTypedData(typed)).toMatch(/^0x[0-9a-f]{64}$/);
  });

  // The same values contracts/test/Guard.t.sol pins: the guard's thankDigest and its two thank tags.
  test("the Thank digest and the two thank tags are the guard's own, value for value", () => {
    const pinnedGuard: Address = "0x0a124F4801cDBc1eB439eb55D1dA63d35d6b3Aa0";
    const giveHash = keccak256(stringToBytes("give"));
    const cardsHash = keccak256(stringToBytes("cards"));
    expect(hashTypedData(thankTypedData(84532, pinnedGuard, { handId: 7n, giveHash, cardsHash }))).toBe("0xecd651c6c4ae6f59249502748e43b44c3005690d25f1fcff2da5128a3c345999");
    const tag = (name: string) => keccak256(encodeAbiParameters([{ type: "string" }, { type: "bytes32" }], [name, cardsHash]));
    expect(tag(THANK_TAG.owner)).toBe("0x6f46adbbd668a9d070622e497b9724fc7e9f629d6b66f722640eec49b5f28f34");
    expect(tag(THANK_TAG.mod)).toBe("0x621488d9011d7d1bcbec01d1f9e787cd5a3cea61f9916f0dc247fd982ab858a2");
  });
});

// ---------------------------------------------------------------------------------------------

interface World {
  raiser: Address;
  modKey: Address;
  reward: bigint;
  code: Hex;
  isGuard: boolean;
  records: ModRecords;
  name?: HandNameRecords;
  quote: QuoteCheck;
  status: Partial<HandBody>;
  statusKey: typeof K;
  sepoliaDown: boolean;
}

function world(change: Partial<World> = {}): World {
  return {
    raiser: GUARD,
    modKey: K.address,
    reward: 5_000_000n,
    code: cloneCodeOf(IMPL),
    isGuard: true,
    records: { block: 99n, core: CORE, token: USDC, jId: J_ID, endpoint: "https://mod.example/", factory: FACTORY, factoryChain: CHAIN, spawner: SPAWNER },
    quote: { state: "operator", why: "operator", k: K.address, n: N, jId: J_ID, facts: {} },
    status: {},
    statusKey: K,
    sepoliaDown: false,
    ...change,
  };
}

function inputOf(w: World, more: Partial<SealCheckInput> = {}): SealCheckInput {
  const base = {
    getBlock: async () => ({ number: 1234n, timestamp: BigInt(NOW) }),
    getCode: async () => w.code,
    readContract: async ({ functionName, address }: { functionName: string; address: Address }) => {
      if (functionName === "hands") return [w.raiser, EXPIRY, NOW - 100, 0, USDC, 250, 8000, w.reward, zeroAddress, described.dataHash];
      if (functionName === "thanks") return [zeroHash, zeroHash];
      if (functionName === "terms") {
        expect(getAddress(address)).toBe(GUARD);
        return { modKey: w.modKey, deadline: DEADLINE, modThanks: true, ruleHash: RULE_HASH };
      }
      if (functionName === "implementation") return IMPL;
      // Only FACTORY made the guard: another factory says it is not its own.
      if (functionName === "isGuard") return w.isGuard && isAddressEqual(address, FACTORY);
      throw new Error(`unexpected ${functionName}`);
    },
  } as unknown as PublicClient;
  void encodeFunctionResult;
  void CORE_ABI;
  const ens: GuardEns = {
    source: "sepolia",
    mod: async () => {
      if (w.sepoliaDown) throw new Error("down");
      return w.records;
    },
    handName: async () => w.name,
  };
  const fetcher = (async (url: string) => {
    const body = JSON.stringify({ chainId: CHAIN, handId: "7", status: "open", ruleAccepted: true, deadline: DEADLINE, counts: { received: 0, dropped: {} }, ...w.status });
    seen.push(url);
    return new Response(JSON.stringify({ body, sig: await w.statusKey.signMessage({ message: body }) }));
  }) as unknown as typeof fetch;
  const seen: string[] = [];
  return { opened, base, ens, quote: async () => w.quote, stand: true, fetch: fetcher, ...more };
}

const states = (lines: { state: string }[]) => lines.map((line) => line.state).join(" ");

describe("checkSealTarget", () => {
  test("on a stand, with the mod on the operator's machine and no Hand name yet, passes with line 3 'operator' and line 6 waiting", async () => {
    const result = await checkSealTarget(inputOf(world()));
    expect(states(result.lines)).toBe("pass pass operator pass pass wait pass wait");
    expect(result.ok).toBe(true);
    expect(result.target).toMatchObject({ guard: GUARD, k: K.address, inbox: N, endpoint: "https://mod.example", slots: ["h1"], deadline: DEADLINE, rule: RULE });
    expect(result.lines[5].why).toBe("waiting-name");
    // line 7: what the raiser learns, the number of checks and the bound in bits
    expect(result.lines[6]).toMatchObject({ name: "learns", state: "pass", facts: { checks: "2", contact: "asked", slots: "h1", bits: disclosureBits(RULE).toFixed(1) } });
    expect(result.target?.cardFields.filter((f) => typeof f === "object")).toEqual(RULE.checks.map((check) => ({ check })));
    // a status that does not say whether the rule seeks a person counts as one that does
    expect(result.target).toMatchObject({ seeksPerson: true });
    expect(result.target?.cardFields).toContain("whereabouts");
  });

  test("the mod's status says the rule seeks no person: another person's whereabouts are no field the helper reads", async () => {
    const result = await checkSealTarget(inputOf(world({ status: { seeksPerson: false } })));
    expect(result.ok).toBe(true);
    expect(result.target).toMatchObject({ seeksPerson: false });
    expect(result.target?.cardFields).not.toContain("whereabouts");
  });

  test("off a stand, the operator's machine is a red line 3 and nothing after it runs", async () => {
    const result = await checkSealTarget(inputOf(world(), { stand: false }));
    expect(result.ok).toBe(false);
    expect(states(result.lines)).toBe("pass pass fail not-run not-run not-run not-run not-run");
    expect(result.lines[2].why).toBe("operator");
  });

  test.each([
    ["a raiser that is not the guard", { raiser: OWNER.address }, 1, "raiser-not-guard"],
    ["a guard the factory did not make", { isGuard: false }, 1, "not-a-guard"],
    ["a guard whose code is not a clone of the implementation", { code: cloneCodeOf(FACTORY) }, 1, "guard-code"],
    ["both Sepolia RPCs down", { sepoliaDown: true }, 1, "sepolia-unreachable"],
    ["a quote with another J_id", { quote: { state: "operator", k: K.address, n: N, jId: OWNER.address, facts: {} } as QuoteCheck }, 3, "jid-mismatch"],
    ["a terms.modKey other than mod.k1", { modKey: OTHER.address }, 4, "mod-key"],
    ["a mod holding another K", { quote: { state: "operator", k: OTHER.address, n: N, jId: J_ID, facts: {} } as QuoteCheck }, 4, "mod-key"],
    ["a mod holding another N", { quote: { state: "operator", k: K.address, n: R, jId: J_ID, facts: {} } as QuoteCheck }, 4, "inbox"],
    ["a reward under 1 USDC", { reward: 999_999n }, 4, "thresholds"],
    ["a status not signed by mod.k1", { statusKey: OTHER }, 5, "status-signature"],
    ["a rule not accepted", { status: { ruleAccepted: false } }, 5, "rule-not-accepted"],
    ["a quote that fails", { quote: { state: "fail", why: "rtmr3", k: K.address, n: N, jId: J_ID, facts: {} } as QuoteCheck }, 3, "rtmr3"],
  ] as const)("refuses %s", async (_what, change, line, why) => {
    const result = await checkSealTarget(inputOf(world(change as Partial<World>)));
    expect(result.ok).toBe(false);
    expect(result.lines[line - 1]).toMatchObject({ state: "fail", why });
    expect(result.lines.filter((l) => l.n > line && !(line === 5 && l.n === 6)).every((l) => l.state === "not-run")).toBe(true);
  });

  test("refuses a mod name that is not ours", async () => {
    const statements = described.statements.map((s) => (s.name === "mod" ? { ...s, value: keccak256(stringToBytes("evil")) } : s));
    const { dataHashOf } = await import("../src/data.js");
    const other = { ...opened, hand: { ...opened.hand, dataHash: dataHashOf(statements) }, ofHand: { statements: [statements], texts: opened.ofHand.texts } };
    const result = await checkSealTarget({ ...inputOf(world()), opened: other });
    expect(result.lines[1]).toMatchObject({ state: "fail", why: "mod-not-ours" });
  });

  test("refuses an ENS fixture off a stand", async () => {
    const input = inputOf(world(), { stand: false });
    const result = await checkSealTarget({ ...input, ens: { ...input.ens, source: "fixture" } });
    expect(result.lines[0]).toMatchObject({ state: "fail", why: "fixture-off-stand" });
  });

  describe("line 6: once the Hand has a name, status only through it", () => {
    test("a name whose resolver cannot be read is a red line, never an empty record", async () => {
      const input = inputOf(world());
      const result = await checkSealTarget({ ...input, ens: { ...input.ens, handName: async () => Promise.reject(new Error("revert")) } });
      expect(result.lines[5]).toMatchObject({ state: "fail", why: "name-read" });
    });

    test("on a TEE pass the name's compose must be the quote's C", async () => {
      const tee = { state: "pass", k: K.address, n: N, jId: J_ID, facts: { compose: `0x${"cc".repeat(32)}` } } as QuoteCheck;
      expect((await checkSealTarget({ ...inputOf(world({ quote: tee, name: named() })), stand: false })).ok).toBe(true);
      const other = { ...tee, facts: { compose: `0x${"dd".repeat(32)}` } } as QuoteCheck;
      expect((await checkSealTarget({ ...inputOf(world({ quote: other, name: named() })), stand: false })).lines[5]).toMatchObject({ state: "fail", why: "name-compose" });
    });

    const named = (change: Partial<HandNameRecords> = {}): HandNameRecords => ({
      name: "h84532-62b20000-7.mod.ahand.eth",
      spawnerCore: CORE,
      block: 100n,
      spawned: "0x9900000000000000000000000000000000000099",
      modRegistry: "0x8800000000000000000000000000000000000088",
      resolver: "0x9900000000000000000000000000000000000099",
      expiry: EXPIRY,
      k: K.address,
      guard: GUARD,
      inbox: N,
      rule: RULE_HASH,
      endpoint: "https://mod.example/v1/hands/84532/7",
      hand: `eip155:84532:${CORE.toLowerCase()}/7`,
      compose: `0x${"cc".repeat(32)}`,
      ...change,
    });

    test("a live name passes and its endpoint is where the status is read", async () => {
      const input = inputOf(world({ name: named() }));
      const urls: string[] = [];
      const fetcher = input.fetch as typeof fetch;
      const result = await checkSealTarget({ ...input, fetch: ((url: string) => (urls.push(url), fetcher(url))) as typeof fetch });
      expect(states(result.lines)).toBe("pass pass operator pass pass pass pass wait");
      expect(urls).toEqual(["https://mod.example/v1/hands/84532/7"]);
    });

    test.each([
      ["a resolver other than the spawner's", { resolver: "0x7700000000000000000000000000000000000077" as Address }, "resolver-changed"],
      ["a name removed from the registry", { resolver: zeroAddress }, "resolver-changed"],
      ["an expiry other than Core's", { expiry: EXPIRY + 1 }, "name-expiry"],
      ["another K in addr(60)", { k: OTHER.address }, "name-k"],
      ["another guard", { guard: OWNER.address }, "name-guard"],
      ["another rule", { rule: zeroHash }, "name-rule"],
      ["the same id on another Core (a redeploy)", { hand: "eip155:84532:0x1111111111111111111111111111111111111111/7" }, "name-hand"],
      ["no ahand.hand", { hand: undefined }, "name-hand"],
      ["a spawner of another Core", { spawnerCore: "0x1111111111111111111111111111111111111111" as Address }, "spawner-core"],
      ["a label not made from this Core", { name: "h84532-7.mod.ahand.eth" }, "name-label"],
    ] as const)("refuses %s", async (_what, change, why) => {
      const result = await checkSealTarget(inputOf(world({ name: named(change) })));
      expect(result.ok).toBe(false);
      expect(result.lines[5]).toMatchObject({ state: "fail", why });
      expect(result.lines[4].state).toBe("not-run");
    });
  });
});

describe("checkSealTarget with the mod's records pinned by the build", () => {
  const TEE = { state: "pass", k: K.address, n: N, jId: J_ID, facts: { compose: `0x${"cc".repeat(32)}` } } as QuoteCheck;
  const PINNED = { core: CORE, token: USDC, jId: J_ID, endpoint: "https://mod.example/", factory: FACTORY, factoryChain: CHAIN };
  /** A public site: not a stand, the records pinned, a Hand name that throws if it is ever asked for. */
  const pinnedInput = (records: Parameters<typeof pinnedEns>[0] = PINNED, w: World = world({ quote: TEE }), more: Partial<SealCheckInput> = {}): SealCheckInput => ({
    ...inputOf(w),
    stand: false,
    ens: { ...pinnedEns(records), handName: async () => Promise.reject(new Error("a Hand name was read")) },
    ...more,
  });

  test("off a stand, on a TEE quote, lines 1 to 5 and 7 pass, line 6 is not run and says names-off, line 8 is ready", async () => {
    const urls: string[] = [];
    const input = pinnedInput();
    const fetcher = input.fetch as typeof fetch;
    const result = await checkSealTarget({ ...input, fetch: ((url: string) => (urls.push(url), fetcher(url))) as typeof fetch });
    expect(states(result.lines)).toBe("pass pass pass pass pass not-run pass wait");
    expect(result.ok).toBe(true);
    expect(result.lines[5]).toEqual({ n: 6, name: "name", state: "not-run", why: "names-off", facts: {} });
    expect(result.lines[7]).toMatchObject({ state: "wait", why: "ready" });
    // The status comes from the pinned endpoint itself.
    expect(urls).toEqual([`https://mod.example/v1/hands/${CHAIN}/7`]);
    expect(result.target).toMatchObject({ chainId: CHAIN, core: CORE, guard: GUARD, k: K.address, inbox: N, endpoint: "https://mod.example" });
  });

  test("line 2 says the records are pinned and names no block", async () => {
    const result = await checkSealTarget(pinnedInput());
    expect(result.lines[1]).toEqual({ n: 2, name: "ens", state: "pass", facts: { source: "pinned", mod: "mod.ahand.eth", jId: J_ID, endpoint: PINNED.endpoint, core: CORE, token: USDC, factory: FACTORY } });
    expect(result.lines[1].at).toBeUndefined();
  });

  test("line 3 is given the pinned records, so the quoted compose is held to their Core, factory and token", async () => {
    const asked: unknown[] = [];
    const result = await checkSealTarget(pinnedInput(PINNED, world({ quote: TEE }), { quote: async (endpoint, records) => (asked.push(endpoint, records), TEE) }));
    expect(result.ok).toBe(true);
    expect(asked).toEqual(["https://mod.example", PINNED]);
  });

  test("a spawner in the configuration is dropped: no name is read and line 6 stays names-off", async () => {
    const result = await checkSealTarget(pinnedInput({ ...PINNED, spawner: SPAWNER }));
    expect(result.ok).toBe(true);
    expect(result.lines[5]).toMatchObject({ state: "not-run", why: "names-off" });
  });

  test.each([
    ["another Core", { core: OTHER.address }, 2, "core-mismatch"],
    ["no Core", { core: undefined }, 2, "core-mismatch"],
    ["another token", { token: OTHER.address }, 2, "token-mismatch"],
    ["no token", { token: undefined }, 2, "token-mismatch"],
    ["no J_id", { jId: undefined }, 2, "no-mod-address"],
    ["another J_id than the quote's", { jId: OTHER.address }, 3, "jid-mismatch"],
    ["no endpoint", { endpoint: undefined }, 2, "no-endpoint"],
    ["an endpoint that is not a web address", { endpoint: "mod.example" }, 2, "no-endpoint"],
    ["a factory of another chain", { factoryChain: 11155111 }, 2, "guards-chain"],
    ["a factory with no chain named", { factoryChain: undefined }, 2, "guards-chain"],
    ["another factory than the guard's", { factory: OTHER.address }, 1, "not-a-guard"],
    ["no factory", { factory: undefined }, 1, "no-factory"],
  ] as const)("refuses pinned records with %s", async (_what, change, line, why) => {
    const result = await checkSealTarget(pinnedInput({ ...PINNED, ...change }));
    expect(result.ok).toBe(false);
    expect(result.target).toBeUndefined();
    expect(result.lines[line - 1]).toMatchObject({ state: "fail", why });
    expect(result.lines.filter((l) => l.n > line).every((l) => l.state === "not-run" && l.why === undefined)).toBe(true);
  });

  test("a pinned endpoint outside the app's list is a red line 2", async () => {
    const result = await checkSealTarget(pinnedInput(PINNED, world({ quote: TEE }), { endpoints: ["https://*.dstack-prod5.phala.network"] }));
    expect(result.lines[1]).toMatchObject({ state: "fail", why: "endpoint-not-allowed" });
    expect((await checkSealTarget(pinnedInput(PINNED, world({ quote: TEE }), { endpoints: ["https://mod.example"] }))).ok).toBe(true);
  });

  test("a description naming another mod is still a red line 2", async () => {
    const statements = described.statements.map((s) => (s.name === "mod" ? { ...s, value: keccak256(stringToBytes("evil")) } : s));
    const { dataHashOf } = await import("../src/data.js");
    const other = { ...opened, hand: { ...opened.hand, dataHash: dataHashOf(statements) }, ofHand: { statements: [statements], texts: opened.ofHand.texts } };
    const result = await checkSealTarget(pinnedInput(PINNED, world({ quote: TEE }), { opened: other }));
    expect(result.lines[1]).toMatchObject({ state: "fail", why: "mod-not-ours" });
  });

  test("off a stand, the operator's machine is still a red line 3", async () => {
    const result = await checkSealTarget(pinnedInput(PINNED, world()));
    expect(result.ok).toBe(false);
    expect(states(result.lines)).toBe("pass pass fail not-run not-run not-run not-run not-run");
    expect(result.lines[2].why).toBe("operator");
  });

  test("a quote that fails is still a red line 3", async () => {
    const result = await checkSealTarget(pinnedInput(PINNED, world({ quote: { ...TEE, state: "fail", why: "compose-core" } })));
    expect(result.lines[2]).toMatchObject({ state: "fail", why: "compose-core" });
  });

  test("a fixture is still refused off a stand, whatever it carries", async () => {
    const input = pinnedInput();
    const result = await checkSealTarget({ ...input, ens: { ...input.ens, source: "fixture" } });
    expect(result.ok).toBe(false);
    expect(result.lines[0]).toMatchObject({ state: "fail", why: "fixture-off-stand" });
  });

  test("on a stand pinned records pass with line 3 'operator'", async () => {
    const result = await checkSealTarget(pinnedInput(PINNED, world(), { stand: true }));
    expect(states(result.lines)).toBe("pass pass operator pass pass not-run pass wait");
    expect(result.ok).toBe(true);
  });

  test("pinned records that cannot be read say so, not that Sepolia is down", async () => {
    const input = pinnedInput();
    const result = await checkSealTarget({ ...input, ens: { ...input.ens, mod: async () => Promise.reject(new Error("no configuration")) } });
    expect(result.ok).toBe(false);
    expect(result.lines[0]).toMatchObject({ state: "fail", why: "records-unreadable" });
  });

  test("with ENS as the source nothing changes: line 2 names its Sepolia block and line 6 waits for the name", async () => {
    const result = await checkSealTarget(inputOf(world({ quote: TEE }), { stand: false }));
    expect(states(result.lines)).toBe("pass pass pass pass pass wait pass wait");
    expect(result.lines[1]).toMatchObject({ at: { chain: "sepolia", block: "99" }, facts: { source: "sepolia" } });
    expect(result.lines[5]).toMatchObject({ state: "wait", why: "waiting-name" });
  });
});

describe("a guarded answer's words, trimmed", () => {
  test("a space at either end of the text or a value changes nothing", () => {
    expect(guardedWords("  He lives by the lake. \n", { h1: " Barsik " })).toBe(guardedWords("He lives by the lake.", { h1: "Barsik" }));
  });
});

describe("a guarded answer without slot values", () => {
  test("is the text alone", () => {
    expect(guardedWords(" Ask my cousin. ", {})).toBe("Ask my cousin.");
  });
});

describe("the mod's address must be one the app allows", () => {
  test("an endpoint outside the app's list is a red line 2, before anything is asked of it", async () => {
    const result = await checkSealTarget({ ...inputOf(world()), endpoints: ["https://*.dstack-prod5.phala.network"] });
    expect(result.lines[1]).toMatchObject({ state: "fail", why: "endpoint-not-allowed" });
  });

  test("one inside it passes", async () => {
    const result = await checkSealTarget({ ...inputOf(world()), endpoints: ["https://mod.example"] });
    expect(result.ok).toBe(true);
  });
});
