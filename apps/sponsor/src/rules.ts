import { aHandCoreAbi } from "@ahand/abi";
import { decodeFunctionData, encodeFunctionData, isAddressEqual, isHex, parseAbi, size, slice, type Address, type Hex, type SignedAuthorization } from "viem";
import type { UserOperation } from "viem/account-abstraction";

/**
 * What aHand pays the gas of, told from the operation alone (docs/sponsor.md): one call of the
 * person's own account to Core, either `raise` with no reward or `thank`. Whether the thanked Hand
 * has no reward is on the chain (chain.ts). Nothing else passes: no other contract, no ether, no
 * second call, no paymaster and no fee of the operation's own.
 */

/** The account's `execute`, as Simple7702Account has it. */
export const EXECUTE = parseAbi(["function execute(address target, uint256 value, bytes data)"]);

/**
 * The most the call may use, by what it is: the app asks some 220 000 for a raise, and for a thanks some
 * 200 000 and 65 000 more for each pass. What an operation may use is what it can make the server pay,
 * whatever it does in the end, so the room above that is small.
 */
export const RAISE_GAS = 300_000n;
export const THANK_GAS = 400_000n;
export const PASS_GAS = 70_000n;
export const MAX_CALL_GAS = 1_500_000n;
export const thankGas = (passes: number) => {
  const gas = THANK_GAS + PASS_GAS * BigInt(passes);
  return gas < MAX_CALL_GAS ? gas : MAX_CALL_GAS;
};
/** The most the signature's check may use; it takes some 30 000. */
export const MAX_VERIFICATION_GAS = 100_000n;
/** The longest call data taken, in bytes: a thanks of some twenty passes. */
export const MAX_CALL_DATA = 8_192;
/** The longest tail after the call: a Builder Code (ERC-8021), which Base's indexers read there. */
export const MAX_SUFFIX = 64;

export type SponsoredOp = UserOperation<"0.8"> & { authorization?: SignedAuthorization };
export type Paid = { action: "raise" } | { action: "thank"; handId: bigint };

const OP_FIELDS = new Set(["sender", "nonce", "callData", "callGasLimit", "verificationGasLimit", "preVerificationGas", "maxFeePerGas", "maxPriorityFeePerGas", "signature", "factory", "factoryData", "eip7702Auth"]);
const AUTH_FIELDS = new Set(["address", "chainId", "nonce", "r", "s", "yParity"]);

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isAddress = (value: unknown): value is Address => typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value);
const isWord = (value: unknown): value is Hex => typeof value === "string" && /^0x[0-9a-fA-F]{64}$/.test(value);
const isBytes = (value: unknown): value is Hex => isHex(value, { strict: true }) && value.length % 2 === 0;

/** A JSON-RPC quantity, no longer than 32 bytes. */
function quantity(value: unknown): bigint | undefined {
  return typeof value === "string" && /^0x[0-9a-fA-F]{1,64}$/.test(value) ? BigInt(value) : undefined;
}

function readAuthorization(value: unknown): SignedAuthorization | undefined {
  if (!isObject(value) || Object.keys(value).some((key) => !AUTH_FIELDS.has(key))) return undefined;
  const [chainId, nonce, yParity] = [quantity(value.chainId), quantity(value.nonce), quantity(value.yParity)];
  if (!isAddress(value.address) || !isWord(value.r) || !isWord(value.s)) return undefined;
  if (chainId === undefined || nonce === undefined || yParity === undefined || yParity > 1n) return undefined;
  if (chainId > BigInt(Number.MAX_SAFE_INTEGER) || nonce > BigInt(Number.MAX_SAFE_INTEGER)) return undefined;
  return { address: value.address, chainId: Number(chainId), nonce: Number(nonce), r: value.r, s: value.s, yParity: Number(yParity) };
}

