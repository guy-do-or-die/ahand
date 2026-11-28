import { bytesToHex, concat, keccak256, size, stringToHex, type Hex } from "viem";

import { dataHashOf, isDataOf, normalizeText, type Statement } from "./data.js";

/**
 * A helper's words under the Give's own `dataHash`, sealed with a salt that enters the hash of the
 * words themselves:
 *
 *   answer   = keccak256(salt ‖ utf8(words))          salt: 32 random bytes, fresh for every Give
 *   dataHash = dataHashOf([{ name: "answer", value: answer }])           (aHand.data/1, data.ts)
 *
 * Both signatures cover the Give, so the words are fixed the moment the giver confirms; at the
 * thanks the `dataHash` reaches the chain in the `Given` event. A bare `keccak256(words)` there
 * would give a short answer away (a phone number, a street, "yes") to anyone who hashes guesses,
 * and the same words on two Hands would show as the same hash. The salt is inside the hashed bytes,
 * not a statement beside them, so a reader shown the list (a plugin's contract, say) learns nothing
 * of the words: it sees one 32-byte value and no salt.
 *
 * The salt stays with the helper: keep it beside the words in the helper's own record, and send
 * the words without it. Whoever holds the salt can prove the helper's words to anyone, so it is the
 * helper's to show: when an answer names a third person, the asker should not be able to prove it.
 * A missing or swapped salt only makes the check fail; to open the signed hash to other words would
 * take a keccak256 preimage.
 *
 * Every Give an app writes takes this form, empty words included (`answerData("")`): a `dataHash`
 * of zero would tell the chain that the helper wrote nothing.
 *
 * This is an agreement of applications and readers, like the rest of `dataHash`. Core never reads
 * it. Another arrangement of the same words is another statement name, never a new meaning of this
 * one.
 */

/** The statement's name in the Give's list. */
export const ANSWER_STATEMENT = "answer";

/** The salt's length in bytes. */
export const ANSWER_SALT_BYTES = 32;

/** A fresh salt for one Give. */
export function answerSalt(): Hex {
  return bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(ANSWER_SALT_BYTES)));
}

function checkedSalt(salt: Hex): Hex {
  if (!/^0x[0-9a-fA-F]*$/.test(salt) || size(salt) !== ANSWER_SALT_BYTES) throw new Error(`an answer's salt is ${ANSWER_SALT_BYTES} bytes`);
  return salt.toLowerCase() as Hex;
}

/**
 * The statement's value: the hash of the salt and then the words' bytes. The words are hashed in
 * the form everyone sees them (`normalizeText`), whatever the device they were typed on.
 */
export function answerValue(words: string, salt: Hex): Hex {
  return keccak256(concat([checkedSalt(salt), stringToHex(normalizeText(words))]));
}

/** What a giver puts in the Give, and what the giver keeps. */
export interface AnswerData {
  /** The Give's `dataHash`. */
  dataHash: Hex;
  /** The one statement behind it. */
  statements: Statement[];
  /** The words as hashed, normalised: the bytes the asker is sent and a check is given. */
  words: string;
  /** The salt: the giver keeps it and does not send it; shown with the words, it proves them. */
  salt: Hex;
}

/** The Give's `dataHash` for `words`, under `salt` or a fresh one. */
export function answerData(words: string, salt: Hex = answerSalt()): AnswerData {
  const hashed = normalizeText(words);
  const checked = checkedSalt(salt);
  const statements: Statement[] = [{ name: ANSWER_STATEMENT, value: answerValue(hashed, checked) }];
  return { dataHash: dataHashOf(statements), statements, words: hashed, salt: checked };
}

/**
 * Whether `words` under `salt` are what the Give's `dataHash` stands for. Never throws: a salt of
 * the wrong length, or words that are not these, are simply not the answer.
 */
export function isAnswerOf(dataHash: Hex, words: string, salt: Hex): boolean {
  try {
    return isDataOf(dataHash, answerData(words, salt).statements);
  } catch {
    return false;
  }
}
