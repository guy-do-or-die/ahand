/**
 * One figure in one theme. The figures in docs/whitepaper/figures follow the reader's system
 * (`@media (prefers-color-scheme: dark)` inside each SVG), as GitHub and Obsidian show them. On the
 * site the reader may pick a theme of their own (`data-theme` on <html>), which an image cannot
 * see, so the page shows one of two copies made here: the light one without the dark block, the
 * dark one with the block's rules in force.
 */
export type FigureTheme = "light" | "dark";

const DARK_OPEN = "@media (prefers-color-scheme: dark) {";

/** Where the dark block starts and ends in an SVG's style: its opening and its matching brace. */
function darkBlock(svg: string): { start: number; inner: [number, number]; end: number } {
  const start = svg.indexOf(DARK_OPEN);
  if (start < 0) throw new Error("figure: no prefers-color-scheme block to split");
  let depth = 0;
  for (let at = start + DARK_OPEN.length - 1; at < svg.length; at++) {
    if (svg[at] === "{") depth++;
    else if (svg[at] === "}" && --depth === 0) return { start, inner: [start + DARK_OPEN.length, at], end: at + 1 };
  }
  throw new Error("figure: the dark block never closes");
}

export function themed(svg: string, theme: FigureTheme): string {
  const block = darkBlock(svg);
  const inside = theme === "dark" ? svg.slice(...block.inner) : "";
  return svg.slice(0, block.start) + inside + svg.slice(block.end);
}

/** The site's file for a figure in a theme: `fig-1-chains.svg` → `fig-1-chains.dark.svg`. */
export const themedName = (name: string, theme: FigureTheme) => name.replace(/\.svg$/, `.${theme}.svg`);
