import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";

/**
 * aHand as a Farcaster mini app (src/miniapp.ts), the parts that run without a client: what a cast
 * of a link says and carries, that nothing of the SDK loads on a page no client framed, and taking
 * in the link a cast's card carried when the client opened its address without the part after `#`.
 */

const SITE = "http://127.0.0.1:18312";
const HAND = "/31337/12?d=AAEC";

let miniapp: typeof import("../src/miniapp");
let intake: typeof import("../src/link-intake");
let memory: typeof import("../src/store/memory");

beforeAll(async () => {
  GlobalRegistrator.register({ url: `${SITE}${HAND}` });
  miniapp = await import("../src/miniapp");
  memory = await import("../src/store/memory");
  intake = await import("../src/link-intake");
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

describe("a cast of a link", () => {
  test("a link that fits is the cast's card, and the words leave it out", () => {
    const link = "https://www.ahand.in/Ab3dEf6hIj9kLm2nOp5qRs#key";
    expect(miniapp.castOf(`Can you help?\n\n${link}\n`, link)).toEqual({ text: "Can you help?", embeds: [link] });
    expect(miniapp.castOf(link, link)).toEqual({ text: "", embeds: [link] });
  });

  test("a link longer than a cast's card may be stays in the words, whole", () => {
    const link = `https://www.ahand.in/84532/12?d=${"A".repeat(240)}#key`;
    expect(new TextEncoder().encode(link).byteLength).toBeGreaterThan(miniapp.EMBED_MAX_BYTES);
    expect(miniapp.castOf(`Can you help?\n${link}`, link)).toEqual({ text: `Can you help?\n${link}` });
    expect(miniapp.castOf("", link)).toEqual({ text: link });
  });
});

describe("outside a client", () => {
  test("a page in no frame and no webview is not framed, and the SDK is never asked", async () => {
    expect(miniapp.framed()).toBe(false);
    expect(miniapp.framed({ parent: {}, ReactNativeWebView: undefined })).toBe(true);
    expect(miniapp.framed({ ReactNativeWebView: {} })).toBe(true);
    expect(await miniapp.miniApp()).toBeUndefined();
    expect(miniapp.inMiniApp()).toBe(false);
    expect(await miniapp.miniAppProvider()).toBeUndefined();
    expect(await miniapp.launchedLink()).toBeUndefined();
    expect(await miniapp.castLink("words", "https://www.ahand.in/1#k")).toBe(false);
    expect(await miniapp.openMessages()).toBe(false);
  });
});

describe("inside a client", () => {
  test.each(["miniapp-client.tsx", "web-client.tsx", "phone-client.tsx", "sending-client.tsx"])("the tests with a client around the page pass, in a process of their own (%s)", (file) => {
    const run = Bun.spawnSync([process.execPath, "test", "--timeout", "30000", `./tests/${file}`], { cwd: join(import.meta.dir, ".."), stdout: "pipe", stderr: "pipe" });
    expect(run.exitCode, run.stderr.toString()).toBe(0);
  }, 60_000);
});

describe("outside a client", () => {
  test("a browser wallet comes back after a reload with no window, in a process of its own (wallet-back-client.tsx)", () => {
    const run = Bun.spawnSync([process.execPath, "test", "./tests/wallet-back-client.tsx"], { cwd: join(import.meta.dir, ".."), stdout: "pipe", stderr: "pipe" });
    expect(run.exitCode, run.stderr.toString()).toBe(0);
  }, 60_000);
});

describe("the link a cast carried", () => {
  test("is taken in only for this very page, as if it had come in the address bar", () => {
    intake.startIntake();
    expect(memory.openedLink()).toBeUndefined();
    // Another site, another Hand, or no part after #: nothing.
    expect(intake.intakeLink(`https://elsewhere.test${HAND}#secret`)).toBe(false);
    expect(intake.intakeLink(`${SITE}/31337/13?d=AAEC#secret`)).toBe(false);
    expect(intake.intakeLink(`${SITE}${HAND}`)).toBe(false);
    expect(intake.intakeLink(`${SITE}${HAND}#`)).toBe(false);
    expect(memory.openedLink()).toBeUndefined();

    expect(intake.intakeLink(`${SITE}${HAND}#secret`)).toBe(true);
    expect(window.location.href).toBe(`${SITE}${HAND}`);
    expect(memory.openedLink()).toEqual({ before: `${SITE}${HAND}`, fragment: "secret", via: "address" });
    // Once a link arrived, nothing replaces it.
    expect(intake.intakeLink(`${SITE}${HAND}#other`)).toBe(false);
    expect(memory.openedLink()?.fragment).toBe("secret");
  });
});

describe("a wallet that never says what it can do", () => {
  test("the calls go one after another once the wait is over", async () => {
    const { canBatch } = await import("../src/wallet/send");
    const silent = { account: { address: "0x0000000000000000000000000000000000000001" }, getCapabilities: () => new Promise(() => undefined) };
    const started = Date.now();
    expect(await canBatch(silent as never, 84532, 50)).toBe(false);
    expect(Date.now() - started).toBeLessThan(1_000);
    const atomic = { ...silent, getCapabilities: async () => ({ atomic: { status: "supported" } }) };
    expect(await canBatch(atomic as never, 84532, 50)).toBe(true);
  });
});
