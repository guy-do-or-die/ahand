import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";

import { behave, client, configured, pageMade, place, wait } from "./farcaster-client";

/**
 * Sending a link from inside a Farcaster client (src/ui/CopyRow.tsx, src/miniapp.ts): which buttons
 * stand, what each asks of the client and of the browser, and what is said when a way does not open.
 * The client is a stand-in (farcaster-client.ts), which the module meets once: so this file runs in
 * a process of its own, which miniapp.test.ts starts. By hand: `bun test ./tests/sending-client.tsx`.
 */

configured("config.example.json");

const CAN = ["wallet.getEthereumProvider", "actions.composeCast", "actions.openUrl"];
const LINK = "https://ahand.in/p/abcdefghijklmnopqrstuv#ABCDEFGHIJKLMNOPQRSTUVW";
const INBOX = "open https://farcaster.xyz/~/inbox";
const DIDNT_OPEN = "That didn't open. Copy the link and paste it yourself.";

type Casting = "first" | "beside" | "never";
let act: typeof import("react").act;
let copies = 0;

beforeAll(async () => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18314/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  pageMade();
  behave({ can: CAN });
  place("frame");
  expect(await (await import("../src/miniapp")).miniApp()).toBeDefined();
  await wait(20);
  ({ act } = await import("react"));
});
afterAll(async () => {
  place("none");
  await GlobalRegistrator.unregister();
});
afterEach(() => {
  browser({});
  clipboard(true);
});

const browser = (has: { share?: (data: { text: string }) => Promise<void>; canShare?: () => boolean }) => {
  for (const name of ["share", "canShare"] as const) Object.defineProperty(navigator, name, { configurable: true, value: has[name] });
};
let copied: string[] = [];
function clipboard(works: boolean): void {
  copied = [];
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => (works ? void copied.push(text) : Promise.reject(new Error("closed"))) } });
  document.execCommand = () => false;
}

async function row(casting: Casting, shareText?: string) {
  const { createRoot } = await import("react-dom/client");
  const { Ambient } = await import("../src/ui/ambient");
  const { CopyRow } = await import("../src/ui/CopyRow");
  const box = document.body.appendChild(document.createElement("div"));
  const root = createRoot(box);
  await act(async () =>
    root.render(
      <Ambient lang="en" lens={false}>
        <CopyRow value={LINK} casting={casting} {...(shareText ? { shareText } : {})} />
      </Ambient>,
    ),
  );
  client.told = [];
  const buttons = () => [...box.querySelectorAll("button")];
  return {
    names: () => buttons().map((button) => button.textContent),
    ink: () => buttons().filter((button) => button.classList.contains("ah-act")).map((button) => button.textContent),
    press: (name: string) =>
      act(async () => {
        buttons().find((button) => button.textContent === name)!.click();
        await wait(20);
      }),
    said: () => box.querySelector('[role="status"]')?.textContent ?? "",
    shown: () => box.querySelector(".ah-linkrow__value")?.textContent ?? "",
    done: () => act(async () => (root.unmount(), box.remove())),
  };
}

describe("what the client can do", () => {
  const sendsOf = async (fid: number, can: string[], fails: string[] = []) => {
    behave({ fid, can, fails });
    const app = (await import(`../src/miniapp.ts?sends-test=${++copies}`)) as typeof import("../src/miniapp");
    const { createRoot } = await import("react-dom/client");
    let seen: unknown;
    const See = () => ((seen = app.useClientSends()), null);
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(<See />));
    expect(seen).toBeUndefined();
    await act(async () => void (await app.miniApp(), await wait(20)));
    await act(async () => root.unmount());
    return seen;
  };

  test("messages are Farcaster's own client's alone, and only when it opens addresses; a composer is there unless its list leaves it out", async () => {
    expect(await sendsOf(9152, CAN)).toEqual({ post: true, message: true });
    expect(await sendsOf(309857, CAN)).toEqual({ post: true, message: false });
    expect(await sendsOf(9152, ["actions.composeCast"])).toEqual({ post: true, message: false });
    expect(await sendsOf(9152, ["actions.openUrl"])).toEqual({ post: false, message: true });
    expect(await sendsOf(9152, CAN, ["getCapabilities"])).toEqual({ post: true, message: false });
  });
});

describe("the buttons of a link", () => {
  test("each Hand has its own, named by where the link goes, with one ink button; More… stands only where the share sheet opens", async () => {
    const all = async () => {
      const names = [];
      for (const casting of ["first", "beside", "never"] as const) {
        const link = await row(casting);
        expect(link.ink()).toEqual([link.names()[0]!]);
        names.push(link.names());
        await link.done();
      }
      return names;
    };
    const without = [["Post", "Message", "Copy"], ["Copy link", "Message", "Post"], ["Copy link"]];
    expect(await all()).toEqual(without);
    // A frame with no web-share still has the function, and says it can share nothing.
    browser({ share: async () => undefined, canShare: () => false });
    expect(await all()).toEqual(without);
    browser({ share: async () => undefined, canShare: () => true });
    expect(await all()).toEqual(without.map((names) => [...names, "More…"]));
    browser({ share: async () => undefined });
    expect(await all()).toEqual(without.map((names) => [...names, "More…"]));
  });

  test("Message copies the link, opens the client's messages and says to paste it there; where copying fails nothing opens and the link shows", async () => {
    clipboard(true);
    const link = await row("beside");
    await link.press("Message");
    expect(copied).toEqual([LINK]);
    expect(client.told).toEqual([INBOX]);
    expect(link.said()).toBe("The link is copied. Paste it into a chat.");
    await link.done();

    clipboard(false);
    const shut = await row("beside");
    await shut.press("Message");
    expect(client.told).toEqual([]);
    expect(shut.said()).toBe("Couldn't copy. Select the text and copy it by hand.");
    expect(shut.shown()).toBe(LINK);
    await shut.done();
  });

  test("Post opens the composer with the link as the card and no words", async () => {
    const link = await row("first");
    await link.press("Post");
    expect(client.told).toEqual([`cast ${JSON.stringify({ text: "", embeds: [LINK] })}`]);
    expect(link.said()).toBe("");
    await link.done();
  });

  test("messages or a composer that did not open are said, and after Message that the link is copied already", async () => {
    clipboard(true);
    const link = await row("first");
    client.fails = ["openUrl", "composeCast"];
    for (const [name, says] of [["Message", "That didn't open. The link is copied, paste it yourself."], ["Post", DIDNT_OPEN]] as const) {
      await link.press(name);
      expect(link.said()).toBe(says);
      await link.press(link.names().find((other) => other === "Copy" || other === "Copied")!);
      expect(link.said()).toBe("");
    }
    client.fails = [];
    await link.done();
  });

  test("More… hands the system the same text as Share; the person's own cancel is no failure, a refusal is said and the button goes", async () => {
    const shared: string[] = [];
    let end: string | undefined;
    browser({
      canShare: () => true,
      share: async ({ text }) => {
        shared.push(text);
        if (end) throw new DOMException("no", end);
      },
    });
    const link = await row("never", `Can you help?\n${LINK}`);
    await link.press("More…");
    for (end of ["AbortError", "InvalidStateError"]) {
      await link.press("More…");
      expect([link.said(), link.names()]).toEqual(["", ["Copy link", "More…"]]);
    }
    end = "NotAllowedError";
    await link.press("More…");
    expect(shared).toEqual(Array(4).fill(`Can you help?\n${LINK}`));
    expect([link.said(), link.names()]).toEqual([DIDNT_OPEN, ["Copy link"]]);
    await link.done();
  });
});
