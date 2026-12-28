import { config } from "../../config";
import { knownChain } from "../../config/chains";
import { linkThere, placeThere } from "../../elsewhere";
import { t } from "../../i18n";
import { OpenThere } from "../../shell/OpenThere";
import { TID } from "../../testids";
import { CopyRow, ErrorBand, useLens } from "../../ui";
import { useKeptThere, type KeptThere } from "./hooks";
import { formatCode } from "./logic";
import { Section, Title } from "./parts";
import type { MyPlace } from "./Places";
import { hasBook } from "./session";

/**
 * What this device keeps from the network this site stood on before, and where each Hand is now.
 * A browser keeps a store for each address, so the other site starts with empty lists: this is the
 * one place that still knows which Hands were raised, passed on and answered here. Hands of a test
 * network stand under the lens only: on the site with real money they are a tester's, not a person's.
 */
export function Elsewhere({ place }: { place: MyPlace }) {
  const kept = useKeptThere(place);
  const lens = useLens();
  if (!config.elsewhere || kept.length === 0) return null;
  if (!lens && knownChain(config.elsewhere.chainId)?.testnet) return null;
  return (
    <Section rule label={t("my.there.title", { site: new URL(config.elsewhere.site).host })} testId={TID.my.there}>
      <ul className="ah-hand-rows">
        {kept.map((one) => (
          <li key={one.key} data-testid={TID.my.thereItem} data-value={one.handId}>
            <a href={hrefOf(one, place)} className="ah-hand-row">
              <span className="ah-hand-row__title ah-hand-row__title--words">{t("my.added", { id: one.handId })}</span>
            </a>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** A raised Hand's page here first, for its code; a passed one's page there; an answer's own link there, which holds no secret. */
function hrefOf({ chainId, handId, giveLink }: KeptThere, place: MyPlace): string | undefined {
  if (place === "raised") return `/my/raised/${chainId}/${handId}`;
  const mark = giveLink?.indexOf("#") ?? -1;
  return giveLink && mark >= 0 ? linkThere(config.elsewhere, chainId, { before: giveLink.slice(0, mark), fragment: giveLink.slice(mark + 1) }) : placeThere(config.elsewhere, chainId, `/${handId}`);
}

/**
 * The page of a raised Hand on a network this site does not read (an address from before it moved):
 * said at once, and nothing is asked. It leads to the Hand's page at the other site and gives the
 * code this device raised it under, with which the other site makes its link and opens its answers.
 */
export function HandElsewhere({ chainId, handId }: { chainId: number; handId: bigint }) {
  const record = useKeptThere("raised").find((one) => one.chainId === chainId && one.handId === handId.toString())?.raised;
  const there = placeThere(config.elsewhere, chainId, `/my/raised/${chainId}/${handId}`);
  return (
    <div className="flex flex-col gap-8">
      <Title>{t("my.added", { id: handId.toString() })}</Title>
      <div data-testid={TID.my.otherNetwork}>
        <ErrorBand what={t("my.hand.otherNetwork")} action={there ? <OpenThere address={there} /> : undefined} />
      </div>
      {there && record && hasBook(record) ? (
        <div className="flex flex-col gap-2" data-testid={TID.my.deviceCode} data-value={record.book}>
          <p className="ah-label m-0">{t("my.lens.code")}</p>
          <CopyRow value={formatCode(record.book)} dashed={false} />
          <p className="ah-label ah-label--dim m-0">{t("my.there.code", { site: new URL(there).host })}</p>
        </div>
      ) : null}
    </div>
  );
}
