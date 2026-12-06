import type { CardField, CheckLine, PublicRule, SlotId } from "@ahand/sdk";

import { t } from "../../i18n";
import { TID } from "../../testids";
import { Disclose } from "../../ui";
import { MAX_SLOT_CHARS, pinnedLine, shownLines } from "./flow";

/**
 * What a hand with a mod asks of an answer, before the helper writes a word: the raiser's checks in
 * the raiser's own words, one quiet group with no numbers, and the contact when code looks for one.
 * What the raiser learns of the answer before the thanks is said once, under the answer's words.
 */
export function GuardChecks({ rule }: { rule: PublicRule }) {
  return (
    <div className="flex flex-col gap-2" data-testid={TID.give.guardChecks}>
      <h2 className="ah-field__label m-0">{t("give.guard.checks")}</h2>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {rule.checks.map((check) => (
          <li key={check.id} className="ah-label m-0" data-testid={TID.give.guardCheck} data-value={check.id}>
            {check.text}
          </li>
        ))}
        {rule.contact ? (
          <li className="ah-label m-0" data-testid={TID.give.guardCheck} data-value="contact">
            {t("give.guard.checks.contact")}
          </li>
        ) : null}
      </ul>
    </div>
  );
}

/**
 * A guarded Hand's part of the answer (a Hand with a mod), under the helper's words: one field per
 * control question, labelled with the raiser's own question. What the raiser sees before paying,
 * field by field, is detail for whoever checks: the lens's. Nothing beyond that list reaches the
 * raiser until the thanks; the calm view says so once, under the answer's words.
 */
export function GuardedAnswer({
  rule,
  values,
  onValue,
  fields,
  statusRead = false,
  operator,
  consent,
}: {
  rule: PublicRule;
  values: Partial<Record<SlotId, string>>;
  onValue: (slot: SlotId, value: string) => void;
  fields: CardField[];
  /** The mod's signed status was read, so `fields` names another person's whereabouts as it says, not by default. */
  statusRead?: boolean;
  /** Line 3 is "operator": the stand's mod, which its operator can read. */
  operator: boolean;
  /**
   * A rule that names a person (C5a): the page where they sign for this answer (known once the
   * answer's signer is: an account), and the signature pasted back.
   */
  consent?: { link: string | undefined; value: string; onValue: (value: string) => void; bad: boolean };
}) {
  return (
    <div className="flex flex-col gap-5">
      {rule.slots.map(({ id, label }) => (
        <div key={id} className="ah-field" data-testid={TID.give.guardSlot} data-value={id}>
          <label htmlFor={`give-guard-${id}`} className="ah-field__label">
            {label}
          </label>
          <input
            id={`give-guard-${id}`}
            className="ah-input"
            value={values[id] ?? ""}
            maxLength={MAX_SLOT_CHARS}
            spellCheck={false}
            autoComplete="off"
            aria-describedby={`give-guard-${id}-hint`}
            onChange={(event) => onValue(id, event.target.value)}
          />
          <span id={`give-guard-${id}-hint`} className="ah-label">
            {t("give.guard.slot.hint")}
          </span>
        </div>
      ))}
      {/* Evidence for whoever checks: the kit's shut row under the lens, as every proof on aHand is. */}
      <Disclose label={t("give.guard.card")}>
        <div className="flex flex-col gap-2" data-testid={TID.give.guardCard} data-value={statusRead ? "read" : "unread"}>
          <ul className="ah-meta m-0 flex list-none flex-col gap-1 p-0">
            {fields.map((field) => (
              <li key={typeof field === "string" ? field : field.check.id} data-value={typeof field === "string" ? field : field.check.id}>
                {typeof field === "string" ? t(`give.guard.card.${field}`) : t("give.guard.card.check", { n: Number(field.check.id.slice(1)) })}
              </li>
            ))}
          </ul>
        </div>
      </Disclose>
      {consent ? (
        <div className="flex flex-col gap-2" data-testid={TID.give.guardConsent}>
          <p className="ah-label m-0">{t("consent.give.rule")}</p>
          {consent.link ? (
            <a className="ah-quiet ah-quiet--compact self-start" href={consent.link} target="_blank" rel="noopener" data-testid={TID.give.guardConsentLink}>
              {t("consent.give.link")}
            </a>
          ) : (
            <p className="ah-label ah-label--dim m-0">{t("consent.give.needAccount")}</p>
          )}
          <label htmlFor="give-guard-consent" className="ah-field__label">
            {t("consent.give.paste")}
          </label>
          <input id="give-guard-consent" className="ah-input ah-input--exact" value={consent.value} spellCheck={false} autoComplete="off" placeholder="0x…" onChange={(event) => consent.onValue(event.target.value)} />
          {consent.bad ? <p className="ah-label m-0">{t("consent.give.bad")}</p> : null}
        </div>
      ) : null}
      {operator ? (
        <p className="ah-note m-0" data-testid={TID.give.guardOperator}>
          {t("give.guard.operator")}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Lines 1–8, each with its state and, under the lens, what it read and at which block. The calm
 * view says only the outcome; the lines are proof. A line this build never runs is not drawn
 * (flow.ts `shownLines`): with pinned records, line 6 (the Hand's name) is one. Line 2 over
 * pinned records says the build fixed them, never that a name was read.
 */
export function SealLines({ lines }: { lines: CheckLine[] }) {
  return (
    <Disclose label={t("give.guard.check.title")}>
      <div className="flex flex-col gap-2" data-testid={TID.give.guardLines}>
        <ol className="m-0 flex list-none flex-col gap-1 p-0">
          {shownLines(lines).map((line) => (
            <li key={line.n} className="ah-meta ah-meta--exact break-all" data-line={line.name} data-state={line.state}>
              {line.n}. {pinnedLine(line) ? t("give.guard.line.pinned") : t(`give.guard.line.${line.name}`)} ·{t(`give.guard.state.${line.state}`)}
              {line.why ? ` · ${line.why}` : ""}
              {line.at ? ` · ${line.at.chain} ${line.at.block}` : ""}
              {Object.keys(line.facts).length ? ` · ${Object.entries(line.facts).map(([key, value]) => `${key} ${value}`).join(" · ")}` : ""}
            </li>
          ))}
        </ol>
      </div>
    </Disclose>
  );
}
