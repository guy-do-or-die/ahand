import { concat, hexToBytes, size, slice, stringToHex, toHex, type Hex } from "viem";

/**
 * Transaction attribution by ERC-8021 (Base's Builder Codes). A few bytes after a call's data
 * name the application it came through; Base's indexers read them from the end of a
 * transaction's input (or of an ERC-4337 operation's call data) and count the transaction for
 * that application on base.dev. Core never reads them: its entry points decode their arguments
 * and ignore what follows, so the same call does the same thing with or without them, and every
 * signature stays as it was.
 *
 * Schema 0, read from the end:
 *
 *   codes (ASCII, joined by ",") | codes length (1 byte) | schema id 0x00 | 0x8021 × 8
 *
 * aHand's own code is public by design: it is in every tagged transaction on the chain.
 */

/** aHand's Builder Code, registered on base.dev. Every transaction to Core is aHand's, whoever builds it. */
export const AHAND_BUILDER_CODE = "bc_d0zjyt8j";

/**
 * The 16 bytes that end every ERC-8021 suffix: the standard's own number, 0x8021, eight times.
 * The ERC fixes them so that a reader can tell a suffix from the end of ordinary calldata.
 */
export const ERC8021_MARKER: Hex = `0x${"8021".repeat(8)}`;

/** Schema 0: the codes alone, as ASCII. */
const SCHEMA_CODES = 0;

/** Printable ASCII without the comma that joins codes. */
const CODE = /^[\x21-\x2b\x2d-\x7e]+$/;

/**
 * Which codes a transaction carries:
 *
 *   undefined          aHand's code alone (the default)
 *   false              none: no suffix at all
 *   { codes: [...] }   those codes, then aHand's (an application built on aHand counts for both)
 */
export type Attribution = false | { codes?: readonly string[] };

/** The codes an `Attribution` stands for, aHand's last and never twice. */
export function attributionCodes(attribution?: Attribution): string[] {
  if (attribution === false) return [];
  const theirs = (attribution?.codes ?? []).filter((code) => code !== AHAND_BUILDER_CODE);
  return [...theirs, AHAND_BUILDER_CODE];
}

/** The ERC-8021 schema-0 suffix for these codes. Throws for no codes, a code with a comma or a space, or more than 255 bytes of codes. */
export function dataSuffix(codes: readonly string[]): Hex {
  if (codes.length === 0) throw new RangeError("a suffix names at least one code");
  for (const code of codes) if (!CODE.test(code)) throw new RangeError(`not a code: ${JSON.stringify(code)}`);
  const joined = stringToHex(codes.join(","));
  const length = size(joined);
  if (length > 255) throw new RangeError("the codes take more than 255 bytes");
  return concat([joined, toHex(length, { size: 1 }), toHex(SCHEMA_CODES, { size: 1 }), ERC8021_MARKER]);
}

/** The suffix an `Attribution` stands for, or undefined for `false`. */
export function attributionSuffix(attribution?: Attribution): Hex | undefined {
  const codes = attributionCodes(attribution);
  return codes.length === 0 ? undefined : dataSuffix(codes);
}

/**
 * The codes at the end of a transaction's input, or undefined when it ends with no schema-0
 * suffix. Reads only the end: whatever comes before is left to whoever decodes the call.
 */
export function codesOf(input: Hex): string[] | undefined {
  const total = size(input);
  if (total < 18 || slice(input, total - 16).toLowerCase() !== ERC8021_MARKER) return undefined;
  const bytes = hexToBytes(input);
  if (bytes[total - 17] !== SCHEMA_CODES) return undefined;
  const length = bytes[total - 18]!;
  if (length === 0 || length > total - 18) return undefined;
  const text = new TextDecoder().decode(bytes.subarray(total - 18 - length, total - 18));
  const codes = text.split(",");
  return codes.every((code) => CODE.test(code)) ? codes : undefined;
}
