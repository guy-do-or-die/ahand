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
        <ul className="ah-hand-rows" data-testid={TID.my.passedList}>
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
    // The same row the other two lists draw (design/talk.css, `.ah-hand-row`), standing still: the
    // device keeps a passed Hand's number and place only, so there is no page of its own to open.
    <li className="ah-hand-row ah-hand-row--still" data-testid={TID.my.passedItem} data-value={record.hand} data-state={read.data?.state ?? "unknown"}>
      <span className="ah-hand-row__title ah-hand-row__title--words">{t("my.passed.item", { id: record.handId, place: record.position + 1 })}</span>
      {coreHand ? (
        <span className="ah-hand-row__state">
          <StateLine state={read.data?.state} expiry={coreHand.expiry} closedAt={coreHand.closedAt} funded={coreHand.reward > 0n} />
        </span>
      ) : null}
    </li>
  );
}
