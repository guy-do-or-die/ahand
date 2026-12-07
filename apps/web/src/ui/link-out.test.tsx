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
 * makes no short link draws the block as before. With the lens off the block is the link's one
 * action alone: the link as text, the line on when to open it and the rows of other ways are the
 * lens's (docs/phone.md), so the tests below draw it under the lens unless they say otherwise. The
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

describe("LinkOut with the lens off", () => {
  test("is the link's one action: no link as text, no line on when to open it, no rows of other ways", () => {
    const made = draw(
      <LinkOut address={LONG} qr={LONG_QR} short={{ status: "made", address: SHORT, qr: SHORT_QR }} copyTestId="copy" qrTestId="qr">
        <Row label="Add a reminder" testId="reminder" />
      </LinkOut>,
      false,
    );
    expect(made).toContain('data-testid="kit-copy-button"');
    expect(copied(made)).toEqual([]);
    expect(made).not.toContain(esc(WORDS.en.link.short.hint));
    expect(made).not.toContain('data-testid="qr"');
    expect(made).not.toContain('data-testid="reminder"');
    expect(made).not.toContain('data-testid="short-long"');
    // That a short link could not be made is news, not an explanation: it stays.
    expect(draw(<LinkOut address={LONG} short={{ status: "none" }} />, false)).toContain(esc(WORDS.en.link.short.failed));
  });
});

describe("LinkOut without a short link", () => {
  test("copies the address and offers its code, as before", () => {
    const html = draw(<LinkOut address={LONG} qr={LONG_QR} copyTestId="copy" qrTestId="qr" />);
    expect(copied(html)).toEqual([LONG]);
    expect(html).toContain('data-testid="qr"');
    expect(html).not.toContain('data-testid="short-');
  });

  test("shares the text the screen makes of the address", () => {
    const html = draw(<LinkOut address={LONG} shareText={(address) => `Can you help?\n${address}`} />);
    expect(copied(html)).toEqual([LONG]);
  });
});

describe("LinkOut with a short link", () => {
  test("while it is being made: one line in place of the copy row, no code yet, the screen's own rows stay", () => {
    const html = draw(
      <LinkOut address={LONG} qr={LONG_QR} short={{ status: "making" }} copyTestId="copy" qrTestId="qr">
        <Row label="Add a reminder" testId="reminder" />
      </LinkOut>,
    );
    expect(html).toContain('data-testid="short-making"');
    expect(html).toContain('role="status"');
    expect(html).toContain(esc(WORDS.en.link.short.making));
    expect(copied(html)).toEqual([]);
    expect(html).not.toContain('data-testid="qr"');
    expect(html).not.toContain('data-testid="short-long"');
    expect(html).toContain('data-testid="reminder"');
  });

  test("made: the short one is copied, with when to open it; the long one is a row in the list, shut", () => {
    const html = draw(<LinkOut address={LONG} qr={LONG_QR} short={{ status: "made", address: SHORT, qr: SHORT_QR }} copyTestId="copy" qrTestId="qr" />);
    expect(html).toMatch(/data-testid="copy"><div[^>]*data-testid="short-row"[^>]*data-value="made"/);
    expect(copied(html)).toEqual([SHORT]);
    expect(html).toContain(esc(WORDS.en.link.short.hint));
    expect(html).toContain('data-testid="qr"');
    expect(html).toMatch(/data-testid="short-long"[^>]*>/);
    expect(html).toContain(esc(WORDS.en.link.short.long));
    // The long one opens in a sheet on request: not drawn until then.
    expect(html).not.toContain('data-testid="short-long-row"');
    expect(html).not.toContain(LONG);
    // How a short link works is the lens's.
    expect(html).toContain(esc(WORDS.en.link.short.lens));
    expect(draw(<LinkOut address={LONG} short={{ status: "made", address: SHORT, qr: SHORT_QR }} />, false)).not.toContain(esc(WORDS.en.link.short.lens));
  });

  test("none: the long one is copied, with a line that the short one could not be made, and no row for a long one", () => {
    const html = draw(<LinkOut address={LONG} qr={LONG_QR} short={{ status: "none" }} copyTestId="copy" qrTestId="qr" />);
    expect(html).toMatch(/data-testid="short-row"[^>]*data-value="none"/);
    expect(copied(html)).toEqual([LONG]);
    expect(html).toContain('data-testid="short-failed"');
    expect(html).toContain(esc(WORDS.en.link.short.failed));
    expect(html).toContain('data-testid="qr"');
    expect(html).not.toContain('data-testid="short-long"');
  });

  test("speaks the page's language", () => {
    const html = draw(<LinkOut address={LONG} short={{ status: "made", address: SHORT, qr: SHORT_QR }} />, true, "ru");
    expect(html).toContain(esc(WORDS.ru.link.short.hint));
    expect(html).toContain(esc(WORDS.ru.link.short.long));
  });
});
