import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { zeroAddress } from "viem";

import type { AddressReading, MoneyReading } from "./judge";

/**
 * A screen goes by what it was told stands in a field. A field that leaves the page and comes back
 * starts over, and says so when it appears, so no address or amount from before is acted on.
 */

beforeAll(() => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18303/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => GlobalRegistrator.unregister());

test("the address and the amount fields say what stands in them when they appear, and again when they come back", async () => {
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { Ambient } = await import("./ambient");
  const { AddressInput } = await import("./AddressInput");
  const { MoneyInput } = await import("./MoneyInput");
  const address = "0x00000000000000000000000000000000000b0b01";
  const heard: { to?: AddressReading; amount?: MoneyReading } = {};
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  const show = (there: boolean, initial?: bigint) =>
    act(async () =>
      root.render(
        <Ambient lang="en" lens={false}>
          {there ? (
            <>
              <AddressInput label="To" ctx={{ core: zeroAddress, raiser: zeroAddress, token: zeroAddress }} onReading={(reading) => void (heard.to = reading)} />
              <MoneyInput label="How much" decimals={6} {...(initial === undefined ? {} : { initial })} onReading={(reading) => void (heard.amount = reading)} />
            </>
          ) : null}
        </Ambient>,
      ),
    );
  // The field's own handler, as React calls it: react-dom hears no input event where it was loaded before there was a document.
  const type = (selector: string, text: string) =>
    act(async () => {
      const field = box.querySelector(selector)! as unknown as Record<string, { onChange(event: { target: { value: string } }): void }>;
      field[Object.keys(field).find((key) => key.startsWith("__reactProps$"))!]!.onChange({ target: { value: text } });
    });

  await show(true);
  expect(heard).toEqual({ to: { status: "empty" }, amount: { status: "empty" } });
  await type("textarea", address);
  await type("input", "50");
  expect(heard.to?.status).toBe("ok");
  expect(heard.amount).toEqual({ status: "ok", amount: 50_000_000n });

  await show(false);
  await show(true, 80_000_000n);
  expect(box.querySelector("textarea")!.value).toBe("");
  expect(box.querySelector("input")!.value).toBe("80");
  expect(heard).toEqual({ to: { status: "empty" }, amount: { status: "ok", amount: 80_000_000n } });
  await act(async () => (root.unmount(), box.remove()));
});
