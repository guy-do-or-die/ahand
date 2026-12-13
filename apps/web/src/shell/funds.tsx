import type { Donee } from "@ahand/sdk";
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

export function fundName(account: Address): string {
  return fundNamed(account) ?? shortAddress(account);
}

/**
 * Where the money goes: a choice only when more than one fund is listed, and under the lens the
 * whole address of the one it goes to. The sentence or the button beside it says the fund's name.
 */
export function FundPick({ funds, chosen, onChoose, disabled = false, testId }: { funds: readonly Donee[]; chosen: Donee | undefined; onChoose: (doneeId: bigint) => void; disabled?: boolean; testId: string }) {
  if (!chosen) return null;
  return (
    <>
      {funds.length > 1 ? (
        <ChipRow
          label={t("common.fund.where")}
          testId={testId}
          selectedKey={chosen.doneeId.toString()}
          onSelect={(key) => onChoose(BigInt(key))}
          options={funds.map((fund) => ({ key: fund.doneeId.toString(), label: fundName(fund.account), named: true, disabled }))}
        />
      ) : null}
      <Proof>
        <span className="flex flex-wrap items-baseline gap-x-2" data-testid={`${testId}-address`} data-value={chosen.account}>
          {fundNamed(chosen.account) ? <span className="ah-meta">{fundNamed(chosen.account)}</span> : null}
          <Addr address={chosen.account} full />
        </span>
      </Proof>
    </>
  );
}
