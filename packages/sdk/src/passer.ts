import {
  bytesToHex,
  concatHex,
  encodeAbiParameters,
  getAddress,
  hexToBigInt,
  hexToBytes,
  isAddressEqual,
  keccak256,
  numberToHex,
  pad,
  size,
  slice,
  stringToBytes,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAddress } from "viem/accounts";

import { dataHashOf, isDataOf, textValue, type Statement } from "./data.js";
import { digest, domainSeparator, handHash } from "./hash.js";
import { LinkError, encodeLive, fromBase64Url, keyOfSeed, newSeed, toText, type Attachments, type LinkOptions, type OpenedLink } from "./link.js";
import { signShake, toCoreSignature } from "./sign.js";
import { HAND_TYPE_STRING, SHAKE_TYPES, type Eip712Domain, type Hand, type Shake, type SignedShake } from "./types.js";
import { isKeySignature, signedBy, type AskSignerCode } from "./verify.js";

/**
 * An account's own word on a pass: "this pass is mine".
 *
 * Core proves a Shake by the link key it comes from and nothing else. The address a Shake names,
 * its payee, is written by whoever makes the Shake: it says where the share lands, never who held
 * the link, and anyone can write anyone's address there. This module lets the one who passes a
 * link add their account's signature over that very pass, so a reader can tell two things apart:
 *
 *   a pass an account stood behind   that account's signature covers this pass on this Hand
 *   a pass that only names a payee   somebody wrote an address in as where the share goes
 *
 * Core is not changed and never sees any of it. The proof rides where holders' statements already
 * ride: in the list behind the Shake's own `dataHash` (data.ts), carried as an attachment of the
 * link (link.ts). Core's rules, the link's format and old readers are as they were; an old reader
 * sees a holder's statements it does not know and skips them.
 *
 * What the account signs, as EIP-712 typed data:
 *
 *   domain    name "aHand", version "passer/1", the chain, Core's address. Core's own domain has
 *             version "core", so nothing signed here can ever be taken by Core as a Shake or a
 *             Give, whatever types either side grows.
 *   PassedOn  hand          the Hand's terms, as a Shake and a Give name them
 *             account       the signing account itself: a signature made for one account says
 *                           nothing for another account of the same owner
 *             fromKey       the link key this pass comes from
 *             nextKey       the link key it passes the Hand on to, fresh at every pass
 *             payee, claimBps, nextClaimBps   the Shake's own terms
 *             dataHash      what else hangs on the Shake: the hash of its statements without the
 *                           proof's own, or zero when there are none
 *
 * That is the whole Shake and the key it comes from, with one difference: the Shake's `dataHash`
 * commits to the proof, so the proof cannot cover it; it covers the list as it stands without the
 * proof instead. Nothing is left for a copier to change: moved to another Hand, another chain or
 * Core, another place on the route, another next key or other terms, the signature no longer
 * fits. It is not bound to the route before it, exactly as a Shake is not: whoever re-signs the
 * passes before this one does not undo it.
 *
 * What it proves: the account agreed to stand as the one who made this pass. Not that a person is
 * who a name says, and not that one account is one person.
 *
 * How it is carried, on the Shake's own list of statements:
 *
 *   passer       the account's address, as a 32-byte word
 *   passer.r     a key's signature: r
 *   passer.vs    a key's signature: s with v - 27 in its top bit (ERC-2098)
 *   passer.sig   any other signature (a contract account's, an ERC-6492 wrapper): the value of an
 *                attached text, which is the signature in base64url
 *
 * A key's signature is 64 bytes and stands in the list itself. A contract account's signature is
 * as long as its account makes it, so it travels as an attachment and the list holds its hash.
 */

export const PASSER_DOMAIN_VERSION = "passer/1";

/** The names of the proof's statements on a Shake's list. No other statement's name starts this way. */
export const PASSER = "passer";
export const PASSER_R = "passer.r";
export const PASSER_VS = "passer.vs";
export const PASSER_SIG = "passer.sig";

const OWN_NAMES: readonly string[] = [PASSER, PASSER_R, PASSER_VS, PASSER_SIG];

export const PASSED_ON_TYPE_STRING =
  "PassedOn(Hand hand,address account,address fromKey,address nextKey,address payee,uint16 claimBps,uint16 nextClaimBps,bytes32 dataHash)" +
  HAND_TYPE_STRING;
