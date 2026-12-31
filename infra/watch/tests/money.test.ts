/**
 * The money checks against Core on a local chain. Each is broken by exactly the thing it is for:
 * money taken out of Core, a stranded payout, a large thank, other code, money in Tip, a changed
 * owner, donee or measure, a node that lies, and one that is gone.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { getAbiItem, toEventSelector, type Address, type Hex } from "viem";

import { aHandCoreAbi } from "@ahand/abi";
import { withdrawCall } from "@ahand/sdk";

import { ROLE, type RaiseSpec } from "../../stand/seed.ts";
import type { Found } from "../found.ts";
import { BOOKS_AGE, READING_LOOKS, TIP_CODE, type Marks } from "../marks.ts";
import { decide, emptyMemory, type Memory } from "../memory.ts";
import { flowsWith, freshness, judge, readTogether, type Books, type Flow } from "../money.ts";
import { lookAtMoney, tell } from "../watch.ts";
import { HASTY, UNITS, nodeWith, signalsCall, startTown, transferData, type StandIn, type Town } from "./town.ts";

let town: Town;
let clean: Hex;
const standIns: StandIn[] = [];
beforeAll(async () => {
  town = await startTown();
}, 60_000);
afterAll(() => town?.stop());
beforeEach(async () => {
  clean = await town.world.test.snapshot();
});
afterEach(async () => {
  for (const standIn of standIns.splice(0)) standIn.stop();
  await town.world.test.revert({ id: clean });
});

const raise = (spec: Partial<RaiseSpec> = {}) => town.world.raise({ mode: "unlisted", title: "Who can tune a piano?", reward: 10n * UNITS, ...spec });

/** One look as the watcher takes it, with what the look before left. */
async function look(before?: { books: Books; flows: Flow[] }, options: { urls?: string[]; marks?: Partial<Marks>; raw?: Record<string, unknown>; logsForMs?: number } = {}) {
  await town.settle();
  const settings = town.settings(options.urls, options.marks, options.raw);
  const { snapshot, found } = await readTogether(settings.nodes, settings.money, before?.books, { patience: HASTY, logsForMs: options.logsForMs });
  const flows = snapshot ? flowsWith(before?.flows ?? [], snapshot.books) : [];
  return { found: [...found, ...judge(snapshot, settings.money, settings.marks, flows)], books: snapshot?.books as Books, flows };
}
const EMPTY = { tip: {}, code: {}, signals: null };
const of = (found: Found[], check: string) => found.find((each) => each.check === check)!;
/** What does not hold, or was not looked at; a first look has nothing to compare core-flow with. */
const failing = (found: Found[]) => found.filter((each) => !each.holds && !(each.check === "core-flow" && each.holds === undefined)).map((each) => each.check);
/** Whether a look rings for a check that rang at the look before. */
const ringsAgain = (check: string, before: Found[], after: Found[]) => {
  const first = decide([of(before, check)], {}, new Set(), "then");
  expect(first.ring).toHaveLength(1);
  return decide([of(after, check)], first.troubles, new Set(), "now").ring.length > 0;
};

/** A whole life of Core: open, thanked with two payees, refunded, in both tokens, and a stranded payout. */
async function strand() {
  await town.world.send(ROLE.anyone, town.world.blockCall(town.blacklist, town.world.address(ROLE.shakerA), true));
  const raised = await raise({ token: "blacklist", reward: 50n * UNITS });
  const passed = await town.world.shake(raised.address, { payee: town.world.address(ROLE.shakerA), marginBps: 1_000 });
  await town.world.thank((await town.world.giveAs(passed.address, ROLE.giver)).address);
}

