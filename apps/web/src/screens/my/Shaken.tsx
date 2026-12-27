import type { Address } from "viem";

import { useHand } from "../../chain";
import { t } from "../../i18n";
import type { ShakenRecord } from "../../store/db";
import { TID } from "../../testids";
import { useGivenRead, useHelpedCopies } from "../../store/helped";
import { useWallet } from "../../wallet";
import { OpenShelf } from "../give/OtherDevice";
import { CopyAsk } from "./CopyAsk";
import { useShaken } from "./hooks";
import { StateLine } from "./List";
import { TipsLine } from "./tips";
import { NothingHere, Title, useComing } from "./parts";
import { Loading } from "../../ui";

/** /my/shaken: the Hands this device passed on, and those the account passed on from its other devices, each with its place on the route and where the Hand stands now. */
export default function MyShaken() {
  const shaken = useShaken();
  const wallet = useWallet();
  const account = wallet.status === "connected" ? wallet.address : undefined;
  useHelpedCopies();
  const coming = useComing(account, useGivenRead());
  return (
    <div className="flex flex-col gap-8">
      <Title>{t("my.shaken.title")}</Title>
      {shaken.status === "ok" && shaken.value.length > 0 ? (
        <ul className="ah-hand-rows" data-testid={TID.my.shakenList}>
          {shaken.value.map((record) => (
            <ShakenItem key={record.id} record={record} />
          ))}
        </ul>
      ) : (
        <NothingHere loaded={shaken.status !== "loading"} coming={coming} account={account}>
          {t("my.shaken.empty")}
        </NothingHere>
      )}
      {shaken.status === "ok" && shaken.value.length > 0 ? coming === "copies" ? <Loading>{t("common.loading")}</Loading> : coming === "unread" ? <p className="ah-label ah-label--dim m-0">{t("my.other.unread")}</p> : null : null}
      <OpenShelf account={account} />
      {account ? <CopyAsk offer /> : null}
    </div>
  );
}

function ShakenItem({ record }: { record: ShakenRecord }) {
  const read = useHand(record.core as Address, BigInt(record.handId), record.chainId);
  const coreHand = read.data?.coreHand;
  return (
    // The same row the other two lists draw (design/talk.css, `.ah-hand-row`), standing still: the
    // device keeps a passed Hand's number and place only, so there is no page of its own to open.
    <li className="ah-hand-row ah-hand-row--still" data-testid={TID.my.shakenItem} data-value={record.hand} data-state={read.data?.state ?? "unknown"}>
      <span className="ah-hand-row__title ah-hand-row__title--words">{t("my.shaken.item", { id: record.handId, place: record.position + 1 })}</span>
      {coreHand ? (
        <span className="ah-hand-row__state">
          <StateLine state={read.data?.state} expiry={coreHand.expiry} closedAt={coreHand.closedAt} funded={coreHand.reward > 0n} />
          {record.payee ? <TipsLine hand={record} place={{ kind: "shaker", payee: record.payee as Address }} /> : null}
        </span>
      ) : null}
    </li>
  );
}
