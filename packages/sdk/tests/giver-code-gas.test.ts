import { describe, expect, it } from "vitest";
import { encodeFunctionData, hexToBytes, parseAbi, zeroHash, type Address, type Hex, type PublicClient } from "viem";

import { THANK_GAS_PRAGUE, digest, domain, domainSeparator, giveHash, giverCodeGasOf, setupCall, type AccountSetup, type Hand, type SignedGive } from "../src/index.js";

/**
 * What a giver's code adds to a thank, as `giverCodeGasOf` measures it from the chain's answers.
 * The chain here is a stub: it answers `getCode` and `estimateGas` with the numbers each case
 * gives, so the arithmetic is checked to the gas; safe-giver.test.ts checks it against a real Safe.
 */

const address = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const CORE = address(0xc0de);
const SIGNER = address(0x5afe);
const on = domain(31_337, CORE);
const hand: Hand = { handId: 7n, raiser: address(0xa1), token: address(0x70), payoutGasK: 200, minClaimBps: 0, rootKey: address(0x400), dataHash: zeroHash };
/** Two owners' signatures of a Safe: 130 bytes, none of them zero. */
const SAFE_SIG = `0x${"ab".repeat(130)}` as Hex;
const signedGive = (giverSig: Hex): SignedGive => ({
  give: { signer: SIGNER, payee: SIGNER, claimBps: 10_000, routeHash: zeroHash, dataHash: zeroHash },
  keySig: `0x${"11".repeat(65)}`,
  giverSig,
});

/** The call Core makes to the giver's code, as the SDK must estimate it. */
const isValidCall = (giverSig: Hex) =>
  encodeFunctionData({
    abi: parseAbi(["function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)"]),
    functionName: "isValidSignature",
    args: [digest(domainSeparator(on), giveHash(hand, signedGive(giverSig).give)), giverSig],
  });

/** What a transaction pays for these bytes of calldata: 4 for a zero byte, 16 for any other. */
const calldataGas = (data: Hex) => hexToBytes(data).reduce((gas, byte) => gas + (byte === 0 ? 4 : 16), 0);

function stubChain(code: Hex, estimate: (call: { to: Address; data: Hex }) => bigint) {
  const asked: { to: Address; data: Hex }[] = [];
  const client = {
    getCode: async () => (code === "0x" ? undefined : code),
    estimateGas: async (call: { to: Address; data: Hex }) => {
      asked.push(call);
      return estimate(call);
    },
  } as unknown as PublicClient;
  return { client, asked };
}

/** Runtime code of some contract: not 23 bytes, so Core asks it without trying a key first. */
const CONTRACT_CODE = `0x${"60".repeat(171)}` as Hex;
const DELEGATION = `0xef0100${"29fcb43b46531bca003ddc8fcb67ffe91900c762"}` as Hex;

describe("what a giver's code adds to a thank", () => {
  it("leaves out what the thank pays already: the call's own calldata, and the key's check Core skips for code", async () => {
    const data = isValidCall(SAFE_SIG);
    const { client, asked } = stubChain(CONTRACT_CODE, () => 21_000n + BigInt(calldataGas(data)) + 30_000n);
    const counted = await giverCodeGasOf(client, on, hand, signedGive(SAFE_SIG));
    expect(asked).toEqual([{ to: SIGNER, data }]);
    // Of the calldata only one gas a byte stays, for Core to copy the call into its memory.
    const words = Math.ceil(hexToBytes(data).length / 32);
    expect(counted).toBe(30_000 + 32 * words - THANK_GAS_PRAGUE.keyCheck);
  });

  it("takes the key's check from the rules it is given", async () => {
    const data = isValidCall(SAFE_SIG);
    const { client } = stubChain(CONTRACT_CODE, () => 21_000n + BigInt(calldataGas(data)) + 30_000n);
    const words = Math.ceil(hexToBytes(data).length / 32);
    const counted = await giverCodeGasOf(client, on, hand, signedGive(SAFE_SIG), undefined, { ...THANK_GAS_PRAGUE, keyCheck: 1_000 });
    expect(counted).toBe(30_000 + 32 * words - 1_000);
  });

  it("is never below zero: code that answers for less than the key's check costs the thank no more than a key", async () => {
    const data = isValidCall(SAFE_SIG);
    const { client } = stubChain(CONTRACT_CODE, () => 21_000n + BigInt(calldataGas(data)) + 200n);
    expect(await giverCodeGasOf(client, on, hand, signedGive(SAFE_SIG))).toBe(0);
  });

  it("counts a long signature's copy into Core's memory, whatever its bytes", async () => {
    const zeros = `0x${"00".repeat(4_096)}` as Hex;
    const data = isValidCall(zeros);
    const { client } = stubChain(CONTRACT_CODE, () => 21_000n + BigInt(calldataGas(data)) + 30_000n);
    const words = Math.ceil(hexToBytes(data).length / 32);
    expect(await giverCodeGasOf(client, on, hand, signedGive(zeros))).toBe(30_000 + 32 * words - THANK_GAS_PRAGUE.keyCheck);
  });

  it("counts the whole estimate for an account with an EIP-7702 delegation whose key did not sign: Core tries the key first", async () => {
    const { client } = stubChain(DELEGATION, () => 75_000n);
    expect(await giverCodeGasOf(client, on, hand, signedGive(SAFE_SIG))).toBe(75_000 - 21_000);
  });

  it("counts the whole estimate for any other code of 23 bytes: Core reads it for a delegation first", async () => {
    const { client } = stubChain(`0x${"60".repeat(23)}`, () => 75_000n);
    expect(await giverCodeGasOf(client, on, hand, signedGive(SAFE_SIG))).toBe(75_000 - 21_000);
  });

  it("is nothing for an address without code", async () => {
    const { client, asked } = stubChain("0x", () => 75_000n);
    expect(await giverCodeGasOf(client, on, hand, signedGive(SAFE_SIG))).toBe(0);
    expect(asked).toEqual([]);
  });

  it("measures an account not set up yet through the forwarder, less its setup alone, as before", async () => {
    const setup: AccountSetup = { forwarder: address(0xf0), factory: address(0xfac), factoryData: "0x1234" };
    const alone = setupCall(setup).data;
    const { client } = stubChain("0x", ({ data }) => (data === alone ? 300_000n : 360_000n));
    expect(await giverCodeGasOf(client, on, hand, signedGive(SAFE_SIG), setup)).toBe(60_000);
  });
});
