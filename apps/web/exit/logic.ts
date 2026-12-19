/**
 * The exit page's pure parts: Core's arithmetic for who gets what, the words for numbers, the
 * strings a block explorer's form and a terminal take, and the one line that serves this file.
 * No DOM, no network: everything here is tested in logic.test.ts.
 */
import { castLine, fromText, openKeyIn, payeeProblem, peekLink, seenIn, shortKeyIn, type Call, type Give, type HandState, type LinkOptions, type PayeeContext, type SignedShake } from "@ahand/sdk";
import { formatUnits, getAddress, isAddress, isAddressEqual, zeroAddress, type Address } from "viem";

/** Core's BPS: the whole reward. */
const BPS = 10_000n;

export interface ShareRow {
  role: "shake" | "give";
  /** The Shake's place on the route; absent for the Give. */
  position?: number;
  payee: Address;
  bps: number;
  amount: bigint;
}

/**
 * What a thank pays, as Core computes it in `_payShakers` and `_payGiver`: each Shake keeps
 * mulDiv(reward, claimBps − nextClaimBps, BPS), rounded down; the Give's payee gets the rest.
 */
export function shareOf(reward: bigint, signedShakes: readonly SignedShake[], give: Give): ShareRow[] {
  let rest = reward;
  const rows: ShareRow[] = signedShakes.map(({ shake }, position) => {
    const bps = shake.claimBps - shake.nextClaimBps;
    const amount = (reward * BigInt(bps)) / BPS;
    rest -= amount;
    return { role: "shake", position, payee: shake.payee, bps, amount };
  });
  rows.push({ role: "give", payee: give.payee, bps: give.claimBps, amount: rest });
  return rows;
}

/**
 * The rows of a route whose payee no money should reach: Core's, Tip's or Signals' own address
 * (the SDK's `payeeProblem`). Core pays them, and none of them sends it on. A Shake that keeps
 * nothing names nobody and is skipped.
 */
export function lockedShares(rows: readonly ShareRow[], ctx: PayeeContext): (ShareRow & { problem: "core" | "tip" | "signals" })[] {
  const found: (ShareRow & { problem: "core" | "tip" | "signals" })[] = [];
  for (const row of rows) {
    if (row.role === "shake" && row.bps === 0) continue;
    const problem = payeeProblem(row.payee, ctx);
    if (problem === "core" || problem === "tip" || problem === "signals") found.push({ ...row, problem });
  }
  return found;
}

/** The address typed in a field, whole and with its checksum right when it is written with one; undefined for anything else. */
export function addressOf(text: string): Address | undefined {
  const value = text.trim();
  return isAddress(value) ? getAddress(value) : undefined;
}

/** Where waiting money may not go: not an address, the zero address, one of aHand's contracts, or the token's own. */
export type DestinationProblem = "bad" | "zero" | "core" | "tip" | "signals" | "token";

/**
 * Where a withdraw sends the money: the payee when the field is empty and only then, else the
 * address in it. A wrong address is a problem, never the payee in its place. So is an address the
 * money could not leave: Core's (the one read here and any the build trusts), Tip's, Signals' or
 * the token's own.
 */
export function destinationOf(
  text: string,
  payee: Address,
  ctx: { cores: readonly Address[]; token: Address; tip?: Address | undefined; signals?: Address | undefined },
): { to: Address; problem?: undefined } | { to?: undefined; problem: DestinationProblem } {
  const to = text.trim() === "" ? payee : addressOf(text);
  if (!to) return { problem: "bad" };
  if (ctx.cores.some((core) => isAddressEqual(core, to))) return { problem: "core" };
  const problem = payeeProblem(to, { core: ctx.cores[0] ?? zeroAddress, raiser: zeroAddress, token: ctx.token, tip: ctx.tip, signals: ctx.signals });
  return problem === "ok" || problem === "raiser" ? { to } : { problem };
}

export function bpsText(bps: number): string {
  return `${Number((bps / 100).toFixed(2))}%`;
}

/** "15 mUSD"; "7 units" when the token did not say its decimals. */
export function unitsText(amount: bigint, decimals: number | undefined, symbol: string | undefined): string {
  if (decimals === undefined) return `${amount} units`;
  return `${formatUnits(amount, decimals)}${symbol ? ` ${symbol}` : ""}`;
}

