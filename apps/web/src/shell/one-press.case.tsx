import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { plugin } from "bun";
import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The viewer's own row of gestures with the wallet stood in for: what a press on a disc sends, and
 * when. The look for what waits (`readWaiting`) ends some seconds after the sheet opens, so a disc
 * gains its "+N" while the sheet is already in use. Run by one-press.test.ts in a process of its own:
 * the wallet stood in here would stand for other files too.
 */
const example = readFileSync(join(import.meta.dir, "../config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const A = "0x1111111111111111111111111111111111111111" as const;
/** How many calls each send asked the wallet for. */
let sends: number[] = [];
/** What a case holds back until it lets go: never a wait by the clock, which a busy machine outlasts. */
function held() {
  let letGo = () => undefined as void;
  const over = new Promise<void>((resolve) => void (letGo = resolve));
  return { over, letGo };
}
/** What the wallet waits for before it says how it takes calls, and how a send ends: a no, or an answer that never comes. */
let walletWaits: Promise<void> | undefined;
let ends: "refused" | "lost" = "refused";
/** A send of an earlier visit is still being looked for until this, and then it came to nothing. */
let earlier: Promise<void> | undefined;

beforeAll(() => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18305/" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  sends = [];
  walletWaits = undefined;
  ends = "refused";
  earlier = undefined;
});
afterAll(() => GlobalRegistrator.unregister());

async function sheet() {
  const real = await import("../wallet");
  const React = await import("react");
  mock.module("../wallet", () => ({
    ...real,
    takesMany: async () => {
      await walletWaits;
      return true;
    },
    useKeptSend: () => {
      const [holding, setHolding] = React.useState(true);
      const [unknown, setUnknown] = React.useState(earlier !== undefined);
      React.useEffect(() => {
        void (earlier ?? wait(5)).then(() => (setHolding(false), setUnknown(false)));
      }, []);
      return {
        tx: { state: { phase: "idle", step: 0, of: 1, atomic: true } },
        holding,
        unknown,
        resumed: false,
        send: async (calls: unknown[]) => {
          sends.push(calls.length);
          await wait(30);
          if (ends === "lost") {
            setUnknown(true);
            await new Promise(() => undefined);
          }
          return { ok: false, reason: "rejected", step: 0, sent: [] };
        },
      };
    },
  }));
  const { i18n } = await import("@lingui/core");
  const { compileCatalogue } = await import("../i18n/catalogue");
  const { default: en } = await import("../i18n/common/en");
  i18n.load("en", compileCatalogue(en));
  i18n.activate("en");
  const { SignalsRow } = await import("./signals");
  const { Ambient } = await import("../ui/ambient");
  const { createRoot } = await import("react-dom/client");
  const { act } = React;
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  const draw = (raise: bigint[] | undefined) =>
    act(async () =>
      root.render(
        <Ambient lang="en" lens={false}>
          <SignalsRow lens={false} read={{ counts: [3n, 0n, 0n, 0n, 0n, 0n], counted: 0n, downed: 0n }} mine={{ signals: A, account: A, waiting: raise && { raise, shake: [], thank: [] }, onTaken: () => undefined }} />
        </Ambient>,
      ),
    );
  const disc = (hand = "✋") => box.querySelector<HTMLButtonElement>(`button.ah-signal[data-signal="${hand}"]`)!;
  /** Time as the page has it: what a moment changed is drawn, and its effects run, before the next. */
  const pass = async (ms: number) => {
    for (let gone = 0; gone < ms; gone += 10) await act(async () => void (await wait(10)));
  };
  return {
    draw,
    disc,
    pass,
    figure: () => disc().querySelector(".ah-signal__more")?.textContent,
    said: () => box.querySelector('[data-testid="shell-person-signal-said"]')?.textContent ?? null,
    /** A press, and what follows it at once; `settled` waits for the end of a send too. */
    press: async (hand?: string, settled = true) => {
      await act(async () => disc(hand).click());
      await pass(settled ? 80 : 10);
    },
    done: () => act(async () => root.unmount()),
  };
}

describe("a press on the ✋ disc of one's own sheet", () => {
  test("a figure that came to an open line is not recorded by the press that shuts it, but by the next, which opens it", async () => {
    const s = await sheet();
    // The sheet has just opened: what waits is not read yet, and the disc carries no figure.
    await s.draw(undefined);
    await s.press();
    expect(s.said()).toBe("Raised a hand");
    await s.draw([1n, 2n, 3n]);
    await s.pass(30);
    expect(s.figure()).toBe("+3");
    await s.press();
    expect(s.said()).toBeNull();
    expect(sends).toEqual([]);
    await s.press();
    expect(sends).toEqual([3]);
    await s.done();
  });

  test("a disc that carries its figure is recorded by the first press", async () => {
    const s = await sheet();
    await s.draw([1n, 2n]);
    await s.press();
    expect(sends).toEqual([2]);
    expect(s.said()).toContain("Raised a hand");
    await s.done();
  });

  test("after a no the next press takes its line away and asks the wallet nothing", async () => {
    const s = await sheet();
    await s.draw([1n]);
    await s.press();
    expect(s.said()).toContain("You said no.");
    await s.press();
    expect(s.said()).toBeNull();
    expect(sends).toEqual([1]);
    await s.done();
  });

  test("from the press on the disc says it is going, though the wallet has not said yet how it takes calls, and a second press changes nothing", async () => {
    const answer = held();
    walletWaits = answer.over;
    const s = await sheet();
    await s.draw([1n, 2n]);
    await s.press("✋", false);
    expect(sends).toEqual([]);
    expect(s.disc().getAttribute("aria-busy")).toBe("true");
    expect(s.figure()).toBe("");
    expect(s.said()).toContain("Recording");
    await s.press("✋", false);
    expect(s.said()).toContain("Recording");
    expect(sends).toEqual([]);
    answer.letGo();
    await s.pass(80);
    expect(sends).toEqual([2]);
    expect(s.disc().getAttribute("aria-busy")).toBeNull();
    await s.done();
  });

  test("a press that finds an earlier send still looked for adds none, then or once that one came to nothing", async () => {
    const look = held();
    earlier = look.over;
    const s = await sheet();
    await s.draw([1n]);
    await s.press();
    expect(sends).toEqual([]);
    look.letGo();
    await s.pass(80);
    expect(sends).toEqual([]);
    expect(s.figure()).toBe("+1");
    await s.done();
  });

  test("a send whose answer was lost is said in words and does not hold the row", async () => {
    ends = "lost";
    const s = await sheet();
    await s.draw([1n]);
    await s.press();
    expect(s.disc().getAttribute("aria-busy")).toBeNull();
    expect(s.figure()).toBe("+1");
    await s.press("🙏");
    expect(s.said()).toBe("Asked, thanked");
    expect(sends).toEqual([1]);
    await s.done();
  });
});
