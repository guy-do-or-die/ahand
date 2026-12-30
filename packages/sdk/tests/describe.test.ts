import { encodeFunctionData, keccak256, size, stringToBytes, zeroHash, type Hex } from "viem";
import { describe, expect, it } from "vitest";

import { openAddress, toAddress, type AddressShape, type OpenedAddress } from "../src/address.js";
import { dataHashOf, isDataOf, normalizeText, textValue } from "../src/data.js";
import * as Sdk from "../src/index.js";
import * as App from "../src/app.js";
import { PUBLIC_PART_MAX_CHARS } from "../src/app.js";
import {
  DescriptionTooLarge,
  MOST_STATEMENTS_FOR_REPLY,
  STATEMENT,
  canReshape,
  carryFor,
  describeHand,
  readDescription,
  readDescriptionOf,
  type DescribeMode,
} from "../src/describe.js";
import { LinkError, encodeLive, fromText, packAttachments, shake, toText, type Attachments } from "../src/link.js";
import { ownDomain, ownHand, ownOptions, payeeAt, rootSeed as seed } from "./link-fixtures.js";

const SITE = "https://ahand.app";
const title = "Who can fix a 1978 Vespa in Lisbon?";
const content = "Mine stalls at idle.\r\nCarburettor cleaned twice; the spark looks fine. Café on me.";
const inbox: Hex = "0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";
const salt: Hex = keccak256(stringToBytes("salt of the describe tests"));

async function raise(mode: DescribeMode, words: { title?: string; content?: string } = {}) {
  const described = describeHand({ mode, title: words.title ?? title, content: words.content ?? content, inbox, salt: mode === "public" ? undefined : salt });
  const hand = ownHand(described.dataHash);
  const getHand = async () => hand;
  const publicPart = described.publicPart && packAttachments(described.publicPart);
  const link = await encodeLive({ domain: ownDomain, hand, signedShakes: [], seed, attachments: described.linkPart }, { ...ownOptions, publicPart });
  const address = toAddress({ site: SITE, link, shape: described.shape, publicPart: described.publicPart }, ownOptions);
  return { described, hand, getHand, link, address };
}

/** One Shake, the way a shaker makes it: keep the shape or go bare, carrying what `carryFor` says. */
async function shakeAt(opened: OpenedAddress, shape: AddressShape, position: number, dataHash?: Hex, attachments?: Attachments) {
  const carry = carryFor(opened, shape);
  const publicPart = carry.publicPart && packAttachments(carry.publicPart);
  const { link } = await shake(
    opened,
    { payee: payeeAt(position), nextClaimBps: opened.end.claimBps - 100, dataHash },
    { ...ownOptions, publicPart },
    attachments ?? carry.linkPart,
  );
  return toAddress({ site: SITE, link, shape, publicPart: carry.publicPart }, ownOptions);
}

const fragmentOf = (address: string) => address.slice(address.indexOf("#") + 1);

describe("normalizeText", () => {
  it("brings text to NFC with LF line ends", () => {
    expect(normalizeText("Café")).toBe("Café");
    expect(normalizeText("a\r\nb\rc\nd")).toBe("a\nb\nc\nd");
    expect(normalizeText(normalizeText(content))).toBe(normalizeText(content));
  });
});

describe("the reply key of a long list", () => {
  const key = "0x00000000000000000000000000000000000000AA" as const;
  /** A root list of `count` statements that names a reply key, and what is read from it. */
  const read = (count: number) => {
    const fill = Array.from({ length: count - 1 }, (_, i) => ({ name: `a${String(i).padStart(5, "0")}`, value: keccak256(stringToBytes(String(i))) }));
    const list = [...fill, { name: STATEMENT.reply, value: `0x${"0".repeat(62)}aa` as Hex }];
    return readDescriptionOf({ dataHash: dataHashOf(list) }, { statements: [list], texts: [] });
  };

  it("is read while a Down can still show the list, and past that the Hand reads as one with no reply key", () => {
    expect(read(MOST_STATEMENTS_FOR_REPLY).reply).toBe(key);
    expect(read(MOST_STATEMENTS_FOR_REPLY + 1)).toEqual({ status: "attached" });
  });

  it("stands where the Down's calldata is far below one transaction's", () => {
    const words = Array.from({ length: MOST_STATEMENTS_FOR_REPLY }, () => zeroHash);
    const reply = { reward: 1n, sig: `0x${"11".repeat(65)}` as Hex, names: words, values: words };
    const data = encodeFunctionData({ abi: Sdk.SIGNALS_ABI, functionName: "downRaiser", args: [1n, reply, false, false, 1n, zeroHash] });
    expect(size(data)).toBeLessThan(Sdk.TX_BYTES_LIMIT / 4);
  });
});

