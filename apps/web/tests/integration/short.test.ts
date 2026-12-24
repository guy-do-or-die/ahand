import { expect, test } from "bun:test";
import { newBlobSigner, sealBlob, storeBlobs } from "@ahand/deliver";
import { cardReader, openAddress, openKeyIn, seenShort, shortReader } from "@ahand/sdk";

import { makeShort, openOpenShort, openShort, ShortNotFound } from "../../src/short";
import { A, CORE, SITE, getHand, relay } from "./relay-fixture";

const options = { canonicalCore: CORE };
const LINK = A.split("#")[1]!;

/**
 * The short link end to end on the stand's relay: a real address of the fixture's Hand is stored,
 * its short form is read back into the same long address, and that opens as before. With a card,
 * what stood before `#` is stored apart under the card key; an open short link holds the whole
 * address under its open key.
 */

// The relay is the fixture's, shared by every file of this process: it is not stopped here.

const split = (address: string) => {
  const mark = address.indexOf("#");
  return { before: address.slice(0, mark), fragment: address.slice(mark + 1) };
};

test("a bare address: /h/#K, 43 characters on ahand.in, read back into the same address, which opens", async () => {
  const long = `${SITE}/h/#${LINK}`;
  const short = await makeShort(long, SITE, [relay.url]);
  expect(short).toBeDefined();
  expect(short!.link).toMatch(new RegExp(`^${SITE}/h/#[A-Za-z0-9_-]{23}$`));
  const { before, fragment } = split(short!.link);
  const seen = seenShort(before, fragment)!;
  expect(seen.cardKey).toBeUndefined();
  const back = await openShort(seen, before, SITE, [relay.url]);
  expect(`${back.before}#${back.fragment}`).toBe(long);
  const opened = await openAddress(`${back.before}#${back.fragment}`, getHand, options);
  expect(opened.hand.handId).toBe(7n);
  // The QR's digits point at the same address.
  const qr = split(short!.qr);
  expect(qr.fragment).toMatch(/^[0-9]{41}$/);
  expect(await openShort(seenShort(qr.before, qr.fragment)!, qr.before, SITE, [relay.url])).toEqual(back);
});

test("an address with a path: /<card key>#K, and another link's card key before the same key fails closed", async () => {
  const long = `${SITE}/31337/7#${LINK}`;
  const short = await makeShort(long, SITE, [relay.url]);
  const { before, fragment } = split(short!.link);
  expect(before).toMatch(new RegExp(`^${SITE}/[A-Za-z0-9_-]{16}$`));
  expect(fragment).toMatch(/^[A-Za-z0-9_-]{23}$/);
  const back = await openShort(seenShort(before, fragment)!, before, SITE, [relay.url]);
  expect(`${back.before}#${back.fragment}`).toBe(long);
  // The site it was posted on put its own parameter before the `#`: the same address, without it.
  const tapped = `${before}?fbclid=IwAR0abc`;
  expect(await openShort(seenShort(tapped, fragment)!, tapped, SITE, [relay.url])).toEqual(back);
  const other = split((await makeShort(long, SITE, [relay.url]))!.link);
  await expect(openShort(seenShort(other.before, fragment)!, other.before, SITE, [relay.url])).rejects.toBeInstanceOf(ShortNotFound);
});

test("a public Hand's address: /<open key>, nothing after #, read back into the same address", async () => {
  const long = `${SITE}/31337/7?d=AAAA#${LINK}`;
  const short = await makeShort(long, SITE, [relay.url], { open: true });
  expect(short!.link).toMatch(new RegExp(`^${SITE}/[A-Za-z0-9_-]{12}$`));
  expect(short!.qr).toBe(short!.link);
  const openKey = openKeyIn(new URL(short!.link).pathname)!;
  const back = await openOpenShort(openKey, SITE, [relay.url]);
  expect(`${back.before}#${back.fragment}`).toBe(long);
});

test("someone else's events sent to the same key are passed over: only the record that hashes to the key opens", async () => {
  const long = `${SITE}/31337/7#${LINK}`;
  const short = await makeShort(long, SITE, [relay.url]);
  const { before, fragment } = split(short!.link);
  const seen = seenShort(before, fragment)!;
  // Anyone who reads the relay sees the tag and may send to it: here, another Hand's address, newer than the record.
  // Even sealed with the record's own conversation key, which anyone holding the link can derive.
  const forged = [shortReader(seen.key), cardReader(seen.cardKey!)].map((reader) => sealBlob({ sign: newBlobSigner(), ...reader }, "AAAAAAAAAAAAAAAAAAAAAA/31337/8#forged"));
  await storeBlobs([relay.url], forged, { need: 1 });
  const back = await openShort(seen, before, SITE, [relay.url]);
  expect(`${back.before}#${back.fragment}`).toBe(long);
});

test("a short link no relay keeps is ShortNotFound, not a wrong Hand, and names the relays it asked", async () => {
  const short = await makeShort(`${SITE}/h/#${LINK}`, SITE, [relay.url]);
  const { before, fragment } = split(short!.link);
  const seen = seenShort(before, fragment)!;
  seen.key = seen.key.map((byte, index) => (index === 0 ? byte ^ 1 : byte));
  const failed = await openShort(seen, before, SITE, [relay.url]).catch((error: unknown) => error);
  expect(failed).toBeInstanceOf(ShortNotFound);
  expect((failed as ShortNotFound).relays).toEqual([relay.url]);
  expect((failed as ShortNotFound).answered).toBe(true);
  // One relay that answered is enough to say it was not found; with none, nothing is known of the link.
  const mixed = await openShort(seen, before, SITE, ["ws://127.0.0.1:9", relay.url]).catch((error: unknown) => error);
  expect((mixed as ShortNotFound).answered).toBe(true);
  const silent = await openShort(seen, before, SITE, ["ws://127.0.0.1:9"]).catch((error: unknown) => error);
  expect(silent).toBeInstanceOf(ShortNotFound);
  expect((silent as ShortNotFound).answered).toBe(false);
});

test("no relay that keeps it: no short link, the long one stays", async () => {
  expect(await makeShort(`${SITE}/h/#${LINK}`, SITE, [])).toBeUndefined();
  expect(await makeShort(`${SITE}/h/#${LINK}`, SITE, ["ws://127.0.0.1:9"])).toBeUndefined();
});
