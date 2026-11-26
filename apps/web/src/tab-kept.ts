/**
 * What a screen made and still holds, kept in this tab's memory under an id a history entry can
 * carry (router.ts, `state.kept`). A result that lives only in a screen's own state is lost the
 * moment the person goes anywhere and comes back with the browser's Back: the entry returns, the
 * screen starts over, and it looks as if nothing had been made. With the id on its entry, the
 * screen finds its result again for as long as the tab lives.
 *
 * Nothing here is stored: a reload empties it, as it empties everything a tab holds. An entry
 * whose result is gone names where the result can be found again (`state.to`), and the screen
 * goes there.
 */
const kept = new Map<string, unknown>();

/** Keeps a value for the life of the tab; resolves with the id to put on the history entry. */
export function keepInTab(value: unknown): string {
  const id = crypto.randomUUID();
  kept.set(id, value);
  return id;
}

/** What was kept under an id, while this tab still holds it. */
export function keptInTab<T>(id: string | undefined): T | undefined {
  return id === undefined ? undefined : (kept.get(id) as T | undefined);
}
