import { bytesToHex, concatBytes, getAddress, hashTypedData, hexToBytes, recoverTypedDataAddress, stringToBytes, type Address, type Hex } from "viem";
import { privateKeyToAccount, privateKeyToAddress } from "viem/accounts";
import { createSiweMessage, parseSiweMessage, validateSiweMessage } from "viem/siwe";
import { describe, expect, it } from "vitest";

import {
  KEY_FILE_TAG,
  copySecretsOf,
  keysText,
  masterOfText,
  movedKeysOf,
  movedSignerOf,
  movedText,
  saidMoved,
  handCopyKeys,
  KEYS_PURPOSE,
  keyFileLine,
  masterOfOwnSecret,
  newOwnSecret,
  passkeyIsFor,
  passkeySaltOf,
  passkeyUserOf,
  readKeyFile,
  NotAKeySignatureError,
  inboxSecretOf,
  postSecretOf,
  keysMarkOf,
  earlierStoreKeyOf,
  storeKeyOf,
  keysTypedData,
  masterOf,
  matchRoot,
  newBook,
  rootKeyOf,
  rootSeedOf,
} from "../src/keys.js";
import { keyOfSeed } from "../src/link.js";

// anvil's first two public test keys: never a real key.
const raiser = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
const other = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f37c4bb5a3ff9d");
const core: Address = getAddress("0x62b211df8cee1b1b30e2bc0e265dd22238c78251");
const book: Hex = "0x0123456789abcdef";

async function signatureOf(account = raiser, chainId = 8453): Promise<Hex> {
  return account.signTypedData(keysTypedData(chainId, core, account.address));
}

/** What `signatureOf` signed, for `masterOf`. */
const message = (account = raiser, chainId = 8453) => ({ chainId, core, raiser: account.address });