describe("describeHand", () => {
  // The same words twice are one text behind two statements. The lists, and so the dataHash Core
  // keeps, name it twice; the link carries it once, or no reader would open it.
  it.each(["public", "unlisted", "hidden"] as const)("%s: details that repeat the title are read back from the link, and the dataHash names both", async (mode) => {
    const same = "Who can lend a ladder?";
    const { described, address, getHand } = await raise(mode, { title: same, content: same });

    const titled = { name: STATEMENT.title, value: textValue(same) };
    const behind = [{ name: STATEMENT.content, value: textValue(same) }, { name: STATEMENT.salt, value: salt }, { name: STATEMENT.inbox, value: inbox }];
    const root = {
      public: [titled, { name: STATEMENT.content, value: textValue(same) }, { name: STATEMENT.inbox, value: inbox }],
      unlisted: [titled, { name: STATEMENT.private, value: dataHashOf(behind) }],
      hidden: [{ name: STATEMENT.private, value: dataHashOf([titled, ...behind]) }],
    }[mode];
    expect(described.dataHash).toBe(dataHashOf(root));

    const words = { status: "attached", title: same, content: same, inbox };
    const opened = await openAddress(address, getHand, ownOptions);
    expect(readDescription(opened)).toEqual(words);
    // And so do the links passed on from it, in the shape it came in and bare.
    for (const shape of new Set<AddressShape>([opened.seen.shape, "bare"])) {
      expect(readDescription(await openAddress(await shakeAt(opened, shape, 0), getHand, ownOptions))).toEqual(words);
    }
  });

  it("public: the whole list and both texts in the public part, a described address, no salt", () => {
    const d = describeHand({ mode: "public", title, content, inbox });
    expect(d.shape).toBe("described");
    expect(d.linkPart).toBeUndefined();
    expect(d.salt).toBeUndefined();
    const [list] = d.publicPart!.statements!;
    expect(list.map(({ name }) => name).sort()).toEqual([STATEMENT.content, STATEMENT.inbox, STATEMENT.title].sort());
    expect(d.publicPart!.texts).toEqual([title, normalizeText(content)]);
    expect(d.dataHash).toBe(dataHashOf(list));
    expect(() => describeHand({ mode: "public", title, salt })).toThrow(/no salt/);
  });

  it("unlisted: the title and the hidden list's hash in the public part; details, salt and inbox in the link part", () => {
    const d = describeHand({ mode: "unlisted", title, content, inbox, salt });
    expect(d.shape).toBe("described");
    const [shown] = d.publicPart!.statements!;
    const [hidden] = d.linkPart!.statements!;
    expect(shown.map(({ name }) => name).sort()).toEqual([STATEMENT.private, STATEMENT.title]);
    expect(hidden.map(({ name }) => name).sort()).toEqual([STATEMENT.content, STATEMENT.inbox, STATEMENT.salt]);
    expect(shown.find(({ name }) => name === STATEMENT.private)!.value).toBe(dataHashOf(hidden));
    expect(d.publicPart!.texts).toEqual([title]);
    expect(d.linkPart!.texts).toEqual([normalizeText(content)]);
    expect(d.dataHash).toBe(dataHashOf(shown));
    expect(d.salt).toBe(salt);
  });

  it("hidden: everything in the link part, every word behind the salt, and a bare address", () => {
    const d = describeHand({ mode: "hidden", title, content, inbox, salt });
    expect(d.shape).toBe("bare");
    expect(d.publicPart).toBeUndefined();
    const [root, hidden] = d.linkPart!.statements!;
    expect(root.map(({ name }) => name)).toEqual([STATEMENT.private]);
    expect(hidden.map(({ name }) => name).sort()).toEqual([STATEMENT.content, STATEMENT.inbox, STATEMENT.salt, STATEMENT.title].sort());
    expect(root[0].value).toBe(dataHashOf(hidden));
    expect(d.dataHash).toBe(dataHashOf(root));
    expect(d.linkPart!.texts).toEqual([title, normalizeText(content)]);
  });

  it("the root list a hidden or unlisted Hand publishes confirms no guess of its details", () => {
    // Signals is shown the root list (down.ts): no value in it may be a bare hash of the words.
    for (const mode of ["unlisted", "hidden"] as const) {
      const d = describeHand({ mode, title, content, inbox, salt });
      const root = [...(d.publicPart?.statements ?? []), ...(d.linkPart?.statements ?? [])].find((list) => isDataOf(d.dataHash, list))!;
      const values = root.map(({ value }) => value);
      expect(values).not.toContain(keccak256(stringToBytes(normalizeText(content))));
      expect(values).not.toContain(inbox.toLowerCase());
      expect(values).not.toContain(salt.toLowerCase());
      if (mode === "hidden") expect(values).not.toContain(keccak256(stringToBytes(title)));
    }
  });

  it("makes a fresh salt when none is given, so equal words give different hashes", () => {
    const a = describeHand({ mode: "hidden", title, content });
    const b = describeHand({ mode: "hidden", title, content });
    expect(a.salt).toMatch(/^0x[0-9a-f]{64}$/);
    expect(a.salt).not.toBe(b.salt);
    expect(a.dataHash).not.toBe(b.dataHash);
  });

  it("hashes the normalised words, whatever the device typed", () => {
    const typed = describeHand({ mode: "hidden", title: "Café", content: "a\r\nb", salt });
    const clean = describeHand({ mode: "hidden", title: "Café", content: "a\nb", salt });
    expect(typed.dataHash).toBe(clean.dataHash);
  });

  it("refuses an empty title and an inbox that is not 32 bytes; empty details count as none", () => {
    expect(() => describeHand({ mode: "hidden", title: " \n " })).toThrow(/title/);
    expect(() => describeHand({ mode: "hidden", title, inbox: "0x1234" })).toThrow(/32 bytes/);
    const bare = describeHand({ mode: "unlisted", title, content: "", salt });
    expect(bare.linkPart!.texts).toEqual([]);
    expect(bare.linkPart!.statements![0].map(({ name }) => name)).toEqual([STATEMENT.salt]);
  });
});

