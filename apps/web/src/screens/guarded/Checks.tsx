import type { PublicRule } from "@ahand/sdk";

import { t } from "../../i18n";
import { useLens } from "../../ui";
import type { Card, CheckState } from "./mod";
import { STATE_KEYS } from "./phrases";
import { GTID } from "./testids";

/**
 * An answer's checks, each with its result and the raiser's own words where the page has the hand's
 * rule, else by its number: on the raiser's cards (/g) and on the helper's own card (/give).
 *
 * The result is a small mark before the words: a green tick for met, a quiet cross for not met, a
 * quiet question mark for unclear. Its name is the result, as the check's words follow it; its tooltip
 * is the check's words and the result. The result's word itself stands beside the check only under the lens.
 */
export function CheckList({ checks, rule }: { checks: Card["checks"]; rule?: PublicRule | undefined }) {
  const lens = useLens();
  if (checks.length === 0) return null;
  const words = (id: string) => rule?.checks.find((check) => check.id === id)?.text ?? t("guarded.check.n", { n: Number(id.slice(1)) });
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0" data-testid={GTID.checks}>
      {checks.map((check) => {
        const said = t(STATE_KEYS[check.state]);
        return (
          <li key={check.id} className="ah-checkline m-0" data-testid={GTID.check} data-value={check.id} data-state={check.state}>
            <CheckMark state={check.state} label={said} tip={`${words(check.id)}: ${said}`} />
            <span className="ah-label">
              {words(check.id)}
              {lens ? <span className="ah-meta--exact">{` · ${said}`}</span> : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** The result's mark, drawn as the app's other small marks are (ui/Chat.tsx): a stroke in the text's line. */
function CheckMark({ state, label, tip }: { state: CheckState; label: string; tip: string }) {
  return (
    <span className={`ah-checkline__mark ah-checkline__mark--${state}`} role="img" aria-label={label} title={tip}>
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
        {state === "met" ? (
          <path d="M3 8.6 6.4 12 13 4.6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        ) : state === "not_met" ? (
          <path d="M4.8 4.8l6.4 6.4M11.2 4.8l-6.4 6.4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        ) : (
          <>
            <path d="M5.6 5.9a2.4 2.4 0 1 1 3.4 2.2c-.7.3-1 .8-1 1.5v.4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="8" cy="12.6" r="1" fill="currentColor" />
          </>
        )}
      </svg>
    </span>
  );
}