/** RFC 5869 HKDF-SHA256 in one call, by WebCrypto's own HKDF: the reference the two-step code must equal. */
async function webCryptoHkdf(ikm: Uint8Array, salt: string, info: Uint8Array, length: number): Promise<Hex> {
  // WebCrypto takes bytes over an ArrayBuffer; a copy gives exactly that.
  const bytes = (view: Uint8Array) => new Uint8Array(view);
  const key = await crypto.subtle.importKey("raw", bytes(ikm), "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: bytes(stringToBytes(salt)), info: bytes(info) }, key, length * 8);
  return bytesToHex(new Uint8Array(bits));
}

const infoOf = (label: string, n: number) => concatBytes([stringToBytes(label), hexToBytes(book), new Uint8Array([0, 0, n >> 8, n & 0xff])]);

describe("the keys message", () => {
  it("is EIP-712 under its own domain, with the warning as its words", async () => {
    const typed = keysTypedData(8453, core, raiser.address);
    expect(typed.domain).toEqual({ name: "aHand keys", version: "1", chainId: 8453, verifyingContract: core });
    expect(typed.primaryType).toBe("Keys");
    expect(typed.message).toEqual({ purpose: KEYS_PURPOSE, raiser: raiser.address });
    expect(KEYS_PURPOSE).toBe("Rebuilds my aHand links and opens replies to me. I sign this only on a site I trust.");
    const signature = await signatureOf();
    expect(await recoverTypedDataAddress({ ...typed, signature })).toBe(raiser.address);
  });

  it("differs by chain, Core and raiser", () => {
    const base = hashTypedData(keysTypedData(8453, core, raiser.address));
    expect(hashTypedData(keysTypedData(1, core, raiser.address))).not.toBe(base);
    expect(hashTypedData(keysTypedData(8453, raiser.address, raiser.address))).not.toBe(base);
    expect(hashTypedData(keysTypedData(8453, core, other.address))).not.toBe(base);
  });
});

describe("master, root seed and inbox secret", () => {
  it("are HKDF-SHA256 exactly: the same bytes as WebCrypto's HKDF in one call", async () => {
    const signature = await signatureOf();
    const master = await masterOf(signature, message());
    for (const n of [0, 1, 300]) {
      expect(await rootSeedOf(master, book, n)).toBe(await webCryptoHkdf(hexToBytes(signature), "aHand.keys/1", infoOf("aHand.root/1", n), 16));
      expect(await inboxSecretOf(master, book, n)).toBe(await webCryptoHkdf(hexToBytes(signature), "aHand.keys/1", infoOf("aHand.inbox/1", n), 32));
    }
  });

  it("the same signature, book and n give the same seed; another book or n another", async () => {
    const master = await masterOf(await signatureOf(), message());
    const again = await masterOf(await signatureOf(), message());
    expect(again).toBe(master);
    const seed = await rootSeedOf(master, book, 7);
    expect(seed).toMatch(/^0x[0-9a-f]{32}$/);
    expect(await rootSeedOf(again, book, 7)).toBe(seed);
    expect(await rootSeedOf(master, book, 8)).not.toBe(seed);
    expect(await rootSeedOf(master, "0x0123456789abcdee", 7)).not.toBe(seed);
    expect(await rootSeedOf(await masterOf(await signatureOf(other), message(other)), book, 7)).not.toBe(seed);
    expect(await rootSeedOf(await masterOf(await signatureOf(raiser, 1), message(raiser, 1)), book, 7)).not.toBe(seed);
  });

  it("the store key is HKDF-SHA256 with its own info: 32 bytes, the same for the same signature, unrelated to seeds and inbox secrets", async () => {
    const signature = await signatureOf();
    const master = await masterOf(signature, message());
    const key = await storeKeyOf(master);
    expect(key).toMatch(/^0x[0-9a-f]{64}$/);
    expect(key).toBe(await webCryptoHkdf(hexToBytes(signature), "aHand.keys/1", stringToBytes("aHand.store/1"), 32));
    expect(await storeKeyOf(await masterOf(await signatureOf(), message()))).toBe(key);
    expect(key).not.toBe(await inboxSecretOf(master, book, 0));
    expect(key.startsWith(await rootSeedOf(master, book, 0))).toBe(false);
    // Another account, or the same account on another chain, has another.
    expect(await storeKeyOf(await masterOf(await signatureOf(other), message(other)))).not.toBe(key);
    expect(await storeKeyOf(await masterOf(await signatureOf(raiser, 1), message(raiser, 1)))).not.toBe(key);
    await expect(storeKeyOf("0x1234")).rejects.toThrow(/32 bytes/);
    // What seals the earlier masters on a device is another key again.
    const copies = await earlierStoreKeyOf(master);
    expect(copies).toBe(await webCryptoHkdf(hexToBytes(signature), "aHand.keys/1", stringToBytes("aHand.store.earlier/1"), 32));
    expect(copies).not.toBe(key);
  });

  it("the mark is HKDF-SHA256 with its own info: 16 bytes, the same for the same signature, another for another, unrelated to any key", async () => {
    const signature = await signatureOf();
    const master = await masterOf(signature, message());
    const mark = await keysMarkOf(master);
    expect(mark).toMatch(/^0x[0-9a-f]{32}$/);
    expect(mark).toBe(await webCryptoHkdf(hexToBytes(signature), "aHand.keys/1", stringToBytes("aHand.mark/1"), 16));
    expect(await keysMarkOf(await masterOf(await signatureOf(), message()))).toBe(mark);
    expect((await storeKeyOf(master)).startsWith(mark)).toBe(false);
    expect((await inboxSecretOf(master, book, 0)).startsWith(mark)).toBe(false);
    expect(mark).not.toBe(await rootSeedOf(master, book, 0));
    expect(await keysMarkOf(await masterOf(await signatureOf(other), message(other)))).not.toBe(mark);
    expect(await keysMarkOf(await masterOf(await signatureOf(raiser, 1), message(raiser, 1)))).not.toBe(mark);
    await expect(keysMarkOf("0x1234")).rejects.toThrow(/32 bytes/);
  });

  it("postSecretOf is HKDF-SHA256 with its own info and the list's name, 32 bytes, and no other key of the Hand", async () => {
    const signature = await signatureOf();
    const master = await masterOf(signature, message());
    for (const n of [0, 1, 300]) {
      const secret = await postSecretOf(master, book, n, "bitsocial");
      expect(secret).toBe(await webCryptoHkdf(hexToBytes(signature), "aHand.keys/1", infoOf("aHand.post/1 bitsocial", n), 32));
      expect(secret).not.toBe(await inboxSecretOf(master, book, n));
      expect(secret).not.toBe(await postSecretOf(master, book, n + 1, "bitsocial"));
      expect(secret).not.toBe(await postSecretOf(master, book, n, "nostr"));
    }
    for (const list of ["", "Bitsocial", "a b", "1st", "a".repeat(33)]) await expect(postSecretOf(master, book, 0, list)).rejects.toThrow(/list's name/);
  });

  it("rootSeedOf and inboxSecretOf differ, and the inbox secret is 32 bytes", async () => {
    const master = await masterOf(await signatureOf(), message());
    const seed = await rootSeedOf(master, book, 0);
    const secret = await inboxSecretOf(master, book, 0);
    expect(secret).toMatch(/^0x[0-9a-f]{64}$/);
    expect(secret.startsWith(seed)).toBe(false);
    expect(secret).not.toBe(await inboxSecretOf(master, book, 1));
  });

  it("is the same whichever way a wallet writes a key's signature (v as 0/1, ERC-2098, high s)", async () => {
    const signature = await signatureOf();
    const master = await masterOf(signature, message());
    const v = parseInt(signature.slice(-2), 16);
    const zeroOne = (signature.slice(0, -2) + (v - 27).toString(16).padStart(2, "0")) as Hex;
    expect(await masterOf(zeroOne, message())).toBe(master);
    // ERC-2098: the top bit of s carries v.
    const s = BigInt(`0x${signature.slice(66, 130)}`) | (BigInt(v - 27) << 255n);
    const compact = `${signature.slice(0, 66)}${s.toString(16).padStart(64, "0")}` as Hex;
    expect(await masterOf(compact, message())).toBe(master);
  });

  it("takes only the raiser's own key's signature: never a smart account's, another key's or another message's", async () => {
    const signature = await signatureOf();
    // Not a key's signature: a Safe's pre-approved form, a fixed answer, a long ERC-1271 one.
    const preApproved = `0x${raiser.address.slice(2).toLowerCase().padStart(64, "0")}${"00".repeat(32)}01` as Hex;
    for (const answer of [preApproved, "0x01" as Hex, `0x${"ab".repeat(100)}` as Hex]) {
      await expect(masterOf(answer, message())).rejects.toThrow(/own key's signature/);
    }
    // A key's signature, but of another raiser, chain or Core.
    await expect(masterOf(await signatureOf(other), message())).rejects.toThrow(/own key's signature/);
    await expect(masterOf(signature, message(raiser, 1))).rejects.toThrow(/own key's signature/);
    await expect(masterOf(signature, { ...message(), core: other.address })).rejects.toThrow(/own key's signature/);
    // The refusal is its own class, so an app tells it apart from any other failure.
    await expect(masterOf(preApproved, message())).rejects.toBeInstanceOf(NotAKeySignatureError);
    await expect(masterOf("0x", message())).rejects.toThrow(/hex bytes/);
  });

  it("refuses a book that is not 8 bytes and a Hand number out of range", async () => {
    const master = await masterOf(await signatureOf(), message());
    await expect(rootSeedOf(master, "0x0123", 0)).rejects.toThrow(/8 bytes/);
    await expect(rootSeedOf(master, book, -1)).rejects.toThrow(/whole number/);
    await expect(inboxSecretOf(master, book, 1.5)).rejects.toThrow(/whole number/);
    await expect(rootSeedOf("0x1234", book, 0)).rejects.toThrow(/32 bytes/);
  });
});

describe("newBook and matchRoot", () => {
  it("newBook is 8 random bytes", () => {
    const a = newBook();
    expect(a).toMatch(/^0x[0-9a-f]{16}$/);
    expect(newBook()).not.toBe(a);
  });

  it("matchRoot finds n from the root key Core keeps, and nothing for another book", async () => {
    const master = await masterOf(await signatureOf(), message());
    const rootKey = privateKeyToAddress(keyOfSeed(await rootSeedOf(master, book, 42)));
    expect(await rootKeyOf(master, book, 42)).toBe(rootKey);
    expect(await matchRoot(master, book, rootKey)).toBe(42);
    expect(await matchRoot(master, book, rootKey, 41)).toBeUndefined();
    expect(await matchRoot(master, newBook(), rootKey, 100)).toBeUndefined();
  });
});

describe("an account's own secret", () => {
  const account = getAddress("0x00000000000000000000000000000000000a11ce");
  const forAccount = { chainId: 84532, core, raiser: account };
  const secret: Hex = `0x${"5e".repeat(32)}`;

  it("gives a master bound to chain, Core and raiser, and not the master of any signature", async () => {
    const master = await masterOfOwnSecret(secret, forAccount);
    expect(master).toMatch(/^0x[0-9a-f]{64}$/);
    expect(await masterOfOwnSecret(secret, forAccount)).toBe(master);
    expect(await masterOfOwnSecret(secret, { ...forAccount, chainId: 8453 })).not.toBe(master);
    expect(await masterOfOwnSecret(secret, { ...forAccount, core: other.address })).not.toBe(master);
    expect(await masterOfOwnSecret(secret, { ...forAccount, raiser: other.address })).not.toBe(master);
    // HKDF-Extract is HMAC-SHA256 keyed by the salt: "aHand.keys.own/1", chainId as 32 bytes, Core, raiser.
    const salt = concatBytes([stringToBytes("aHand.keys.own/1"), hexToBytes(`0x${(84532).toString(16).padStart(64, "0")}`), hexToBytes(core), hexToBytes(account)]);
    const hmacKey = await crypto.subtle.importKey("raw", new Uint8Array(salt), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    expect(bytesToHex(new Uint8Array(await crypto.subtle.sign("HMAC", hmacKey, new Uint8Array(hexToBytes(secret)))))).toBe(master);
    // The whole key schedule runs on it.
    expect(await rootSeedOf(master, book, 0)).toMatch(/^0x[0-9a-f]{32}$/);
    expect(await inboxSecretOf(master, book, 0)).toMatch(/^0x[0-9a-f]{64}$/);
    expect(await storeKeyOf(master)).toMatch(/^0x[0-9a-f]{64}$/);
    await expect(masterOfOwnSecret("0x1234", forAccount)).rejects.toThrow(/32 bytes/);
  });

  it("a new secret is 32 random bytes", () => {
    const one = newOwnSecret();
    expect(one).toMatch(/^0x[0-9a-f]{64}$/);
    expect(newOwnSecret()).not.toBe(one);
  });

  it("the passkey salt and user handle are one per account, chain and Core", () => {
    const salts = new Set([forAccount, { ...forAccount, chainId: 8453 }, { ...forAccount, core: other.address }, { ...forAccount, raiser: other.address }].map(passkeySaltOf));
    expect(salts.size).toBe(4);
    expect(passkeySaltOf(forAccount)).toMatch(/^0x[0-9a-f]{64}$/);
    expect(passkeyUserOf(forAccount)).toMatch(/^0x[0-9a-f]{32}$/);
    expect(passkeyUserOf(forAccount)).not.toBe(passkeySaltOf(forAccount).slice(0, 34));
    // A handle made of the account's 16 bytes and 16 random ones names the account; another account's does not.
    const handle = `${passkeyUserOf(forAccount)}${"ab".repeat(16)}` as Hex;
    expect(passkeyIsFor(handle, forAccount)).toBe(true);
    expect(passkeyIsFor(handle, { ...forAccount, raiser: other.address })).toBe(false);
    expect(passkeyIsFor("0x12", forAccount)).toBe(false);
  });

  it("a key file's line reads back, from anywhere in the file, and a changed byte does not", async () => {
    const line = keyFileLine(secret, forAccount);
    expect(line.startsWith(`${KEY_FILE_TAG} 84532 `)).toBe(true);
    const file = `aHand\nSome words in any language.\n\n${line}\n`;
    expect(readKeyFile(file)).toEqual({ secret, signed: forAccount });
    expect(readKeyFile(file.replace(/\n/g, "\r\n"))).toEqual({ secret, signed: forAccount });
    // One hex digit of the secret changed: the check fails.
    const changed = line.replace("5e5e", "5e5f");
    expect(readKeyFile(changed)).toBeUndefined();
    expect(readKeyFile("nothing here")).toBeUndefined();
    expect(readKeyFile(line.replace("84532", "8453"))).toBeUndefined();
    // Addresses are written checksummed and read in any case.
    expect(readKeyFile(line.toLowerCase().replace(KEY_FILE_TAG.toLowerCase(), KEY_FILE_TAG))).toEqual({ secret, signed: forAccount });
  });
});

describe("the keys confirmation as a text", () => {
  const text = (account = raiser, host = "ahand.in", turn = 1) => keysText(host, message(account), turn);
  const lines = (says: string, nonce: string) =>
    [
      "ahand.in wants you to sign in with your Ethereum account:",
      "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
      "",
      says,
      "",
      "URI: https://ahand.in",
      "Version: 1",
      "Chain ID: 8453",
      `Nonce: ${nonce}`,
      "Issued At: 2026-01-01T00:00:00.000Z",
      "Resources:",
      `- eip155:8453:${core}`,
    ].join("\n");
  it("is this very text, for good: another word here loses everyone's keys", () => {
    expect(text()).toBe(lines("Opens my aHand hands, links, answers and conversations on my devices. Whoever gets this signature can read them and write as me. I sign it only on ahand.in.", "aHandKeys1"));
    expect(movedText("ahand.in", message(), 2)).toBe(lines("Tells my other devices that my aHand keys changed. It opens nothing.", "aHandMoved2"));
  });
  it("is EIP-4361 to the letter, and a wallet that compares sees another site", () => {
    for (const one of [text(), movedText("ahand.in", message(), 2)]) {
      const read = parseSiweMessage(one);
      expect(createSiweMessage(read as Parameters<typeof createSiweMessage>[0])).toBe(one);
      expect(validateSiweMessage({ message: read, domain: "ahand.in", address: raiser.address })).toBe(true);
      expect(validateSiweMessage({ message: read, domain: "evil.example" })).toBe(false);
    }
  });
  it("gives one master for a site, an account and a turn, and another for any other", async () => {
    const signed = async (host = "ahand.in", turn = 1) => masterOfText(await raiser.signMessage({ message: text(raiser, host, turn) }), host, message(), turn);
    const master = await signed();
    expect(await signed()).toBe(master);
    // The extract is HKDF's own, under a salt of its own.
    const raw = await raiser.signMessage({ message: text() });
    expect(await rootSeedOf(master, book, 7)).toBe(await webCryptoHkdf(hexToBytes(raw), "aHand.keys.text/1", infoOf("aHand.root/1", 7), 16));
    expect(new Set([master, await signed("ahand.in", 2), await signed("other.example"), await masterOf(await signatureOf(), message())]).size).toBe(4);
  });
  it("takes no signature but the raiser's own key's of this very text", async () => {
    const good = await raiser.signMessage({ message: text() });
    for (const [signature, host, turn] of [
      [await other.signMessage({ message: text() }), "ahand.in", 1],
      [good, "other.example", 1],
      [good, "ahand.in", 2],
      [await signatureOf(), "ahand.in", 1],
      [`0x${"11".repeat(65)}`, "ahand.in", 1],
      [await raiser.signMessage({ message: movedText("ahand.in", message(), 1) }), "ahand.in", 1],
    ] as const)
      await expect(masterOfText(signature, host, message(), turn)).rejects.toThrow(NotAKeySignatureError);
    await expect(masterOfText("0x", "ahand.in", message())).rejects.toThrow(/hex bytes/);
    expect(() => keysText("ahand.in", message(), 0)).toThrow(/turn/);
  });
  it("that the keys changed is said by the raiser alone, for one turn and one site", async () => {
    const said = await raiser.signMessage({ message: movedText("ahand.in", message(), 2) });
    expect(await saidMoved(said, "ahand.in", message(), 2)).toBe(true);
    expect(await saidMoved(said, "ahand.in", message(), 3)).toBe(false);
    expect(await saidMoved(said, "other.example", message(), 2)).toBe(false);
    expect(await saidMoved(await other.signMessage({ message: movedText("ahand.in", message(), 2) }), "ahand.in", message(), 2)).toBe(false);
    expect(await saidMoved(await raiser.signMessage({ message: text(raiser, "ahand.in", 2) }), "ahand.in", message(), 2)).toBe(false);
    expect(await saidMoved("0x", "ahand.in", message(), 2)).toBe(false);
  });
  it("every secret made from a master differs from every other", async () => {
    const master = await masterOfText(await raiser.signMessage({ message: text() }), "ahand.in", message());
    const copies = await copySecretsOf(master);
    expect(await copySecretsOf(master)).toEqual(copies);
    const [one, two, moved] = await Promise.all([handCopyKeys(copies.raised, core), handCopyKeys(copies.raised, raiser.address), movedKeysOf(copies.raised)]);
    const beside = await movedKeysOf(copies.given);
    const all = [copies.raised, copies.given, one.rcpt, one.conversation, two.rcpt, two.conversation, moved.rcpt, moved.conversation, beside.rcpt, beside.conversation, await movedSignerOf(copies.raised), await movedSignerOf(copies.given), await storeKeyOf(master), await earlierStoreKeyOf(master)];
    expect(new Set(all).size).toBe(all.length);
    expect(all).not.toContain(master);
  });
});
