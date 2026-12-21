import { costOf, usdText, type Cost, type PriceSnapshot } from "@ahand/sdk";

import { clsx } from "../lib/clsx";
import { useLang, useLens } from "./ambient";
import { Disclose } from "./Disclose";
import { count, day } from "./format";
import { useWords } from "./words";

/** What sending through aHand's server takes beside the call's own gas, and what an address's first one adds: measured on a fork (apps/web/tests/sponsor-fork.ts). */
const FREE_OVERHEAD_GAS = 42_000n;
const FREE_FIRST_GAS = 40_000n;

export interface CostLineProps {
  /** The SDK's `costOf(gas, prices, l1Fee)`. */
  cost: Cost;
  /** The dated snapshot the cost was worked out from; its date always stands on the line. */
  prices: PriceSnapshot;
  /** The gas the estimate used, for the lens. */
  gas?: bigint;
  /**
   * Gas paid in USDC (a wallet Privy keeps, wallet/userop.ts): what the one user operation should
   * take, at today's gas price and Circle's own price of an ether. It then stands in place of the
   * dated ETH figure, which is not what this person pays.
   */
  usdc?: { amount: bigint; perEther: bigint; first: boolean };
  /** aHand pays the gas (wallet/freeop.ts): the person pays nothing, and the lens says what it takes. */
  free?: boolean;
  className?: string;
}

/**
 * What an action costs, in money. The calm view says the fee on this site's network alone,
 * "network fee about $0.003"; the lens adds what it would cost on Ethereum, the date of the
 * prices and, behind a disclosure, the gas units and gwei in mono.
 */
export function CostLine({ cost, prices, gas, usdc, free = false, className }: CostLineProps) {
  const lang = useLang();
  const words = useWords().cost;
  const lens = useLens();
  const point = (text: string) => (lang === "ru" ? text.replace(".", ",") : text);
  // The snapshot's date is a calendar day; noon UTC keeps it the same day in every time zone.
  const date = day(Date.parse(`${prices.date}T12:00:00Z`) / 1000, lang, "UTC");
  if (free) {
    return (
      <div className={clsx("ah-cost", className)} data-paid="ahand">
        <p className="ah-label" style={{ margin: 0 }}>
          {lens ? words.freeLine(point(gas === undefined ? cost.base.usd : costOf(gas + FREE_OVERHEAD_GAS + (usdc?.first ? FREE_FIRST_GAS : 0n), prices).base.usd)) : words.free}
        </p>
      </div>
    );
  }
  if (usdc) {
    const amount = point(usdText(Number(usdc.amount) / 1e6));
    if (!lens) {
      return (
        <div className={clsx("ah-cost", className)} data-paid="usdc">
          <p className="ah-label" style={{ margin: 0 }}>
            {words.calmUsdc(amount)}
          </p>
        </div>
      );
    }
    return (
      <div className={clsx("ah-cost", className)} data-paid="usdc">
        <p className="ah-label" style={{ margin: 0 }}>
          {words.usdcLine(amount)}
        </p>
        <Disclose label={words.how}>
          {gas !== undefined ? <span className="ah-meta">gas {count(gas)} + user operation{usdc.first ? " + EIP-7702 delegation" : ""}</span> : null}
          <span className="ah-meta">Circle Paymaster v0.8 · ETH {count(Math.round(Number(usdc.perEther) / 1e6))} USDC</span>
          <span className="ah-meta">
            Ethereum {prices.ethereum.gwei} gwei · ${point(cost.ethereum.usd)} · {prices.date}
          </span>
        </Disclose>
      </div>
    );
  }
  if (!lens) {
    return (
      <div className={clsx("ah-cost", className)}>
        <p className="ah-label" style={{ margin: 0 }}>
          {words.calm(point(cost.base.usd))}
        </p>
      </div>
    );
  }
  return (
    <div className={clsx("ah-cost", className)}>
      <p className="ah-label" style={{ margin: 0 }}>
        {words.line(point(cost.base.usd), point(cost.ethereum.usd))} · {words.asOf(date)}
      </p>
      <Disclose label={words.how}>
        {gas !== undefined ? <span className="ah-meta">gas {count(gas)}</span> : null}
        <span className="ah-meta">
          Base {prices.base.gwei} gwei · {cost.base.eth} ETH
        </span>
        <span className="ah-meta">
          Ethereum {prices.ethereum.gwei} gwei · {cost.ethereum.eth} ETH
        </span>
        <span className="ah-meta">
          ETH ${count(Math.round(prices.ethUsd))} · {prices.date}
        </span>
        <span className="ah-meta">{prices.source}</span>
      </Disclose>
    </div>
  );
}
