import { expect, test } from "bun:test";
import { openAddress, seenShort } from "@ahand/sdk";

import { makeShort, openShort, ShortNotFound } from "../../src/short";
import { A, CORE, SITE, getHand, relay } from "./relay-fixture";

const options = { canonicalCore: CORE };
const LINK = A.split("#")[1]!;

/**
 * The short link end to end on the stand's relay: a real address of the fixture's Hand is stored,
 * its short form is read back into the same long address, and that opens as before. With a card,
 * the open part is stored apart under the ephemeral author's public key.
 */

// The relay is the fixture's, shared by every file of this process: it is not stopped here.

const split = (address: string) => {
  const mark = address.indexOf("#");
  return { before: address.slice(0, mark), fragment: address.slice(mark + 1) };
};

test("a bare address: /h/#<author+K>, read back into the same address, which opens", async () => {
  const long = `${SITE}/h/#${LINK}`;
  const short = await makeShort(long, SITE, [relay.url]);
  expect(short).toBeDefined();
  expect(short!.link).toMatch(new RegExp(`^${SITE}/h/#[A-Za-z0-9_-]{66}$`));
  const { before, fragment } = split(short!.link);
  const seen = seenShort(before, fragment)!;
  expect(seen.card).toBe(false);
  const back = await openShort(seen, before, SITE, [relay.url]);
  expect(`${back.before}#${back.fragment}`).toBe(long);
  const opened = await openAddress(`${back.before}#${back.fragment}`, getHand, options);
  expect(opened.hand.handId).toBe(7n);
  // The QR's digits point at the same address.
  const qr = split(short!.qr);
  expect(await openShort(seenShort(qr.before, qr.fragment)!, qr.before, SITE, [relay.url])).toEqual(back);
});

test("an address with a path: /<43-char author>#K, and mixing another author fails closed", async () => {
  const long = `${SITE}/31337/7#${LINK}`;
  const short = await makeShort(long, SITE, [relay.url]);
  const { before, fragment } = split(short!.link);
  expect(before).toMatch(new RegExp(`^${SITE}/[A-Za-z0-9_-]{43}$`));
  expect(fragment).toMatch(/^[A-Za-z0-9_-]{23}$/);
  const back = await openShort(seenShort(before, fragment)!, before, SITE, [relay.url]);
  expect(`${back.before}#${back.fragment}`).toBe(long);
  const other = split((await makeShort(long, SITE, [relay.url]))!.link);
  await expect(openShort(seenShort(other.before, fragment)!, other.before, SITE, [relay.url])).rejects.toBeInstanceOf(ShortNotFound);
});

test("a short link no relay keeps is ShortNotFound, not a wrong Hand, and names the relays it asked", async () => {
  const short = await makeShort(`${SITE}/#${LINK}`, SITE, [relay.url]);
  const { before, fragment } = split(short!.link);
  const seen = seenShort(before, fragment)!;
  seen.key = seen.key.map((byte, index) => (index === 0 ? byte ^ 1 : byte));
  const failed = await openShort(seen, before, SITE, [relay.url]).catch((error: unknown) => error);
  expect(failed).toBeInstanceOf(ShortNotFound);
  expect((failed as ShortNotFound).relays).toEqual([relay.url]);
});

test("no relay that keeps it: no short link, the long one stays", async () => {
  expect(await makeShort(`${SITE}/#${LINK}`, SITE, [])).toBeUndefined();
  expect(await makeShort(`${SITE}/#${LINK}`, SITE, ["ws://127.0.0.1:9"])).toBeUndefined();
});
