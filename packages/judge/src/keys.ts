/**
 * The verifier's keys.
 *
 * - K (EVM) and N (Nostr) are drawn at random when the process starts and live only in its memory:
 *   no file, no KMS key, no environment variable. A new image, or the same one restarted, has new
 *   keys, so it cannot read answers sealed to the old ones (READER.md §7.2).
 * - J_id is the gas key: read once from the encrypted environment (`JUDGE_ID_KEY`), then the
 *   variable is removed from this process's environment. It decrypts nothing and signs no verdict.
 *
 * K signs: the EIP-712 `Held` and `Award` of the guard's domain, every HTTP body, and the
 * `ahand.instance` record. The quote binds K, N and J_id through `reportData`.
 */
import { createHash } from "node:crypto";

import { bytesToHex, hexToBytes } from "nostr-tools/utils";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import {
  encodeAbiParameters,
  isHex,
  keccak256,
  recoverMessageAddress,
  toBytes,
  type Address,
  type Hex,
  type LocalAccount,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import { INSTANCE_SIG_TAG, REPORT_DATA_TAG } from "./api.ts";

/* ------------------------------------------------------------------ EIP-712 */

export const GUARD_DOMAIN_NAME = "aHand";
export const GUARD_DOMAIN_VERSION = "guard/1";

export function guardDomain(chainId: number, guard: Address) {
  return { name: GUARD_DOMAIN_NAME, version: GUARD_DOMAIN_VERSION, chainId, verifyingContract: guard } as const;
}

export const PICK_TYPES = {
  Pick: [
    { name: "handId", type: "uint256" },
    { name: "giveHash", type: "bytes32" },
    { name: "cardsHash", type: "bytes32" },
  ],
} as const;

export const AWARD_TYPES = {
  Award: [
    { name: "handId", type: "uint256" },
    { name: "giveHash", type: "bytes32" },
    { name: "cardsHash", type: "bytes32" },
  ],
} as const;

export const HELD_TYPES = {
  Held: [
    { name: "handId", type: "uint256" },
    { name: "giveHash", type: "bytes32" },
    { name: "seq", type: "uint64" },
    { name: "baseBlock", type: "uint64" },
  ],
} as const;

/* -------------------------------------------------------------------- keys */

export interface JudgeKeys {
  /** K: the instance's EVM key, in RAM only. */
  k: LocalAccount;
  /** N: the instance's Nostr secret (32 bytes hex, no prefix), in RAM only. */
  nSecret: string;
  /** N's x-only public key, 0x-prefixed. */
  n: Hex;
  /** J_id: the gas key, from the encrypted environment. */
  jid: LocalAccount;
}

/** Draws K and N, and takes J_id from `JUDGE_ID_KEY`, which is then removed from the environment. */
export function makeKeys(env: Record<string, string | undefined> = process.env): JudgeKeys {
  const raw = env.JUDGE_ID_KEY;
  if (!raw || !isHex(raw) || raw.length !== 66) throw Object.assign(new Error("JUDGE_ID_KEY"), { code: "E_CONFIG" });
  const jid = privateKeyToAccount(raw);
  delete env.JUDGE_ID_KEY;
  return keysWith(jid);
}

/** Fresh K and N around a given J_id (tests, the stand). */
export function keysWith(jid: LocalAccount): JudgeKeys {
  const k = privateKeyToAccount(generatePrivateKey());
  const sk = generateSecretKey();
  return { k, nSecret: bytesToHex(sk), n: `0x${getPublicKey(sk)}`, jid };
}

/* ----------------------------------------------------------- quote binding */

export const REPORT_TAG = REPORT_DATA_TAG;

/** The quote's 64 bytes of report data: sha256("ahand-judge/v1" ‖ K(20) ‖ N(32) ‖ J_id(20)) ‖ nonce(32). */
export function reportData(k: Address, n: Hex, jid: Address, nonce: Hex): Uint8Array {
  const nonceBytes = hexToBytes(nonce.replace(/^0x/, ""));
  if (nonceBytes.length !== 32) throw Object.assign(new Error("nonce"), { code: "BAD_NONCE" });
  const h = createHash("sha256")
    .update(new TextEncoder().encode(REPORT_TAG))
    .update(toBytes(k))
    .update(toBytes(n))
    .update(toBytes(jid))
    .digest();
  const out = new Uint8Array(64);
  out.set(h, 0);
  out.set(nonceBytes, 32);
  return out;
}

/* ---------------------------------------------------------- instance record */

/** The 32 bytes K signs for `ahand.instance`: keccak256(abi.encode(INSTANCE_SIG_TAG, K, N, boot)). */
export function instanceDigest(k: Address, n: Hex, boot: bigint): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "string" }, { type: "address" }, { type: "bytes32" }, { type: "uint64" }],
      [INSTANCE_SIG_TAG, k, n, boot],
    ),
  );
}

/** The whole `ahand.instance` value: `K=<address>;N=<0x hex>;boot=<Base block>;sig=<0x 65 bytes>`. */
export async function instanceRecord(keys: JudgeKeys, boot: bigint): Promise<string> {
  const sig = await keys.k.signMessage({ message: { raw: instanceDigest(keys.k.address, keys.n, boot) } });
  return `K=${keys.k.address};N=${keys.n.toLowerCase()};boot=${boot};sig=${sig}`;
}

/** Reads an `ahand.instance` value and checks that K signed it; undefined if not. */
export async function readInstanceRecord(value: string): Promise<{ k: Address; n: Hex; boot: bigint } | undefined> {
  const m = /^K=(0x[0-9a-fA-F]{40});N=(0x[0-9a-f]{64});boot=([0-9]{1,20});sig=(0x[0-9a-fA-F]{130})$/.exec(value);
  if (!m) return undefined;
  const [, k, n, boot, sig] = m;
  const signer = await recoverMessageAddress({ message: { raw: instanceDigest(k as Address, n as Hex, BigInt(boot)) }, signature: sig as Hex });
  if (signer.toLowerCase() !== k.toLowerCase()) return undefined;
  return { k: k as Address, n: n as Hex, boot: BigInt(boot) };
}

/* ------------------------------------------------------------- body seals */

/** A signed answer (api.ts `Signed`): `body` is the JSON text, `sig` K's EIP-191 personal_sign over that string. */
export async function signed(keys: JudgeKeys, value: unknown): Promise<{ body: string; sig: Hex }> {
  const body = JSON.stringify(value);
  return { body, sig: await keys.k.signMessage({ message: body }) };
}

/** Who signed a body (client side and tests). */
export function bodySigner(body: string, sig: Hex): Promise<Address> {
  return recoverMessageAddress({ message: body, signature: sig });
}
