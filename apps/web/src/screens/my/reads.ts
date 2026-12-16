/**
 * Whether each relay has answered a read of an inbox. "No answers yet" is true only after one,
 * and the transport of packages/deliver does not say, so the WebSocket it is given is watched:
 * a `REQ` it sends names the inbox keys it asks for (`#p`: one connection to a relay asks for
 * every key the tab listens on, several in one subscription), the relay's `EOSE` for that
 * subscription ends the stored messages of all of them (NIP-01), and a socket that closes first
 * could not be read. A subscription the transport closes itself (`CLOSE`) asks for its keys
 * again in another. The watching class changes nothing the transport sends or receives.
 */

export interface ReadMarks {
  /** Relays that answered a read of this inbox in full. */
  read: number;
  /** Relays that could not be reached, or dropped the connection before answering in full. */
  failed: number;
}

export interface ReadBook {
  /** The WebSocket to hand to the transport in place of the global one. */
  Socket: typeof WebSocket;
  /** Starts keeping marks for an inbox key (hex, with or without 0x). */
  expect(inbox: string): void;
  /** Undefined for a key that was never expected. */
  marksOf(inbox: string): ReadMarks | undefined;
  /** Stops keeping marks for an inbox key: a later read of it starts from nothing. */
  forget(inbox: string): void;
}

const bare = (key: string) => key.replace(/^0x/i, "").toLowerCase();

function frame(data: unknown): unknown[] | undefined {
  if (typeof data !== "string") return undefined;
  try {
    const parsed: unknown = JSON.parse(data);
    return Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** A book of reads over sockets of class `Base`; `onChange` is called whenever a mark changes. */
export function readBook(Base: typeof WebSocket, onChange: () => void): ReadBook {
  // inbox key → relay → how its read stands. A read that happened stays one: a relay that drops
  // the connection later is reconnected by the transport, and has already said what it kept.
  const marks = new Map<string, Map<string, "read" | "failed">>();
  const mark = (inbox: string, relay: string, state: "read" | "failed") => {
    const of = marks.get(inbox);
    if (!of || of.get(relay) === "read" || of.get(relay) === state) return;
    of.set(relay, state);
    onChange();
  };

  class Watched extends Base {
    /** Subscription id → the inbox keys it asks for, until the relay has answered it in full. */
    readonly #asked = new Map<string, string[]>();
    #opened = false;

    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols);
      const relay = String(url);
      this.addEventListener("open", () => {
        this.#opened = true;
      });
      this.addEventListener("message", (event) => {
        const message = frame((event as MessageEvent).data);
        if (message?.[0] !== "EOSE" || typeof message[1] !== "string") return;
        const inboxes = this.#asked.get(message[1]);
        if (inboxes === undefined) return;
        this.#asked.delete(message[1]);
        for (const inbox of inboxes) mark(inbox, relay, "read");
      });
      this.addEventListener("close", () => {
        // Never opened: the relay is out of reach, for every inbox still unread there.
        // Opened: only what this socket asked and did not get answered in full.
        for (const inbox of this.#opened ? [...this.#asked.values()].flat() : [...marks.keys()]) mark(inbox, relay, "failed");
      });
    }

    override send(data: Parameters<WebSocket["send"]>[0]): void {
      const message = frame(data);
      const sub = message?.[1];
      if (message?.[0] === "REQ" && typeof sub === "string") {
        const keys = (message[2] as { "#p"?: unknown } | undefined)?.["#p"];
        if (Array.isArray(keys)) this.#asked.set(sub, keys.filter((key): key is string => typeof key === "string").map(bare));
      } else if (message?.[0] === "CLOSE" && typeof sub === "string") this.#asked.delete(sub);
      super.send(data);
    }
  }

  return {
    Socket: Watched,
    expect(inbox) {
      if (!marks.has(bare(inbox))) marks.set(bare(inbox), new Map());
    },
    forget(inbox) {
      if (marks.delete(bare(inbox))) onChange();
    },
    marksOf(inbox) {
      const of = marks.get(bare(inbox));
      if (!of) return undefined;
      const states = [...of.values()];
      return { read: states.filter((state) => state === "read").length, failed: states.filter((state) => state === "failed").length };
    },
  };
}
