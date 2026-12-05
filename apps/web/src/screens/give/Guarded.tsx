import type { CardField, CheckLine, PublicRule, SlotId, SlotTemplate } from "@ahand/sdk";

import { t } from "../../i18n";
import { Proof } from "../../ui";
import { MAX_SLOT_CHARS } from "./flow";

/** The guarded answer's test ids, until the shared list carries them. */
export const GUARD_TID = {
  slot: "give-guard-slot", // data-value: the slot id
  card: "give-guard-card", // the list of every card field
  lines: "give-guard-lines", // under the lens: lines 1–8; each item carries data-line and data-state
  unchecked: "give-guard-unchecked", // data-value: the first red line's name and why
  operator: "give-guard-operator",
  held: "give-guard-held", // data-value: waiting | held | missing
} as const;

/**
 * A guarded Hand's part of the answer (the sealed reader), under the helper's words: one field per
 * hidden-fact slot, then what the asker sees before paying, field by field. Nothing beyond that
 * list reaches the asker until the thanks.
 */
export function GuardedAnswer({
  rule,
  values,
  onValue,
  fields,
  operator,
}: {
  rule: PublicRule;
  values: Partial<Record<SlotId, string>>;
  onValue: (slot: SlotId, value: string) => void;
  fields: CardField[];
  /** Line 3 is "operator": the stand's verifier, which its operator can read. */
  operator: boolean;
}) {
  return (
    <div className="flex flex-col gap-5">
      {rule.slots.map(({ id, template }) => (
        <div key={id} className="ah-field" data-testid={GUARD_TID.slot} data-value={id}>
          <label htmlFor={`give-guard-${id}`} className="ah-field__label">
            {t(`give.guard.slot.${template satisfies SlotTemplate}`)}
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
      <div className="flex flex-col gap-2" data-testid={GUARD_TID.card}>
        <p className="ah-label m-0">{t("give.guard.card")}</p>
        <ul className="ah-label m-0 flex list-disc flex-col gap-1 pl-5">
          {fields.map((field) => (
            <li key={typeof field === "string" ? field : field.publicItem.id}>
              {typeof field === "string" ? t(`give.guard.card.${field}`) : t("give.guard.card.publicItem", { item: t(`give.guard.public.${field.publicItem.template}`) })}
            </li>
          ))}
        </ul>
      </div>
      {operator ? (
        <p className="ah-note m-0" data-testid={GUARD_TID.operator}>
          {t("give.guard.operator")}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Lines 1–8, each with its state and, under the lens, what it read and at which block. The calm
 * view says only the outcome; the lines are proof.
 */
export function SealLines({ lines }: { lines: CheckLine[] }) {
  return (
    <Proof>
      <div className="flex flex-col gap-2" data-testid={GUARD_TID.lines}>
        <h3 className="ah-meta ah-meta--ink m-0">{t("give.guard.check.title")}</h3>
        <ol className="m-0 flex list-none flex-col gap-1 p-0">
          {lines.map((line) => (
            <li key={line.n} className="ah-meta ah-meta--exact break-all" data-line={line.name} data-state={line.state}>
              {line.n}. {t(`give.guard.line.${line.name}`)} · {t(`give.guard.state.${line.state}`)}
              {line.why ? ` · ${line.why}` : ""}
              {line.at ? ` · ${line.at.chain} ${line.at.block}` : ""}
              {Object.keys(line.facts).length ? ` · ${Object.entries(line.facts).map(([key, value]) => `${key} ${value}`).join(" · ")}` : ""}
            </li>
          ))}
        </ol>
      </div>
    </Proof>
  );
}