export const PASSED_ON_TYPEHASH: Hex = keccak256(stringToBytes(PASSED_ON_TYPE_STRING));

/** The same type as a wallet takes it for `signTypedData`. */
export const PASSED_ON_TYPES = {
  PassedOn: [
    { name: "hand", type: "Hand" },
    { name: "account", type: "address" },
    { name: "fromKey", type: "address" },
    { name: "nextKey", type: "address" },
    { name: "payee", type: "address" },
    { name: "claimBps", type: "uint16" },
    { name: "nextClaimBps", type: "uint16" },
    { name: "dataHash", type: "bytes32" },
  ],
  Hand: SHAKE_TYPES.Hand,
} as const;

/** The domain a passer's proof is signed under: Core's chain and address, and a version Core does not have. */
export function passerDomain(core: Eip712Domain): Eip712Domain {
  return { name: core.name, version: PASSER_DOMAIN_VERSION, chainId: core.chainId, verifyingContract: core.verifyingContract };
}

/** One pass as its proof names it. */
export interface PassedOn {
  account: Address;
  /** The link key the pass comes from: the Hand's root key for the first pass, then the pass before's next key. */
  fromKey: Address;
  nextKey: Address;
  payee: Address;
  claimBps: number;
  nextClaimBps: number;
  /** The hash of the Shake's statements without the proof's own; zero when there are none. */
  dataHash: Hex;
}

/** The statements of a Shake's list that are not the proof's own. */
export function besideProof(statements: readonly Statement[]): Statement[] {
  return statements.filter(({ name }) => !OWN_NAMES.includes(name));
}

/** What the proof covers of a Shake's list: the hash of the statements beside it, zero for none. */
export function besideHash(statements: readonly Statement[]): Hex {
  const beside = besideProof(statements);
  return beside.length === 0 ? zeroHash : dataHashOf(beside);
}

/** What a wallet is asked to sign. `core` is Core's own domain; the proof's domain is made from it. */
export function passedOnTypedData(core: Eip712Domain, hand: Hand, passed: PassedOn) {
  return { domain: passerDomain(core), types: PASSED_ON_TYPES, primaryType: "PassedOn" as const, message: { hand, ...passed } };
}

/** The hash a passer's signature is made on: the same bytes `passedOnTypedData` leads a wallet to. */
export function passedOnDigest(core: Eip712Domain, hand: Hand, passed: PassedOn): Hex {
  const struct = keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "address" },
        { type: "address" },
        { type: "address" },
        { type: "address" },
        { type: "uint16" },
        { type: "uint16" },
        { type: "bytes32" },
      ],
      [PASSED_ON_TYPEHASH, handHash(hand), passed.account, passed.fromKey, passed.nextKey, passed.payee, passed.claimBps, passed.nextClaimBps, passed.dataHash],
    ),
  );
  return digest(domainSeparator(passerDomain(core)), struct);
}

/** The key a pass at `position` comes from. */
export function fromKeyOf(hand: Hand, signedShakes: readonly SignedShake[], position: number): Address {
  return position === 0 ? hand.rootKey : signedShakes[position - 1]!.shake.nextKey;
}

const TOP_BIT = 1n << 255n;

/**
 * The proof's statements for `signature` by `account` over `hash` (`passedOnDigest`), and the text
 * to attach if the signature does not stand in the list. It stands there in a key's one form
 * (`toCoreSignature`) when it already has that form, or when the account's own key made it in
 * another spelling (v 0 or 1, the upper `s`, 64 bytes). Anything else travels exactly as it was
 * made, because only the account's code can read it: a contract account may give 64 or 65 bytes a
 * meaning of its own (Safe's approved hash is r = an owner, s = 0, v = 1), and its code must be
 * asked about the very bytes it made.
 */
