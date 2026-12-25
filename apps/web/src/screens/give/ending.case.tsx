import "fake-indexeddb/auto";

import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { i18n } from "@lingui/core";
import { plugin } from "bun";
import { afterAll, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { zeroHash, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAddress } from "viem/accounts";

import type { Hand } from "@ahand/sdk";

/**
 * What "Your answers" and an answer's own page say of how the Hand ended. The answers are real
 * links; Core's state of the Hand and the thanks each node has are played here. Run by
 * ending.test.ts in a process of its own: the played modules would stand for other files too.
 */
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${readFileSync(join(import.meta.dir, "../../config/config.example.json"), "utf8")};`, loader: "js" }));
  },
});

/** `thanks`: what each read of the thanks says in turn, the last one from then on. */
const net = { state: "open", thanks: [] as Hex[] };
const sdk = { ...(await import("@ahand/sdk")) };
mock.module("@ahand/sdk", () => ({ ...sdk, readThank: async () => ({ giveHash: net.thanks.length > 1 ? net.thanks.shift()! : net.thanks[0]!, dataHash: zeroHash }) }));
const chain = { ...(await import("../../chain")) };
mock.module("../../chain", () => ({
  ...chain,
  useNow: () => ({ number: 9n, timestamp: 100, stale: false }),
  useHand: () => ({ data: { state: net.state, hand, coreHand: { token: hand.token, closedAt: net.state === "open" ? 0 : 100, expiry: 200, openedAt: 1, reward: 100_000_000n } } }),
  useBlockRead: () => ({ data: undefined }),
}));
const links = { ...(await import("../my/place")) };
mock.module("../my/place", () => ({ ...links, GET_HAND: async () => hand }));

const { config } = await import("../../config");
const CORE: Address = config.cores.canonical!;
const seed = sdk.newSeed();
const hand: Hand = { handId: 7n, raiser: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8", token: config.tokens[0]!.address, rootKey: privateKeyToAddress(sdk.keyOfSeed(seed)), payoutGasK: 250, minClaimBps: 7_000, dataHash: zeroHash };
const OTHER = `0x${"cd".repeat(32)}` as Hex;

/** An answer to the Hand as the site makes one, kept on this device as one passed on by hand. */
async function answered(): Promise<{ id: string; giveHash: Hex }> {
  const { answerLink, confirmWithKey } = await import("./answer");
  const { keepGiven } = await import("./given");
  const link = await sdk.encodeLive({ domain: sdk.domain(31337, CORE), hand, signedShakes: [], seed }, links.OPTIONS);
  const opened = await sdk.openAddress(sdk.toAddress({ site: "https://ahand.test", link, shape: "bare" }), async () => hand, links.OPTIONS);
  const key = sdk.newKey();
  const outcome = await answerLink({ opened, signer: key.address, payee: "0x14dC79964da2C08b23698B3D3cc7Ca32193d9955", words: "I can", salt: `0x${"5a".repeat(32)}`, confirm: confirmWithKey(key.privateKey), client: {} as PublicClient, forwarder: null, site: "https://ahand.test", options: links.OPTIONS, checkOnChain: async () => undefined, blockNumber: async () => 1n });
  if (!outcome.ok) throw new Error(JSON.stringify(outcome));
  const id = await keepGiven({ hand: { chainId: 31337, core: CORE, handId: "7" }, giveLink: outcome.address, words: "I can", salt: `0x${"5a".repeat(32)}` });
  return { id: id!, giveHash: outcome.giveHash };
}

beforeAll(async () => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18303/my/given" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { compileCatalogue } = await import("../../i18n/catalogue");
  i18n.load("en", compileCatalogue({ ...(await import("../../i18n/common/en")).default, ...(await import("./en")).default, ...(await import("../my/en")).default, ...(await import("../thank/en")).default }));
  i18n.activate("en");
  // The pauses before a node is asked again are not sat through.
  const real = globalThis.setTimeout;
  globalThis.setTimeout = ((run: () => void, ms = 0) => real(run, ms >= 3_000 ? 60 : ms)) as typeof setTimeout;
});
afterAll(() => GlobalRegistrator.unregister());
beforeEach(() => void Object.assign(net, { state: "open", thanks: [] }));

/** Draws the list and the answer's page; `says` waits until both say how the Hand ended, and returns every line seen on the way. */
async function drawn(id: string) {
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { Ambient } = await import("../../ui/ambient");
  const { MyGiven, MyGivenPage } = await import("./Mine");
  const box = document.createElement("div");
  const root = createRoot(box);
  const of = (at: string) => [...box.querySelectorAll(`${at} [data-testid="my-ending"], ${at} .ah-ending, ${at} [data-testid="my-given-thanked"]`)].filter((one, n, all) => all.indexOf(one) === n).map((one) => one.textContent);
  return {
    async says(row: string[], page: string[]) {
      const seen = new Set<string>();
      let now = "";
      const wanted = JSON.stringify([row, page]);
      for (let n = 0; n < 60; n++) {
        await act(async () => {
          root.render(
            <Ambient lang="en" lens={false}>
              <div id="row">
                <MyGiven />
              </div>
              <div id="page">
                <MyGivenPage entryKey={id} />
              </div>
            </Ambient>,
          );
          await Bun.sleep(10);
        });
        now = JSON.stringify([of("#row"), of("#page")]);
        seen.add(now);
        if (now === wanted && n > 10) break;
      }
      expect(now).toBe(wanted);
      return seen;
    },
    done: () => act(async () => root.unmount()),
  };
}

const mine = await answered();

test("while the Hand is open nothing is said of an end", async () => {
  const page = await drawn(mine.id);
  await page.says([], []);
  await page.done();
});

test("thanked for this answer: the row and the page say so, with how much", async () => {
  Object.assign(net, { state: "thanked", thanks: [mine.giveHash] });
  const page = await drawn(mine.id);
  await page.says(["they thanked you", "$100"], ["The raiser thanked you for this answer.", "$100"]);
  await page.done();
});

test("a node that does not have the thanks yet is asked again, and in between nobody is told that another answer was thanked", async () => {
  Object.assign(net, { state: "thanked", thanks: [zeroHash, zeroHash, zeroHash, mine.giveHash] });
  const page = await drawn(mine.id);
  const seen = await page.says(["they thanked you", "$100"], ["The raiser thanked you for this answer.", "$100"]);
  expect([...seen].join()).not.toContain("another");
  await page.done();
});

test("thanked for another answer, and closed with nobody thanked: said on both", async () => {
  Object.assign(net, { state: "thanked", thanks: [OTHER] });
  const page = await drawn(mine.id);
  await page.says(["they thanked another answer"], ["they thanked another answer"]);
  net.state = "expired";
  await page.says(["Time's up"], ["Time's up"]);
  await page.done();
});