describe("the size of a public description: what a site's server takes before #", () => {
  const limits = { publicPartMaxChars: PUBLIC_PART_MAX_CHARS };
  /** The longest details, in ASCII letters, that a public description with this title still takes. */
  function longestPublic(): number {
    let low = 0;
    let high = 2 * PUBLIC_PART_MAX_CHARS;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      try {
        describeHand({ mode: "public", title, content: "a".repeat(mid), inbox }, limits);
        low = mid;
      } catch {
        high = mid - 1;
      }
    }
    return low;
  }

  it("is the application's 8 KiB limit on d, from @ahand/sdk/app; the protocol's entry has none", () => {
    expect(PUBLIC_PART_MAX_CHARS).toBe(8192);
    expect(App.PUBLIC_PART_MAX_CHARS).toBe(8192);
    expect("PUBLIC_PART_MAX_CHARS" in Sdk).toBe(false);
    expect(Sdk.DescriptionTooLarge).toBe(DescriptionTooLarge);
    // Without a limit, the same words are described: the limit is the site's, not the format's.
    expect(describeHand({ mode: "public", title, content: "a".repeat(20_000) }).publicPart!.texts).toHaveLength(2);
  });

  it("a public description at the limit is written; its d takes at most 8192 characters", async () => {
    const n = longestPublic();
    // 8192 characters of base64url are 6144 bytes: the texts, the list and their framing.
    expect(n).toBeGreaterThan(5_900);
    expect(n).toBeLessThan(6_144);
    const { address } = await raise("public", { content: "a".repeat(n) });
    const d = address.split("#")[0]!.split("?d=")[1]!;
    expect(d.length).toBeLessThanOrEqual(PUBLIC_PART_MAX_CHARS);
    expect(d.length).toBeGreaterThan(PUBLIC_PART_MAX_CHARS - 4);
  });

  it("one more byte of words throws DescriptionTooLarge with the size of d and the limit", () => {
    const n = longestPublic();
    let thrown: unknown;
    try {
      describeHand({ mode: "public", title, content: "a".repeat(n + 1), inbox }, limits);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(DescriptionTooLarge);
    const tooLarge = thrown as DescriptionTooLarge;
    expect(tooLarge.name).toBe("DescriptionTooLarge");
    expect(tooLarge.max).toBe(PUBLIC_PART_MAX_CHARS);
    expect(tooLarge.chars).toBeGreaterThan(PUBLIC_PART_MAX_CHARS);
    expect(tooLarge.chars).toBeLessThanOrEqual(PUBLIC_PART_MAX_CHARS + 2);
  });

  it("counts bytes, not letters: 4,200 Cyrillic letters (8.4 kB) are refused in public", () => {
    expect(() => describeHand({ mode: "public", title, content: "ж".repeat(4_200) }, limits)).toThrow(DescriptionTooLarge);
  });

  it("unlisted and hidden carry the same 50 kB of details: they ride after #", () => {
    const huge = "a".repeat(50_000);
    expect(describeHand({ mode: "unlisted", title, content: huge, salt }, limits).linkPart!.texts).toEqual([huge]);
    expect(describeHand({ mode: "hidden", title, content: huge, salt }, limits).linkPart!.texts).toEqual([title, huge]);
  });
});

