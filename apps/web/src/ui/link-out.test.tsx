import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { plugin } from "bun";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * The one block of a ready link (ui/LinkOut.tsx) with a short link beside it: what is copied
 * waits until the short link is settled, then is the short one when two relays kept it, with the
 * long one a row away; when none could be made, the long one with a line saying so. A screen that
 * makes no short link draws the block as before. The other ways (the code, the long link, the
 * screen's own rows) stand in a sheet that one row, "Other ways", opens; the link as text is the
 * lens's (docs/phone.md). The tests draw the block under the lens unless they say otherwise. The
 * browser half is tests/e2e/smoke/hand.spec.ts and raise.spec.ts.
 */

const example = readFileSync(join(import.meta.dir, "../config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

const { Ambient } = await import("./ambient");
const { castingOf, linkWays } = await import("./CopyRow");
const { LinkOut } = await import("./LinkOut");
const { Row } = await import("./Rows");
const { WORDS } = await import("./words.data");

const LONG = "https://ahand.in/84532/42?d=AAAA#BBBBCCCCDDDD";
const LONG_QR = "HTTPS://AHAND.IN/#0123456789";
const SHORT = "https://ahand.in/p/abcdefghijklmnopqrstuv#ABCDEFGHIJKLMNOPQRSTUVW";
const SHORT_QR = "HTTPS://AHAND.IN/#98765432101234";

function draw(node: ReactNode, lens = true, lang: "en" | "ru" = "en"): string {
  return renderToStaticMarkup(
    <Ambient lang={lang} lens={lens}>
      {node}
    </Ambient>,
  );
}

/** A sentence as the markup writes it. */
const esc = (text: string): string => text.replaceAll("&", "&amp;").replaceAll("'", "&#x27;");
const copied = (html: string): string[] => [...html.matchAll(/class="ah-linkrow__value ah-exact">([^<]*)</g)].map((match) => match[1]!);

/** The list "Other ways" opens: drawn in a document, the row pressed, the sheet's markup read. */
async function ways(node: ReactNode, lens = true): Promise<string> {
  const { GlobalRegistrator } = await import("@happy-dom/global-registrator");
  GlobalRegistrator.register({ url: "http://127.0.0.1:18302/" });
  try {
    const { createRoot } = await import("react-dom/client");
    const { act } = await import("react");
    const box = document.createElement("div");
    document.body.appendChild(box);
    const root = createRoot(box);
    await act(async () => root.render(<Ambient lang="en" lens={lens}>{node}</Ambient>));
    const more = box.querySelector<HTMLButtonElement>('[data-testid="kit-link-more"]');
    if (!more) return "";
    await act(async () => more.click());
    const html = document.body.innerHTML;
    await act(async () => root.unmount());
    return html;
  } finally {
    await GlobalRegistrator.unregister();
  }
}

describe("LinkOut with the lens off", () => {
  test("is the link's action and one row that opens the other ways; the link as text is the lens's", async () => {
    const page = (
      <LinkOut address={LONG} qr={LONG_QR} short={{ status: "made", address: SHORT, qr: SHORT_QR }} copyTestId="copy" qrTestId="qr">
        <Row label="Add a reminder" testId="reminder" />
      </LinkOut>
    );
    const made = draw(page, false);
    expect(made).toContain('data-testid="kit-copy-button"');
    expect(copied(made)).toEqual([]);
    // Nothing says when to open a short link: it is one line less of noise.
    expect(made).not.toContain("next few days");
    // One row, the rest in the sheet it opens: in the calm view as under the lens.
    expect(made).toContain('data-testid="kit-link-more"');
    for (const id of ["qr", "reminder", "short-long"]) expect(made).not.toContain(`data-testid="${id}"`);
    const sheet = await ways(page, false);
    for (const id of ["qr", "reminder", "short-long"]) expect(sheet).toContain(`data-testid="${id}"`);
    expect(draw(<LinkOut address={LONG} short={{ status: "none" }} />, false)).toContain(esc(WORDS.en.link.short.failed));
  });
});

describe("LinkOut's other ways", () => {
  test("a screen's own row closes the list as it acts, as the code and the long link do, so Back finds the hand", async () => {
    const { GlobalRegistrator } = await import("@happy-dom/global-registrator");
    GlobalRegistrator.register({ url: "http://127.0.0.1:18302/" });
    try {
      const { createRoot } = await import("react-dom/client");
      const { act } = await import("react");
      let pressed = 0;
      const box = document.createElement("div");
      document.body.appendChild(box);
      const root = createRoot(box);
      const page = (
        <LinkOut address={LONG} qr={LONG_QR} copyTestId="copy" qrTestId="qr">
          <Row label="Add a reminder" testId="reminder" onPress={() => (pressed += 1)} />
        </LinkOut>
      );
      await act(async () => root.render(<Ambient lang="en" lens={false}>{page}</Ambient>));
      await act(async () => box.querySelector<HTMLButtonElement>('[data-testid="kit-link-more"]')!.click());
      expect(document.body.innerHTML).toContain('data-testid="reminder"');
      await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="reminder"]')!.click());
      expect(pressed).toBe(1);
      expect(document.body.innerHTML).not.toContain('data-testid="reminder"');
      // The row opens a layer: it says so (›, aria-haspopup), and has no open state of its own.
      expect(box.querySelector('[data-testid="kit-link-more"]')!.getAttribute("aria-haspopup")).toBe("dialog");
      await act(async () => root.unmount());
    } finally {
      await GlobalRegistrator.unregister();
    }
  });
});

describe("LinkOut without a short link", () => {
  test("copies the address and offers its code among the other ways", async () => {
    const page = <LinkOut address={LONG} qr={LONG_QR} copyTestId="copy" qrTestId="qr" />;
    const html = draw(page);
    expect(copied(html)).toEqual([LONG]);
    expect(html).toContain('data-testid="kit-link-more"');
    expect(html).not.toContain('data-testid="short-');
    const sheet = await ways(page);
    expect(sheet).toContain('data-testid="qr"');
    expect(sheet).not.toContain('data-testid="short-long"');
  });

  test("shares the text the screen makes of the address, and has no other ways when it offers none", () => {
    const html = draw(<LinkOut address={LONG} shareText={(address) => `Can you help?\n${address}`} />);
    expect(copied(html)).toEqual([LONG]);
    expect(html).not.toContain('data-testid="kit-link-more"');
  });
});

describe("LinkOut with a short link", () => {
  test("while it is being made: one line in place of the copy row, no code yet, the screen's own rows stay", async () => {
    const page = (
      <LinkOut address={LONG} qr={LONG_QR} short={{ status: "making" }} copyTestId="copy" qrTestId="qr">
        <Row label="Add a reminder" testId="reminder" />
      </LinkOut>
    );
    const html = draw(page);
    expect(html).toContain('data-testid="short-making"');
    expect(html).toContain('role="status"');
    // The words, then the dots in place of the ellipsis (ui/Loading.tsx).
    expect(html).toContain(esc(WORDS.en.link.short.making.replace(/…$/, "")));
    expect(copied(html)).toEqual([]);
    const sheet = await ways(page);
    expect(sheet).not.toContain('data-testid="qr"');
    expect(sheet).not.toContain('data-testid="short-long"');
    expect(sheet).toContain('data-testid="reminder"');
  });

  test("made: the short one is copied, with nothing more said of it; the long one is a row among the other ways, shut", async () => {
    const page = <LinkOut address={LONG} qr={LONG_QR} short={{ status: "made", address: SHORT, qr: SHORT_QR }} copyTestId="copy" qrTestId="qr" />;
    const html = draw(page);
    expect(html).toMatch(/data-testid="copy"><div[^>]*data-testid="short-row"[^>]*data-value="made"/);
    expect(copied(html)).toEqual([SHORT]);
    expect(html).not.toContain(LONG);
    // How a short link works is the lens's.
    expect(html).toContain(esc(WORDS.en.link.short.lens));
    expect(draw(page, false)).not.toContain(esc(WORDS.en.link.short.lens));
    const sheet = await ways(page);
    expect(sheet).toContain('data-testid="qr"');
    expect(sheet).toMatch(/data-testid="short-long"[^>]*>/);
    expect(sheet).toContain(WORDS.en.link.short.long);
    // The long one opens in a sheet of its own on request: not drawn until then.
    expect(sheet).not.toContain('data-testid="short-long-row"');
    expect(sheet).not.toContain(LONG);
  });

  test("none: the long one is copied, with a line that the short one could not be made, and no row for a long one", async () => {
    const page = <LinkOut address={LONG} qr={LONG_QR} short={{ status: "none" }} copyTestId="copy" qrTestId="qr" />;
    const html = draw(page);
    expect(html).toMatch(/data-testid="short-row"[^>]*data-value="none"/);
    expect(copied(html)).toEqual([LONG]);
    expect(html).toContain('data-testid="short-failed"');
    expect(html).toContain(esc(WORDS.en.link.short.failed));
    const sheet = await ways(page);
    expect(sheet).toContain('data-testid="qr"');
    expect(sheet).not.toContain('data-testid="short-long"');
  });

  test("speaks the page's language", () => {
    const html = draw(<LinkOut address={LONG} short={{ status: "made", address: SHORT, qr: SHORT_QR }} />, true, "ru");
    expect(html).toContain(esc(WORDS.ru.link.more));
  });
});

describe("the ways a link has, the ink button first", () => {
  const FARCASTER = { post: true, message: true };
  const OTHER = { post: true, message: false };
  const NO_COMPOSER = { post: false, message: true };

  test("outside a client: Copy link, and Share where the browser has a share sheet, whoever may see the Hand", () => {
    for (const casting of ["first", "beside", "never"] as const) {
      expect(linkWays(casting, undefined, true)).toEqual(["copy", "share"]);
      expect(linkWays(casting, undefined, false)).toEqual(["copy"]);
    }
  });

  test("inside Farcaster's own client: by who its raiser let see the Hand", () => {
    expect(["public", "unlisted", "hidden"].map((mode) => castingOf(mode as never))).toEqual(["first", "beside", "never"]);
    expect(linkWays("first", FARCASTER, true)).toEqual(["post", "message", "copy", "more"]);
    expect(linkWays("first", FARCASTER, false)).toEqual(["post", "message", "copy"]);
    expect(linkWays("beside", FARCASTER, true)).toEqual(["copy", "message", "post", "more"]);
    expect(linkWays("beside", FARCASTER, false)).toEqual(["copy", "message", "post"]);
    expect(linkWays("never", FARCASTER, true)).toEqual(["copy", "more"]);
    expect(linkWays("never", FARCASTER, false)).toEqual(["copy"]);
  });

  test("in another client no messages, and where the client has no composer a public Hand's link is copied first", () => {
    expect(linkWays("first", OTHER, false)).toEqual(["post", "copy"]);
    expect(linkWays("beside", OTHER, true)).toEqual(["copy", "post", "more"]);
    expect(linkWays("never", OTHER, false)).toEqual(["copy"]);
    expect(linkWays("first", NO_COMPOSER, true)).toEqual(["copy", "message", "more"]);
  });
});

describe("LinkOut with its code on the page (a Shake's)", () => {
  const CLIENT = "https://farcaster.xyz/miniapps/abc/ahand/abcdefghijkl";
  const made = { status: "made", address: SHORT, qr: SHORT_QR } as const;
  const block = (short: Parameters<typeof LinkOut>[0]["short"], clientQr?: string) => (
    <LinkOut address={LONG} qr={LONG_QR} short={short} copyTestId="copy" qrTestId="qr" codeOnPage {...(clientQr ? { clientQr } : {})} />
  );

  test("waits with the copy row while the short link is made: no code, no row for it", async () => {
    const html = draw(block({ status: "making" }), false);
    expect(html).not.toContain('data-testid="qr-code"');
    expect(html).not.toContain('data-testid="kit-link-more"');
  });

  test("once made, the short link's code stands first, nothing says when to open it, and the list has no row for the code", async () => {
    const html = draw(block(made), false);
    expect(html).toContain(`data-testid="qr-code" data-value="${SHORT_QR}"`);
    expect(html.indexOf('data-testid="qr-code"')).toBeLessThan(html.indexOf('data-testid="kit-copy-button"'));
    expect(html).not.toContain("next few days");
    const list = await ways(block(made), false);
    expect(list).toContain('data-testid="short-long"');
    expect(list).not.toContain('data-testid="qr"');
  });

  test("where no short link could be made, the long address's code stands on the page", () => {
    expect(draw(block({ status: "none" }), false)).toContain(`data-testid="qr-code" data-value="${LONG_QR}"`);
  });

  test("a client's code says where it opens, and the site's own code is a row away", async () => {
    const html = draw(block(made, CLIENT), false);
    expect(html).toContain(`data-testid="qr-code" data-value="${CLIENT}"`);
    expect(html).toContain(WORDS.en.link.qrInClient);
    const list = await ways(block(made, CLIENT), false);
    expect(list).toContain('data-testid="qr"');
    expect(list).toContain(WORDS.en.link.showQrSite);
  });

  test("a code too dense to read stays behind its row", async () => {
    const dense = `https://ahand.in/#${"7".repeat(4000)}`;
    const html = draw(<LinkOut address={LONG} qr={dense} copyTestId="copy" qrTestId="qr" codeOnPage />, false);
    expect(html).not.toContain('data-testid="qr-code"');
    expect(html).toContain('data-testid="kit-link-more"');
  });
});