export async function proofStatements(account: Address, signature: Hex, hash: Hex): Promise<{ statements: Statement[]; text?: string }> {
  if (isAddressEqual(account, zeroAddress)) throw new Error("a passer's proof names an account");
  const named: Statement = { name: PASSER, value: pad(account, { size: 32 }).toLowerCase() as Hex };
  let key: Hex | undefined;
  if (size(signature) === 64 || size(signature) === 65) {
    try {
      key = toCoreSignature(signature);
    } catch {
      // 64 or 65 bytes that are not a key's signature: a contract's format, carried as it is.
    }
    // Reshaped, it is the key's only if the account's own key made it.
    if (key && key.toLowerCase() !== signature.toLowerCase() && !(await signedBy(account, hash, key))) key = undefined;
  }
  if (key) {
    const s = hexToBigInt(slice(key, 32, 64));
    const v = Number(hexToBigInt(slice(key, 64, 65)));
    return {
      statements: [named, { name: PASSER_R, value: slice(key, 0, 32) }, { name: PASSER_VS, value: numberToHex(v === 28 ? s | TOP_BIT : s, { size: 32 }) }],
    };
  }
  if (size(signature) === 0) throw new Error("a passer's proof carries a signature");
  const text = toText(hexToBytes(signature));
  return { statements: [named, { name: PASSER_SIG, value: textValue(text) }], text };
}

/**
 * What a reader may say about who made a pass.
 *
 *   none       the pass carries no proof, or its list did not arrive with the link: say only what
 *              the Shake itself says (where its share lands)
 *   proved     `account`'s signature covers this pass; `by` says who judged it: the account's own
 *              key, or its code asked on the chain (ERC-1271, ERC-6492)
 *   unchecked  the proof names `account` and the account's own key did not make its signature:
 *              only the account's code could accept it, and nobody asked the chain. Not proved;
 *              ask again with a network, which answers "proved" or "refused"
 *   refused    a proof stands on the pass and does not hold: a signature made for another pass,
 *              another Hand or another account, or a proof that cannot be read. `claimed` is the
 *              account it names, where it names one: someone tried to put that name here
 */
export type PasserReading =
  | { status: "none" }
  | { status: "proved"; account: Address; by: "key" | "code" }
  | { status: "unchecked"; account: Address }
  | { status: "refused"; claimed?: Address; reason: "malformed" | "not-its-signature" | "signature-missing" };

/** What travelled with the link: the lists and texts it attached (an `OpenedLink` has them). */
export interface Attached {
  statements: readonly (readonly Statement[])[];
  texts: readonly string[];
}

/**
 * Reads the proof on the pass at `position`, against the Hand and the route as proven. Offline it
 * proves a key's signature fully, with no network. Anything the account's own key did not make is
 * for the account's code to judge, through `askSignerCode` (the application's call to the chain,
 * `askSigner` in wallet.ts, which also refuses an address with no code); without it the answer is
 * "unchecked". A network that does not answer throws from `askSignerCode`, and so from here: it
 * is never read as a bad proof.
 */
export async function readPasser(
  core: Eip712Domain,
  hand: Hand,
  signedShakes: readonly SignedShake[],
  position: number,
  attached: Attached,
  askSignerCode?: AskSignerCode,
): Promise<PasserReading> {
  const signed = signedShakes[position];
  if (!signed) throw new RangeError(`no pass at ${position}`);
  const { shake } = signed;
  if (shake.dataHash === zeroHash) return { status: "none" };
  const list = attached.statements.find((statements) => isDataOf(shake.dataHash, statements));
  if (!list) return { status: "none" };
  const valueOf = (name: string) => list.find((statement) => statement.name === name)?.value;
  const named = valueOf(PASSER);
  const r = valueOf(PASSER_R);
  const vs = valueOf(PASSER_VS);
  const sig = valueOf(PASSER_SIG);
  if (named === undefined) return r === undefined && vs === undefined && sig === undefined ? { status: "none" } : { status: "refused", reason: "malformed" };

  // The account: 20 bytes in a 32-byte word, never zero.
  if (size(named) !== 32 || hexToBigInt(slice(named, 0, 12)) !== 0n) return { status: "refused", reason: "malformed" };
  const account = getAddress(slice(named, 12, 32));
  if (isAddressEqual(account, zeroAddress)) return { status: "refused", reason: "malformed" };
  const refused = (reason: "malformed" | "not-its-signature" | "signature-missing"): PasserReading => ({ status: "refused", claimed: account, reason });

  const key = r !== undefined || vs !== undefined;
  if (key === (sig !== undefined)) return refused(key ? "malformed" : "signature-missing");

  const hash = passedOnDigest(core, hand, {
    account,
    fromKey: fromKeyOf(hand, signedShakes, position),
    nextKey: shake.nextKey,
    payee: shake.payee,
    claimBps: shake.claimBps,
    nextClaimBps: shake.nextClaimBps,
    dataHash: besideHash(list),
  });

  let signature: Hex;
  if (key) {
    if (r === undefined || vs === undefined) return refused("malformed");
    const word = hexToBigInt(vs);
    signature = concatHex([r, numberToHex(word & (TOP_BIT - 1n), { size: 32 }), word >= TOP_BIT ? "0x1c" : "0x1b"]);
    // Only the one form a key's signature has; the upper half of the curve is another spelling of the same signature.
    if (!isKeySignature(signature)) return refused("malformed");
    if (await signedBy(account, hash, signature)) return { status: "proved", account, by: "key" };
  } else {
    const text = attached.texts.find((candidate) => textValue(candidate) === sig!.toLowerCase());
    if (text === undefined) return refused("signature-missing");
    try {
      signature = bytesToHex(fromBase64Url(text));
    } catch {
      return refused("malformed");
    }
    // A key's signature has one place, the list itself: here it would be a second spelling.
    if (isKeySignature(signature)) return refused("malformed");
  }
  // The account's own key did not sign, or the signature is not a key's: its code may still say
  // yes, and only the chain knows whether it has code. Unasked, that is not proved and not refused.
  if (!askSignerCode) return { status: "unchecked", account };
  return (await askSignerCode(account, hash, signature)) ? { status: "proved", account, by: "code" } : refused("not-its-signature");
}

