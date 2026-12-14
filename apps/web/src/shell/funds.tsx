import type { Donee } from "@ahand/sdk";
import { useEffect, useState } from "react";
import { isAddressEqual, type Address } from "viem";

import { config } from "../config";
import { t } from "../i18n";
import { Addr, ChipRow, Proof, shortAddress } from "../ui";

/**
 * The funds Signals' owner lists (its donees), as a person reads them: by the name the
 * configuration gives the address (`config.funds`), by its short address when it gives none. Signals
 * itself keeps addresses alone, and a number that says nothing to anyone.
 */
export function fundNamed(account: Address): string | undefined {
  return config.funds?.find((fund) => isAddressEqual(fund.address, account))?.name;
}

/** The fund inside a sentence or on a button, always called a fund: a name alone does not say what it is. */
export function fundName(account: Address): string {
  const named = fundNamed(account);
  return named ? t("common.fund.named", { fund: named }) : t("common.fund.unnamed", { address: shortAddress(account) });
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
 * gone, and under the lens the whole address of the one it goes to. The sentence or the button
 * beside it says the fund's name.
 */
export function FundPick({ funds, chosen, onChoose, disabled = false, testId }: { funds: readonly Donee[]; chosen: Donee | undefined; onChoose: (doneeId: bigint) => void; disabled?: boolean; testId: string }) {
  return (
    <>
      {funds.length > 1 || (funds.length > 0 && !chosen) ? (
        <ChipRow
          label={t("common.fund.where")}
          testId={testId}
          selectedKey={chosen?.doneeId.toString() ?? ""}
          onSelect={(key) => onChoose(BigInt(key))}
          options={funds.map((fund) => ({ key: fund.doneeId.toString(), label: fundNamed(fund.account) ?? shortAddress(fund.account), named: true, disabled }))}
        />
      ) : null}
      {chosen ? (
        <Proof>
          <span className="flex flex-wrap items-baseline gap-x-2" data-testid={`${testId}-address`} data-value={chosen.account}>
            {fundNamed(chosen.account) ? <span className="ah-meta">{fundNamed(chosen.account)}</span> : null}
            <Addr address={chosen.account} full />
          </span>
        </Proof>
      ) : null}
    </>
  );
}
