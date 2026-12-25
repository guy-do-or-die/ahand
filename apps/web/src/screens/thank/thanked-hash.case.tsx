import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { plugin } from "bun";
import { expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { zeroHash, type Hex } from "viem";

/**
 * Which answer a Hand was thanked for, when the node asked stands a block behind the one that said
 * it was thanked. What each read of the thank says is played here. Run by thanked-hash.test.ts in a
 * process of its own: the played module would stand for other files too.
 */
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${readFileSync(join(import.meta.dir, "../../config/config.example.json"), "utf8")};`, loader: "js" }));
  },
});

const GIVE = `0x${"AB".repeat(32)}` as Hex;
const said: (Hex | undefined)[] = [zeroHash, undefined, GIVE];
let asked = 0;
const sdk = { ...(await import("@ahand/sdk")) };
mock.module("@ahand/sdk", () => ({
  ...sdk,
  readThank: async () => {
    const giveHash = said[Math.min(asked++, said.length - 1)];
    if (!giveHash) throw new Error("the network is away");
    return { giveHash, dataHash: zeroHash };
  },
}));

test("a node with no thank yet, and one that does not answer, are asked again after longer pauses, and once it is known no more", async () => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18303/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const pauses: number[] = [];
  // The pauses are not sat through.
  const real = globalThis.setTimeout;
  globalThis.setTimeout = ((run: () => void, ms = 0) => (ms >= 3_000 ? (pauses.push(ms), real(run, 20)) : real(run, ms))) as typeof setTimeout;
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const { useThankedHash } = await import("./thanked");
  const seen: (string | undefined)[] = [];
  function Reads() {
    const hash = useThankedHash("thanked", "0x000000000000000000000000000000000000c0fe", 7n, 31337);
    if (seen.at(-1) !== hash || seen.length === 0) seen.push(hash);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Reads />));
  await act(() => Bun.sleep(300));
  expect(seen).toEqual([undefined, GIVE.toLowerCase()]);
  expect(pauses).toEqual([3_000, 6_000]);
  expect(asked).toBe(3);
  await act(async () => root.unmount());
  await GlobalRegistrator.unregister();
});