/** Seconds as "3d 4h 5m", the way contracts/exit/ahand.sh writes them. */
export function span(seconds: number): string {
  const d = Math.floor(seconds / 86_400);
  const h = Math.floor((seconds % 86_400) / 3_600);
  const m = Math.floor((seconds % 3_600) / 60);
  return `${d ? `${d}d ` : ""}${d || h ? `${h}h ` : ""}${m}m`;
}

/** The words key of a Hand's state badge. */
export function stateBadge(state: HandState): `state.${HandState}` {
  return `state.${state}`;
}

/**
 * A value as a block explorer's "Write Contract" form takes it: numbers and booleans bare,
 * addresses and bytes in quotes, structs and arrays in brackets (contracts/exit/README.md).
 */
export function explorerValue(value: unknown): string {
  if (typeof value === "bigint" || typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "string") return `"${value}"`;
  if (Array.isArray(value)) return `[${value.map(explorerValue).join(", ")}]`;
  throw new TypeError(`no explorer form for ${typeof value}`);
}

const SHELL_SAFE = /^[A-Za-z0-9_./:@%+=,-]+$/;

/** A word for a POSIX shell: as it is when safe, else in single quotes. */
export function shellWord(text: string): string {
  return SHELL_SAFE.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`;
}

/** The SDK's `cast send` line for this RPC; with `--gas-limit` when the worst gas is known (a thank). */
export function castSend(call: Call, rpc: string, gasLimit?: number): string {
  const line = castLine(call, { rpc });
  return gasLimit === undefined ? line : `${line} --gas-limit ${gasLimit}`;
}

/** A `cast call` line that reads a view: `cast call <to> '<sig>' <args> --rpc-url <rpc>`. */
export function castCall(to: Address, signature: string, args: readonly string[], rpc: string): string {
  return ["cast", "call", to, shellWord(signature), ...args.map(shellWord), "--rpc-url", shellWord(rpc)].join(" ");
}

/**
 * For a page opened from a file: the folder it is in, the one command that serves that folder on
 * this computer only, and the address to open then. Undefined for a page served over http(s).
 */
export function fileServe(href: string, port: number): { folder: string; command: string; open: string } | undefined {
  const url = new URL(href);
  if (url.protocol !== "file:") return undefined;
  let path = decodeURIComponent(url.pathname);
  if (/^\/[A-Za-z]:\//.test(path)) path = path.slice(1); // file:///C:/… on Windows
  const cut = path.lastIndexOf("/");
  const folder = cut > 0 ? path.slice(0, cut) : "/";
  const file = path.slice(cut + 1) || "exit.html";
  return {
    folder,
    command: `cd ${shellWord(folder)} && python3 -m http.server ${port} --bind 127.0.0.1`,
    open: `http://127.0.0.1:${port}/${encodeURIComponent(file)}`,
  };
}

/** Whether an address with nothing after `#` is a public Hand's short link. */
function openShort(before: string): boolean {
  try {
    return openKeyIn(new URL(before).pathname) !== undefined;
  } catch {
    return false;
  }
}

/** What the hand field names: a Hand on a chain's Core, a short link (kept on relays, read by the app), or nothing. */
export type HandAsked = { handId: bigint; chainId?: number; core?: Address } | { short: true } | undefined;

/**
 * Reads the hand field without the network: a Hand's number, or whatever of its address a person
 * holds — the whole address with its link, the link alone after `#`, or a numbered address. A link
 * is only peeked at for its number, its chain and its Core; the Hand's terms are read from Core.
 * A short link names no Hand by itself: its address is kept on relays. A public Hand's has nothing
 * after `#`, so it is told by its path.
 */
export function handAsked(text: string, options: LinkOptions): HandAsked {
  const value = text.trim();
  if (value === "") return undefined;
  // A Hand's number is a uint256 (78 digits); a link written in digits is longer.
  if (/^[0-9]{1,78}$/.test(value)) return { handId: BigInt(value) };
  const mark = value.indexOf("#");
  const before = mark < 0 ? value : value.slice(0, mark);
  const fragment = mark < 0 ? (/^https?:/.test(value) ? "" : value) : value.slice(mark + 1);
  if (fragment !== "") {
    if (shortKeyIn(fragment)) return { short: true };
    const head = peekLink(fromText(fragment, options), options);
    return { handId: head.handId, chainId: head.chainId, core: head.core };
  }
  if (openShort(before)) return { short: true };
  const seen = seenIn(before, options);
  if (seen.handId === undefined) return undefined;
  return { handId: seen.handId, chainId: seen.chainId, core: seen.core };
}
