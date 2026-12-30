import "fake-indexeddb/auto";

import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { plugin } from "bun";
import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { i18n } from "@lingui/core";

import { compileCatalogue } from "../i18n/catalogue";
import common from "../i18n/common/en";
import person from "../screens/person/en";

/**
 * Names in the person sheet (shell/PersonSheet.tsx, names.ts): the viewer's own sheet asks no
 * index, a press on the own name goes to the account's own page (screens/person), which asks it
 * once, and the name it gives is kept on this device, so the own sheet then stands under it with
 * no new request; "Names from other services"
 * turned off asks nothing anywhere and forgets the name kept. The wallet is played here (an account
 * in), and so is the index: run by person-names.test.ts in a process of its own, since the played
 * wallet would stand for other files too.
 */

plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${readFileSync(join(import.meta.dir, "../config/config.example.json"), "utf8")};`, loader: "js" }));
  },
});

const MILA = "0x14dC79964da2C08b23698B3D3cc7Ca32193d9955";
const INDEX = "https://names.example";
const asked: string[] = [];

const real = await import("../wallet");
mock.module("../wallet", () => ({
  ...real,
  useWallet: () => ({ ready: true, status: "connected", address: MILA, onChain: true, canSend: true }),
}));

beforeAll(() => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18304/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  i18n.load("en", compileCatalogue({ ...common, ...person }));
  i18n.activate("en");
  // The index knows mila.eth for this very address; nothing else on the network answers.
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith(`${INDEX}/ns/batch/`)) {
      asked.push(decodeURIComponent(url));
      const entry = { platform: "ens", identity: "mila.eth", address: MILA.toLowerCase(), aliases: ["ens,mila.eth", `ens,${MILA.toLowerCase()}`] };
      return new Response(JSON.stringify([entry]));
    }
    return new Response("no", { status: 503 });
  }) as typeof fetch;
});
afterAll(() => GlobalRegistrator.unregister());

test("the own sheet stands under the name the index gave when the person pressed for it, asks nothing for it, and with names off asks nothing at all", async () => {
  const { config } = await import("../config");
  const { configureDb, loadPrefs } = await import("../store/db");
  const { initNames, namesSaved } = await import("../names");
  const { nameLabel, nameOnScreen } = await import("../default-name");
  const { TID } = await import("../testids");
  const { personShown, showMe, usePersonShown } = await import("./person");
  const PersonSheet = (await import("./PersonSheet")).default;
  const PersonScreen = (await import("../screens/person")).default;
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  configureDb({ name: `ahand-person-names-${process.pid}` });
  (config as { names?: { resolver: string } }).names = { resolver: INDEX };
  initNames({});

  function Shown() {
    const shown = usePersonShown();
    return shown ? <PersonSheet shown={shown} /> : null;
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(<Shown />);
    showMe();
  });
  const sheet = () => document.querySelector(`[data-testid="${TID.shell.person}"]`)!;
  const title = () => sheet().querySelector("h2")!.textContent!.trim();
  const press = async (testId: string) => {
    await act(async () => (sheet().querySelector(`[data-testid="${testId}"]`) as HTMLElement).click());
  };
  const settle = async () => {
    for (let n = 0; n < 5; n++) await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  };
  const worked = nameOnScreen(nameLabel(MILA as `0x${string}`));
  // The own page, drawn where a press on the own name went: what it names the account, then gone again.
  const page = document.createElement("div");
  document.body.append(page);
  const onPage = async (): Promise<string> => {
    await press(TID.shell.personName);
    expect(personShown()).toBeUndefined();
    expect(window.location.pathname).toBe(`/p/${MILA}`);
    const pageRoot = createRoot(page);
    await act(async () => pageRoot.render(<PersonScreen params={{ account: MILA }} />));
    await settle();
    const block = page.querySelector(`[data-testid="${TID.person.block}"]`)!;
    expect(block.getAttribute("data-mine")).toBe("true");
    expect(page.querySelector("h1")!.textContent).toBe("How others see you");
    // The page is that place already: its name opens nothing.
    expect(block.querySelector(`[data-testid="${TID.shell.personName}"]`)).toBeNull();
    const named = block.querySelector("h2")!.textContent!.trim();
    await act(async () => pageRoot.unmount());
    await act(async () => showMe());
    return named;
  };

  // The own sheet asks no index: the name worked out from the address.
  await settle();
  expect(sheet().getAttribute("data-who")).toBe("me");
  expect(title()).toBe(worked);
  expect(asked).toHaveLength(0);

  // The own page asks it once, opened by the press.
  expect(await onPage()).toBe("mila.eth");
  expect(asked).toHaveLength(1);
  await namesSaved();
  // One record: the account, the name and where it is from.
  expect((await loadPrefs()).ownName).toEqual({ address: MILA.toLowerCase(), name: "mila.eth", source: "ens" });

  // Back in the own sheet that name stands, and nothing more is asked.
  await settle();
  expect(sheet().getAttribute("data-who")).toBe("me");
  expect(title()).toBe("mila.eth");
  expect(asked).toHaveLength(1);

  // A later visit starts from what this device kept: the same name, still with nothing asked.
  const kept = await loadPrefs();
  await act(async () => {
    initNames(kept);
    showMe();
  });
  await settle();
  expect(title()).toBe("mila.eth");
  expect(asked).toHaveLength(1);

  // The switch stands under Settings, on by default; off forgets the name kept.
  await press(TID.shell.personSettings);
  const row = () => sheet().querySelector(`[data-testid="${TID.shell.personNames}"]`)!;
  expect(row().getAttribute("data-value")).toBe("on");
  expect(row().textContent).toContain("Names from other services");
  expect(row().querySelector('[role="switch"]')!.getAttribute("aria-checked")).toBe("true");
  await press(TID.shell.personNamesChoice);
  expect(row().getAttribute("data-value")).toBe("off");
  expect(row().querySelector('[role="switch"]')!.getAttribute("aria-checked")).toBe("false");
  await settle();
  expect(title()).toBe(worked);
  await namesSaved();
  const prefs = await loadPrefs();
  expect(prefs.namesOff).toBe(true);
  expect(prefs.ownName).toBeUndefined();

  // With names off the own page asks nothing either: the worked-out name, as when the index fails.
  expect(await onPage()).toBe(worked);
  expect(asked).toHaveLength(1);
  await namesSaved();
  expect((await loadPrefs()).ownName).toBeUndefined();

  // On again: the page keeps once more what the index gave.
  await press(TID.shell.personSettings);
  await press(TID.shell.personNamesChoice);
  await namesSaved();
  expect((await loadPrefs()).namesOff).toBeUndefined();
  expect(await onPage()).toBe("mila.eth");
  await settle();
  expect(title()).toBe("mila.eth");
  await namesSaved();
  expect((await loadPrefs()).ownName).toEqual({ address: MILA.toLowerCase(), name: "mila.eth", source: "ens" });

  await settle();
  await act(async () => root.unmount());
});

test("the own page drawn in the same pass that takes a hidden Hand's screen away asks, keeps and shows its glyph once that screen is gone", async () => {
  const { setNamesAsked, useQuietIndex, namesSaved, ownNameKept } = await import("../names");
  const { TID } = await import("../testids");
  const PersonScreen = (await import("../screens/person")).default;
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const settle = async () => {
    for (let n = 0; n < 5; n++) await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  };
  // Nothing kept from before: off forgets the own name, on asks again.
  setNamesAsked(false);
  setNamesAsked(true);
  expect(ownNameKept(MILA as `0x${string}`)).toBeUndefined();
  function Hidden() {
    useQuietIndex(true);
    return <p data-screen="hand" />;
  }
  // One root, as the router's: the page's code is loaded already, so it is drawn before the Hand's screen runs its cleanup.
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<Hidden />));
  await act(async () => root.render(<PersonScreen params={{ account: MILA }} />));
  await settle();
  const block = host.querySelector(`[data-testid="${TID.person.block}"]`)!;
  expect(block.querySelector("h2")!.textContent!.trim()).toBe("mila.eth");
  expect(block.querySelector(`[data-testid="${TID.shell.personLink}"]`)).not.toBeNull();
  await namesSaved();
  expect(ownNameKept(MILA as `0x${string}`)?.name).toBe("mila.eth");
  await act(async () => root.unmount());
});

test("a choice to ask no names, kept on a device whose storage answers late, holds from the first screen; one made in the visit is not undone by it", async () => {
  const { initNames, namesAsked, namesSaved, setNamesAsked, useNames } = await import("../names");
  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");
  const settle = async () => {
    for (let n = 0; n < 5; n++) await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  };
  const ravi = "0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f" as const;
  const another = "0x00000000000000000000000000000000000000aa" as const;
  function Named({ who }: { who: `0x${string}` }) {
    const names = useNames([who], true);
    return <p data-from={names.get(who.toLowerCase())?.source ?? ""} />;
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const before = asked.length;

  // Boot went on with nothing from storage; it answers later that names are off. Nothing is asked before or after.
  let answer!: (prefs: { namesOff?: true }) => void;
  await act(async () => initNames({}, new Promise((resolve) => (answer = resolve))));
  await act(async () => root.render(<Named who={ravi} />));
  await settle();
  expect(asked).toHaveLength(before);
  await act(async () => answer({ namesOff: true }));
  await settle();
  expect(namesAsked()).toBe(false);
  expect(asked).toHaveLength(before);
  expect(host.querySelector("p")!.getAttribute("data-from")).toBe("address");

  // Turned on in the visit while storage is still slow: its late answer, from before the press, does not turn names off again.
  await act(async () => {
    initNames({}, new Promise((resolve) => (answer = resolve)));
    setNamesAsked(true);
  });
  await act(async () => root.render(<Named who={another} />));
  await settle();
  await act(async () => answer({ namesOff: true }));
  await settle();
  expect(namesAsked()).toBe(true);
  // Asked for what is on screen once the person turned it on, the account drawn after too.
  expect(asked.slice(before).some((url) => url.includes(another))).toBe(true);
  await namesSaved();
  await act(async () => root.unmount());
});
