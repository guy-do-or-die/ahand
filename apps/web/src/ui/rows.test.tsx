import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { Row } from "./Rows";

/** A row's mark comes from what it is given (ui/Rows.tsx): › leads away, ⌄ opens here, a row that acts has none. */
describe("Row's mark", () => {
  test("a link leads away: ›", () => {
    const html = renderToStaticMarkup(<Row label="Raised" href="/my/raised" />);
    expect(html).toContain('<a href="/my/raised"');
    expect(html).toContain('d="M1 1 L7 7 L1 13"');
  });

  test("a row that opens in place: ⌄, and whether it is open", () => {
    const html = renderToStaticMarkup(<Row label="Settings" expanded={false} />);
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("ah-chevron--down");
    expect(html).not.toContain('d="M1 1 L7 7 L1 13"');
  });

  test("a row that opens a layer: › and a dialog to come, no open state", () => {
    const html = renderToStaticMarkup(<Row label="Other ways" layer />);
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).not.toContain("aria-expanded");
    expect(html).toContain('d="M1 1 L7 7 L1 13"');
  });

  test("a row that acts at once: no mark, nothing said to open", () => {
    const html = renderToStaticMarkup(<Row label="Log out" acts />);
    expect(html).toContain("<button");
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("aria-expanded");
    expect(html).not.toContain("aria-haspopup");
  });

  test("a row given neither has no mark", () => {
    expect(renderToStaticMarkup(<Row label="Bare" />)).not.toContain("<svg");
  });
});
