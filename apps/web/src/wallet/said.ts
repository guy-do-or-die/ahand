/** The longest message kept: one line under the lens, not a log. */
const MAX = 120;

/** viem's own code around an error that has none ("An unknown RPC error occurred."): what the wallet said is in its cause. */
const VIEM_UNKNOWN = -1;

/**
 * What the wallet itself answered when a request failed: its error's code and the first line of its
 * message, "WALLET 4001 · User rejected the request.", shown under the lens beside the app's own
 * sentence (ui/ErrorBand.tsx `code`). viem wraps a wallet's error in errors of its own, so it is
 * the deepest one with a code that speaks. Wallets put the whole request into a message: what
 * looks like an address, call data, a link or a dump is cut out. Undefined when nothing is left.
 */
export function walletSaid(error: unknown): string | undefined {
  let node: unknown = error;
  let code: number | undefined;
  let message = "";
  const seen = new Set<unknown>();
  while (node && typeof node === "object" && !seen.has(node)) {
    seen.add(node);
    const at = node as { code?: unknown; message?: unknown; cause?: unknown };
    const own = typeof at.code === "number" ? at.code : undefined;
    if (own !== undefined || code === undefined || code === VIEM_UNKNOWN) {
      if (own !== undefined) code = own;
      if (typeof at.message === "string" && at.message.trim()) message = at.message;
    }
    node = at.cause;
  }
  if (typeof error === "string") message = error;
  const line = short(message);
  if (code === undefined && !line) return undefined;
  return [code === undefined ? "WALLET" : `WALLET ${code}`, ...(line ? [line] : [])].join(" · ");
}

function short(message: string): string {
  const line = (message.trim().split(/\r?\n/)[0] ?? "")
    .replace(/[{[]["'{[].*$/, "")
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "…")
    .replace(/0x[0-9a-f]{5,}/gi, "0x…")
    .replace(/[^\s…]{41,}/g, "…")
    .replace(/\s+/g, " ")
    .trim();
  const letters = Array.from(line);
  return letters.length > MAX ? `${letters.slice(0, MAX - 1).join("").trimEnd()}…` : line;
}
