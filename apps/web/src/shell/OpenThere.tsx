import { config } from "../config";
import { t } from "../i18n";
import { TID } from "../testids";
import { ActButton } from "../ui/ActButton";

/**
 * On to the other site, for a Hand this one does not read (src/elsewhere.ts). A button and not a
 * link: the address may carry a live link, which is never written into the page. It goes to the one
 * site the configuration names and to no other, whatever address it is given.
 */
export function OpenThere({ address }: { address: string | undefined }) {
  if (!address || new URL(address).origin !== config.elsewhere?.site) return null;
  return (
    <ActButton data-testid={TID.shell.openThere} onClick={() => window.location.assign(address)}>
      {t("common.openThere", { site: new URL(address).host })}
    </ActButton>
  );
}
