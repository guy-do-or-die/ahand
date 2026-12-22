import { bytesToHex, hexToBytes } from "viem";
import { ed25519 } from "@noble/curves/ed25519";
import { schnorr } from "@noble/curves/secp256k1";
import { describe, expect, it } from "vitest";
import { privateKeyToAccount } from "viem/accounts";

import {
  bitsocialAddressOf,
  bitsocialAuthorOf,
  bitsocialWalletOf,
  bitsocialWalletProofText,
  cborOf,
  handPostContent,
  isRaiserMark,
  readHandComment,
  signHandComment,
  signHandPost,
  signRaiserMark,
} from "../src/bitsocial.js";

// A test seed (bytes 1..32) and a post: the bytes and signature below are what cborg and
// @noble/curves gave for it in the Bitsocial spike, whose posts pkc-js 0.0.190 accepted on 2026-12-18.
const secret = bytesToHex(Uint8Array.from({ length: 32 }, (_, i) => i + 1));
const post = {
  communityPublicKey: "12D3KooWPSmcSCpsYVxZzwTp9sEXcRedDoS2KWfWkhdgrRV4kPrN",
  title: "Who can review a one-page privacy notice?",
  content: "About 30 minutes. Тест ✓",
  link: "https://ahand.in/bPI2JPSPLRtKvIwL29_Vq216BZMVWA8g0tgRHBsEC88#Ia1v_JwDIVtMNYK1ACLEsRo",
  timestamp: 1797537000,
  author: {
    wallets: {
      base: {
        address: "0xe5A171Ea420bB289E8b62897125bD07492f44Eb1",
        timestamp: 1797536999,
        signature: { signature: "0x" + "ab".repeat(65), type: "eip191" },
      },
    },
  },
};
const CBOR =
  "a7646c696e6b785468747470733a2f2f6168616e642e696e2f625049324a5053504c52744b7649774c32395f5671323136425a4d5657413867307467524842734543383823496131765f4a77444956744d4e594b3141434c4573526f657469746c65782957686f2063616e207265766965772061206f6e652d706167652070726976616379206e6f746963653f66617574686f72a16777616c6c657473a16462617365a36761646472657373782a307865354131373145613432306242323839453862363238393731323562443037343932663434456231697369676e6174757265a2647479706566656970313931697369676e617475726578843078616261626162616261626162616261626162616261626162616261626162616261626162616261626162616261626162616261626162616261626162616261626162616261626162616261626162616261626162616261626162616261626162616261626162616261626162616261626162616261626162616261626162616261626974696d657374616d701a6b243ce767636f6e74656e74781e41626f7574203330206d696e757465732e20d0a2d0b5d181d18220e29c936974696d657374616d701a6b243ce86f70726f746f636f6c56657273696f6e65312e302e3072636f6d6d756e6974795075626c69634b65797834313244334b6f6f5750536d63534370735956785a7a7754703973455863526564446f53324b5766576b686467725256346b50724e";

