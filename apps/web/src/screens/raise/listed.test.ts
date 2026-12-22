import { describe, expect, test } from "bun:test";
import { describeHand, keyOfSeed, newSeed, openAddress, readDescription, type Hand } from "@ahand/sdk";
import type { Address } from "viem";
import { privateKeyToAddress } from "viem/accounts";

import { routeHandsOf, withPeople } from "../../ui/route-hands";
import { makeShake } from "../hand/held";
import { writeLinks } from "./link";
import { listLinkOf } from "./listed";

const CORE = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251" as Address;
const RAISER = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as Address;
const LIST = { address: "0x90F79bf6EB2c4f870365E785982E1f101E93b906" as Address, name: "A list" };
const SITE = "http://127.0.0.1:18311";
const options = { canonicalCore: CORE, siteChain: 31337 };

async function raised() {
  const seed = newSeed();
  const described = describeHand({ mode: "public", title: "A bass player for Saturday", content: "Two sets.", inbox: `0x${"22".repeat(32)}` });
  const hand: Hand = { handId: 7n, raiser: RAISER, token: CORE, rootKey: privateKeyToAddress(keyOfSeed(seed)), payoutGasK: 250, minClaimBps: 7000, dataHash: described.dataHash };
  const { address } = await writeLinks({ site: SITE, chainId: 31337, core: CORE, hand, seed, described, options });
  return { hand, address, open: (link: string) => openAddress(link, async () => hand, options) };
}

describe("the link an open list gets", () => {
  test("is the raiser's own passed on once: it names the list's shaker, keeps nothing and says the same words", async () => {
    const { hand, address, open } = await raised();
    const kept: string[] = [];
    const link = await listLinkOf(address, hand, LIST, { site: SITE, options, short: async (long) => (kept.push(long), `${SITE}/AbCdEfGhIjKl`) });
    expect(link).toBe(`${SITE}/AbCdEfGhIjKl`);

    const through = await open(kept[0]!);
    expect(through.signedShakes.map(({ shake }) => [shake.payee, shake.claimBps, shake.nextClaimBps])).toEqual([[LIST.address, 10_000, 10_000]]);
    expect(readDescription(through)).toEqual(readDescription(await open(address)));
    // The raiser's own link is as it was: straight from them.
    expect((await open(address)).signedShakes).toHaveLength(0);
  });

  test("goes whole when no short one could be kept, and is the raiser's own when the list's shaker is the raiser", async () => {
    const { hand, address, open } = await raised();
    for (const short of [async () => undefined, () => Promise.reject(new Error("no relay"))]) {
      const link = await listLinkOf(address, hand, LIST, { site: SITE, options, short });
      expect((await open(link!)).signedShakes).toHaveLength(1);
    }
    expect(await listLinkOf(address, hand, { ...LIST, address: RAISER }, { site: SITE, options, short: async () => "never" })).toBeUndefined();
  });

  test("a route names the list on its first pass alone, and whoever signed a pass over it", async () => {
    const { hand, address, open } = await raised();
    const first = await open((await listLinkOf(address, hand, LIST, { site: SITE, options, short: async () => undefined }))!);
    const again = await open((await makeShake(first, { marginBps: 0, payee: LIST.address }, SITE, options)).address);
    const named = routeHandsOf(again, { lists: [LIST] });
    expect(named.map(({ name, nameFrom }) => [name, nameFrom])).toEqual([[undefined, undefined], ["A list", "list"], [undefined, undefined]]);
    expect(routeHandsOf(again).some(({ name }) => name !== undefined)).toBe(false);
    const someone = "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65" as Address;
    const signed = withPeople(named, [someone, undefined], new Map());
    expect(signed[1]).toEqual({ role: "shaker", address: LIST.address, account: someone });
  });
});