describe("what holds", () => {
  test("Core with open, thanked, refunded and stranded Hands owes exactly what it holds, and every check says so", async () => {
    await raise();
    await raise({ token: "blacklist", reward: 7n * UNITS });
    await raise({ reward: 0n });
    const thanked = await raise({ reward: 3n * UNITS });
    await town.world.thank((await town.world.giveAs(thanked.address, ROLE.giver)).address);
    await strand();
    const short = await raise({ reward: 2n * UNITS, expirySeconds: 60 });
    await town.world.jumpTo(short.coreHand.expiry);
    await town.world.refund(short.handId);

    const { found, books } = await look();
    expect(failing(found)).toEqual([]);
    expect(books.hands).toBe(6);
    expect(Object.keys(books.open)).toEqual(["1", "2", "3"]);
    expect(books.waiting).toMatchObject([{ payee: town.world.address(ROLE.shakerA).toLowerCase(), amount: String(5n * UNITS) }]);
    expect(of(found, "core-balance").detail).toContain("10 mUSD held, 10 mUSD in open rewards, 0 mUSD waiting");
    expect(of(found, "core-balance").detail).toMatch(/12 (\S+) held, 7 \1 in open rewards, 5 \1 waiting/);
  });

  test("carried on from the look before, the books are what counting from Hand 1 gives", async () => {
    const first = await raise();
    await raise();
    const before = await look();
    await strand();
    await raise({ reward: 4n * UNITS });
    await town.world.thank((await town.world.giveAs(first.address, ROLE.giver)).address);
    const carried = await look(before);
    const { left, ...books } = carried.books;
    const { nodes, money } = town.settings();
    expect((await readTogether(nodes, money, undefined, { patience: HASTY })).snapshot!.books).toEqual(books);
    // 10 thanked, and of the 50 raised and thanked since, 45 paid.
    expect(left).toEqual({ [town.usd.toLowerCase()]: String(10n * UNITS), [town.blacklist.toLowerCase()]: String(45n * UNITS) });
  });

  test("only the open Hands and the new ones are read again", async () => {
    for (let i = 0; i < 3; i++) await raise();
    const before = await look();
    const node = nodeWith(town.chain.rpc, (_method, _params, result) => result);
    standIns.push(node);
    const again = await look(before, { urls: [node.url, town.chain.rpc] });
    expect(again.books.hands).toBe(3);
    expect(node.asked.filter((method) => method === "eth_getLogs")).toEqual([]);
    expect(node.asked.length).toBeLessThan(20);
  });

  test("a payout taken out is waiting no more", async () => {
    await strand();
    const before = await look();
    const payee = town.world.address(ROLE.shakerA);
    await town.world.send(ROLE.anyone, town.world.blockCall(town.blacklist, payee, false));
    await town.world.send(ROLE.anyone, withdrawCall(town.chain.core, town.blacklist, payee, payee, 2n * UNITS));
    const partly = await look(before);
    expect(partly.books.waiting).toMatchObject([{ amount: String(3n * UNITS), since: before.books.waiting[0]!.since }]);
    await town.world.send(ROLE.anyone, withdrawCall(town.chain.core, town.blacklist, payee, payee, 3n * UNITS));
    const after = await look(partly);
    expect(after.books.waiting).toEqual([]);
    expect(failing(after.found)).toEqual([]);
  });

  test("a chain that no longer has the block of the look before is counted from Hand 1", async () => {
    await raise();
    const before = await look();
    await town.world.test.revert({ id: clean });
    clean = await town.world.test.snapshot();
    await raise({ reward: 3n * UNITS });
    await town.world.test.mine({ blocks: 10, interval: 7 });
    const after = await look(before);
    expect(after.books.open).toMatchObject({ 1: { reward: String(3n * UNITS) } });
    expect(after.books.left).toBeUndefined();
    expect(failing(after.found)).toEqual([]);
  });

  test("a memory no node can place is let go at once: of another chain, or with a block the chain has not reached", async () => {
    await raise();
    const before = await look();
    await town.sendAs(town.chain.core, town.usd, transferData(town.owner, 1n));
    const ahead = { block: String(BigInt(before.books.block) + 1_000_000n), hash: `0x${"1".repeat(64)}` as Hex };
    for (const change of [{ chain: 8453 }, { chain: 8453, ...ahead }, ahead]) {
      const after = await look({ books: { ...before.books, ...change }, flows: [] });
      expect(failing(after.found)).toEqual(["core-balance"]);
      expect(after.books).toMatchObject({ chain: town.raw.chain.id, hands: 1 });
      expect(after.books.left).toBeUndefined();
    }
  });

  test("the whole memory of another chain's money goes, its Hands and its flows, though nothing can be read now", async () => {
    await raise();
    const { books } = await look();
    const left = { [town.usd.toLowerCase()]: "1" };
    for (const [chain, stays] of [[books.chain, true], [8453, false]] as const) {
      const memory: Memory = { ...emptyMemory(), books: { ...books, chain }, flows: [{ block: "1", time: books.time, left }] };
      await lookAtMoney({ ...town.settings(), nodes: [] }, memory, HASTY);
      expect([memory.books !== undefined, memory.flows.length > 0]).toEqual([stays, stays]);
    }
  });

  test("a Hand in a token the app does not list is counted and not summed", async () => {
    await raise({ token: "blacklist" });
    const { found, books } = await look(undefined, { raw: { tokens: town.raw.tokens.filter((token) => token.kind === "usd") } });
    expect(books.strange).toEqual(["1"]);
    expect(failing(found)).toEqual([]);
    expect(of(found, "core-balance").detail).toContain("1 more in tokens the app does not list");
  });

  test("Tip's recorded code is the code this tree builds over the canonical Core", async () => {
    expect(of((await look()).found, "core-code").holds).toBe(true);
    expect(town.settings().money.code.find((each) => each.name === "Tip")!.hash).toBe(TIP_CODE);
  });
});

