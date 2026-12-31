/** What every check gives back, and the small tools the checks share. */

export interface Found {
  /** The check's name, and after a colon which of several it looked at: "relay:nos.lol". */
  check: string;
  /** What should hold, in neutral words: the whole of what the public log says. */
  what: string;
  /** Undefined: could not be looked at now, so nothing changes about it. */
  holds: boolean | undefined;
  /** What was seen. */
  detail?: string;
  /** The detail is about money: it is shown in a terminal only, never in a public log. */
  quiet?: boolean;
  /**
   * Each separate thing that is wrong, by a name of its own, with how far it has gone: a new one
   * rings though the check already rang, and so does one that went further.
   */
  marks?: Record<string, number>;
  /** Looks in a row before this rings, in place of the check's own number. */
  looks?: number;
}

export interface Patience {
  tries: number;
  pauseMs: number;
  timeoutMs: number;
}
export const PATIENCE: Patience = { tries: 3, pauseMs: 5_000, timeoutMs: 20_000 };

/** The first line of what went wrong, with what the node itself said when viem keeps it apart. */
export function said(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const { shortMessage, details } = error as { shortMessage?: string; details?: string };
  return [shortMessage ?? error.message, details].filter(Boolean).map((text) => text!.split("\n")[0]!.slice(0, 200)).join(" ");
}

/** `look`, asked again after a pause when it throws; the last error is thrown. */
export async function patiently<T>(look: () => Promise<T>, patience: Patience = PATIENCE): Promise<T> {
  for (let left = patience.tries; ; left--) {
    try {
      return await look();
    } catch (error) {
      if (left <= 1) throw error;
      await Bun.sleep(patience.pauseMs);
    }
  }
}

/** A check that holds when `look` ends, with what it says, and does not when it throws on every try. */
export async function checked(check: string, what: string, look: () => Promise<string>, patience?: Patience): Promise<Found> {
  try {
    return { check, what, holds: true, detail: await patiently(look, patience) };
  } catch (error) {
    return { check, what, holds: false, detail: said(error) };
  }
}

export function need(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
