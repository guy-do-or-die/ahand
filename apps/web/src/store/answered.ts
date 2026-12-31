/** How long the device's store has to answer. Some browsers leave it silent for good, and money on its way does not wait for that. */
export const STORE_WAIT_MS = 3_000;

/** What the store answers in that time; nothing when it fails or stays silent. */
export function answered<T>(work: Promise<T>): Promise<T | undefined> {
  return Promise.race([work.catch(() => undefined), new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), STORE_WAIT_MS))]);
}
