import type { Donee } from "@ahand/sdk";
import { useEffect, useState } from "react";
import { isAddressEqual, type Address } from "viem";

import { config } from "../config";
import { t } from "../i18n";
import { Addr, ChipRow, Proof, shortAddress } from "../ui";

/**
 * The funds Signals' owner lists (its donees), as a person reads them: by the name the
 * configuration gives the address (`config.funds`), with who passes the money on to it when that is
 * not the fund itself (`via`), and by its short address when it gives none. Signals itself keeps
 * addresses alone, and a number that says nothing to anyone.
 */
function fundAt(account: Address) {
  return config.funds?.find((fund) => isAddressEqual(fund.address, account));
}

/** The fund inside a sentence, always called a fund: a name alone does not say what it is. */
export function fundName(account: Address): string {
  const fund = fundAt(account);
  if (!fund) return t("common.fund.unnamed", { address: shortAddress(account) });
  return fund.via ? t("common.fund.named.via", { fund: fund.name, via: fund.via }) : t("common.fund.named", { fund: fund.name });
}

/** The fund on a chip, among others. */
function fundChip(account: Address): string {
  const fund = fundAt(account);
  if (!fund) return shortAddress(account);
  return fund.via ? t("common.fund.chip.via", { fund: fund.name, via: fund.via }) : fund.name;
}

/** The symbol of the token Signals counts in, as this build names it. */
export function measureSymbol(): string {
  const measure = config.signals?.measure;
  return (measure && config.tokens.find((entry) => isAddressEqual(entry.address, measure))?.symbol) || "USDC";
}

/**
 * The fund the money goes to, of those this person can pay now. The one shown first stands as
 * chosen while `on`, as the one pressed does: when Signals' owner takes it off the list, nothing
 * takes its place by itself (`gone`), and another is the person's to choose.
 */
export function useFund(funds: readonly Donee[], on = true): { fund: Donee | undefined; gone: boolean; choose: (doneeId: bigint) => void } {
  const [chosen, setChosen] = useState<Donee>();
  useEffect(() => setChosen((was) => (on ? (was ?? funds[0]) : undefined)), [on, funds[0]?.doneeId]);
  const wanted = (on ? chosen : undefined) ?? funds[0];
  const fund = funds.find((one) => one.doneeId === wanted?.doneeId);
  return { fund, gone: wanted !== undefined && !fund, choose: (doneeId) => setChosen(funds.find((one) => one.doneeId === doneeId)) };
}

/**
 * Where the money goes: a choice only when more than one fund is listed or the chosen one has
 * gone, and under the lens the whole address of the one it goes to, with what one that passes the
 * money on does with it. The fund's name stands beside it, on the row, the chip or in the sentence.
 */
export function FundPick({ funds, chosen, onChoose, disabled = false, testId }: { funds: readonly Donee[]; chosen: Donee | undefined; onChoose: (doneeId: bigint) => void; disabled?: boolean; testId: string }) {
  const via = chosen && fundAt(chosen.account)?.via;
  return (
    <>
      {funds.length > 1 || (funds.length > 0 && !chosen) ? (
        <ChipRow
          label={t("common.fund.where")}
          testId={testId}
          selectedKey={chosen?.doneeId.toString() ?? ""}
          onSelect={(key) => onChoose(BigInt(key))}
          options={funds.map((fund) => ({ key: fund.doneeId.toString(), label: fundChip(fund.account), named: true, disabled }))}
        />
      ) : null}
      {chosen ? (
        <Proof>
          <div className="flex flex-col gap-1" data-testid={`${testId}-address`} data-value={chosen.account}>
            <Addr address={chosen.account} full />
            {via ? <p className="ah-label m-0">{t("common.fund.lens.via", { via })}</p> : null}
          </div>
        </Proof>
      ) : null}
    </>
  );
}