/** Reads the proof on every pass of an opened link, in route order. */
export function readPassers(
  opened: Pick<OpenedLink, "domain" | "hand" | "signedShakes" | "statements" | "texts">,
  askSignerCode?: AskSignerCode,
): Promise<PasserReading[]> {
  return Promise.all(opened.signedShakes.map((_, position) => readPasser(opened.domain, opened.hand, opened.signedShakes, position, opened, askSignerCode)));
}

/** Anything that signs a passer's proof as typed data: a viem account, or a wallet behind a client. */
export interface PasserSigner {
  address: Address;
  signTypedData(typedData: ReturnType<typeof passedOnTypedData>): Promise<Hex>;
}

/**
 * Passes a live link on with the passer's account standing behind the pass: `passOn` with a proof.
 * The next key is made first, the account signs the pass that leads to it, and the Shake's list
 * holds the proof beside whatever `statements` the passer hangs on the pass. The account is asked
 * once and signs nothing Core takes. What was attached inside the link travels on with it.
 */
export async function passOnAs(
  opened: OpenedLink,
  terms: { payee: Address; nextClaimBps: number; statements?: readonly Statement[]; texts?: readonly string[] },
  account: PasserSigner,
  options: LinkOptions = {},
  attachments: Attachments = opened.linkPart,
): Promise<{ link: Uint8Array; seed: Hex }> {
  if (!opened.linkKey) throw new LinkError("invalid", "only a live link can be passed on with its key");
  const beside = terms.statements ?? [];
  if (beside.some(({ name }) => OWN_NAMES.includes(name))) throw new Error("a statement beside a proof takes another name");
  const seed = newSeed();
  const nextKey = privateKeyToAddress(keyOfSeed(seed));
  const passed: PassedOn = {
    account: account.address,
    fromKey: opened.end.lastKey,
    nextKey,
    payee: terms.payee,
    claimBps: opened.end.claimBps,
    nextClaimBps: terms.nextClaimBps,
    dataHash: beside.length === 0 ? zeroHash : dataHashOf(beside),
  };
  const proof = await proofStatements(account.address, await account.signTypedData(passedOnTypedData(opened.domain, opened.hand, passed)), passedOnDigest(opened.domain, opened.hand, passed));
  const list = [...beside, ...proof.statements];
  const shake: Shake = { nextKey, payee: terms.payee, claimBps: passed.claimBps, nextClaimBps: terms.nextClaimBps, dataHash: dataHashOf(list) };
  const keySig = await signShake(opened.linkKey, opened.domain, opened.hand, shake);
  const signedShakes = [...opened.signedShakes, { shake, keySig }];
  const carried: Attachments = {
    statements: [...(attachments.statements ?? []), list],
    texts: [...(attachments.texts ?? []), ...(terms.texts ?? []), ...(proof.text === undefined ? [] : [proof.text])],
  };
  const link = await encodeLive({ domain: opened.domain, hand: opened.hand, signedShakes, seed, attachments: carried }, options);
  return { link, seed };
}
