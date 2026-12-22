import { encodeFunctionData, isErc6492Signature, parseAbi, parseErc6492Signature, size, slice, type Address, type Hex } from "viem";
import { verifyHash } from "viem/actions";

import type { PublicClient } from "./client.js";
import { signGiveWithWallet, toCoreSignature, type GiveSigner } from "./sign.js";
import type { Eip712Domain, Give, Hand } from "./types.js";
import type { AskSignerCode } from "./verify.js";

/**
 * What kind of account signs, and what to do with its signature.
 *
 *   key        no code: a plain key; Core takes its signature only in the 65-byte form
 *   delegated  EIP-7702: code that is 0xef0100 and an address; the key still signs for itself
 *   code       a contract (a smart account): Core asks its code (ERC-1271)
 *
 * An account that is not deployed yet has no code, so it reads as `key` here; its wallet answers
 * with an ERC-6492 wrapper, which `isErc6492` tells apart.
 */
export type WalletKind = "key" | "delegated" | "code";

/** The EIP-7702 delegation marker: code 0xef0100 followed by the 20-byte delegate. */
export const DELEGATION_MARKER = "0xef0100";

/** Asks the chain what stands at an address, so `signGive` knows which form its signature takes. */
export async function walletKind(client: PublicClient, address: Address): Promise<WalletKind> {
  const code = await client.getCode({ address });
  if (code === undefined || code === "0x") return "key";
  if (code.toLowerCase().startsWith(DELEGATION_MARKER) && size(code) === 23) return "delegated";
  return "code";
}

/** Whether a signature is wrapped per ERC-6492 (an account that is not deployed yet). */
export function isErc6492(signature: Hex): boolean {
  return isErc6492Signature(signature);
}

/** viem's parser: the factory, its data and the inner signature; undefined for a plain signature. */
export function unwrapErc6492(signature: Hex): { factory: Address; factoryData: Hex; signature: Hex } | undefined {
  if (!isErc6492Signature(signature)) return undefined;
  const parsed = parseErc6492Signature(signature);
  if (parsed.address === undefined || parsed.data === undefined) return undefined;
  return { factory: parsed.address, factoryData: parsed.data, signature: parsed.signature };
}

const ERC1271 = parseAbi(["function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)"]);
/** ERC-1271's yes as Core reads it: the whole word. */
const ERC1271_YES = `0x1626ba7e${"00".repeat(28)}`;
/** What nodes say when the called code itself failed, whatever code they give the error. */
const CODE_FAILED = /revert|opcode|out ?of ?gas|stack ?(?:under|over)flow|jump destination|EVM error/i;

/** Whether a call failed in the account's code, and not on the way to it. */
function failedInCode(error: unknown): boolean {
  const seen = new Set<unknown>();
  for (let node: unknown = error; node && typeof node === "object" && !seen.has(node); node = (node as { cause?: unknown }).cause) {
    seen.add(node);
    const { name, code, details } = node as { name?: unknown; code?: unknown; details?: unknown };
    if (name === "ExecutionRevertedError" || code === 3 || (typeof code === "number" && typeof details === "string" && CODE_FAILED.test(details))) return true;
  }
  return false;
}

/**
 * The question the SDK's offline `checkGive` asks when the signer's own key did not sign: what the
 * account's code says about the signature. An account with code is asked by ERC-1271 as Core asks it,
 * and nothing else counts: a key's signature in a form Core does not take (the higher s, a `v` from 0)
 * is not accepted for an account that delegates its code. An account that is not deployed yet is asked
 * by ERC-6492, with viem's `verifyHash` (one `eth_call` that deploys it in simulation first). A plain
 * signature for an address without code is refused, as Core refuses it: there is no code to ask.
 *
 * A yes for a wrapped signature means the account will accept it once it exists; Core itself does
 * not unwrap, so the thank sends the account's setup call first, through the forwarder
 * (`setupCall`).
 */
export function askSigner(client: PublicClient): AskSignerCode {
  return async (signer, hash, signature) => {
    // A refusal by the account is `false`; a network that does not answer throws, so that it is
    // said as "can't reach the network" and never as a bad signature.
    if (isErc6492Signature(signature)) return verifyHash(client, { address: signer, hash, signature });
    const code = await client.getCode({ address: signer });
    if (code === undefined || code === "0x") return false;
    try {
      const { data } = await client.call({ to: signer, data: encodeFunctionData({ abi: ERC1271, functionName: "isValidSignature", args: [hash, signature] }) });
      return data !== undefined && size(data) >= 32 && slice(data, 0, 32) === ERC1271_YES;
    } catch (error) {
      if (failedInCode(error)) return false;
      throw error;
    }
  };
}

/**
 * Asks the giver's wallet to sign a Give. For a key or a delegated account the answer is brought
 * to Core's 65-byte form; an ERC-6492 wrapper or a contract's own signature is returned as it came.
 */
export async function signGive(
  signer: GiveSigner,
  kind: WalletKind,
  domain: Eip712Domain,
  hand: Hand,
  give: Give,
): Promise<Hex> {
  const signature = await signGiveWithWallet(signer, domain, hand, give);
  if (kind === "code" || isErc6492Signature(signature)) return signature;
  const length = size(signature);
  if (length !== 64 && length !== 65) return signature;
  try {
    return toCoreSignature(signature);
  } catch {
    // 64 or 65 bytes that are not a key's signature: a contract's format, for its code to judge.
    return signature;
  }
}
