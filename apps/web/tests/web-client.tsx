import "fake-indexeddb/auto";

import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import type { EIP1193Provider } from "viem";
import { generatePrivateKey, privateKeyToAccount, setSignEntropy } from "viem/accounts";

import type { PrivyHost } from "../src/wallet/privy";
import { PrivyUnavailableError } from "../src/wallet/privy";
import { ACCOUNT, announce, behave, configured, open, pageMade, place, wait } from "./farcaster-client";

/**
 * Farcaster's web client around a build that logs in through Privy: the client's own account asked
 * first and the email as the spare way, with a stand-in for Privy's loaded code (privy-host.tsx), and
 * which of the two comes back by itself. In a process of its own, as miniapp-client.tsx says.
 */

configured("base-sepolia.json");

/** The wallet Privy keeps for the email (anvil's public account 5). */
const KEPT = "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc";
const CHAIN = "0x14a34";

/** Privy as the app sees it: whether its code loads, and whether this device holds a session. */
const privy = { asked: 0, loads: (): Promise<void> => Promise.resolve(), session: false, sent: [] as string[], restores: (): Promise<void> => Promise.resolve(), checks: (): Promise<void> => Promise.resolve() };
const provider = { request: async ({ method }: { method: string }) => (method === "eth_chainId" ? CHAIN : null), on: () => undefined, removeListener: () => undefined } as unknown as EIP1193Provider;
const host: PrivyHost = {
  ways: () => ({
    sendCode: async (email) => void privy.sent.push(email),
    submitCode: async (code) => {
      await privy.checks();
      if (code !== "123456") throw new Error("Invalid code");
      privy.session = true;
    },
    social: async () => undefined,
    passkey: async () => undefined,
    newPasskey: async () => undefined,
    farcaster: async () => undefined,
    app: async () => undefined,
  }),
  signIn: () => Promise.reject(new Error("Privy's window is not for this frame")),
  restore: async () => {
    await privy.restores();
    return privy.session ? { address: KEPT, provider, embedded: true, signAuthorization: () => Promise.reject(new Error("not asked here")) } : undefined;
  },
  signOut: async () => {
    privy.session = false;
  },
  passkeys: () => [],
  addPasskey: async () => [],
  addMoney: async () => "submitted",
};
mock.module("../src/wallet/privy-host", () => ({ mountPrivy: () => privy.loads().then(() => host) }));

let state: typeof import("../src/wallet/state");
let who: typeof import("../src/wallet/who");
let act: typeof import("react").act;

/** The client's wallet: what it gives unasked, and what it answers when asked. */
const clientGives = (given: () => string[], asked: () => unknown = () => new Promise(() => undefined)) =>
  behave({ wallet: (method) => (method === "eth_requestAccounts" ? asked() : method === "eth_accounts" ? given() : method === "eth_chainId" ? CHAIN : null) });

/**
 * After a refusal the app asks every half a second, for two, whether the client gives an account
 * after all. How long that takes is miniapp-client.tsx's to check: here a test that only needs it over makes it quick.
 */
const realTimeout = globalThis.setTimeout;
let quick = false;
const quickly = async <T,>(run: () => Promise<T>): Promise<T> => {
  quick = true;
  try {
    return await run();
  } finally {
    quick = false;
  }
};

/** What this browser keeps between visits. */
const mark = () => localStorage.getItem("ahand-privy");

