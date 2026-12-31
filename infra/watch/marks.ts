/**
 * The watcher's own settings: what it compares the chain and the services with, in plain numbers.
 * Which network, contracts, tokens, RPCs, relays and services there are is not here: that is the
 * public site's configuration (apps/web/deploy.ts `publicConfig`), so the watcher moves with it.
 */
import type { Address, Hex } from "viem";

export interface Marks {
  /**
   * Public nodes read beside the app's own RPCs, each with the most blocks of logs it gives at once
   * (2 000 is the most that is asked): the money is read on two that must agree.
   */
  nodes: Readonly<Record<string, number>>;
  /**
   * The most that usually leaves Core, in whole units of a listed token by its symbol: in an hour
   * (or since the last look, when that was longer ago) and in 24 hours. A token without a line
   * here has no mark.
   */
  outflow: Readonly<Record<string, { hour: string; day: string }>>;
  /** Hours a payout may wait in Core before it is told. */
  waitingHours: number;
  /**
   * The least amount worth a ring, in whole units of a listed token by its symbol. Smaller payouts
   * that wait are told by their sum, and money that is wrong rings again when it reaches this and
   * each time it doubles from there: anyone may move the smallest unit as often as they like.
   */
  least: Readonly<Record<string, string>>;
  /** What Core is known to hold beyond what it owes, in whole units by symbol: money someone sent it by mistake. Absent means nothing. */
  coreHolds?: Readonly<Record<string, string>>;
  /** What Tip is known to hold, in whole units by symbol: money someone sent it by mistake. Absent means nothing. */
  tipHolds?: Readonly<Record<string, string>>;
  /**
   * What Signals' owner has changed since the deployment, once it is meant to stand: the record
   * (contracts/deployments/<chain>-signals.json) names only what the constructor was given. The
   * donees expected are the app's `funds`.
   */
  signals?: { owner?: Address; pendingOwner?: Address; measure?: Address; meta?: Address };
}

export const MARKS: Readonly<Record<number, Marks>> = {
  84532: {
    nodes: { "https://base-sepolia-rpc.publicnode.com": 2_000, "https://base-sepolia.gateway.tenderly.co": 2_000, "https://base-sepolia.drpc.org": 100 },
    outflow: { USDC: { hour: "100", day: "300" } },
    waitingHours: 24,
    least: { USDC: "1" },
  },
  8453: {
    nodes: { "https://base.public.blockpi.network/v1/rpc/public": 2_000, "https://base.drpc.org": 100 },
    outflow: { USDC: { hour: "500", day: "2000" } },
    waitingHours: 24,
    least: { USDC: "1" },
    // aHand's Safe, handed over by the account that deployed it.
    signals: { owner: "0xeFc24c1449C211b06B3861BC147Cc73b094d8131" },
  },
};

/**
 * keccak256 of AHandTip's code over the canonical Core: the same on every chain, since its only
 * immutable is the Core. The deployment records have no field for it; a test holds it to the build.
 */
export const TIP_CODE: Hex = "0xca1bfcd265c53b8f36589496fb26a9ce66fb26facefece1ab743f55a5d6e6498";

/** How old an RPC's newest block may be, in seconds. */
export const HEAD_AGE = 60;

/** How old the block the money is read at may be, in seconds: it is one Ethereum already has, minutes behind the newest. */
export const BOOKS_AGE = 3_600;

/** A node that gives fewer blocks of logs at once is not asked for a day: at five blocks a second that is thousands of requests. */
export const DAY_WINDOW = 200;

/** How long one look reads the logs of thanks, in seconds: a longer count goes on at the next look. */
export const LOGS_FOR = 240;

/**
 * How many looks in a row a check must fail before it rings, by its name before the colon. Not
 * named here: 2, so a service that stumbles once is not an alarm. Money rings at the first look:
 * two nodes agreed on it.
 */
export const LOOKS: Readonly<Record<string, number>> = {
  "chain-agree": 1,
  "core-balance": 1,
  "core-code": 1,
  "core-flow": 1,
  "core-waiting": 1,
  "tip-balance": 1,
  "signals-settings": 1,
  memory: 1,
  day: 1,
  robot: 1,
};
const kindOf = (check: string) => check.split(":")[0]!;
export const looksOf = (check: string): number => LOOKS[kindOf(check)] ?? 2;

/**
 * Minutes a trouble must also have lasted before it rings, by the check's name before the colon: one
 * relay of several may be away for a while before anyone need know. It is time and not a count of
 * looks, for GitHub starts them hours apart. At a look every quarter of an hour this is the eighth.
 */
export const LASTS: Readonly<Record<string, number>> = { relay: 100, "core-payees": 100, "site-seen": 100 };
export const lastsOf = (check: string): number => LASTS[kindOf(check)] ?? 0;

/** Looks in a row before `core-payees` rings while thanks are still to be read: that is work, done a part at each look (`LOGS_FOR`), so time says nothing of it. */
export const READING_LOOKS = 8;

/**
 * What the app has one of and no spare: when it fails, it is looked at once more in the same run,
 * and rings if it fails again. An RPC or a relay has others beside it, a new commit takes a while to
 * reach the site, and the paymaster is asked through one RPC: each waits for the next look.
 */
export const NO_SPARE: ReadonlySet<string> = new Set(["site-files", "site-card", "site-notify", "site-sponsor", "gas-bundler", "privy"]);

/** How long after the first the second look of a run comes, in seconds. */
export const AGAIN_AFTER = 180;

/** A run older than this, in seconds, takes no second look: the job would be cut short and leave no memory. */
export const AGAIN_UNTIL = 480;

/**
 * No second look either when the look before was this many minutes ago or less: the next is as near,
 * and the site's host takes frequent asking for an attack.
 */
export const RARE = 30;
