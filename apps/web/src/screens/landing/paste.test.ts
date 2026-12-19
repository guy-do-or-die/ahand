import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";

import { describeHand, domain, encodeLive, keyOfSeed, newSeed, packAttachments, toAddress, type Hand } from "@ahand/sdk";
import { zeroAddress, type Address } from "viem";
import { privateKeyToAddress } from "viem/accounts";

import { linkThere, pathFromThere } from "../../elsewhere";
import { openHeld } from "../hand/held";
import { peekHeld } from "../print/link";
import { cutKeys, KEY_REMOVED, readPaste } from "./paste";

const HERE = "http://127.0.0.1:18361";
const LINK = "AQIDBAUGBwgJCgsMDQ4PEA";
const CORE = "0x5FbDB2315678afecb367f032d93F642f64180aa3";

describe("readPaste: what the landing's box was given", () => {
  test("nothing, or only white space", () => {
    expect(readPaste("", HERE)).toEqual({ kind: "empty" });
    expect(readPaste("  \n ", HERE)).toEqual({ kind: "empty" });
  });

  test("a bare link, in base64url or as QR digits, opens on / as the Hand view", () => {
    expect(readPaste(` ${LINK}\n`, HERE)).toEqual({ kind: "link", fragment: LINK });
    expect(readPaste("123456789012345678901234567890", HERE)).toEqual({ kind: "link", fragment: "123456789012345678901234567890" });
    expect(readPaste(`#${LINK}`, HERE)).toEqual({ kind: "link", fragment: LINK });
  });

  test("an address on this site keeps its path and its d, and is not foreign", () => {
    expect(readPaste(`${HERE}/31337/12?d=AbC_d-#${LINK}`, HERE)).toEqual({
      kind: "address",
      before: `${HERE}/31337/12?d=AbC_d-`,
      fragment: LINK,
      to: "/31337/12?d=AbC_d-",
      host: "127.0.0.1:18361",
      foreign: false,
    });
  });

  test("a bare address opens on /h/ and keeps the site before #", () => {
    expect(readPaste(`${HERE}/h/#${LINK}`, HERE)).toEqual({ kind: "address", before: `${HERE}/h/`, fragment: LINK, to: "/h/", host: "127.0.0.1:18361", foreign: false });
    // The site's own root is the site: text after its # is no address.
    expect(readPaste(`${HERE}/#${LINK}`, HERE)).toEqual({ kind: "bad" });
  });

  test("an address made for another site is said to be foreign and is opened here, under this site", () => {
    const read = readPaste(`https://elsewhere.example/app/31337/${CORE}/7?x=1&d=QQ#${LINK}`, HERE);
    expect(read).toEqual({
      kind: "address",
      before: `${HERE}/31337/${CORE}/7?d=QQ`,
      fragment: LINK,
      to: `/31337/${CORE}/7?d=QQ`,
      host: "elsewhere.example",
      foreign: true,
    });
  });

  test("an address without a scheme, as messengers show it, is read as https", () => {
    const read = readPaste(`elsewhere.example/h/#${LINK}`, HERE);
    expect(read).toMatchObject({ kind: "address", host: "elsewhere.example", foreign: true, to: "/h/", fragment: LINK });
  });

  test("a numbered address with no link opens the Hand's public view", () => {
    expect(readPaste(`${HERE}/31337/12`, HERE)).toEqual({ kind: "public", to: "/31337/12", host: "127.0.0.1:18361", foreign: false });
  });

  test("an address of the other site's keeps its own network: a number alone there is never read as this site's Hand", () => {
    const two = (origin: string, path: string) => (origin === "https://play.example" ? pathFromThere({ chainId: 84532, site: origin }, 8453, path) : path);
    expect(readPaste("https://play.example/12", HERE, two)).toMatchObject({ kind: "public", to: "/84532/12", host: "play.example", foreign: true });
    expect(readPaste("https://play.example/8453/12", HERE, two)).toMatchObject({ to: "/12" });
    // Any other site's number says nothing of its network: read as before.
    expect(readPaste("https://elsewhere.example/12", HERE, two)).toMatchObject({ to: "/12", foreign: true });
  });

  test("an address with a link is opened as of the network its link names: one written before the site moved opens at the test site", async () => {
    const core: Address = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251";
    const [BASE, SEPOLIA] = [8453, 84532];
    const [site, play] = ["https://site.example", "https://play.example"];
    /** Hand 12 of a chain, and its address as a site on that chain writes it. */
    const made = async (chainId: number, at: string) => {
      const seed = newSeed();
      const d = describeHand({ mode: "unlisted", title: "Who can lend me a tent?" });
      const hand: Hand = { handId: 12n, raiser: core, token: zeroAddress, rootKey: privateKeyToAddress(keyOfSeed(seed)), payoutGasK: 250, minClaimBps: 7_000, dataHash: d.dataHash };
      const options = { canonicalCore: core, siteChain: chainId };
      const link = await encodeLive({ domain: domain(chainId, core), hand, signedShakes: [], seed, ...(d.linkPart ? { attachments: d.linkPart } : {}) }, { ...options, ...(d.publicPart ? { publicPart: packAttachments(d.publicPart) } : {}) });
      return { hand, address: toAddress({ site: at, link, shape: d.shape, ...(d.publicPart ? { publicPart: d.publicPart } : {}) }, options) };
    };
    /** What is pasted at a site that stands on `chain` and names the other one. */
    const paste = (text: string, here: string, chain: number, other: { chainId: number; site: string }) => {
      const options = { canonicalCore: core, siteChain: chain };
      const read = readPaste(text, here, (origin, path, fragment) => (origin === other.site ? pathFromThere(other, chain, path, peekHeld(fragment, options)?.chainId) : path));
      if (read.kind !== "address") throw new Error(read.kind);
      return { read, open: (hand: Hand) => openHeld(read, async () => hand, options, (chainId) => chainId === chain) };
    };

    const old = await made(SEPOLIA, site);
    const atPlay = paste(old.address, play, SEPOLIA, { chainId: BASE, site });
    expect(atPlay.read.to).toStartWith("/12?d=");
    expect((await atPlay.open(old.hand)).head).toMatchObject({ chainId: SEPOLIA, handId: 12n });

    // The test site's own, pasted at the site on Base: of another network, and one press from the same address there.
    const now = await made(SEPOLIA, play);
    const other = { chainId: SEPOLIA, site: play };
    const atSite = paste(now.address, site, BASE, other);
    expect(atSite.read.to).toStartWith("/84532/12?d=");
    await expect(atSite.open(now.hand)).rejects.toMatchObject({ name: "UntrustedCore", chainId: SEPOLIA });
    expect(linkThere(other, SEPOLIA, atSite.read)).toBe(now.address);
  });

  test("the file imports nothing: Handy's server is built with a copy of it", () => {
    expect(readFileSync(join(import.meta.dir, "paste.ts"), "utf8")).not.toMatch(/^import\b|\bimport\(/m);
  });

  test("a pasted message gives up the one address in it, and what a sentence leaves after an address is dropped", () => {
    const address = `${HERE}/31337/7?d=abc#${LINK}`;
    const read = readPaste(address, HERE);
    expect(read.kind).toBe("address");
    expect(readPaste(`Who can lend me a tent?\n${address}`, HERE)).toEqual(read);
    expect(readPaste(`look: ${address} thanks`, HERE)).toEqual(read);
    expect(readPaste(`${address}.`, HERE)).toEqual(read);
    expect(readPaste(`(${address})`, HERE)).toEqual(read);
    expect(readPaste(`see «${address}», please`, HERE)).toEqual(read);
    // Two addresses: there is nothing to choose between them.
    expect(readPaste(`${address} ${address}`, HERE)).toEqual({ kind: "bad" });
  });

  test("anything else is not a link, and nothing is kept", () => {
    expect(readPaste("hello there", HERE)).toEqual({ kind: "bad" });
    expect(readPaste(`${HERE}/about#${LINK}`, HERE)).toEqual({ kind: "bad" });
    expect(readPaste(`${HERE}/`, HERE)).toEqual({ kind: "bad" });
    expect(readPaste("ftp://x.example/#link", HERE)).toEqual({ kind: "bad" });
    expect(readPaste(`${HERE}/31337/12#`, HERE)).toEqual({ kind: "public", to: "/31337/12", host: "127.0.0.1:18361", foreign: false });
  });
});

describe("cutKeys: secrets removed from text that leaves this device", () => {
  test("redacts the 32-byte key on an aHand-key/1 backup line while keeping addresses and other hashes", () => {
    const secret = `0x${"ab".repeat(32)}`;
    const raiser = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
    const txHash = `0x${"cd".repeat(32)}`;
    const keyLine = `aHand-key/1 84532 ${CORE} ${raiser} ${secret} 12345678`;
    const input = `Check tx ${txHash}\n${keyLine}\nAnd invisible aHand\u200B-key/1 84532 ${CORE} ${raiser} ${secret} deadbeef`;
    const cut = cutKeys(input);

    expect(cut).toContain(txHash);
    expect(cut).toContain(CORE);
    expect(cut).toContain(raiser);
    expect(cut).not.toContain(secret);
    expect(cut).toContain(`aHand-key/1 84532 ${CORE} ${raiser} ${KEY_REMOVED} 12345678`);
    expect(cutKeys(cut)).toBe(cut);
  });
});
