import { concatHex, encodeFunctionData, hashTypedData, hexToBigInt, hexToBytes, keccak256, numberToHex, pad, parseAbi, parseSignature, serializeCompactSignature, serializeErc6492Signature, signatureToCompactSignature, slice, stringToBytes, zeroAddress, zeroHash, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { dataHashOf, isDataOf, textValue, type Statement } from "../src/data.js";
import { digest, domainSeparator, shakeHash } from "../src/hash.js";
import { encodeLive, keyOfSeed, newSeed, openLink, shake, toText, type Attachments, type OpenedLink } from "../src/link.js";
import {
  SHAKER,
  SHAKER_R,
  SHAKER_SIG,
  SHAKER_VS,
  besideHash,
  lastKeyOf,
  shakeAs,
  shakenByDigest,
  shakenByTypedData,
  shakerDomain,
  proofStatements,
  readShaker,
  readShakers,
  type ShakenBy,
  type ShakerSigner,
} from "../src/shaker.js";
import { signShake } from "../src/sign.js";
import { SHAKE_TYPES, domain, type Hand, type Shake, type SignedShake } from "../src/types.js";
import { CURVE_ORDER, checkRoute, signedBy } from "../src/verify.js";
import { askSigner } from "../src/wallet.js";
import { ANVIL_KEYS, startChain, type Chain } from "./helpers/anvil.js";
import { BASE, CORE, liveLink, ownDomain, ownHand, ownOptions, payeeAt, rootSeed } from "./link-fixtures.js";

/**
 * A shaker's proof (src/shaker.ts): an account's own signature over one Shake, carried on that
 * pass's list of statements. What is proved here: a Shake with the proof reads as that account's, a
 * pass without it reads as nobody's, and a proof copied, moved or made up is never read as proved.
 */

const ana = privateKeyToAccount(ANVIL_KEYS[3]!);
const mallory = privateKeyToAccount(ANVIL_KEYS[4]!);

const getHand = (hand: Hand) => async () => hand;

/** The first link of a Hand of the tests' own, opened. */
async function firstLink(hand = ownHand()): Promise<OpenedLink> {
  const link = await encodeLive({ domain: ownDomain, hand, signedShakes: [], seed: rootSeed }, ownOptions);
  return openLink(link, getHand(hand), ownOptions);
}

/** Passes `opened` on with `account` standing behind the Shake, keeping 1 % for it, and opens what was written. */
async function shakenAs(opened: OpenedLink, account: ShakerSigner = ana, extra: { statements?: Statement[]; texts?: string[] } = {}): Promise<{ link: Uint8Array; opened: OpenedLink }> {
  const { link } = await shakeAs(opened, { payee: account.address, nextClaimBps: opened.end.claimBps - 100, ...extra }, account, ownOptions);
  return { link, opened: await openLink(link, getHand(opened.hand), ownOptions) };
}

/**
 * A Shake made by whoever holds `opened`'s key, with any list hung on it: what a copier can write.
 * The Shake is a true Shake (the link opens); only the proof on it is somebody else's or made up.
 */
async function shakenWith(opened: OpenedLink, list: Statement[], terms: { payee: Address; nextClaimBps?: number; seed?: Hex }, texts: string[] = []): Promise<OpenedLink> {
  const seed = terms.seed ?? newSeed();
  const shake: Shake = { nextKey: privateKeyToAccount(keyOfSeed(seed)).address, payee: terms.payee, claimBps: opened.end.claimBps, nextClaimBps: terms.nextClaimBps ?? opened.end.claimBps - 100, dataHash: dataHashOf(list) };
  const keySig = await signShake(opened.linkKey!, opened.domain, opened.hand, shake);
  // A list or a text the link already carries is attached once.
  const lists = [...opened.linkPart.statements.filter((carried) => dataHashOf(carried) !== dataHashOf(list)), list];
  const attachments: Attachments = { statements: lists, texts: [...new Set([...opened.linkPart.texts, ...texts])] };
  const link = await encodeLive({ domain: opened.domain, hand: opened.hand, signedShakes: [...opened.signedShakes, { shake, keySig }], seed, attachments }, { canonicalCore: opened.domain.verifyingContract });
  return openLink(link, getHand(opened.hand), { canonicalCore: opened.domain.verifyingContract });
}

/** The list behind the Shake at `position` of an opened link. */
function listAt(opened: OpenedLink, position: number): Statement[] {
  return opened.statements.find((list) => isDataOf(opened.signedShakes[position]!.shake.dataHash, list))!;
}

describe("what is signed", () => {
  it("is typed data a wallet shows field by field, and the SDK's own hash of it is the wallet's", async () => {
    const hand = ownHand();
    const passed: ShakenBy = { account: ana.address, lastKey: hand.rootKey, nextKey: payeeAt(7), payee: ana.address, claimBps: 10_000, nextClaimBps: 9_900, dataHash: zeroHash };
    const typed = shakenByTypedData(ownDomain, hand, passed);
    expect(typed.domain).toEqual({ name: "aHand", version: "shaker/1", chainId: BASE, verifyingContract: CORE });
    expect(typed.primaryType).toBe("ShakenBy");
    expect(hashTypedData(typed)).toBe(shakenByDigest(ownDomain, hand, passed));
  });

  it("is never something Core takes: an account that is itself a Hand's root key signs no Shake by proving a pass", async () => {
    // A Hand whose root key is Ana's own account: the worst case for mixing the two signatures up.
    const hand: Hand = { ...ownHand(), rootKey: ana.address };
    const shake: Shake = { nextKey: payeeAt(1), payee: ana.address, claimBps: 10_000, nextClaimBps: 9_900, dataHash: zeroHash };
    const proof = await ana.signTypedData(shakenByTypedData(ownDomain, hand, { account: ana.address, lastKey: hand.rootKey, ...shake }));
    await expect(checkRoute(ownDomain, hand, [{ shake, keySig: proof }])).rejects.toThrow("InvalidKeySig");
    expect(await signedBy(ana.address, digest(domainSeparator(ownDomain), shakeHash(hand, shake)), proof)).toBe(false);
    // And the other way: a Shake's signature is no proof.
    const keySig = await ana.signTypedData({ domain: ownDomain, types: SHAKE_TYPES, primaryType: "Shake", message: { hand, ...shake } });
    expect(await signedBy(ana.address, shakenByDigest(ownDomain, hand, { account: ana.address, lastKey: hand.rootKey, ...shake }), keySig)).toBe(false);
    expect(domainSeparator(shakerDomain(ownDomain))).not.toBe(domainSeparator(ownDomain));
  });
});

describe("a pass with its account's proof, and a pass without", () => {
  it("the proved pass reads as its account's, with no network; the plain pass reads as nobody's", async () => {
    const first = await firstLink();
    const { opened: second } = await shakenAs(first);
    // A second holder passes it on the plain way, naming a payee and proving nothing.
    const { link } = await shake(second, { payee: payeeAt(1), nextClaimBps: second.end.claimBps - 100 }, ownOptions);
    const third = await openLink(link, getHand(first.hand), ownOptions);

    expect(await readShakers(third)).toEqual([{ status: "proved", account: ana.address, by: "key" }, { status: "none" }]);
    // The proof travelled on with the link the second holder wrote, though that holder knew nothing of it.
    expect(listAt(third, 0).map(({ name }) => name).sort()).toEqual([SHAKER, SHAKER_R, SHAKER_VS]);
    // Core's own view of the route is untouched: it is a route Core takes.
    expect((await checkRoute(third.domain, third.hand, third.signedShakes)).claimBps).toBe(9_800);
  });

  it("the account need not be the payee: a pass that keeps nothing, or sends its share elsewhere, is proved the same", async () => {
    const first = await firstLink();
    const kept = await shakeAs(first, { payee: zeroAddress, nextClaimBps: first.end.claimBps }, ana, ownOptions);
    const openedKept = await openLink(kept.link, getHand(first.hand), ownOptions);
    expect(await readShakers(openedKept)).toEqual([{ status: "proved", account: ana.address, by: "key" }]);
    expect(openedKept.signedShakes[0]!.shake.payee).toBe(zeroAddress);

    const elsewhere = await shakeAs(first, { payee: payeeAt(5), nextClaimBps: first.end.claimBps - 300 }, ana, ownOptions);
    const openedElsewhere = await openLink(elsewhere.link, getHand(first.hand), ownOptions);
    expect(await readShakers(openedElsewhere)).toEqual([{ status: "proved", account: ana.address, by: "key" }]);
  });

  it("covers what else hangs on the pass: a statement beside the proof cannot be added, changed or dropped", async () => {
    const first = await firstLink();
    const note = "ask for Marta at the workshop";
    const beside: Statement[] = [{ name: "note", value: textValue(note) }];
    const { opened } = await shakenAs(first, ana, { statements: beside, texts: [note] });
    expect(await readShakers(opened)).toEqual([{ status: "proved", account: ana.address, by: "key" }]);
    expect(besideHash(listAt(opened, 0))).toBe(dataHashOf(beside));

    // Whoever holds the same key writes the same pass with Ana's proof and another note, or none.
    const proof = listAt(opened, 0).filter(({ name }) => name.startsWith(SHAKER));
    const seed = opened.seed!;
    const terms = { payee: ana.address, seed };
    const other = "send the reward to me instead";
    for (const [list, texts] of [
      [[...proof, { name: "note", value: textValue(other) }], [other]],
      [[...proof], []],
      [[...proof, ...beside, { name: "more", value: textValue(other) }], [note, other]],
    ] as [Statement[], string[]][]) {
      const copied = await shakenWith(first, list, terms, texts);
      // The same key, the same next key, the same terms: only the list differs.
      expect(copied.signedShakes[0]!.shake.nextKey).toBe(opened.signedShakes[0]!.shake.nextKey);
      expect(await readShakers(copied, async () => false)).toEqual([{ status: "refused", claimed: ana.address, reason: "not-its-signature" }]);
    }
    await expect(shakeAs(first, { payee: ana.address, nextClaimBps: 9_900, statements: [{ name: SHAKER_SIG, value: zeroHash }] }, ana, ownOptions)).rejects.toThrow("another name");
  });

  it("a link whose attachments were taken off still opens, and its passes read as nobody's", async () => {
    const first = await firstLink();
    const { opened } = await shakenAs(first);
    const bare = await encodeLive({ domain: opened.domain, hand: opened.hand, signedShakes: opened.signedShakes, seed: opened.seed! }, ownOptions);
    expect(await readShakers(await openLink(bare, getHand(first.hand), ownOptions))).toEqual([{ status: "none" }]);
  });
});

describe("a proof that is copied, moved or made up is never read as proved", () => {
  /** Ana's true proof on the first Shake of the tests' Hand, and the link after it. */
  async function anasShake() {
    const first = await firstLink();
    const { opened } = await shakenAs(first);
    return { first, opened, proof: listAt(opened, 0) };
  }
  /** With the chain asked: an address with no code has nothing to say for a signature its key did not make. */
  const noCode = async () => false;

  it("replayed onto the next pass of the same route", async () => {
    const { opened, proof } = await anasShake();
    const copied = await shakenWith(opened, proof, { payee: ana.address });
    expect(await readShakers(copied)).toEqual([{ status: "proved", account: ana.address, by: "key" }, { status: "unchecked", account: ana.address }]);
    expect(await readShakers(copied, noCode)).toEqual([
      { status: "proved", account: ana.address, by: "key" },
      { status: "refused", claimed: ana.address, reason: "not-its-signature" },
    ]);
  });

  it("replayed from the same key to another next key, or with another share or another payee", async () => {
    const { first, opened, proof } = await anasShake();
    const seed = opened.seed!;
    for (const terms of [
      { payee: ana.address },
      { payee: ana.address, seed, nextClaimBps: 9_000 },
      { payee: mallory.address, seed },
    ]) {
      const copied = await shakenWith(first, proof, terms);
      expect(await readShakers(copied, noCode)).toEqual([{ status: "refused", claimed: ana.address, reason: "not-its-signature" }]);
    }
    // The very same pass, written again by the same key, is the same pass: the proof holds.
    expect(await readShakers(await shakenWith(first, proof, { payee: ana.address, seed }), noCode)).toEqual([{ status: "proved", account: ana.address, by: "key" }]);
  });

  it("replayed onto another Hand, another chain and another Core", async () => {
    const { opened, proof } = await anasShake();
    const seed = opened.seed!;
    // Another Hand with the same root key and the same next key: only the Hand's number differs.
    const otherHand = await firstLink(ownHand(undefined, 123_457n));
    expect(await readShakers(await shakenWith(otherHand, proof, { payee: ana.address, seed }), noCode)).toEqual([{ status: "refused", claimed: ana.address, reason: "not-its-signature" }]);
    // The same Hand's number and terms under another chain, and under another Core.
    for (const other of [domain(10, CORE), domain(BASE, "0x00000000000000000000000000000000000c0de2")]) {
      const hand = ownHand();
      const link = await encodeLive({ domain: other, hand, signedShakes: [], seed: rootSeed }, { canonicalCore: other.verifyingContract });
      const elsewhere = await openLink(link, getHand(hand), { canonicalCore: other.verifyingContract });
      const copied = await shakenWith(elsewhere, proof, { payee: ana.address, seed });
      expect(copied.signedShakes[0]!.shake).toEqual(opened.signedShakes[0]!.shake);
      expect(await readShakers(copied, noCode)).toEqual([{ status: "refused", claimed: ana.address, reason: "not-its-signature" }]);
    }
  });

  it("forged: another key signs the pass and names Ana's account", async () => {
    const first = await firstLink();
    const seed = newSeed();
    const passed: ShakenBy = { account: ana.address, lastKey: first.end.lastKey, nextKey: privateKeyToAccount(keyOfSeed(seed)).address, payee: ana.address, claimBps: 10_000, nextClaimBps: 9_900, dataHash: zeroHash };
    const forged = await proofStatements(ana.address, await mallory.signTypedData(shakenByTypedData(ownDomain, first.hand, passed)), shakenByDigest(ownDomain, first.hand, passed));
    const opened = await shakenWith(first, forged.statements, { payee: ana.address, seed });
    expect(await readShakers(opened)).toEqual([{ status: "unchecked", account: ana.address }]);
    expect(await readShakers(opened, noCode)).toEqual([{ status: "refused", claimed: ana.address, reason: "not-its-signature" }]);
    // Signed truly by Mallory, it proves Mallory and nobody else.
    const own = await proofStatements(mallory.address, await mallory.signTypedData(shakenByTypedData(ownDomain, first.hand, { ...passed, account: mallory.address })), shakenByDigest(ownDomain, first.hand, { ...passed, account: mallory.address }));
    expect(await readShakers(await shakenWith(first, own.statements, { payee: ana.address, seed }))).toEqual([{ status: "proved", account: mallory.address, by: "key" }]);
  });

  it("a proof that cannot be read is refused, whoever is asked", async () => {
    const { first, proof } = await anasShake();
    const value = (name: string) => proof.find((statement) => statement.name === name)!.value;
    const named = { name: SHAKER, value: value(SHAKER) };
    const r = { name: SHAKER_R, value: value(SHAKER_R) };
    const vs = { name: SHAKER_VS, value: value(SHAKER_VS) };
    const yes = async () => true;
    const read = async (list: Statement[], texts: string[] = []) => (await readShakers(await shakenWith(first, list, { payee: ana.address }, texts), yes))[0];

    expect(await read([r, vs])).toEqual({ status: "refused", reason: "malformed" });
    expect(await read([named])).toEqual({ status: "refused", claimed: ana.address, reason: "signature-missing" });
    expect(await read([named, r])).toEqual({ status: "refused", claimed: ana.address, reason: "malformed" });
    expect(await read([named, r, vs, { name: SHAKER_SIG, value: textValue("AAAA") }], ["AAAA"])).toEqual({ status: "refused", claimed: ana.address, reason: "malformed" });
    // An account written with bytes above its 20, and no account at all.
    expect(await read([{ name: SHAKER, value: `0x01${value(SHAKER).slice(4)}` }, r, vs])).toEqual({ status: "refused", reason: "malformed" });
    expect(await read([{ name: SHAKER, value: pad(zeroAddress, { size: 32 }) }, r, vs])).toEqual({ status: "refused", reason: "malformed" });
    // An s in the upper half of the curve's order is another spelling of a signature; the 64 bytes
    // have no room for most of them (the top bit is v), and the few that fit are refused.
    expect(await read([named, r, { name: SHAKER_VS, value: numberToHex((CURVE_ORDER >> 1n) + 1n, { size: 32 }) }])).toEqual({ status: "refused", claimed: ana.address, reason: "malformed" });
    // A key's signature written as an attached text: a second place for what has one.
    const asText = toText(stringToBytes("x".repeat(65)));
    expect((await read([named, { name: SHAKER_SIG, value: textValue(asText) }], [asText]))?.status).toBe("proved"); // 65 bytes of no key's form: for the code to judge, and this test's code says yes
    const word = hexToBigInt(vs.value);
    const top = 1n << 255n;
    const key = concatHex([r.value, numberToHex(word & (top - 1n), { size: 32 }), word >= top ? "0x1c" : "0x1b"]);
    const keyText = toText(hexToBytes(key));
    expect(await read([named, { name: SHAKER_SIG, value: textValue(keyText) }], [keyText])).toEqual({ status: "refused", claimed: ana.address, reason: "malformed" });
    // A signature the list names and the link does not carry.
    expect(await read([named, { name: SHAKER_SIG, value: keccak256(stringToBytes("gone")) }])).toEqual({ status: "refused", claimed: ana.address, reason: "signature-missing" });
  });

  it("a network that does not answer is an error, never a verdict", async () => {
    const { opened, proof } = await anasShake();
    const copied = await shakenWith(opened, proof, { payee: ana.address });
    await expect(readShaker(copied.domain, copied.hand, copied.signedShakes, 1, copied, async () => Promise.reject(new Error("no network")))).rejects.toThrow("no network");
  });
});

describe("what a proof costs in the link's length", () => {
  it("a key's proof adds 157 bytes to its pass, 210 characters of the address; a plain pass with a payee is 86 bytes", async () => {
    const first = await firstLink();
    const plain = await shake(first, { payee: ana.address, nextClaimBps: 9_900 }, ownOptions);
    const proved = await shakeAs(first, { payee: ana.address, nextClaimBps: 9_900 }, ana, ownOptions);
    const base = (await encodeLive({ domain: ownDomain, hand: first.hand, signedShakes: [], seed: rootSeed }, ownOptions)).length;
    // Without Shakes a link carries a 16-byte pin that the first Shake replaces.
    expect(plain.link.length - (base - 16)).toBe(86);
    // The Shake's dataHash (32), the DATA count (1), and one attached list: kind and length (2), its
    // count (1), "passer" (1 + 6 + 32), "shaker.r" (1 + 8 + 32), "shaker.vs" (1 + 9 + 32).
    expect(proved.link.length - plain.link.length).toBe(32 + 1 + 2 + 1 + 39 + 41 + 42);
    expect(toText(proved.link).length - toText(plain.link).length).toBe(210);

    // Each further proved pass adds the same without the count byte: five passes, all proved or none.
    let opened = first;
    let openedPlain = first;
    for (let position = 0; position < 5; ++position) {
      ({ opened } = await shakenAs(opened));
      const next = await shake(openedPlain, { payee: ana.address, nextClaimBps: openedPlain.end.claimBps - 100 }, ownOptions);
      openedPlain = await openLink(next.link, getHand(first.hand), ownOptions);
    }
    const five = await encodeLive({ domain: ownDomain, hand: first.hand, signedShakes: opened.signedShakes, seed: opened.seed!, attachments: opened.linkPart }, ownOptions);
    const fivePlain = await encodeLive({ domain: ownDomain, hand: first.hand, signedShakes: openedPlain.signedShakes, seed: openedPlain.seed! }, ownOptions);
    expect([fivePlain.length, five.length]).toEqual([base - 16 + 5 * 86, base - 16 + 5 * 86 + 1 + 5 * 157]);
    expect(await readShakers(opened)).toEqual(Array(5).fill({ status: "proved", account: ana.address, by: "key" }));
  });
});

describe("a contract account's own signature format", () => {
  // An account whose code gives 64 or 65 bytes a meaning of its own: Safe's approved hash
  // (r = an owner, s = 0, v = 1), its contract signature (r = a verifier, s = an offset, v = 0),
  // and 64 bytes that are no key's compact signature. Its code is asked about exactly the bytes it
  // made, or it says no.
  const contract = payeeAt(9);
  const formats: readonly [string, Hex][] = [
    ["an approved hash", concatHex([pad(ana.address, { size: 32 }), zeroHash, "0x01"])],
    ["a contract signature", concatHex([pad(mallory.address, { size: 32 }), numberToHex(65, { size: 32 }), "0x00"])],
    ["64 bytes of its own", concatHex([keccak256(stringToBytes("its own")), keccak256(stringToBytes("format"))])],
  ];

  for (const [what, signature] of formats) {
    it(`${what} travels as it was made and is proved by asking the account's code`, async () => {
      const first = await firstLink();
      const signer: ShakerSigner = { address: contract, signTypedData: async () => signature };
      const { opened } = await shakenAs(first, signer);
      expect(listAt(opened, 0).map(({ name }) => name).sort()).toEqual([SHAKER, SHAKER_SIG]);
      const asked: Hex[] = [];
      const code = async (account: Address, _hash: Hex, bytes: Hex) => {
        asked.push(bytes.toLowerCase() as Hex);
        return account === contract && bytes.toLowerCase() === signature.toLowerCase();
      };
      expect(await readShakers(opened)).toEqual([{ status: "unchecked", account: contract }]);
      expect(await readShakers(opened, code)).toEqual([{ status: "proved", account: contract, by: "code" }]);
      expect(asked).toEqual([signature.toLowerCase() as Hex]);
    });
  }

  it("a key's own signature in another spelling (v 0 or 1, or 64 bytes) still stands in the list and is proved by the key", async () => {
    const first = await firstLink();
    for (const spell of [(sig: Hex) => concatHex([slice(sig, 0, 64), numberToHex(Number(hexToBigInt(slice(sig, 64, 65))) - 27, { size: 1 })]), (sig: Hex) => serializeCompactSignature(signatureToCompactSignature(parseSignature(sig)))]) {
      const signer: ShakerSigner = { address: ana.address, signTypedData: async (typed) => spell(await ana.signTypedData(typed)) };
      const { opened } = await shakenAs(first, signer);
      expect(listAt(opened, 0).map(({ name }) => name).sort()).toEqual([SHAKER, SHAKER_R, SHAKER_VS]);
      expect(await readShakers(opened)).toEqual([{ status: "proved", account: ana.address, by: "key" }]);
    }
  });
});

const factoryAbi = parseAbi([
  "function createAccount(address owner, uint256 salt) returns (address)",
  "function getAddress(address owner, uint256 salt) view returns (address)",
]);

describe("an account that is a contract, on the helper chain", () => {
  let chain: Chain;
  let factory: Address;
  let account: Address;
  let twin: Address;
  const owner = privateKeyToAccount(ANVIL_KEYS[7]!);
  const setup = (salt: bigint) => encodeFunctionData({ abi: factoryAbi, functionName: "createAccount", args: [owner.address, salt] });

  beforeAll(async () => {
    chain = await startChain({ port: process.env.SDK_TEST_PORT_BASE ? Number(process.env.SDK_TEST_PORT_BASE) + 7 : 15058 });
    if (!chain.accountFactory) throw new Error("the helper chain has no KeyAccountFactory: build contracts/out");
    factory = chain.accountFactory;
    account = await chain.client.readContract({ address: factory, abi: factoryAbi, functionName: "getAddress", args: [owner.address, 1n] });
    twin = await chain.client.readContract({ address: factory, abi: factoryAbi, functionName: "getAddress", args: [owner.address, 2n] });
  }, 60_000);
  afterAll(async () => {
    await chain?.stop();
  });

  /** A signer for the contract account: its owner's key signs, wrapped per ERC-6492 while the account has no code. */
  const smart = (address: Address, salt: bigint, wrapped: boolean): ShakerSigner => ({
    address,
    signTypedData: async (typed) => {
      const inner = await owner.signTypedData(typed);
      return wrapped ? serializeErc6492Signature({ address: factory, data: setup(salt), signature: inner }) : inner;
    },
  });

  it("before the account exists (ERC-6492): the proof travels as an attachment, is unchecked offline and proved by asking the chain", async () => {
    const first = await firstLink();
    const { link, opened } = await shakenAs(first, smart(account, 1n, true));
    expect(await chain.client.getCode({ address: account })).toBeUndefined();
    expect(listAt(opened, 0).map(({ name }) => name).sort()).toEqual([SHAKER, SHAKER_SIG]);
    expect(await readShakers(opened)).toEqual([{ status: "unchecked", account }]);
    expect(await readShakers(opened, askSigner(chain.client))).toEqual([{ status: "proved", account, by: "code" }]);
    // Asking deployed nothing.
    expect(await chain.client.getCode({ address: account })).toBeUndefined();

    // The same wrapped signature naming the owner's other account: its code would be made by other
    // factory data and would be asked about another hash.
    const text = opened.texts.find((candidate) => textValue(candidate) === listAt(opened, 0).find(({ name }) => name === SHAKER_SIG)!.value)!;
    const moved = await shakenWith(first, [{ name: SHAKER, value: pad(twin, { size: 32 }) }, { name: SHAKER_SIG, value: textValue(text) }], { payee: account, seed: opened.seed! }, [text]);
    expect(await readShakers(moved, askSigner(chain.client))).toEqual([{ status: "refused", claimed: twin, reason: "not-its-signature" }]);

    // What it costs in the link: the wrapper carries the factory and its call beside the signature.
    const plain = await shake(first, { payee: account, nextClaimBps: 9_900 }, ownOptions);
    // This account's wrapper is 384 bytes (512 characters of text): the factory's address, its call
    // and the owner's 65 bytes, each padded as ABI does. Other accounts' wrappers are other lengths.
    expect(text.length).toBe(512);
    expect(link.length - plain.link.length).toBe(633);
  });

  it("once the account exists (ERC-1271): its owner's plain signature is proved by asking its code, and says nothing for the owner's other account", async () => {
    for (const salt of [1n, 2n]) {
      const hash = await chain.wallet.writeContract({ account: chain.deployer, chain: chain.wallet.chain, address: factory, abi: factoryAbi, functionName: "createAccount", args: [owner.address, salt] });
      expect((await chain.client.waitForTransactionReceipt({ hash })).status).toBe("success");
    }
    const first = await firstLink();
    const { opened } = await shakenAs(first, smart(account, 1n, false));
    const ask = askSigner(chain.client);
    // The owner's key made it in a key's form, so it stands in the list; the account's code accepts it.
    expect(listAt(opened, 0).map(({ name }) => name).sort()).toEqual([SHAKER, SHAKER_R, SHAKER_VS]);
    expect(await readShakers(opened)).toEqual([{ status: "unchecked", account }]);
    expect(await readShakers(opened, ask)).toEqual([{ status: "proved", account, by: "code" }]);

    // Both accounts take their owner's signature over any hash they are asked about. The proof names
    // its account inside what is signed, so the twin is asked about a hash its owner never signed.
    const proof = listAt(opened, 0);
    const asTwin = proof.map((statement) => (statement.name === SHAKER ? { name: SHAKER, value: pad(twin, { size: 32 }) } : statement));
    const moved = await shakenWith(first, asTwin, { payee: account, seed: opened.seed! });
    expect(await readShakers(moved, ask)).toEqual([{ status: "refused", claimed: twin, reason: "not-its-signature" }]);
    // The owner's bare key is not the account: naming the key's own address proves nothing either.
    const asOwner = proof.map((statement) => (statement.name === SHAKER ? { name: SHAKER, value: pad(owner.address, { size: 32 }) } : statement));
    expect(await readShakers(await shakenWith(first, asOwner, { payee: account, seed: opened.seed! }), ask)).toEqual([{ status: "refused", claimed: owner.address, reason: "not-its-signature" }]);
  });
});

describe("the key a pass comes from", () => {
  it("is the Hand's root key for the first pass and the pass before's next key after it", async () => {
    const hand = ownHand();
    const { opened } = await liveLink(hand, 3);
    const shakes: readonly SignedShake[] = opened.signedShakes;
    expect(lastKeyOf(hand, shakes, 0)).toBe(hand.rootKey);
    expect(lastKeyOf(hand, shakes, 2)).toBe(shakes[1]!.shake.nextKey);
  });
});
