/**
 * A link as a chat's message shows it, short enough for one line: the site's name, the start of
 * what stands before `#`, and a `…` for all that stands after it, which is the link's secret.
 */
export function linkShape(host: string, address?: string): string {
  if (!address) return `${host}/…`;
  const { pathname, search, hash } = new URL(address);
  const path = pathname.split("/").map((part) => (part.length > 10 ? `${part.slice(0, 4)}…` : part)).join("/");
  return `${host}${path}${search ? "?d=…" : ""}${hash ? "#…" : ""}`;
}
