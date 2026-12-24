/**
 * The card's ground is its sender's choice: paper, or ink. The preview service cannot know a
 * chat's theme, so it draws paper unless the page's address asks for ink with `th=d` in its query.
 * The word is the service's own (apps/view): it stands before `#`, outside the link, changes
 * nothing about the Hand, and an address reads the same with or without it.
 */
export const INK_QUERY = "th=d";

/** The address with the word for ink put in or taken out; everything else stays as it was written. */
export function withInk(address: string, ink: boolean): string {
  const hash = address.indexOf("#");
  const before = hash < 0 ? address : address.slice(0, hash);
  const after = hash < 0 ? "" : address.slice(hash);
  const mark = before.indexOf("?");
  const path = mark < 0 ? before : before.slice(0, mark);
  const parts = (mark < 0 ? [] : before.slice(mark + 1).split("&")).filter((part) => part !== "" && part !== INK_QUERY);
  if (ink) parts.push(INK_QUERY);
  return `${path}${parts.length > 0 ? `?${parts.join("&")}` : ""}${after}`;
}

/** Whether a query (what stands after `?`, before any `#`) asks for ink. */
export function inkIn(query: string): boolean {
  return query.replace(/^\?/, "").split("&").includes(INK_QUERY);
}