describe("what breaks each check, and it alone", () => {
  test("core-balance: one unit less in Core than it owes", async () => {
    await raise();
    const before = await look();
    await town.sendAs(town.chain.core, town.usd, transferData(town.owner, 1n));
    expect(failing((await look()).found)).toEqual(["core-balance"]);
    // Seen on the way out too, by the look that carries on.
    const after = await look(before);
    expect(failing(after.found)).toEqual(["core-balance"]);
    expect(after.books.left![town.usd.toLowerCase() as Address]).toBe("1");
  });

  test("core-balance: waiting payouts count, not the rewards alone", async () => {
    await strand();
    await town.sendAs(town.chain.core, town.blacklist, transferData(town.owner, 1n));
    expect(failing((await look()).found)).toEqual(["core-balance"]);
  });

  test("core-waiting: a payout that waits a day, and a second one is a trouble of its own", async () => {
    await strand();
    const soon = await look();
    expect(of(soon.found, "core-waiting")).toMatchObject({ holds: true });
    await town.world.jumpTo(soon.books.time + 25 * 3_600);
    const late = await look();
    expect(failing(late.found)).toEqual(["core-waiting"]);
    expect(Object.keys(of(late.found, "core-waiting").marks!)).toHaveLength(1);
    expect(of(late.found, "core-waiting").detail).toContain("25 h");
  });

  test("core-waiting: payouts below the least amount ring by their sum, once, and not one by one", async () => {
    const payees = [ROLE.shakerA, ROLE.shakerB, ROLE.giver].map((role) => town.world.address(role));
    for (const payee of payees) await town.world.send(ROLE.anyone, town.world.blockCall(town.blacklist, payee, true));
    // Margins of a tenth: 0.6 each.
    const stranded = async (payee: Address) => {
      const passed = await town.world.shake((await raise({ token: "blacklist", reward: 6n * UNITS })).address, { payee, marginBps: 1_000 });
      await town.world.thank((await town.world.giveAs(passed.address, ROLE.giver, town.world.address(ROLE.anyone))).address);
    };
    const later = async () => {
      await town.settle();
      const { timestamp } = await town.world.now();
      await town.world.jumpTo(timestamp + 25 * 3_600);
      return look();
    };
    await stranded(payees[0]!);
    const one = await later();
    expect(failing(one.found)).toEqual([]);
    expect(of(one.found, "core-waiting").detail).toContain("0.6 ");
    await stranded(payees[1]!);
    const two = await later();
    expect(failing(two.found)).toEqual(["core-waiting"]);
    expect(of(two.found, "core-waiting").detail).toContain("1.2 ");
    await stranded(payees[2]!);
    expect(ringsAgain("core-waiting", two.found, (await later()).found)).toBe(false);
  });

  test("core-flow: more in one look than the hour's mark, or over the day than the day's", async () => {
    const big = await raise({ reward: 101n * UNITS });
    const small = [await raise({ reward: 80n * UNITS }), await raise({ reward: 80n * UNITS })];
    const before = await look();
    expect(of(before.found, "core-flow").holds).toBeUndefined();
    const start = await town.world.test.snapshot();
    await town.world.thank((await town.world.giveAs(big.address, ROLE.giver)).address);
    expect(failing((await look(before)).found)).toEqual(["core-flow"]);
    await town.world.test.revert({ id: start });

    let last = before;
    const verdicts: boolean[] = [];
    for (const hand of small) {
      await town.world.thank((await town.world.giveAs(hand.address, ROLE.giver)).address);
      last = await look(last);
      verdicts.push(of(last.found, "core-flow").holds!);
      await town.world.jumpTo(last.books.time + 2 * 3_600);
    }
    expect(verdicts).toEqual([true, false]);
    // A day later it is over.
    await town.world.jumpTo(last.books.time + 25 * 3_600);
    expect(failing((await look(last)).found)).toEqual([]);
  });

  test("core-flow: a much larger outflow rings though a smaller one did", async () => {
    const hands = [await raise({ reward: 160n * UNITS }), await raise({ reward: 900n * UNITS })];
    const before = await look();
    const thank = async (hand: (typeof hands)[number]) => town.world.thank((await town.world.giveAs(hand.address, ROLE.giver)).address);
    await thank(hands[0]!);
    const small = await look(before);
    await town.world.jumpTo(small.books.time + 3 * 3_600);
    const calm = await look(small);
    expect(ringsAgain("core-flow", small.found, calm.found)).toBe(false);
    await thank(hands[1]!);
    expect(ringsAgain("core-flow", small.found, (await look(calm)).found)).toBe(true);
  });

  test("core-flow: without the look before it is not said to hold, unless what is remembered is past a mark", async () => {
    await raise();
    const { found, books, flows } = await look();
    expect(of(found, "core-flow").holds).toBeUndefined();
    const left = (dollars: number): Flow[] => [{ block: "1", time: books.time - 60, left: { [town.usd.toLowerCase()]: String(dollars * 1_000_000) } }];
    expect(flows).toEqual([]);
    expect([99, 101].map((dollars) => of(judge({ ...EMPTY, books }, { ...town.settings().money, code: [] }, town.settings().marks, left(dollars)), "core-flow").holds)).toEqual([undefined, false]);
  });

  test("core-balance and tip-balance: the first unit rings, and so does a much larger part after it", async () => {
    await raise({ reward: 100n * UNITS });
    const move = async (amount: bigint) => {
      await town.sendAs(town.chain.core, town.usd, transferData(town.tip, amount));
      return (await look()).found;
    };
    const unit = await move(1n);
    const two = await move(1n);
    const many = await move(90n * UNITS);
    for (const check of ["core-balance", "tip-balance"]) {
      expect(of(unit, check).holds).toBe(false);
      expect([two, many].map((found) => ringsAgain(check, unit, found))).toEqual([false, true]);
    }
  });

  test("core-flow: money sent to Core outside a Hand does not hide what leaves later", async () => {
    const hand = await raise({ reward: 120n * UNITS });
    await town.sendAs(town.world.address(ROLE.giver), town.usd, transferData(town.chain.core, 1n));
    const before = await look();
    await town.sendAs(town.world.address(ROLE.giver), town.usd, transferData(town.chain.core, 100n * UNITS));
    const sent = await look(before);
    expect(sent.books.left![town.usd.toLowerCase() as Address]).toBe("0");
    await town.world.thank((await town.world.giveAs(hand.address, ROLE.giver)).address);
    expect(failing((await look(sent)).found)).toEqual(["core-payees", "core-flow"]);
  });

  test("core-code: another contract in Tip's place", async () => {
    await town.world.test.setCode({ address: town.tip, bytecode: "0x6001" });
    const { found } = await look();
    expect(failing(found)).toEqual(["core-code"]);
    expect(of(found, "core-code").detail).toContain("Tip");
  });

  test("tip-balance: one unit in Tip, until it is named as known", async () => {
    await town.sendAs(town.world.address(ROLE.raiser), town.usd, transferData(town.tip, 1n));
    expect(failing((await look()).found)).toEqual(["tip-balance"]);
    // Both test tokens go by one symbol: the one it is about is listed alone.
    const raw = { tokens: town.raw.tokens.filter((token) => token.kind === "usd") };
    expect(failing((await look(undefined, { raw, marks: { tipHolds: { mUSD: "0.000001" } } })).found)).toEqual([]);
  });

  const stranger = "0x00000000000000000000000000000000000000AA" as Address;
  for (const call of ["transferOwnership", "setMeasure", "setMeta", "addDonee"] as const) {
    test(`signals-settings: ${call}, until it is named as expected`, async () => {
      await town.sendAs(town.owner, town.signals, signalsCall(call, stranger));
      expect(failing((await look()).found)).toEqual(["signals-settings"]);
      const key = { transferOwnership: "pendingOwner", setMeasure: "measure", setMeta: "meta" } as const;
      const known = call === "addDonee" ? { raw: { funds: [{ address: stranger, name: "A fund" }] } } : { marks: { signals: { [key[call]]: stranger } } };
      expect(failing((await look(undefined, known)).found)).toEqual([]);
    });
  }

  test("signals-settings: an expected donee that is not listed", async () => {
    expect(failing((await look(undefined, { raw: { funds: [{ address: stranger, name: "A fund" }] } })).found)).toEqual(["signals-settings"]);
  });
});

