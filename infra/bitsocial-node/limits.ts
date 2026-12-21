/** So many at once, then one more every so often. Keyed limits forget a key once it is full again. */
export class Bucket {
  readonly #size: number;
  readonly #everyMs: number;
  readonly #now: () => number;
  readonly #left = new Map<string, { tokens: number; at: number }>();

  constructor(size: number, everyMs: number, now: () => number = Date.now) {
    this.#size = size;
    this.#everyMs = everyMs;
    this.#now = now;
  }

  /** Takes one; false when there is none. */
  take(key = ""): boolean {
    const now = this.#now();
    if (this.#left.size > 10_000) this.#sweep(now);
    const { tokens, at } = this.#left.get(key) ?? { tokens: this.#size, at: now };
    const have = Math.min(this.#size, tokens + (now - at) / this.#everyMs);
    this.#left.set(key, { tokens: have >= 1 ? have - 1 : have, at: now });
    return have >= 1;
  }

  #sweep(now: number): void {
    for (const [key, { tokens, at }] of this.#left) if (tokens + (now - at) / this.#everyMs >= this.#size) this.#left.delete(key);
  }
}

/** Answers the same question from memory for a short while, and asks it once when it comes twice at the same time. An answer that does not `last` is asked again. */
export function remembered<Q, A>(ask: (question: Q) => Promise<A>, forMs: number, lasts: (answer: A) => boolean = () => true, most = 1_000, now: () => number = Date.now): (question: Q) => Promise<A> {
  const known = new Map<string, { until: number; answer: Promise<A> }>();
  return (question) => {
    const key = JSON.stringify(question);
    const had = known.get(key);
    if (had && had.until > now()) return had.answer;
    known.delete(key);
    if (known.size >= most) known.delete(known.keys().next().value!);
    const answer = ask(question);
    known.set(key, { until: now() + forMs, answer });
    answer.then(
      (said) => lasts(said) || known.delete(key),
      () => known.delete(key),
    );
    return answer;
  };
}
