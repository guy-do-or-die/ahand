import { describe, expect, test } from "bun:test";

import { code, filesUnder } from "./files";

/**
 * The marks guard: one look, one behaviour (ui/Rows.tsx). › leads away and ⌄ opens here; both are
 * drawn by `Chevron` alone, so no screen draws an arrow of its own or picks the wrong one. A `Row`
 * leads (`href`, `layer`), opens in place (`expanded`) or acts at once (`acts`, with no mark), and
 * says which. Dotted words open with no caret.
 */

const SCREENS = filesUnder(".", /\.tsx$/).filter((file) => !/\.(test|case)\.tsx$/.test(file));

/** Every `<Row … />` of a file that draws the kit's row, each with its line. */
function rows(file: string): { line: number; props: string }[] {
  const text = code(file);
  if (!/import \{[^}]*\bRow\b[^}]*\} from "(?:\.\.?\/)+(?:ui|Rows)"|from "\.\/Rows"/.test(text)) return [];
  const found: { line: number; props: string }[] = [];
  for (const match of text.matchAll(/<Row\b/g)) {
    const start = match.index + match[0].length;
    // A row is always closed in itself (`/>`); its props end there, braces counted so an arrow
    // function's `>` inside a prop is not the end.
    let depth = 0;
    let end = start;
    for (; end < text.length; end += 1) {
      const c = text[end];
      if (c === "{") depth += 1;
      else if (c === "}") depth -= 1;
      else if (depth === 0 && c === "/" && text[end + 1] === ">") break;
    }
    found.push({ line: text.slice(0, match.index).split("\n").length, props: text.slice(start, end) });
  }
  return found;
}

describe("marks: one look, one behaviour", () => {
  test("the guard reads the rows of the screens that draw them", () => {
    const counted = SCREENS.flatMap(rows);
    expect(counted.length).toBeGreaterThan(20);
  });

  test("every Row leads, opens in place or acts", () => {
    const bare = SCREENS.flatMap((file) =>
      rows(file)
        .filter(({ props }) => !/\bhref=/.test(props) && !/\blayer\b/.test(props) && !/\bexpanded=/.test(props) && !/\bacts\b/.test(props))
        .map(({ line }) => `${file}:${line}`),
    );
    expect(bare).toEqual([]);
  });

  test("a Row that moves the page is a link", () => {
    const moving = SCREENS.flatMap((file) =>
      rows(file)
        .filter(({ props }) => !/\bhref=/.test(props) && /\bnavigate\(/.test(props))
        .map(({ line }) => `${file}:${line}`),
    );
    expect(moving).toEqual([]);
  });

  test("the › is drawn by Chevron alone", () => {
    const drawn = SCREENS.filter((file) => file !== "ui/Rows.tsx" && code(file).includes("M1 1 L7 7 L1 13"));
    expect(drawn).toEqual([]);
  });

  test("no caret is typed: ⌄ is Chevron's, and dotted words have none", () => {
    const typed = SCREENS.filter((file) => /[▾▴⌃⌄]/.test(code(file)));
    expect(typed).toEqual([]);
  });
});
