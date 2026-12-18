import { isCopy } from "../config/own-rpc";
import { t } from "../i18n";
import { TID } from "../testids";

/**
 * In a kept copy (config/own-rpc.ts), under a line that says the network does not answer: one
 * plain link to where another network address is typed, on `/without-us`. There the field stands
 * without the lens while the network stays silent. The site draws nothing: its policy names the
 * build's own addresses, so a typed one could not be reached there.
 */
export function OtherNetwork({ copy = isCopy() }: { copy?: boolean }) {
  if (!copy) return null;
  return (
    <a href="/without-us" data-testid={TID.shell.otherNetwork} className="ah-label self-start underline underline-offset-4">
      {t("common.otherNetwork")}
    </a>
  );
}
