import { config } from "../../config";
import { t } from "../../i18n";
import { HandyChat } from "../../shell/HandyChat";
import { useLang } from "../../ui";

/**
 * /handy: the same conversation as Handy's corner, at full size, in a tab of its own ("Open in a
 * window"). A site without Handy says so.
 */
export default function HandyScreen() {
  useLang(); // re-render on a language switch
  return (
    <div className="ah-handy-page">
      <p className="ah-label m-0">{config.handy ? t("handy.lede") : t("handy.none")}</p>
      {config.handy ? <HandyChat page="/handy" /> : null}
    </div>
  );
}