describe("the two nodes", () => {
  const judged = ["core-balance", "core-waiting", "core-flow", "core-code", "tip-balance", "signals-settings"];

  test("one that lies: the two differ, and nothing is said of the money", async () => {
    const liar = nodeWith(town.chain.rpc, (method, _params, result) => (method === "eth_getCode" ? "0x6001" : result));
    standIns.push(liar);
    const { found } = await look(undefined, { urls: [town.chain.rpc, liar.url] });
    expect(of(found, "chain-agree")).toMatchObject({ holds: false, quiet: true });
    // This one is said in public: that they differ, and not in what.
    expect(of(found, "chain-nodes").holds).toBe(false);
    expect(of(found, "chain-nodes").detail).toMatch(/^no two of [\d.:, ]+ say the same at block \d+$/);
    expect(judged.map((check) => of(found, check).holds)).toEqual(judged.map(() => undefined));
  });

  test("one that is gone: the third takes its place; with no third the money was not read", async () => {
    const gone = nodeWith(town.chain.rpc, () => {
      throw new Error("no");
    });
    standIns.push(gone);
    expect(failing((await look(undefined, { urls: [gone.url, town.chain.rpc, `${town.chain.rpc}/`] })).found)).toEqual([]);
    const { found } = await look(undefined, { urls: [gone.url, town.chain.rpc] });
    expect(of(found, "chain-nodes").holds).toBe(false);
    expect([...judged, "chain-agree"].map((check) => of(found, check).holds)).toEqual([...judged, "chain-agree"].map(() => undefined));
  }, 60_000);

  /** A node that stood still at the block that is safe now. */
  async function stuck() {
    await town.settle();
    const ask = (tag: "safe" | "latest") => town.chain.client.request({ method: "eth_getBlockByNumber", params: [tag, false] });
    const [safe, latest] = [await ask("safe"), await ask("latest")];
    const node = nodeWith(town.chain.rpc, (method, params, result) => {
      const at = method === "eth_getBlockByNumber" ? params[0] : params[1];
      if (at === "safe") return safe;
      if (at === "latest") return latest;
      if (typeof at === "string" && BigInt(at) > BigInt(latest!.number!)) throw new Error("header not found");
      return result;
    });
    standIns.push(node);
    return node.url;
  }

  test("one that stands still holds no other back, the first or a spare", async () => {
    await raise();
    const before = await look();
    const still = await stuck();
    await town.sendAs(town.chain.core, town.usd, transferData(town.owner, 1n));
    for (const urls of [[town.chain.rpc, `${town.chain.rpc}/`, still], [still, town.chain.rpc, `${town.chain.rpc}/`]]) {
      const after = await look(before, { urls });
      expect(failing(after.found)).toEqual(["core-balance"]);
      expect(BigInt(after.books.block)).toBeGreaterThan(BigInt(before.books.block));
    }
  });

  test("one that lies among three: the other two are believed, and it is told", async () => {
    await raise();
    const liar = nodeWith(town.chain.rpc, (method, _params, result) => (method === "eth_getCode" ? "0x6001" : result));
    standIns.push(liar);
    await town.sendAs(town.chain.core, town.usd, transferData(town.owner, 1n));
    const { found } = await look(undefined, { urls: [town.chain.rpc, liar.url, `${town.chain.rpc}/`] });
    expect(failing(found)).toEqual(["chain-agree", "core-balance"]);
    expect(of(found, "chain-agree")).toMatchObject({ quiet: true, detail: expect.stringContaining(`${new URL(liar.url).host}: code.Core`) });
  });

  test("an odd one already told does not hide that later no two agree and the money is not read", async () => {
    let away = false;
    const liar = nodeWith(town.chain.rpc, (method, _params, result) => (method === "eth_getCode" ? "0x6001" : result));
    const spare = nodeWith(town.chain.rpc, (_method, _params, result) => {
      if (away) throw new Error("no");
      return result;
    });
    standIns.push(liar, spare);
    const memory = emptyMemory();
    const rings = async () => {
      await town.settle();
      const found = await lookAtMoney(town.settings([town.chain.rpc, liar.url, spare.url]), memory, HASTY);
      return (await tell(found, memory, undefined, { at: "now", site: "main", print: () => {} })).map((each) => each.check);
    };
    // The local chain's clock is its own: how old its block is says nothing here.
    expect((await rings()).filter((check) => check !== "chain-fresh")).toEqual(["chain-agree"]);
    away = true;
    expect([...(await rings()), ...(await rings()), ...(await rings())]).toEqual(["chain-nodes"]);
  }, 60_000);

  test("two reads at one height that found different blocks are no reading of the money", async () => {
    // Every second block asked for at a height has another hash, the same on both nodes: the first read's, then the second's.
    const turn = () => {
      let reads = 0;
      const node = nodeWith(town.chain.rpc, (method, params, result) => (method === "eth_getBlockByNumber" && params[0] !== "safe" && ++reads % 2 === 0 ? { ...(result as object), hash: `0x${"1".repeat(64)}` } : result));
      standIns.push(node);
      return node.url;
    };
    const { found } = await look(undefined, { urls: [turn(), turn()] });
    expect(of(found, "chain-nodes").holds).toBe(false);
    expect(judged.map((check) => of(found, check).holds)).toEqual(judged.map(() => undefined));
  });

  test("one that stumbles once is not told as a liar", async () => {
    let lies = 1;
    const once = nodeWith(town.chain.rpc, (method, _params, result) => (method === "eth_getCode" && lies-- > 0 ? "0x6001" : result));
    standIns.push(once);
    for (const spare of [[], [`${town.chain.rpc}/`]]) {
      lies = 1;
      expect(failing((await look(undefined, { urls: [town.chain.rpc, once.url, ...spare] })).found)).toEqual([]);
    }
  });

  test("two that stand still agree, and the block they give is too old", async () => {
    const { books } = await look();
    expect([0, BOOKS_AGE, BOOKS_AGE + 1].map((age) => freshness(books, books.time + age).holds)).toEqual([true, true, false]);
    expect(freshness(undefined, books.time).holds).toBeUndefined();
  });
});