/** An operation as `eth_sendUserOperation` carries it, or undefined when it holds anything this server does not read. */
export function readOp(value: unknown): SponsoredOp | undefined {
  if (!isObject(value) || Object.keys(value).some((key) => !OP_FIELDS.has(key))) return undefined;
  const { sender, callData, signature, factory, factoryData } = value;
  const nonce = quantity(value.nonce);
  const callGasLimit = quantity(value.callGasLimit);
  const verificationGasLimit = quantity(value.verificationGasLimit);
  const preVerificationGas = quantity(value.preVerificationGas);
  const maxFeePerGas = quantity(value.maxFeePerGas);
  const maxPriorityFeePerGas = quantity(value.maxPriorityFeePerGas);
  if (!isAddress(sender) || !isBytes(callData) || !isBytes(signature)) return undefined;
  if (nonce === undefined || callGasLimit === undefined || verificationGasLimit === undefined) return undefined;
  if (preVerificationGas === undefined || maxFeePerGas === undefined || maxPriorityFeePerGas === undefined) return undefined;
  const first = value.eip7702Auth !== undefined || factory !== undefined || factoryData !== undefined;
  const authorization = readAuthorization(value.eip7702Auth);
  // A first operation carries its delegation and EntryPoint's mark for it, and any other neither.
  if (first && (!authorization || factory !== "0x7702" || (factoryData !== undefined && factoryData !== "0x"))) return undefined;
  return {
    sender,
    nonce,
    callData,
    callGasLimit,
    verificationGasLimit,
    preVerificationGas,
    maxFeePerGas,
    maxPriorityFeePerGas,
    signature,
    ...(authorization ? { authorization, factory: "0x7702" as Address, factoryData: "0x" as Hex } : {}),
  };
}

/** What the operation does, when it is something aHand pays for; else why not. */
export function paidFor(op: SponsoredOp, core: Address): Paid | { refused: string } {
  if (op.maxFeePerGas !== 0n || op.maxPriorityFeePerGas !== 0n || op.preVerificationGas !== 0n) return { refused: "the operation names a fee of its own" };
  // EntryPoint keeps a nonce for each key: with key 0 alone, an operation is one of a line.
  if (op.nonce >> 64n !== 0n) return { refused: "the nonce has a key" };
  if (op.verificationGasLimit > MAX_VERIFICATION_GAS) return { refused: "the gas limits are too high" };
  if (size(op.signature) !== 65) return { refused: "the signature is not a plain key's" };
  if (size(op.callData) > MAX_CALL_DATA) return { refused: "the call is too long" };
  let target: Address, value: bigint, data: Hex;
  try {
    [target, value, data] = decodeFunctionData({ abi: EXECUTE, data: op.callData }).args;
  } catch {
    return { refused: "not one call of the account" };
  }
  // The same bytes again, so nothing hides in a loose encoding, and after them a Builder Code at most.
  const plain = encodeFunctionData({ abi: EXECUTE, functionName: "execute", args: [target, value, data] });
  if (!op.callData.toLowerCase().startsWith(plain) || size(op.callData) - size(plain) > MAX_SUFFIX) return { refused: "not one call of the account" };
  if (!isAddressEqual(target, core)) return { refused: "not a call to Core" };
  if (value !== 0n) return { refused: "the call sends ether" };
  if (size(data) < 4) return { refused: "not a raise or a thanks" };
  let call;
  try {
    call = decodeFunctionData({ abi: aHandCoreAbi, data });
  } catch {
    return { refused: "not a raise or a thanks" };
  }
  if (call.functionName !== "raise" && call.functionName !== "thank") return { refused: "not a raise or a thanks" };
  if (encodeFunctionData({ abi: aHandCoreAbi, functionName: call.functionName, args: call.args } as never) !== data.toLowerCase()) return { refused: "a loose encoding" };
  if (op.callGasLimit > (call.functionName === "raise" ? RAISE_GAS : thankGas(call.args[1].length))) return { refused: "the gas limits are too high" };
  if (call.functionName === "raise") return call.args[1] === 0n ? { action: "raise" } : { refused: "the Hand has a reward" };
  return { action: "thank", handId: call.args[0] };
}

/** The first bytes of an address's code that delegates it (EIP-7702). */
export const DELEGATED = "0xef0100";

/** Whether `code` is a delegation to `implementation`. */
export function delegatedTo(code: Hex | undefined, implementation: Address): boolean {
  return code !== undefined && size(code) === 23 && slice(code, 0, 3) === DELEGATED && isAddressEqual(slice(code, 3), implementation);
}