describe("each mode round-trips: describeHand → encodeLive → toAddress → openAddress → readDescription", () => {
  for (const mode of ["public", "unlisted", "hidden"] as const) {
    it(`${mode}: the words arrive whole`, async () => {
      const { address, getHand, described } = await raise(mode);
      const opened = await openAddress(address, getHand, ownOptions);
      expect(opened.seen.shape).toBe(described.shape);
      expect(readDescription(opened)).toEqual({ status: "attached", title, content: normalizeText(content), inbox });
      // The same reader without an opened link: a Hand and what matched its dataHash.
      expect(readDescriptionOf(opened.hand, opened.ofHand)).toEqual(readDescription(opened));
      expect(readDescriptionOf({ dataHash: zeroHash }, opened.ofHand)).toEqual({ status: "none" });
    });

    it(`${mode}: three passes in the same shape keep the words`, async () => {
      const { address, getHand } = await raise(mode);
      let current = address;
      for (let position = 0; position < 3; ++position) {
        const opened = await openAddress(current, getHand, ownOptions);
        current = await shakeAt(opened, opened.seen.shape, position);
      }
      const last = await openAddress(current, getHand, ownOptions);
      expect(last.signedShakes.length).toBe(3);
      expect(readDescription(last).status).toBe("attached");
      expect(readDescription(last).title).toBe(title);
    });

    it(`${mode}: going bare carries everything in the link part, also as QR digits`, async () => {
      const { address, getHand } = await raise(mode);
      const bare = await shakeAt(await openAddress(address, getHand, ownOptions), "bare", 0);
      expect(bare.startsWith(`${SITE}/h/#`)).toBe(true);
      const opened = await openAddress(bare, getHand, ownOptions);
      expect(readDescription(opened)).toEqual({ status: "attached", title, content: normalizeText(content), inbox });
      const digits = toAddress({ site: SITE, link: fromText(fragmentOf(bare)), shape: "bare", form: "digits" }, ownOptions);
      expect(digits).toMatch(/^https:\/\/ahand\.app\/h\/#[0-9]+$/);
      expect(readDescription(await openAddress(digits, getHand, ownOptions)).status).toBe("attached");
    });
  }

  it("unlisted: the link cut from its d is a LinkError", async () => {
    const { address, getHand } = await raise("unlisted");
    const cut = `${SITE}/h/#${fragmentOf(address)}`;
    await expect(openAddress(cut, getHand, ownOptions)).rejects.toBeInstanceOf(LinkError);
    await expect(openAddress(cut, getHand, ownOptions)).rejects.toMatchObject({ code: "unmatched-data" });
  });

  it("public: the link cut from its d still opens, and the words are lost", async () => {
    const { address, getHand } = await raise("public");
    const opened = await openAddress(`${SITE}/h/#${fragmentOf(address)}`, getHand, ownOptions);
    expect(readDescription(opened)).toEqual({ status: "lost" });
  });

  it("a link written without attachments: lost", async () => {
    for (const mode of ["unlisted", "hidden"] as const) {
      const { hand, getHand } = await raise(mode);
      const link = await encodeLive({ domain: ownDomain, hand, signedShakes: [], seed }, ownOptions);
      const opened = await openAddress(toAddress({ site: SITE, link, shape: "bare" }, ownOptions), getHand, ownOptions);
      expect(readDescription(opened)).toEqual({ status: "lost" });
    }
  });

  it("unlisted with the link part dropped by a shaker: lost, and the title that arrived is kept", async () => {
    const { address, getHand } = await raise("unlisted");
    const passed = await shakeAt(await openAddress(address, getHand, ownOptions), "described", 0, undefined, {});
    const opened = await openAddress(passed, getHand, ownOptions);
    expect(readDescription(opened)).toEqual({ status: "lost", title });
  });

  it("a Hand raised without a description: none", async () => {
    const hand = ownHand(zeroHash);
    const link = await encodeLive({ domain: ownDomain, hand, signedShakes: [], seed }, ownOptions);
    const opened = await openAddress(toAddress({ site: SITE, link, shape: "bare" }, ownOptions), async () => hand, ownOptions);
    expect(readDescription(opened)).toEqual({ status: "none" });
  });

  it("reads only what hangs on the Hand: a shaker's own list with a title is not the description", async () => {
    const { address, getHand } = await raise("hidden");
    const opened = await openAddress(address, getHand, ownOptions);
    const forged = [{ name: STATEMENT.title, value: keccak256(stringToBytes("Send me the reward")) }];
    const carry = carryFor(opened, "bare");
    const attachments = { statements: [...carry.linkPart.statements!, forged], texts: [...carry.linkPart.texts!, "Send me the reward"] };
    const passed = await shakeAt(opened, "bare", 0, dataHashOf(forged), attachments);
    const next = await openAddress(passed, getHand, ownOptions);
    expect(next.texts).toContain("Send me the reward");
    expect(readDescription(next).title).toBe(title);
  });
});

describe("canReshape and carryFor", () => {
  it("allows the same shape or bare, never showing more", () => {
    const shapes: AddressShape[] = ["bare", "numbered", "described"];
    const allowed = shapes.flatMap((from) => shapes.filter((to) => canReshape(from, to)).map((to) => `${from}→${to}`));
    expect(allowed.sort()).toEqual(["bare→bare", "described→bare", "described→described", "numbered→bare", "numbered→numbered"]);
  });

  it("refuses to write a bare link as a described address", async () => {
    const { address, getHand } = await raise("hidden");
    const opened = await openAddress(address, getHand, ownOptions);
    expect(() => carryFor(opened, "described")).toThrow(/cannot be passed on described/);
  });

  it("keeps d as it came when the shape is kept", async () => {
    const { address, getHand } = await raise("unlisted");
    const opened = await openAddress(address, getHand, ownOptions);
    const carry = carryFor(opened, "described");
    expect(toText(packAttachments(carry.publicPart))).toBe(address.slice(address.indexOf("?d=") + 3, address.indexOf("#")));
  });
});
