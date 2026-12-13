import { describe, expect, it } from "bun:test";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { bytesToHex } from "nostr-tools/utils";

import { HTTP_AUTH_KIND, checkWatch, signedWatch, thanksMaterial, type Hex } from "../src/index.ts";

const URL_ = "https://ahand.test/api/notify/watch";
const NOW = 1_800_000_000;
const TO = { via: "farcaster" as const, url: "https://api.farcaster.xyz/v1/frame-notifications", token: "t" };
const THANKS = { chainId: 84532, core: "0xA04fBac5B6e3DB6f4a2e077A79452C8C460eb9A7", handId: "12", signer: "0x1111111111111111111111111111111111111111", dataHash: `0x${"AB".repeat(32)}` };

describe("a watch", () => {
  it("is signed by its key for one URL and one body, and checks back", async () => {
    const sk = generateSecretKey();
    const request = await signedWatch(URL_, `0x${bytesToHex(sk)}` as Hex, { to: TO, lang: "ru", role: "giver", thanks: THANKS }, NOW);
    expect(request.auth.kind).toBe(HTTP_AUTH_KIND);
    expect(request.auth.pubkey).toBe(getPublicKey(sk));
    expect(JSON.parse(request.watch)).toEqual({ v: 1, key: getPublicKey(sk), to: TO, lang: "ru", role: "giver", thanks: THANKS });
    expect(await checkWatch(request, URL_, NOW + 299)).toMatchObject({ ok: true });
    expect(await checkWatch(request, URL_, NOW + 301)).toMatchObject({ ok: false });
    expect(await checkWatch(request, `${URL_}x`, NOW)).toEqual({ ok: false, why: "signed for another address" });
  });

  it("names a thanks only for a giver, and only in full", async () => {
    const secret = `0x${bytesToHex(generateSecretKey())}` as Hex;
    const raiser = await signedWatch(URL_, secret, { to: TO, lang: "en", role: "raiser", thanks: THANKS }, NOW);
    expect(await checkWatch(raiser, URL_, NOW)).toEqual({ ok: false, why: "only a giver waits for a thanks" });
    const partial = await signedWatch(URL_, secret, { to: TO, lang: "en", role: "giver", thanks: { ...THANKS, dataHash: "0x12" } }, NOW);
    expect(await checkWatch(partial, URL_, NOW)).toEqual({ ok: false, why: "the thanks names no dataHash" });
  });

  it("names the way it travels, and only a known one", async () => {
    const secret = `0x${bytesToHex(generateSecretKey())}` as Hex;
    const other = await signedWatch(URL_, secret, { to: { ...TO, via: "pigeon" } as never, lang: "en", role: "raiser" }, NOW);
    expect(await checkWatch(other, URL_, NOW)).toEqual({ ok: false, why: "an unknown way to be told" });
  });

  it("is taken back by the same key, in the same form", async () => {
    const secret = `0x${bytesToHex(generateSecretKey())}` as Hex;
    const back = await signedWatch(URL_, secret, { to: TO, lang: "en", role: "raiser", stop: true }, NOW);
    expect(await checkWatch(back, URL_, NOW)).toMatchObject({ ok: true, watch: { stop: true } });
    const odd = await signedWatch(URL_, secret, { to: TO, lang: "en", role: "raiser", stop: "later" as never }, NOW);
    expect(await checkWatch(odd, URL_, NOW)).toEqual({ ok: false, why: "neither a watch nor its end" });
  });

  it("files a thanks under one spelling of the Give", () => {
    expect(thanksMaterial(THANKS)).toBe(thanksMaterial({ ...THANKS, core: THANKS.core.toLowerCase(), handId: "012", dataHash: THANKS.dataHash.toLowerCase() }));
    expect(thanksMaterial(THANKS)).toBe(`84532:0xa04fbac5b6e3db6f4a2e077a79452c8c460eb9a7:12:0x1111111111111111111111111111111111111111:0x${"ab".repeat(32)}`);
  });
});
