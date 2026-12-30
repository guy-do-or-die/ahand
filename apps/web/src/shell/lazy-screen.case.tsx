import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { plugin } from "bun";
import { afterAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A layer over the page (Shell.tsx "Log in", a person's sheet) whose code cannot load. Run by
 * lazy-screen.test.ts in a process of its own: it puts a document on the global object.
 */
const example = readFileSync(join(import.meta.dir, "../config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});
GlobalRegistrator.register({ url: "http://localhost/" });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(() => GlobalRegistrator.unregister());

const { act, Suspense } = await import("react");
const { createRoot } = await import("react-dom/client");
const { i18n, setLang } = await import("../i18n");
const { lazyScreen } = await import("./lazyScreen");
await setLang("en");
i18n.activate("en");

const box = document.createElement("div");
document.body.append(box);
const root = createRoot(box);
const find = (id: string) => box.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const settle = () => act(() => Bun.sleep(20));

test("the reason stands in the layer's own frame, the page under it keeps what was typed, and the layer opened again asks again by itself", async () => {
  // The site cannot be asked either: the network is away.
  globalThis.fetch = (async () => Promise.reject(new TypeError("Failed to fetch"))) as never;
  let away = true;
  let asked = 0;
  const Layer = lazyScreen(
    async () => {
      asked++;
      if (away) throw new TypeError("Failed to fetch dynamically imported module");
      return { default: () => <p data-testid="layer">Log in</p> };
    },
    ({ children }) => <div data-testid="frame">{children}</div>,
  );
  const page = (open: boolean) => (
    <>
      <input data-testid="words" />
      <Suspense>{open ? <Layer /> : null}</Suspense>
    </>
  );
  await act(async () => root.render(page(false)));
  const words = find("words") as HTMLInputElement;
  words.value = "I know a quiet room";

  await act(async () => root.render(page(true)));
  await settle();
  expect(find("frame")?.contains(find("shell-offline"))).toBe(true);
  expect(find("shell-offline")?.dataset.value).toBe("common.time.offline");
  expect(find("words")).toBe(words);
  expect(words.value).toBe("I know a quiet room");

  // Try again, with the network still away: the reason stays.
  const before = asked;
  await act(async () => find("shell-offline-retry")!.click());
  await settle();
  expect(asked).toBeGreaterThan(before);
  expect(find("shell-offline")).not.toBeNull();

  // Closed, the network back, opened again: no stale word that it is away.
  await act(async () => root.render(page(false)));
  away = false;
  await act(async () => root.render(page(true)));
  await settle();
  expect(find("shell-offline")).toBeNull();
  expect(find("layer")?.textContent).toBe("Log in");
  expect((find("words") as HTMLInputElement).value).toBe("I know a quiet room");
});