beforeAll(async () => {
  GlobalRegistrator.register({ url: "http://localhost:3400/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  pageMade();
  behave({});
  place("frame");
  expect(await (await import("../src/miniapp")).miniApp()).toBeDefined();
  state = await import("../src/wallet/state");
  who = await import("../src/wallet/who");
  ({ act } = await import("react"));
  globalThis.setTimeout = ((run: () => void, ms?: number, ...rest: unknown[]) => realTimeout(run, quick && ms === 500 ? 20 : ms, ...(rest as []))) as typeof setTimeout;
});
afterAll(async () => {
  globalThis.setTimeout = realTimeout;
  place("none");
  await GlobalRegistrator.unregister();
});

/** Nobody in, nothing kept, no refusal behind (the client's account comes in and goes), and Privy not loaded yet: what the next test says of `privy.loads` is asked anew. */
async function nobody(): Promise<void> {
  Object.assign(privy, { loads: () => Promise.resolve(), session: false, sent: [], restores: () => Promise.resolve(), checks: () => Promise.resolve() });
  clientGives(() => [ACCOUNT], () => [ACCOUNT]);
  await act(() => state.disconnectWallet());
  await act(() => state.connectMiniApp());
  behave({});
  await act(() => state.disconnectWallet());
  localStorage.removeItem("ahand-privy");
  const [{ privyConnector }, { config }, { walletConfig }] = await Promise.all([import("../src/wallet/privy"), import("../src/config"), import("../src/wallet/config")]);
  const { connectors } = (await walletConfig())._internal;
  const fresh = connectors.setup(privyConnector(config.privy!, config.chain, () => (privy.asked++, privy.loads().then(() => host))));
  privy.asked = 0;
  await act(async () => connectors.setState((all) => [fresh, ...all.filter((c) => c.id !== "privy")]));
}

/** "Log in" pressed: the screen, what it told its opener, and ways to press it. */
async function pressed(lang: "en" | "ru" = "en", openers = 1) {
  const { createRoot } = await import("react-dom/client");
  const { Ambient } = await import("../src/ui/ambient");
  const { ConnectSheet } = await import("../src/wallet/ConnectSheet");
  const told: string[] = [];
  const box = document.body.appendChild(document.createElement("div"));
  const root = createRoot(box);
  const open = new Set(Array.from({ length: openers }, (_, n) => n));
  const draw = () =>
    root.render(
      <Ambient lang={lang} lens={false}>
        {[...open].map((n) => (
          <ConnectSheet key={n} onConnected={(address) => void told.push(address)} onClose={() => (told.push("closed"), open.delete(n), draw())} />
        ))}
      </Ambient>,
    );
  const does = (run: () => void, ms = 60) =>
    act(async () => {
      run();
      await wait(ms);
    });
  const find = <T extends HTMLElement>(id: string) => document.querySelector<T>(`[data-testid="${id}"]`);
  await does(draw);
  return {
    told,
    /** Another control pressed meanwhile: the header's beside a screen's own. */
    more: () => does(() => (open.add(open.size), draw())),
    /** A screen that goes away with the way in it opened. */
    leaves: (n: number) => does(() => (open.delete(n), draw())),
    does,
    find,
    says: () => document.body.textContent ?? "",
    press: (id: string) => does(() => find(id)!.click()),
    /** Past the moment a refusal counts: the client is first asked whether it gives an account after all. */
    refused: () => quickly(() => does(() => undefined, 700)),
    email: (address: string) =>
      does(() => {
        find<HTMLInputElement>("login-email")!.value = address;
        find<HTMLButtonElement>("login-get-code")!.click();
      }),
    code: (code: string) =>
      does(() => {
        const field = find<HTMLInputElement>("login-code")!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, code);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }),
    done: () => does(() => (root.unmount(), box.remove())),
  };
}

const no = () => Promise.reject({ code: 4001 });

/** "Log in" pressed and the client gave no account: the app's sheet. `again` is what the client answers from then on. */
async function afterNo(again: () => unknown = () => new Promise(() => undefined), lang: "en" | "ru" = "en") {
  let asked = 0;
  clientGives(() => [], () => (asked++ ? again() : no()));
  return quickly(async () => {
    const page = await pressed(lang);
    // However slow a busy machine is.
    for (let waited = 0; !page.find("login-email") && waited < 3_000; waited += 50) await page.does(() => undefined, 50);
    await page.does(() => undefined, 50);
    expect(page.find("login-email")).not.toBeNull();
    return page;
  });
}

describe("as the page opens", () => {
  test("a session of the email comes back without a press, and the client's account does not take its place", async () => {
    // First of all here: this page has seen no log out, as a tab that just opened.
    localStorage.setItem("ahand-privy", "1");
    privy.session = true;
    clientGives(() => [ACCOUNT]);
    await act(() => state.restoreSession());
    expect(who.whoNow()).toBe(KEPT);
    expect(who.whoByClient()).toBe(false);
    await act(async () => {
      announce("connect", [{ chainId: CHAIN }]);
      announce("accountsChanged", [[ACCOUNT]]);
      await wait(100);
    });
    expect(who.whoNow()).toBe(KEPT);
    // Another tab logged out and went in by the wallet: what it wrote is its own.
    localStorage.removeItem("ahand-privy");
    await act(async () => {
      announce("connect", [{ chainId: CHAIN }]);
      announce("accountsChanged", [[ACCOUNT]]);
      await wait(100);
    });
    expect(who.whoNow()).toBe(KEPT);
  });

  test("an account the client gives a moment late is still taken, and one empty answer is not the last word", async () => {
    await nobody();
    const { chooseWay } = await import("../src/wallet/last-way");
    chooseWay("client");
    const since = Date.now();
    clientGives(() => (Date.now() - since > 700 ? [ACCOUNT] : []));
    expect(await act(() => state.rejoinMiniApp(3_000))).toBe(ACCOUNT);
    expect(who.whoByClient()).toBe(true);
    expect(mark()).toBeNull();
  });

  test("a client that gives none lets nobody in and opens no window of its own", async () => {
    await nobody();
    let asked = 0;
    clientGives(() => [], () => (asked++, [ACCOUNT]));
    const { chooseWay } = await import("../src/wallet/last-way");
    chooseWay("client");
    expect(await act(() => state.rejoinMiniApp(600))).toBeUndefined();
    expect(asked).toBe(0);
  });

  test("which account comes by itself: the client's when nothing else was chosen here, never over the email's session or after a log out", async () => {
    let visits = 0;
    const visit = async () => (await import(`../src/wallet/last-way.ts?visit=${++visits}`)) as typeof import("../src/wallet/last-way");
    localStorage.removeItem("ahand-privy");
    const first = await visit();
    expect(first.clientMayEnter()).toBe(true);
    first.leaveWays();
    expect(first.clientMayEnter()).toBe(false);

    const afterLogOut = await visit();
    expect(afterLogOut.clientMayEnter()).toBe(false);
    afterLogOut.chooseWay("client");
    expect(afterLogOut.clientMayEnter()).toBe(true);
    afterLogOut.enteredByClient();
    expect((await visit()).clientMayEnter()).toBe(true);

    localStorage.setItem("ahand-privy", "1");
    expect((await visit()).clientMayEnter()).toBe(false);
  });

  test("the email's session found gone: nobody comes in instead of it, on this visit or the next", async () => {
    await nobody();
    localStorage.setItem("ahand-privy", "1");
    clientGives(() => [ACCOUNT]);
    const again = (await import("../src/wallet/state.ts?again=1" as string)) as typeof import("../src/wallet/state");
    await act(() => again.restoreSession());
    expect(mark()).toBe("out");
    expect(await act(() => state.rejoinMiniApp(600))).toBeUndefined();
    expect(who.whoNow()).toBeUndefined();
  });
});

describe("the screen", () => {
  beforeEach(nobody);

  test("\"Log in\" asks the client's account at once, with no screen of the app's, no email and nothing of Privy", async () => {
    const choosing = open();
    const asked: string[] = [];
    clientGives(() => [], () => (asked.push("window"), choosing.ask()));
    const page = await pressed();
    expect(asked).toEqual(["window"]);
    expect(page.says()).toBe("");
    await page.does(() => choosing.give([ACCOUNT]));
    expect(page.told).toEqual([ACCOUNT, "closed"]);
    expect(page.says()).toBe("");
    expect(privy.asked).toBe(0);
    await page.done();
  });

  test("the client gave no account: that line, then the email and one row for a wallet, in both languages, and no way that cannot work in the frame", async () => {
    for (const [lang, top, line, wallet] of [
      ["en", "Log in", "No account came from Farcaster. Use your email, or close aHand and open it again.", "Wallet"],
      ["ru", "Войти", "Farcaster не передал аккаунт. Войдите по почте или закройте aHand и откройте снова.", "Кошелёк"],
    ] as const) {
      await nobody();
      const page = await afterNo(undefined, lang);
      expect([...document.querySelectorAll("[data-testid^=login-]")].map((e) => e.getAttribute("data-testid"))).toEqual(["login-ways", "login-client", "login-email", "login-get-code", "login-wallet"]);
      expect(page.find("login-client")!.textContent).toBe(line);
      expect(page.find("login-wallet")!.textContent).toBe(wallet);
      expect(document.querySelector("dialog")!.getAttribute("aria-label") ?? page.says()).toContain(top);
      expect(page.says()).not.toContain(lang === "en" ? "any way you like" : "любым удобным способом");
      expect(page.told).toEqual([]);
      await page.done();
    }
  });

  test("a client that failed to answer is said as one that gave no account, and the next \"Log in\" asks it again", async () => {
    let asked = 0;
    clientGives(() => [], () => (asked++, Promise.reject({ code: -32603, message: "broken" })));
    for (const times of [1, 2]) {
      const page = await pressed();
      // The client has answered, and is being seen to give nothing after all: the press did something.
      expect(page.says()).toBe("Opening log in…");
      await page.refused();
      expect(asked).toBe(times);
      expect(page.says()).toContain("No account came from Farcaster.");
      await page.done();
    }
  });

  test("after a refusal the next \"Log in\" opens the sheet at once and asks nothing by itself, until the client has let them in", async () => {
    let answer: () => unknown = no;
    let asked = 0;
    clientGives(() => [], () => (asked++, answer()));
    const first = await pressed();
    await first.refused();
    await first.done();

    const page = await pressed();
    expect(asked).toBe(1);
    expect(page.says()).toContain("No account came from Farcaster.");
    answer = () => [ACCOUNT];
    await page.press("login-wallet");
    expect(asked).toBe(2);
    expect(page.told).toEqual([ACCOUNT, "closed"]);
    await page.done();

    await act(() => state.disconnectWallet());
    const later = await pressed();
    expect(asked).toBe(3);
    expect(later.told).toEqual([ACCOUNT, "closed"]);
    await later.done();
  });

  test("the client's window open for long: the sheet waits for it, with the email and the row to ask again, and closes once they are in", async () => {
    const real = globalThis.setTimeout;
    let clocks: (() => void)[] = [];
    globalThis.setTimeout = ((run: () => void, ms?: number, ...rest: unknown[]) => (ms === state.MINIAPP_CONNECT_MS ? clocks.push(run) : real(run, ms, ...(rest as [])))) as typeof setTimeout;
    const outlast = () => clocks.splice(0).forEach((run) => run());
    try {
      for (const end of ["in", "no", "email"] as const) {
        await nobody();
        clocks = [];
        const choosing = open();
        clientGives(() => [], choosing.ask);
        const page = await pressed();
        expect(page.says()).toBe("");
        await page.does(outlast);
        expect(page.find("login-client")!.textContent).toBe("Waiting for your answer in Farcaster…");
        expect(page.find<HTMLInputElement>("login-email")!.disabled).toBe(false);
        expect(page.find<HTMLButtonElement>("login-wallet")!.disabled).toBe(false);
        if (end === "in") {
          await page.does(() => choosing.give([ACCOUNT]));
          expect(page.told).toEqual([ACCOUNT, "closed"]);
        } else if (end === "no") {
          await page.does(choosing.refuse);
          await page.refused();
          expect(page.find("login-client")!.textContent).toContain("No account came from Farcaster.");
        } else {
          await page.email("name@example.com");
          // The answer turned down here because the email was chosen is not the client's refusal.
          await page.does(() => choosing.give([ACCOUNT]));
          await page.code("123456");
          expect(page.told).toEqual([KEPT, "closed"]);
          expect(state.miniAppRefused()).toBe(false);
        }
        await page.done();
      }
    } finally {
      globalThis.setTimeout = real;
    }
  });

  test("an action pressed while the email's session is coming back waits for it and asks the client nothing, unless it is gone", async () => {
    for (const there of [true, false]) {
      await nobody();
      let came!: () => void;
      Object.assign(privy, { session: there, restores: () => new Promise<void>((resolve) => (came = resolve)) });
      localStorage.setItem("ahand-privy", "1");
      let asked = 0;
      clientGives(() => [], () => (asked++, [ACCOUNT]));
      who.setComingBack(true);
      const again = (await import(`../src/wallet/state.ts?back=${there}` as string)) as typeof import("../src/wallet/state");
      const restoring = again.restoreSession().finally(() => who.setComingBack(false));
      const page = await pressed();
      await page.does(() => undefined, 1_700);
      expect(asked).toBe(0);
      expect(page.says()).toBe("Opening log in…");
      await page.does(() => (came(), void restoring), 200);
      expect(asked).toBe(there ? 0 : 1);
      expect(page.told).toEqual([there ? KEPT : ACCOUNT, "closed"]);
      expect(who.whoNow()).toBe(there ? KEPT : ACCOUNT);
      await page.done();
    }
  });

  test("a session that takes longer than the page waits for it: the sheet with both ways and nothing said, the client not asked, and the session still lets them in", async () => {
    for (const end of ["session", "wallet", "pressed again"] as const) {
      await nobody();
      let came!: () => void;
      Object.assign(privy, { session: true, restores: () => new Promise<void>((resolve) => (came = resolve)) });
      localStorage.setItem("ahand-privy", "1");
      let asked = 0;
      clientGives(() => [], () => (asked++, [ACCOUNT]));
      who.setComingBack(true);
      const again = (await import(`../src/wallet/state.ts?slow=${end}` as string)) as typeof import("../src/wallet/state");
      const restoring = again.restoreSession();
      const page = await pressed();
      await page.does(() => undefined, 1_700);
      expect(page.says()).toBe("Opening log in…");
      // The page waits no more (main.tsx `PRIVY_WAIT_MS`), and the session is not found gone.
      await page.does(() => who.setComingBack(false));
      expect(asked).toBe(0);
      expect(page.find("login-email")).not.toBeNull();
      expect(page.find("login-wallet")).not.toBeNull();
      expect(page.find("login-client")).toBeNull();
      if (end === "pressed again") {
        // Nothing lets go of the session by itself: the next press finds the same sheet.
        await page.done();
        const next = await pressed();
        expect([asked, next.find("login-email") !== null, next.find("login-client")]).toEqual([0, true, null]);
        await next.done();
        await act(async () => (came(), await restoring));
        continue;
      }
      if (end === "wallet") await page.press("login-wallet");
      await page.does(() => (came(), void restoring), 200);
      expect(asked).toBe(end === "wallet" ? 1 : 0);
      expect(page.told).toEqual([end === "wallet" ? ACCOUNT : KEPT, "closed"]);
      expect(mark()).toBe(end === "wallet" ? null : "1");
      await page.done();
    }
  }, 20_000);

  test("two controls pressed one after the other are one way in: one request, one sheet, and both end with it", async () => {
    for (const end of ["wallet", "closed", "left"] as const) {
      await nobody();
      let asked = 0;
      clientGives(() => [], () => (asked++ ? [ACCOUNT] : no()));
      const page = await pressed();
      await page.more();
      expect(asked).toBe(1);
      expect(page.says()).toBe("Opening log in…");
      if (end === "left") await page.leaves(0);
      await page.refused();
      expect(document.querySelectorAll("dialog")).toHaveLength(1);
      expect(page.says()).toContain("No account came from Farcaster.");
      expect(asked).toBe(1);
      if (end === "closed") {
        await page.does(() => document.querySelector("dialog")!.dispatchEvent(new Event("cancel", { cancelable: true })));
        expect(page.told).toEqual(["closed", "closed"]);
      } else {
        await page.press("login-wallet");
        expect(page.told).toEqual(end === "left" ? [ACCOUNT, "closed"] : [ACCOUNT, "closed", ACCOUNT, "closed"]);
      }
      expect(document.querySelectorAll("dialog")).toHaveLength(0);
      await page.done();
    }
  }, 20_000);

  test("after a refusal \"Log in\" lets them in at once if the client gives the account by then, with no window of the client's", async () => {
    let given: string[] = [];
    let asked = 0;
    clientGives(() => given, () => (asked++, no()));
    const first = await pressed();
    await first.refused();
    await first.done();
    given = [ACCOUNT];
    const page = await pressed();
    await page.does(() => undefined, 200);
    expect(asked).toBe(1);
    expect(page.told).toEqual([ACCOUNT, "closed"]);
    expect([mark(), state.miniAppRefused()]).toEqual([null, false]);
    await page.done();
  });

  test("after a refusal the client asked again since the page opened still lets them in once it gives the account, with no window and no refusal left", async () => {
    let given: string[] = [];
    let asked = 0;
    clientGives(() => given, () => (asked++, no()));
    // As the page opens: no account then, so the client is asked again, more and more rarely.
    expect(await act(() => state.watchMiniApp(0))).toBeUndefined();
    const page = await pressed();
    await page.refused();
    expect(page.says()).toContain("No account came from Farcaster.");
    expect(state.miniAppRefused()).toBe(true);
    given = [ACCOUNT];
    for (let waited = 0; !who.whoNow() && waited < 10_000; waited += 100) await page.does(() => undefined, 100);
    expect(who.whoNow()).toBe(ACCOUNT);
    expect([asked, state.miniAppRefused(), mark()]).toEqual([1, false, null]);
    expect(page.told).toEqual([ACCOUNT, "closed"]);
    await page.done();
  }, 20_000);

  test("a code from the email lets them in, as the account Privy keeps for it", async () => {
    const page = await afterNo();
    await page.email("name@example.com");
    expect(privy.sent).toEqual(["name@example.com"]);
    expect(document.activeElement?.getAttribute("data-testid")).toBe("login-code");
    await page.code("654321");
    expect(page.says()).toContain("This code doesn't fit");
    expect(document.activeElement?.getAttribute("data-testid")).toBe("login-code");
    await page.code("123456");
    expect(page.told).toEqual([KEPT, "closed"]);
    expect(mark()).toBe("1");
    expect(who.whoByClient()).toBe(false);
    // Gas, sending and signing go the way they do for this account on the site.
    expect((await state.connectedGasOwner())?.address).toBe(KEPT);
    await page.done();
  });

  test("the wallet row works while Privy is still loading, and closes the screen", async () => {
    privy.loads = () => new Promise(() => undefined);
    const choosing = open();
    const page = await afterNo(choosing.ask);
    await page.press("login-wallet");
    expect(page.says()).toContain("Waiting for your answer in Farcaster…");
    // Nothing is held meanwhile: the email can be typed, and the row pressed again.
    expect(page.find<HTMLInputElement>("login-email")!.disabled).toBe(false);
    expect(page.find<HTMLButtonElement>("login-wallet")!.disabled).toBe(false);
    await page.does(() => choosing.give([ACCOUNT]));
    expect(page.told).toEqual([ACCOUNT, "closed"]);
    expect(mark()).toBeNull();
    await page.done();
  });

  test("Privy out of reach: said under the email, with what was typed there, and the wallet row still lets them in", async () => {
    privy.loads = () => Promise.reject(new PrivyUnavailableError("Privy's key frame did not answer", "slow"));
    const page = await afterNo(() => [ACCOUNT]);
    expect(page.says()).toContain("Logging in didn't answer in time.");
    page.find<HTMLInputElement>("login-email")!.value = "name@example.com";
    const again = () => [...document.querySelectorAll("button")].find((b) => b.textContent === "Try again");
    await page.does(() => again()!.click());
    expect(page.says()).toContain("Logging in didn't answer in time.");
    expect(page.find<HTMLInputElement>("login-email")!.value).toBe("name@example.com");
    // Asking for the code tries again by itself, and nothing more is said when that fails too.
    await page.press("login-get-code");
    expect(page.says()).not.toContain("Couldn't send the code");
    privy.loads = () => Promise.resolve();
    await page.press("login-get-code");
    expect(privy.sent).toEqual(["name@example.com"]);
    expect(page.says()).toContain("Sent to name@example.com");
    expect(again()).toBeUndefined();
    await page.done();

    privy.loads = () => Promise.reject(new PrivyUnavailableError("Privy's key frame did not answer", "slow"));
    const other = await pressed();
    await other.press("login-wallet");
    expect(other.told).toEqual([ACCOUNT, "closed"]);
    await other.done();
  });

  test("choosing a wallet in the client's window is not called a failure when Privy turns out to be out of reach meanwhile", async () => {
    let gone!: () => void;
    privy.loads = () => new Promise((_, reject) => (gone = () => reject(new PrivyUnavailableError("Privy's key frame did not answer", "slow"))));
    const choosing = open();
    const page = await afterNo(choosing.ask);
    await page.press("login-wallet");
    await page.does(gone);
    expect(page.says()).toContain("Waiting for your answer in Farcaster…");
    expect(page.says()).not.toContain("Logging in didn't answer in time.");
    await page.does(choosing.refuse);
    await page.refused();
    // The refusal takes away neither the email nor the way to try it again.
    expect(page.says()).toContain("No account came from Farcaster.");
    expect(page.says()).toContain("Logging in didn't answer in time.");
    expect(page.says()).toContain("Try again");
    await page.done();
  });

  test("the code is said to be sent once it is: until then the email stays, and the wallet row is not held", async () => {
    let loaded!: () => void;
    privy.loads = () => new Promise((resolve) => (loaded = resolve));
    const page = await afterNo(no);
    await page.email("name@example.com");
    expect(page.says()).toContain("Sending the code…");
    expect(page.says()).not.toContain("Sent to");
    expect(page.find<HTMLInputElement>("login-email")!.value).toBe("name@example.com");
    expect(page.find<HTMLButtonElement>("login-wallet")!.disabled).toBe(false);
    await page.press("login-wallet");
    await page.does(loaded);
    expect(page.says()).toContain("Sent to name@example.com");
    await page.refused();
    expect(page.says()).toContain("Code from the email");
    expect(page.says()).not.toContain("No account came");
    await page.done();
  });

  test("on the site, a passkey being asked for is not a code being sent", async () => {
    const { createRoot } = await import("react-dom/client");
    const { Ambient } = await import("../src/ui/ambient");
    const { LoginWays } = await import("../src/wallet/LoginWays");
    const still = () => new Promise<void>(() => undefined);
    const box = document.body.appendChild(document.createElement("div"));
    const root = createRoot(box);
    await act(async () =>
      root.render(
        <Ambient lang="en" lens={false}>
          <LoginWays actions={{ sendCode: still, submitCode: still, social: still, passkey: still, newPasskey: still, farcaster: still, app: still }} found={[]} google network="Base" onIn={() => undefined} />
        </Ambient>,
      ),
    );
    await act(async () => box.querySelector<HTMLButtonElement>('[data-testid="login-passkey"]')!.click());
    expect(box.textContent).toContain("Get a code");
    expect(box.textContent).not.toContain("Sending the code…");
    await act(async () => (root.unmount(), box.remove()));
  });

  test("a no in the client's window is said without saying whose, and the email goes on from there", async () => {
    const page = await afterNo(no);
    await page.press("login-wallet");
    expect(page.says()).toContain("Waiting for your answer in Farcaster…");
    await page.refused();
    expect(page.says()).toContain("No account came from Farcaster. Use your email, or close aHand and open it again.");
    expect(page.says()).not.toContain("You said no");
    await page.email("name@example.com");
    expect(page.find("login-code")).not.toBeNull();
    await page.done();
  });

  test("the last way chosen wins: an answer still awaited from the client lets nobody in once the email was chosen", async () => {
    const choosing = open();
    const page = await afterNo(choosing.ask);
    await page.press("login-wallet");
    await page.email("name@example.com");
    await page.does(() => choosing.give([ACCOUNT]));
    expect(page.told).toEqual([]);
    expect(page.says()).toContain("Code from the email");
    expect(page.says()).not.toContain("No account came");
    await page.code("123456");
    expect(page.told).toEqual([KEPT, "closed"]);
    await page.done();
  });

  test("a session still coming back does not take the place of the wallet chosen meanwhile", async () => {
    let came!: () => void;
    Object.assign(privy, { session: true, restores: () => new Promise<void>((resolve) => (came = resolve)) });
    localStorage.setItem("ahand-privy", "1");
    const again = (await import("../src/wallet/state.ts?again=2" as string)) as typeof import("../src/wallet/state");
    const restoring = again.restoreSession();
    await act(() => wait(1_700));
    clientGives(() => [], () => [ACCOUNT]);
    const page = await pressed();
    await page.press("login-wallet");
    expect(page.told).toEqual([ACCOUNT, "closed"]);
    await act(async () => {
      came();
      await restoring;
    });
    expect(who.whoNow()).toBe(ACCOUNT);
    expect(mark()).toBeNull();
    await page.done();
    await act(() => state.disconnectWallet());
    expect(privy.session).toBe(false);
  });

  test("a log out while the email's session is still coming back ends that session too", async () => {
    let came!: () => void;
    Object.assign(privy, { session: true, restores: () => new Promise<void>((resolve) => (came = resolve)) });
    localStorage.setItem("ahand-privy", "1");
    const again = (await import("../src/wallet/state.ts?again=3" as string)) as typeof import("../src/wallet/state");
    const restoring = again.restoreSession();
    await act(() => wait(1_700));
    await act(async () => {
      await state.disconnectWallet();
      came();
      await restoring;
    });
    expect(who.whoNow()).toBeUndefined();
    expect(privy.session).toBe(false);
    expect(mark()).toBe("out");
  });

  test("a session that comes back while the code is being checked gives way to the code, and they are in", async () => {
    let came!: () => void;
    let checked!: () => void;
    Object.assign(privy, { session: true, restores: () => new Promise<void>((resolve) => (came = resolve)), checks: () => new Promise<void>((resolve) => (checked = resolve)) });
    localStorage.setItem("ahand-privy", "1");
    const again = (await import("../src/wallet/state.ts?again=4" as string)) as typeof import("../src/wallet/state");
    const restoring = again.restoreSession();
    await act(() => wait(1_700));
    const page = await afterNo();
    await page.email("name@example.com");
    await page.code("123456");
    await act(async () => {
      came();
      await restoring;
    });
    expect(who.whoNow()).toBeUndefined();
    privy.restores = () => Promise.resolve();
    await page.does(checked);
    expect(page.told).toEqual([KEPT, "closed"]);
    expect(who.whoNow()).toBe(KEPT);
    expect(mark()).toBe("1");
    expect(privy.session).toBe(true);
    await page.done();
  });

  test("logged out stays logged out, whichever way they came in by and whatever the client announces", async () => {
    for (const way of ["email", "wallet"]) {
      await nobody();
      if (way === "wallet") clientGives(() => [ACCOUNT], () => [ACCOUNT]);
      const page = way === "wallet" ? await pressed() : await afterNo();
      if (way === "email") {
        clientGives(() => [ACCOUNT], () => [ACCOUNT]);
        await page.email("name@example.com");
        await page.code("123456");
      }
      expect(page.told).toEqual([way === "wallet" ? ACCOUNT : KEPT, "closed"]);
      await page.done();
      await act(() => state.disconnectWallet());
      await act(async () => {
        announce("connect", [{ chainId: CHAIN }]);
        announce("accountsChanged", [[ACCOUNT]]);
        await wait(100);
      });
      expect(await act(() => state.rejoinMiniApp(600))).toBeUndefined();
      expect(who.whoNow()).toBeUndefined();
      expect(mark()).toBe("out");
      expect(privy.session).toBe(false);
    }
  });

  test("logging out of the client's account takes nothing back from the wallet behind it, and the same press lets them in again", async () => {
    const asked: string[] = [];
    behave({ wallet: (method) => (asked.push(method), method === "eth_requestAccounts" || method === "eth_accounts" ? [ACCOUNT] : method === "eth_chainId" ? CHAIN : null) });
    for (let visit = 0; visit < 2; visit++) {
      const page = await pressed();
      expect(page.told).toEqual([ACCOUNT, "closed"]);
      await page.done();
      await act(() => state.disconnectWallet());
      expect(who.whoNow()).toBeUndefined();
    }
    expect(asked).not.toContain("wallet_revokePermissions");
  });

  test("the wallet chosen here may be any extension, so its keys confirmation is asked twice, and one that answers differently makes no keys", async () => {
    clientGives(() => [], () => [ACCOUNT]);
    const page = await pressed();
    await page.done();
    expect(who.whoByClient()).toBe(true);
    const { unlock } = await import("../src/store/keys");
    let asked = 0;
    let message = "";
    const key = privateKeyToAccount(generatePrivateKey());
    const fresh = async () => {
      asked++;
      setSignEntropy(true);
      return { ok: true as const, signature: await key.signMessage({ message }).finally(() => setSignEntropy("0x")), kind: "key" as const, wrapped: false };
    };
    const sign = { text: (text: string) => ((message = text), fresh()), typed: () => Promise.reject(new Error("the first form is not asked of a new account")) };
    expect(await unlock(Number(CHAIN), "0x313469E9EC48AaEAE9470496841c50446E28dB49", key.address, sign, { sure: true })).toEqual({ ok: true, unlocked: { repeats: false } });
    expect(asked).toBe(2);
  });

  test("an account that could not be set up after the code is not called a wrong code", async () => {
    privy.restores = () => Promise.reject(new PrivyUnavailableError("no Privy wallet appeared"));
    const page = await afterNo();
    await page.email("name@example.com");
    await page.code("123456");
    expect(page.says()).toContain("Couldn't log in. Nothing was sent.");
    expect(page.says()).not.toContain("This code doesn't fit");
    await page.done();
  });
});
