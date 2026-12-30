import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { plugin } from "bun";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { zeroAddress, type Address } from "viem";

const example = readFileSync(join(import.meta.dir, "../config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

beforeAll(() => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18303/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => GlobalRegistrator.unregister());

/** A Shake carries its payee's address whether it keeps a share or not, and Core's `Shaken` event shows it for good. */
test("a pass that names one's own account says the address becomes public, with a share kept too", async () => {
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { Ambient } = await import("./ambient");
  const { PayeePicker } = await import("./PayeePicker");
  const account: Address = "0x00000000000000000000000000000000000B0b01";
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  const said = async (share: boolean) => {
    await act(async () =>
      root.render(
        <Ambient lang="en" lens={false}>
          <PayeePicker key={String(share)} purpose="shake" allowNone={!share} meFirst share={share} account={account} onConnect={() => undefined} ctx={{ core: zeroAddress, raiser: zeroAddress, token: zeroAddress }} onChange={() => undefined} />
        </Ambient>,
      ),
    );
    return box.textContent;
  };
  const exposed = "If this route is thanked, you can record a 🤝. Your address is then public for good.";
  expect(await said(false)).toContain(exposed);
  expect(await said(true)).toContain(`Your share lands in your account. ${exposed}`);
  await act(async () => (root.unmount(), box.remove()));
});
