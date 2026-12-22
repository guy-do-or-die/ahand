/**
 * Says to the site a Hand was raised on that a comment came under it, so its notify server
 * (apps/notify, `POST /api/notify/commented`) can tell the raiser. The node is the one to say so: a
 * comment may come from any client of the network, and most of them know nothing of aHand. It names
 * the Hand and the comment, both public, and learns nothing back: whether anybody waits to be told
 * is between the raiser and the site.
 */
export interface TellPorts {
  fetch: typeof fetch;
  pause(ms: number): Promise<unknown>;
  log(event: string, fields?: Record<string, unknown>): void;
}

/** The pauses before each time it is said: the first lets the raiser's mark be written beside the comment. */
export const TELL_MS = [2_000, 5_000, 30_000] as const;
/** Comments being told of at the same time; one over that is not told of. */
export const TELLING = 50;

export function teller({ fetch, pause, log }: TellPorts) {
  let telling = 0;
  /** `worth`: asked just before, so the raiser's own comment and one taken out meanwhile are not told of. */
  return async (link: string, hand: string, id: string, worth: () => boolean): Promise<void> => {
    if (telling >= TELLING || !URL.canParse(link)) return;
    telling++;
    try {
      const url = `${new URL(link).origin}/api/notify/commented`;
      for (const ms of TELL_MS) {
        await pause(ms);
        if (!worth()) return;
        const status = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ hand, id }), signal: AbortSignal.timeout(20_000), redirect: "error" }).then(
          (answer) => answer.status,
          () => 0,
        );
        // Asked again only where another try may help: nobody answered, asked too often, or the list was not read.
        if (status !== 0 && status !== 429 && status !== 502) return log("told", { status });
      }
      log("told", { status: 0 });
    } finally {
      telling--;
    }
  };
}
