import type { Address } from "viem";

import { useHand } from "../../chain";
import { t } from "../../i18n";
import type { PassedRecord } from "../../store/db";
import { TID } from "../../testids";
import { usePassed } from "./hooks";
import { StateLine } from "./List";
import { Line, Title } from "./parts";

/** /my/passed: the Hands this device passed on, each with its place on the route and where the Hand stands now. */
export default function MyPassed() {
  const passed = usePassed();
  return (
    <div className="flex flex-col gap-8">
      <Title>{t("my.passed.title")}</Title>
      {passed.status === "ok" && passed.value.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-2 p-0" data-testid={TID.my.passedList}>
          {passed.value.map((record) => (
            <PassedItem key={record.id} record={record} />
          ))}
        </ul>
      ) : (
        <Line>{passed.status === "loading" ? t("common.loading") : t("my.passed.empty")}</Line>
      )}
    </div>
  );
}

function PassedItem({ record }: { record: PassedRecord }) {
  const read = useHand(record.core as Address, BigInt(record.handId), record.chainId);
  const coreHand = read.data?.coreHand;
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--ink-a10)] py-2" data-testid={TID.my.passedItem} data-value={record.hand} data-state={read.data?.state ?? "unknown"}>
      <span className="text-[length:var(--fs-body-sm)] font-semibold">{t("my.passed.item", { id: record.handId, place: record.position + 1 })}</span>
      <span className="ah-label">{coreHand ? <StateLine state={read.data?.state} expiry={coreHand.expiry} closedAt={coreHand.closedAt} funded={coreHand.reward > 0n} /> : null}</span>
    </li>
  );
}
