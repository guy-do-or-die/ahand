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

/** Where the braces opened at `start` (a `{`) close, strings and template text skipped roughly. */
function closing(text: string, start: number): number {
  let depth = 0;
  for (let at = start; at < text.length; at += 1) {
    const c = text[at];
    if (c === "{") depth += 1;
    else if (c === "}" && --depth === 0) return at;
  }
  return text.length;
}

/**
 * The names of a file's own functions that take the reader to another screen: their body calls
 * `navigate(` or another of them (`go` in a screen that hands its path on to the router).
 */
function moversOf(text: string): Set<string> {
  const bodies = new Map<string, string>();
  for (const match of text.matchAll(/\b(?:const|let|function)\s+(\w+)\s*(?:=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*(?::[^=]+)?=>\s*|\([^)]*\)\s*(?::[^{]+)?)\{/g)) {
    const open = match.index + match[0].length - 1;
    bodies.set(match[1]!, text.slice(open, closing(text, open) + 1));
  }
  const movers = new Set<string>();
  for (let grown = true; grown; ) {
    grown = false;
    for (const [name, body] of bodies) {
      if (movers.has(name)) continue;
      if (/\bnavigate\(/.test(body) || [...movers].some((one) => new RegExp(`\\b${one}\\(`).test(body))) {
        movers.add(name);
        grown = true;
      }
    }
  }
  return movers;
}

/** Every JSX opening tag of a file, braces counted so an arrow's `>` inside a prop is not its end. */
function tags(file: string): { line: number; text: string }[] {
  const text = code(file);
  const found: { line: number; text: string }[] = [];
  for (const match of text.matchAll(/<[A-Za-z][\w.]*\s/g)) {
    let depth = 0;
    let end = match.index + match[0].length;
    for (; end < text.length; end += 1) {
      const c = text[end];
      if (c === "{") depth += 1;
      else if (c === "}") depth -= 1;
      else if (depth === 0 && c === ">") break;
    }
    found.push({ line: text.slice(0, match.index).split("\n").length, text: text.slice(match.index, end) });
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

  test("a Row that moves the page is a link, whether it calls the router or a function of its own that does", () => {
    const moving = SCREENS.flatMap((file) => {
      const movers = moversOf(code(file));
      const calls = (props: string) => /\bnavigate\(/.test(props) || [...movers].some((name) => new RegExp(`\\b${name}\\b(?!\\s*=)`).test(props));
      return rows(file)
        .filter(({ props }) => !/\bhref=/.test(props) && calls(props))
        .map(({ line }) => `${file}:${line}`);
    });
    expect(moving).toEqual([]);
  });

  test("the guard finds a Row's way to another screen through a function of the file's own", () => {
    const movers = moversOf(`const tip = () => {\n  hold();\n  navigate("/tip");\n};\nconst go = (to: string) => {\n  navigate(to);\n};\nfunction later() {\n  go("/x");\n}\nconst stay = () => {\n  copy();\n};`);
    expect([...movers].sort()).toEqual(["go", "later", "tip"]);
  });

  test("a control that names what it opens (aria-controls) says so with aria-expanded, not aria-pressed alone", () => {
    const pressedOnly = SCREENS.flatMap((file) => [
      ...tags(file)
        .filter(({ text }) => /aria-controls/.test(text) && !/aria-expanded/.test(text))
        .map(({ line }) => `${file}:${line}`),
      // What a control spreads into itself (a word under the balance hands its props out in one object).
      ...code(file)
        .split("\n")
        .flatMap((text, index) => (/"aria-controls"\s*:/.test(text) && !/"aria-expanded"\s*:/.test(text) ? [`${file}:${index + 1}`] : [])),
    ]);
    expect(pressedOnly).toEqual([]);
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
