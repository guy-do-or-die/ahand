import type { PublicRule } from "@ahand/sdk";

import { t } from "../../i18n";
import type { Card } from "./mod";
import { STATE_KEYS } from "./phrases";
import { GTID } from "./testids";

/**
 * An answer's checks, each with its result and the raiser's own words where the page has the hand's
 * rule, else by its number: on the raiser's cards (/g) and on the helper's own card (/give).
 */
export function CheckList({ checks, rule }: { checks: Card["checks"]; rule?: PublicRule | undefined }) {
  if (checks.length === 0) return null;
  const words = (id: string) => rule?.checks.find((check) => check.id === id)?.text ?? t("guarded.check.n", { n: Number(id.slice(1)) });
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0" data-testid={GTID.checks}>
      {checks.map((check) => (
        <li key={check.id} className="m-0 flex flex-wrap items-baseline gap-x-2" data-testid={GTID.check} data-value={check.id} data-state={check.state}>
          <span className={check.state === "met" ? "font-semibold" : undefined}>{t(STATE_KEYS[check.state])}</span>
          <span className="ah-label">{words(check.id)}</span>
        </li>
      ))}
    </ul>
  );
}
