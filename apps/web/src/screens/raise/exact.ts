import type { Lang } from "../../i18n";
import { money, moneyExact } from "../../ui/format";

/**
 * An amount for an action's label or its confirmation: `money()` cuts to cents,
 * so "Add $2" would name a different amount from the 2.000003 that moves. When the amount has
 * digits below a cent, every digit is written ("$2.000003", «$2,000003»); otherwise it reads as
 * money does everywhere else. `listed` as `money`'s: false writes units, never dollars.
 */
export function exactMoney(amount: bigint, decimals: number, lang: Lang, listed = true): string {
  const cent = decimals >= 2 ? 10n ** BigInt(decimals - 2) : 1n;
  return amount <= 0n || amount % cent === 0n ? money(amount, decimals, lang, { listed }) : moneyExact(amount, decimals, lang, listed);
}
