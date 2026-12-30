import type { HelpedRecord } from "./clean";

/**
 * The answers that came from another device of the account that is in, by the public half of the
 * answer's chat key: in this tab's memory alone (helped.ts puts them here and takes them away). A
 * module of its own, so a screen asks whether there are any without loading what brings them.
 */
export const arrived = new Map<string, HelpedRecord>();