describe("a Hand's Bitsocial post", () => {
  it("to a named community is signed with the community's name", () => {
    const { signature, ...fields } = signHandPost(secret, {
      ...post,
      communityName: "ahand.bso",
    });
    expect(fields.communityName).toBe("ahand.bso");
    expect(signature.signedPropertyNames).toContain("communityName");
    const bytes = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
    const { publicKey } = bitsocialAuthorOf(secret);
    expect(ed25519.verify(bytes(signature.signature), cborOf(fields), publicKey)).toBe(true);
    expect(signHandPost(secret, post).signature.signedPropertyNames).not.toContain("communityName");
  });

  it("is signed over the very CBOR pkc-js signs, with the signature pkc-js accepted", () => {
    const signed = signHandPost(secret, post);
    const { signature, ...fields } = signed;
    expect(bytesToHex(cborOf(fields)).slice(2)).toBe(CBOR);
    expect(signature).toEqual({
      signature:
        "IpVRBeKviIQVjs+DxQX2/Z7WGKe7vkcpuxQzv88uvdXS825VX+bF31+vpWU3ZPWzw7uc8QGE7cQnORs5BJnnBA==",
      publicKey: "ebVWLo/mVPlAeLES6KmLp5AfhTrmlb7X4OORC60ElmQ=",
      type: "ed25519",
      signedPropertyNames: [
        "communityPublicKey",
        "protocolVersion",
        "timestamp",
        "title",
        "content",
        "link",
        "author",
      ],
    });
    expect(
      ed25519.verify(
        Uint8Array.from(atob(signature.signature), (c) => c.charCodeAt(0)),
        hexToBytes(`0x${CBOR}`),
        ed25519.getPublicKey(hexToBytes(secret)),
      ),
    ).toBe(true);
  });

  it("names its author by the key's peer id, as pkc-js shows it", () => {
    expect(bitsocialAuthorOf(secret).address).toBe(
      "12D3KooWJ1TsijH7H5F74hfAD5XishQz3sxrmAtVY37GtNd9CqYf",
    );
    expect(() => bitsocialAddressOf(new Uint8Array(31))).toThrow(/32 bytes/);
  });

  it("leaves out an author it was not given, and signs only the fields it names", () => {
    const { author: _author, ...bare } = post;
    const signed = signHandPost(secret, bare);
    expect("author" in signed).toBe(false);
    expect(signed.signature.signedPropertyNames).toEqual([
      "communityPublicKey",
      "protocolVersion",
      "timestamp",
      "title",
      "content",
      "link",
    ]);
  });

  it("leaves out the content of a Hand without details, as pkc-js leaves out what a post does not carry", () => {
    const signed = signHandPost(secret, { ...post, content: "", author: undefined });
    expect("content" in signed).toBe(false);
    expect(signed.signature.signedPropertyNames).toEqual(["communityPublicKey", "protocolVersion", "timestamp", "title", "link"]);
    const { signature, ...fields } = signed;
    const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    expect(ed25519.verify(bytes(signature.signature), cborOf(fields), bytes(signature.publicKey))).toBe(true);
  });

  it("writes CBOR heads for every length a post can have, and refuses what a post cannot carry", () => {
    expect(bytesToHex(cborOf(23))).toBe("0x17");
    expect(bytesToHex(cborOf(24))).toBe("0x1818");
    expect(bytesToHex(cborOf(256))).toBe("0x190100");
    expect(bytesToHex(cborOf(65_536))).toBe("0x1a00010000");
    expect(bytesToHex(cborOf(2 ** 32))).toBe("0x1b0000000100000000");
    expect(bytesToHex(cborOf(-1))).toBe("0x20");
    expect(bytesToHex(cborOf({ bb: 1, a: 2, c: true }))).toBe(
      "0xa36161026163f5626262" + "01",
    );
    expect(() => cborOf(1.5)).toThrow(/whole numbers/);
  });

  it("gives the BSIP-22 text a wallet signs to own the post key", () => {
    expect(
      bitsocialWalletProofText(
        "12D3KooWJ1Ts",
        "0xE5A171Ea420bB289E8b62897125bD07492f44Eb1",
        7,
      ),
    ).toBe(
      '{"domainSeparator":"bitsocial-author-wallet","authorPublicKey":"12D3KooWJ1Ts","walletAddress":"0xe5a171ea420bb289e8b62897125bd07492f44eb1","timestamp":7}',
    );
  });

  it("names the reward and the day in one line over the details, dollars only for a token known to be dollars", () => {
    const expiry = Date.UTC(2027, 0, 20, 23, 59) / 1000;
    expect(handPostContent("Two sets.", { reward: 1_000_000n, decimals: 6, expiry })).toBe("Reward $1 · open until 20 Jan 2027\n\nTwo sets.");
    expect(handPostContent("", { reward: 2_500_000n, decimals: 6, expiry })).toBe("Reward $2.50 · open until 20 Jan 2027");
    expect(handPostContent("", { reward: 1_234_567n, decimals: 6, expiry })).toBe("Reward $1.234567 · open until 20 Jan 2027");
    expect(handPostContent("", { reward: 0n, decimals: 6, expiry })).toBe("Open until 20 Jan 2027");
    expect(handPostContent("", { reward: 5n, expiry })).toBe("Open until 20 Jan 2027");
  });

  describe("a comment", () => {
    const at = { communityPublicKey: post.communityPublicKey, communityName: "ahand.bso", postCid: "QmPost" };
    const comment = signHandComment(secret, { ...at, content: "Is Sunday fixed?", timestamp: 7 });

    it("is read back as its author signed it, whichever way the community is named", () => {
      expect(comment).toMatchObject({ postCid: "QmPost", parentCid: "QmPost" });
      expect(readHandComment(comment, at)).toEqual({ ...{ content: "Is Sunday fixed?", timestamp: 7, author: bitsocialAuthorOf(secret).address }, publicKey: bitsocialAuthorOf(secret).publicKey });
      const { communityName: _, ...unnamed } = at;
      expect(readHandComment(signHandComment(secret, { ...unnamed, content: "x" }), at)).toBeDefined();
      // What a community adds to a stored comment is not the author's and changes nothing.
      expect(readHandComment({ ...comment, depth: 1, previousCid: "QmBefore" }, at)?.content).toBe("Is Sunday fixed?");
    });

    it("is not read once a word, its post or its community is another's, or it is no comment at all", () => {
      expect(readHandComment({ ...comment, content: "Yes, fixed." }, at)).toBeUndefined();
      expect(readHandComment(comment, { ...at, postCid: "QmOther" })).toBeUndefined();
      expect(readHandComment(comment, { ...at, communityPublicKey: "12D3Other" })).toBeUndefined();
      expect(readHandComment(comment, { ...at, communityName: "other.bso" })).toBeUndefined();
      // A name of a signed field cannot be dropped to pass a changed one.
      const names = comment.signature.signedPropertyNames.filter((name) => name !== "content");
      expect(readHandComment({ ...comment, content: "changed", signature: { ...comment.signature, signedPropertyNames: names } }, at)).toBeUndefined();
      for (const other of [undefined, null, {}, "x", { signature: {} }]) expect(readHandComment(other, at)).toBeUndefined();
    });
  });

  describe("an account on a comment", () => {
    const at = { communityPublicKey: post.communityPublicKey, communityName: "ahand.bso", postCid: "QmPost" };
    const me = privateKeyToAccount(`0x${"44".repeat(32)}`);
    const author = bitsocialAuthorOf(secret).address;
    const signs = (by: string, wallet = me.address) => me.signMessage({ message: bitsocialWalletProofText(by, wallet, 7) });
    const read = (from: typeof secret, eth: object) => readHandComment(signHandComment(from, { ...at, content: "Mine.", author: { displayName: "mila.eth", wallets: { eth: eth as never } } }), at);

    it("is read where that account's own key signed for this very author", async () => {
      const wallet = bitsocialWalletOf(author, me.address, 7, await signs(author))!;
      expect(read(secret, wallet)?.wallet).toBe(me.address);
      expect(read(secret, { ...wallet, address: me.address.toLowerCase() })?.wallet).toBe(me.address);
      // A wallet that writes the recovery bit as 0 or 1 is written the network's way.
      const bits = `${wallet.signature.signature.slice(0, -2)}${wallet.signature.signature.endsWith("1b") ? "00" : "01"}` as typeof wallet.signature.signature;
      expect(bitsocialWalletOf(author, me.address, 7, bits)).toEqual(wallet);
    });

    it("names nobody when copied to another author, changed, or signed by another account; the comment still stands", async () => {
      const wallet = bitsocialWalletOf(author, me.address, 7, await signs(author))!;
      const other = privateKeyToAccount(`0x${"55".repeat(32)}`).address;
      expect(read(`0x${"66".repeat(32)}`, wallet)).toMatchObject({ content: "Mine." });
      for (const bad of [{ ...wallet, address: other }, { ...wallet, timestamp: 8 }, { ...wallet, signature: { ...wallet.signature, type: "eip1271" } }, { ...wallet, signature: { ...wallet.signature, signature: "0x12" } }, { ...wallet, signature: null }, {}]) {
        const said = read(secret, bad);
        expect(said?.content).toBe("Mine.");
        expect(said?.wallet).toBeUndefined();
      }
      expect(read(`0x${"66".repeat(32)}`, wallet)?.wallet).toBeUndefined();
      // Written in beside a signature that does not cover it.
      const plain = signHandComment(secret, { ...at, content: "Plain." });
      expect(readHandComment({ ...plain, author: { wallets: { eth: wallet } } }, at)?.wallet).toBeUndefined();
    });

    it("is not made from a contract account's answer or another account's", async () => {
      expect(bitsocialWalletOf(author, me.address, 7, `0x${"ab".repeat(200)}`)).toBeUndefined();
      expect(bitsocialWalletOf(author, privateKeyToAccount(`0x${"55".repeat(32)}`).address, 7, await signs(author))).toBeUndefined();
    });
  });

  it("the raiser's mark holds for one author under one Hand, by the Hand's own inbox key", () => {
    const inbox = bytesToHex(schnorr.getPublicKey(secret.slice(2)));
    const mark = { chainId: 84532, core: "0xA04fBac5B6e3DB6f4a2e077A79452C8C460eb9A7", handId: 62n, author: "12D3KooWJ1Ts" } as const;
    const signature = signRaiserMark(secret, mark);
    expect(isRaiserMark(signature, inbox, mark)).toBe(true);
    for (const other of [{ ...mark, author: "12D3Other" }, { ...mark, handId: 63n }, { ...mark, chainId: 8453 }]) expect(isRaiserMark(signature, inbox, other)).toBe(false);
    expect(isRaiserMark(signature, bytesToHex(schnorr.getPublicKey("03".repeat(32))), mark)).toBe(false);
    for (const bad of [undefined, "", "0x", 5]) expect(isRaiserMark(bad, inbox, mark)).toBe(false);
  });
});
