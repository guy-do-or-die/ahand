import { config, TESTNET } from "../config";
import { t } from "../i18n";
import { chainName } from "../i18n/common/chain";
import { TID } from "../testids";

/**
 * The line at an action that puts money into Core or Tip, on a network whose dollars are real: they
 * are real, and the contract has had no professional audit, with /core one press away. On a test
 * network the test band says the money is worth nothing, and this line is not drawn.
 */
export function Unaudited() {
  if (TESTNET) return null;
  return (
    <p className="ah-label m-0" data-testid={TID.shell.unaudited}>
      <a href="/core" className="ah-quiet">
        {t("common.unaudited", { network: chainName(config.chain) })}
      </a>
    </p>
  );
}