describe("the logs of thanks", () => {
  const without = (names: string[]) => {
    const node = nodeWith(town.chain.rpc, (method, _params, result) => (method === "eth_getLogs" ? (result as { topics: Hex[] }[]).filter(({ topics }) => !names.some((name) => toEventSelector(getAbiItem({ abi: aHandCoreAbi, name: name as "Paid" })) === topics[0])) : result));
    standIns.push(node);
    return node.url;
  };
  const all = ["Thanked", "Paid", "Pending"];
  const payee = () => town.world.address(ROLE.shakerA).toLowerCase();

  test("a node that leaves one out is not believed, and another's are", async () => {
    await strand();
    for (const names of [all, ["Pending"], ["Paid"], ["Thanked"]]) {
      const { found, books } = await look(undefined, { urls: [without(names), town.chain.rpc] });
      expect(failing(found)).toEqual([]);
      expect(books).toMatchObject({ unread: [], waiting: [{ payee: payee(), amount: String(5n * UNITS) }] });
    }
  });

  test("core-payees: no node has them and Core holds money that may be theirs; a spare that has them ends it", async () => {
    await strand();
    const pruned = nodeWith(town.chain.rpc, (method, _params, result) => {
      if (method === "eth_getLogs") throw new Error("pruned history unavailable");
      return result;
    });
    standIns.push(pruned);
    const before = await look(undefined, { urls: [pruned.url, without(["Pending"])] });
    expect(failing(before.found)).toEqual(["core-payees"]);
    expect(of(before.found, "chain-nodes").detail).toContain("pruned history unavailable");
    expect(of(before.found, "core-payees").detail).toMatch(/^1 thanked Hands not read yet: Core holds 5 /);
    expect(of(before.found, "core-payees").looks).toBe(READING_LOOKS);
    const again = await look(before, { urls: [without(all), without(["Pending"]), town.chain.rpc] });
    expect(failing(again.found)).toEqual([]);
    expect(again.books).toMatchObject({ unread: [], waiting: [{ amount: String(5n * UNITS) }] });
  });

  test("core-payees: a node that says a waiting payout was paid hides its payee, and not the money", async () => {
    await strand();
    const topic = (name: "Paid" | "Pending") => toEventSelector(getAbiItem({ abi: aHandCoreAbi, name }));
    const liar = nodeWith(town.chain.rpc, (method, _params, result) =>
      method === "eth_getLogs" ? (result as { topics: Hex[] }[]).map((log) => (log.topics[0] === topic("Pending") ? { ...log, topics: [topic("Paid"), ...log.topics.slice(1)] } : log)) : result,
    );
    standIns.push(liar);
    const { found, books } = await look(undefined, { urls: [without(all), liar.url, town.chain.rpc] });
    expect(books).toMatchObject({ unread: [], waiting: [] });
    expect(failing(found)).toEqual(["core-payees"]);
    expect(of(found, "core-payees").detail).toMatch(/^Core holds 5 \S+ beyond what it is known to owe$/);
    expect(of(found, "core-payees").looks).toBeUndefined();
  });

  test("core-payees: money sent to Core by mistake, until it is named as known", async () => {
    await town.sendAs(town.world.address(ROLE.giver), town.usd, transferData(town.chain.core, 2n * UNITS));
    expect(failing((await look()).found)).toEqual(["core-payees"]);
    // Both test tokens go by one symbol: the one it is about is listed alone.
    const raw = { tokens: town.raw.tokens.filter((token) => token.kind === "usd") };
    expect(failing((await look(undefined, { raw, marks: { coreHolds: { mUSD: "2" } } })).found)).toEqual([]);
  });

  test("core-payees: nothing is left in Core that could be theirs, so nothing is wrong", async () => {
    await town.world.thank((await town.world.giveAs((await raise()).address, ROLE.giver)).address);
    const { found, books } = await look(undefined, { urls: [without(all), without(all)] });
    expect(books.unread).toMatchObject([{ hand: 1 }]);
    expect(failing(found)).toEqual([]);
  });

  test("a look that has no time left for them leaves them to the next one", async () => {
    await strand();
    const before = await look(undefined, { logsForMs: 0 });
    expect(before.books.unread).toMatchObject([{ hand: 1, reward: String(50n * UNITS) }]);
    const after = await look(before);
    expect(after.books).toMatchObject({ unread: [], waiting: [{ payee: payee(), amount: String(5n * UNITS) }] });
  });

  test("who waited is still known when all is counted again and no node has the logs", async () => {
    await strand();
    const before = await look();
    const after = await look({ books: { ...before.books, hash: `0x${"1".repeat(64)}` }, flows: [] }, { urls: [without(all), without(all)] });
    expect(after.books.left).toBeUndefined();
    expect(after.books.waiting).toEqual(before.books.waiting);
    expect(failing(after.found)).toEqual([]);
  });

  test("many thanks cost what one does, and those with no reward nothing", async () => {
    const thanks = async (count: number, reward: bigint) => {
      for (let i = 0; i < count; i++) await town.world.thank((await town.world.giveAs((await raise({ reward })).address, ROLE.giver)).address);
    };
    const asked = async (before: Awaited<ReturnType<typeof look>>) => {
      const node = nodeWith(town.chain.rpc, (_method, _params, result) => result);
      standIns.push(node);
      const after = await look(before, { urls: [node.url, town.chain.rpc] });
      expect(after.books.unread).toEqual([]);
      return { after, logs: node.asked.filter((method) => method === "eth_getLogs").length, all: node.asked.length };
    };
    const start = await look();
    await thanks(1, UNITS);
    const one = await asked(start);
    await thanks(12, UNITS);
    const many = await asked(one.after);
    expect(many.after.books.hands).toBe(13);
    expect(many.logs).toBe(one.logs);
    expect(many.all).toBeLessThan(one.all + 10);
    await thanks(3, 0n);
    expect((await asked(many.after)).logs).toBe(0);
  }, 30_000);
});
