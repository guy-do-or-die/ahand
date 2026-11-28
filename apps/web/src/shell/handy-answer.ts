/**
 * Handy's answer as it arrives (its server, Handy's instructions): plain text whose first line says
 * the layer, CALM or LENS, then the calm words, and under the lens a line EXACT and the exact facts,
 * one a line. The app shows the calm words in the message and the exact facts under it, marked with
 * the lens, as the lens adds to every screen. Read while it streams in, so any prefix gives an answer.
 */
export interface HandyAnswer {
  /** Which layer the answer is in; undefined until its first line has arrived. */
  layer?: "calm" | "lens";
  /** The calm answer: plain words, one paragraph or "• " item a line. */
  words: string;
  /** Under the lens only: the exact facts, one a line, without their "• ". */
  exact: string[];
}

const MARK = /^\s*(CALM|LENS)[ \t]*(?:\r?\n|$)/;

/** Leftover Markdown a model may still write: emphasis and code marks, headings, dashes for items. */
function plain(text: string): string {
  return text
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`\n]*)`/g, "$1")
    .replace(/(^|\n)#+\s*/g, "$1")
    .replace(/(^|\n)\s*[-*]\s+/g, "$1• ");
}

export function readAnswer(text: string): HandyAnswer {
  const mark = text.match(MARK);
  // While the first line is still arriving, a word that may yet become CALM or LENS shows nothing.
  if (!mark && /^\s*[A-Z]{0,4}$/.test(text) && ("CALM".startsWith(text.trim()) || "LENS".startsWith(text.trim()))) return { words: "", exact: [] };
  const layer = mark ? (mark[1] === "LENS" ? "lens" : "calm") : undefined;
  const rest = mark ? text.slice(mark[0].length) : text;
  const cut = rest.search(/(^|\n)\s*EXACT\s*(\n|$)/);
  const words = plain(cut < 0 ? rest : rest.slice(0, cut)).trim();
  const exact =
    cut < 0
      ? []
      : plain(rest.slice(cut).replace(/^\n?\s*EXACT\s*/, ""))
          .split("\n")
          .map((line) => line.replace(/^\s*•\s*/, "").trim())
          .filter(Boolean);
  return { layer: layer ?? (exact.length ? "lens" : undefined), words, exact };
}
