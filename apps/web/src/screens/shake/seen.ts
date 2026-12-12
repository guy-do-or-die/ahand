import { STATEMENT, type OpenedAddress } from "@ahand/sdk";

import type { Mode } from "../../store/db";

/**
 * The mode a link was raised in, as the raise screen names it, read from the address that was
 * opened: a bare link is hidden; a described one is unlisted when its public part names a hidden
 * list (`private`), and public when it does not, with its details or with a title alone. The lists
 * read are only those Core's dataHash stands for, so no link can claim a mode its Hand was not
 * raised in. It decides what a chat shows of the new link and whether a mini app may cast it.
 */
export function seenAs(opened: Pick<OpenedAddress, "seen" | "publicPart">): Mode {
  if (opened.seen.shape !== "described") return "hidden";
  const hides = opened.publicPart.statements.some((list) => list.some((statement) => statement.name === STATEMENT.private));
  return hides ? "unlisted" : "public";
}
