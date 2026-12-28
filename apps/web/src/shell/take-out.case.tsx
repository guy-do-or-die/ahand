import "fake-indexeddb/auto";

import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { costOf, type Call } from "@ahand/sdk";
import { plugin } from "bun";
import { afterAll, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createPublicClient, custom, getAddress, RpcRequestError, type Address, type Hex, type PublicClient } from "viem";

import type { Intent, SendOptions, SendResult } from "../wallet";

/**
 * Take out as a person meets it (PersonMoney.tsx): the form is drawn, filled and held. The chain's
 * reads and the wallet are played here; what keeps a send on the device (useKeptSend) is the real
 * one. Run by take-out.test.ts in a process of its own: the played modules would stand for other
 * files too.
 */

plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${readFileSync(join(import.meta.dir, "../config/config.example.json"), "utf8")};`, loader: "js" }));
  },
});

const ME: Address = getAddress("0x00000000000000000000000000000000000000c1");
const EXCHANGE: Address = getAddress("0x00000000000000000000000000000000000000aa");
const HELD = 100_000_000n;

/** Sends asked of the wallet, and the kept ones looked for. */
let sent: (readonly Call[])[] = [];
let resumed: Intent[] = [];
/** How the wallet answers: with nothing yet, or at once with a result. */
let answer: SendResult | undefined;
/** Whether the intent gets its hash (the wallet answered) before the page goes. */
let hashed = true;
/** Whether the network has not seen the send after the whole wait. */
let unseen = false;

/** How long the store takes over a read, in ms. */
let slow = 0;
/** Reads under way in the store. */
let reading = 0;
const store = await import("../store/db");
const { get } = store;
mock.module("../store/db", () => ({ ...store, get: async (...args: Parameters<typeof get>) => (reading++, get(...args).finally(() => (reading--, Bun.sleep(slow)))) }));

const { config } = await import("../config");
const cost = { status: "ok", gas: 60_000n, cost: costOf(60_000n, config.prices) };
const hooks = await import("../chain/hooks");
/** A node that answers, and tells nothing. */
const node = createPublicClient({ transport: custom({ request: async () => Promise.reject(new RpcRequestError({ body: {}, url: "http://node", error: { code: -32601, message: "not here" } })) }, { retryCount: 0 }) }) as PublicClient;
mock.module("../chain/hooks", () => ({ ...hooks, clientOf: () => node, useBlockRead: () => ({ data: 10n ** 18n, loading: false }), useCost: (calls?: unknown[]) => (calls ? cost : { status: "idle" }) }));
const wallet = await import("../wallet/useSend");
mock.module("../wallet/useSend", () => ({
  ...wallet,
  useSend: () => {
    const { useCallback, useEffect, useRef, useState } = require("react") as typeof import("react");
    const [state, setState] = useState<Record<string, unknown>>({ phase: "idle", step: 0, of: 0, atomic: false });
    const stop = useRef<(result: SendResult) => void>(undefined);
    const stopped: SendResult = { ok: false, reason: "stopped", step: 0, sent: [] };
    useEffect(() => () => stop.current?.(stopped), []);
    const wait = () => new Promise<SendResult>((resolve) => (stop.current = resolve));
    const send = useCallback(async (calls: readonly Call[], options: SendOptions = {}) => {
      sent.push(calls);
      const step = options.steps?.[0];
      const intent: Intent = { kind: "tx", chainId: 31337, step: 0, of: 1, from: ME, nonce: 4, fromBlock: 10, ...(step ? { action: step.action, ...(step.effect ? { effect: step.effect } : {}) } : {}) };
      setState({ phase: "asking", step: 0, of: 1, atomic: false });
      await options.onIntent?.(intent);
      if (answer) {
        setState({ phase: answer.ok ? "done" : "failed", step: 0, of: 1, atomic: false });
        return answer;
      }
      if (hashed) await options.onIntent?.({ ...intent, hash: "0x01" as Hex });
      setState({ phase: "watching", step: 0, of: 1, atomic: false, reached: "sent" });
      return wait();
    }, []);
    const resume = useCallback(async (intent: Intent) => {
      resumed.push(intent);
      setState({ phase: "watching", step: 0, of: 1, atomic: false, reached: "sent", unseen });
      return wait();
    }, []);
    const letGo = useCallback(() => {
      stop.current?.(stopped);
      setState({ phase: "failed", step: 0, of: 1, atomic: false });
    }, []);
    return { state, send, resume, letGo };
  },
}));

beforeAll(async () => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18303/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { i18n } = await import("@lingui/core");
  const { compileCatalogue } = await import("../i18n/catalogue");
  const { default: common } = await import("../i18n/common/en");
  i18n.load("en", compileCatalogue(common));
  i18n.activate("en");
});
afterAll(() => GlobalRegistrator.unregister());

let named = 0;
beforeEach(async () => {
  const { configureDb } = await import("../store/db");
  configureDb({ name: `ahand-take-out-${process.pid}-${named++}` });
  sent = [];
  resumed = [];
  answer = undefined;
  hashed = true;
  unseen = false;
  slow = 0;
});

/** The sheet's money line with Take out open. */
async function sheet() {
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { MoneyWays } = await import("./PersonMoney");
  const token = config.tokens[0]!;
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  const wait = (ms: number) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
  // An element's own handler, as React calls it (ui/fields.test.tsx).
  const props = (selector: string) => {
    const element = box.querySelector(selector) as unknown as Record<string, Record<string, (event: unknown) => void>>;
    return element[Object.keys(element).find((key) => key.startsWith("__reactProps$"))!]!;
  };
  const show = (held: bigint) => act(async () => root.render(<MoneyWays address={ME} token={token} held={held} sum={null} />));
  await show(HELD);
  await act(async () => props('[data-testid="shell-person-out"]').onClick!({}));
  // The device's record is read, however long a busy machine takes over it.
  do await wait(50);
  while (reading > 0);
  const button = () => box.querySelector('[data-testid="shell-person-out-send"]') as HTMLButtonElement;
  return {
    text: () => box.textContent ?? "",
    button,
    type: async (field: "textarea" | "input", value: string) => {
      await act(async () => props(field).onChange!({ target: { value } }));
      await wait(10);
    },
    /** Two presses with no hold confirm, as an assistive tool presses (ui/hold.ts). */
    press: async () => {
      for (let n = 0; n < 2 && button() && !button().disabled; n++) await act(async () => props('[data-testid="shell-person-out-send"]').onClick!({ preventDefault() {} }));
      await wait(50);
    },
    click: async (selector: string) => {
      await act(async () => props(selector).onClick!({}));
      await wait(50);
    },
    /** The balance as the next block reads it. */
    show,
    has: (selector: string) => box.querySelector(selector) !== null,
    close: async () => {
      await act(async () => root.unmount());
      box.remove();
      await new Promise((resolve) => setTimeout(resolve, 20));
    },
  };
}

test("money sent, and the sheet closed or the page reloaded before it landed: opened again, Take out follows it and sends nothing more", async () => {
  const first = await sheet();
  await first.type("textarea", EXCHANGE);
  await first.type("input", "20");
  await first.press();
  expect(sent).toHaveLength(1);
  await first.close();

  // What is followed stands in the fields: the whole balance beside "it isn't known whether this went out" would be read as all of it on its way.
  const again = await sheet();
  expect((document.querySelector("textarea") as HTMLTextAreaElement).value).toBe(EXCHANGE);
  expect((document.querySelector('input[inputmode="decimal"]') as HTMLInputElement).value).toBe("20");
  await again.press();
  expect(sent).toHaveLength(1);
  expect(resumed.map((intent) => intent.effect)).toEqual([{ to: EXCHANGE, amount: "20000000" }]);
  expect(again.text()).toContain("Nothing is sent a second time.");
  await again.close();
});

test("a send nobody can find does not close Take out for good, and is not said to be on its way", async () => {
  hashed = false;
  const first = await sheet();
  await first.type("textarea", EXCHANGE);
  await first.type("input", "20");
  await first.press();
  await first.close();

  unseen = true;
  const again = await sheet();
  expect(again.text()).toContain("It isn't known yet whether this went out.");
  expect(again.text()).not.toContain("Already sent from this device");
  expect(again.text()).not.toContain("Sending…");
  expect(again.button().disabled).toBe(true);
  await again.click('[data-testid="kit-stop-waiting"]');
  await again.type("textarea", EXCHANGE);
  await again.type("input", "20");
  expect(again.button().disabled).toBe(false);
  await again.close();

  // Let go once, it does not hold the next opening too.
  unseen = false;
  const later = await sheet();
  await later.type("textarea", EXCHANGE);
  await later.type("input", "20");
  expect(later.text()).not.toContain("It isn't known yet");
  expect(later.button().disabled).toBe(false);
  await later.close();
});

test("held again while a slow store is still read, after Stop waiting: Take out sends once", async () => {
  const first = await sheet();
  await first.type("textarea", EXCHANGE);
  await first.type("input", "20");
  await first.press();
  await first.close();
  unseen = true;
  const again = await sheet();
  await again.click('[data-testid="kit-stop-waiting"]');
  await again.type("textarea", EXCHANGE);
  await again.type("input", "20");
  slow = 400;
  await again.press();
  await again.press();
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  // One before, one now.
  expect(sent).toHaveLength(2);
  await again.close();
});

test("a send the wallet took and the network has not seen: Stop waiting lets go for this visit, and the next one looks again", async () => {
  const first = await sheet();
  await first.type("textarea", EXCHANGE);
  await first.type("input", "20");
  await first.press();
  await first.close();

  unseen = true;
  const again = await sheet();
  expect(again.text()).toContain("It may still go through: look at your balance before you press again.");
  await again.click('[data-testid="kit-stop-waiting"]');
  await again.close();
  const later = await sheet();
  expect(later.text()).toContain("Already sent from this device");
  expect(later.button().disabled).toBe(true);
  await later.close();
});
