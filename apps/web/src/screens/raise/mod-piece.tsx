import type { ReactNode } from "react";

import { t } from "../../i18n";
import { TID } from "../../testids";
import { ChipRow, ErrorBand, QuietButton } from "../../ui";
import { MAX_CHECK_CHARS, MAX_CHECKS, MAX_FACT_CHARS, MAX_FACTS, MAX_LABEL_CHARS, SLOT_KINDS, type ModFact, type ModForm, type RuleItem } from "./rule";

/**
 * The Mod piece of /raise: off by default, and offered only where the configuration pins a mod.
 * On, it holds what the mod checks for the raiser before the thanks: the checks (suggested by the
 * mod or written, edited as lines, up to five), whether code looks for a way to reach someone,
 * whether the raiser is looking for a person (then an answer that says where someone else is now is
 * never thanked; off leaves it to the mod's own reading of the request, shown in one line once the
 * mod has said it reads one there), the control question (up to two of the raiser's own questions, each with how its answer compares and
 * the answer only the mod sees), and whether the mod thanks by itself at the deadline. The reward,
 * the dates, who can see it and the preview are the screen's own pieces: nothing here repeats them.
 */

/** A sentence that stops the rule, and the item it stands under (none: under the piece). */
export interface ModSaid {
  id: string;
  item?: RuleItem;
  /** The mod's own reason for the refusal, in the request's language. */
  reason?: string;
  code?: string;
}

export type Suggesting = { state: "idle" } | { state: "asking" } | { state: "failed"; said: ModSaid };

const FIRST_FACT: ModFact = { label: "", kind: "name", value: "" };

export function ModPiece({
  on,
  onOn,
  form,
  onForm,
  suggesting,
  onSuggest,
  canSuggest,
  said,
  readsPerson = false,
}: {
  on: boolean;
  onOn: (on: boolean) => void;
  form: ModForm;
  onForm: (form: ModForm) => void;
  suggesting: Suggesting;
  onSuggest: () => void;
  /** The request is written: there is something to suggest checks for. */
  canSuggest: boolean;
  said: ModSaid | undefined;
  /** The mod read this very request as looking for a person: said under the box while it is not ticked. */
  readsPerson?: boolean;
}) {
  const set = (part: Partial<ModForm>) => onForm({ ...form, ...part });
  const setCheck = (index: number, text: string) => set({ checks: form.checks.map((each, i) => (i === index ? text : each)) });
  const setFact = (index: number, part: Partial<ModFact>) => set({ facts: form.facts.map((each, i) => (i === index ? { ...each, ...part } : each)) });
  const under = (item: RuleItem | undefined) => (said && said.item === item ? <Said said={said} /> : null);

  return (
    <>
      <p className="ah-label m-0">{t("raise.mod.what")}</p>
      <ChipRow
        label={t("raise.mod.label")}
        testId={TID.raise.mod}
        selectedKey={on ? "on" : "off"}
        onSelect={(key) => onOn(key === "on")}
        options={[
          { key: "off", label: t("raise.mod.off") },
          { key: "on", label: t("raise.mod.on") },
        ]}
      />
      {on ? (
        <>
          <Part label={t("raise.mod.checks")} hint={t("raise.mod.checks.hint")}>
            <QuietButton compact className="self-start" disabled={!canSuggest || suggesting.state === "asking"} data-testid={TID.raise.modSuggest} data-state={suggesting.state} onClick={onSuggest}>
              {suggesting.state === "asking" ? t("raise.mod.suggesting") : t("raise.mod.suggest")}
            </QuietButton>
            {suggesting.state === "failed" ? <Said said={suggesting.said} /> : null}
            {form.checks.map((check, index) => (
              <div key={index} className="flex flex-col gap-1">
                <div className="ah-field">
                  <label htmlFor={`raise-mod-check-${index}`} className="ah-field__label">
                    {t("raise.mod.check.label", { n: index + 1 })}
                  </label>
                  <input
                    id={`raise-mod-check-${index}`}
                    className="ah-input"
                    value={check}
                    maxLength={MAX_CHECK_CHARS}
                    autoComplete="off"
                    data-testid={TID.raise.modCheck}
                    data-index={index}
                    onChange={(event) => setCheck(index, event.target.value)}
                  />
                </div>
                {under(`c${index + 1}` as RuleItem)}
                <QuietButton compact variant="text" className="self-start" data-testid={TID.raise.modCheckRemove} data-index={index} onClick={() => set({ checks: form.checks.filter((_, i) => i !== index) })}>
                  {t("raise.mod.check.remove")}
                </QuietButton>
              </div>
            ))}
            {form.checks.length < MAX_CHECKS ? (
              <QuietButton compact className="self-start" data-testid={TID.raise.modCheckAdd} onClick={() => set({ checks: [...form.checks, ""] })}>
                {t("raise.mod.check.add")}
              </QuietButton>
            ) : null}
            <label className="ah-check">
              <input type="checkbox" data-testid={TID.raise.modContact} checked={form.contact} onChange={(event) => set({ contact: event.target.checked })} />
              <span>{t("raise.mod.contact")}</span>
            </label>
            <p className="ah-label m-0">{t("raise.mod.contact.hint")}</p>
            <label className="ah-check">
              <input type="checkbox" data-testid={TID.raise.modSeeks} checked={form.seeksPerson === true} onChange={(event) => set({ seeksPerson: event.target.checked })} />
              <span>{t("raise.mod.seeks")}</span>
            </label>
            {readsPerson && form.seeksPerson !== true ? (
              <p className="ah-label m-0" data-testid={TID.raise.modSeeksRead} role="status">
                {t("raise.mod.seeks.read")}
              </p>
            ) : (
              <p className="ah-label m-0">{t("raise.mod.seeks.hint")}</p>
            )}
          </Part>

          <Part label={t("raise.mod.facts")} hint={t("raise.mod.facts.hint")}>
            {form.facts.map((fact, index) => (
              <div key={index} className="flex flex-col gap-2" data-testid={TID.raise.modFact} data-index={index}>
                <div className="ah-field">
                  <label htmlFor={`raise-mod-fact-label-${index}`} className="ah-field__label">
                    {t("raise.mod.fact.label")}
                  </label>
                  <input
                    id={`raise-mod-fact-label-${index}`}
                    className="ah-input"
                    value={fact.label}
                    maxLength={MAX_LABEL_CHARS}
                    autoComplete="off"
                    placeholder={t("raise.mod.fact.placeholder")}
                    data-testid={TID.raise.modFactLabel}
                    onChange={(event) => setFact(index, { label: event.target.value })}
                  />
                </div>
                <ChipRow
                  label={t("raise.mod.fact.kind")}
                  testId={TID.raise.modFactKind}
                  selectedKey={fact.kind}
                  onSelect={(key) => setFact(index, { kind: key as ModFact["kind"] })}
                  options={SLOT_KINDS.map((kind) => ({ key: kind, label: t(`raise.mod.kind.${kind}`) }))}
                />
                <div className="ah-field">
                  <label htmlFor={`raise-mod-fact-value-${index}`} className="ah-field__label">
                    {t("raise.mod.fact.value")}
                  </label>
                  <input
                    id={`raise-mod-fact-value-${index}`}
                    className="ah-input"
                    value={fact.value}
                    maxLength={MAX_FACT_CHARS}
                    spellCheck={false}
                    autoComplete="off"
                    data-testid={TID.raise.modFactValue}
                    onChange={(event) => setFact(index, { value: event.target.value })}
                  />
                </div>
                {under(`h${index + 1}` as RuleItem)}
                <QuietButton compact variant="text" className="self-start" data-testid={TID.raise.modFactRemove} data-index={index} onClick={() => set({ facts: form.facts.filter((_, i) => i !== index), ...(form.facts.length === 1 ? { autoAward: false } : {}) })}>
                  {t("raise.mod.fact.remove")}
                </QuietButton>
              </div>
            ))}
            {form.facts.length < MAX_FACTS ? (
              <QuietButton compact className="self-start" data-testid={TID.raise.modFactAdd} onClick={() => set({ facts: [...form.facts, { ...FIRST_FACT }] })}>
                {t("raise.mod.fact.add")}
              </QuietButton>
            ) : null}
          </Part>

          <Part label={t("raise.mod.auto.label")}>
            <ChipRow
              label={t("raise.mod.auto.label")}
              testId={TID.raise.modAuto}
              selectedKey={form.autoAward ? "on" : "off"}
              onSelect={(key) => set({ autoAward: key === "on" })}
              options={[
                { key: "on", label: t("raise.mod.auto.on"), disabled: form.facts.length === 0 },
                { key: "off", label: t("raise.mod.auto.off") },
              ]}
            />
            {form.facts.length === 0 ? <p className="ah-label m-0">{t("raise.mod.award.needsFact")}</p> : null}
          </Part>
          {said && (said.item === undefined || said.item === "question") ? <Said said={said} /> : null}
        </>
      ) : null}
    </>
  );
}

/** One part of the piece: its name, what goes in it, one line under it. No frame of its own. */
function Part({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 pt-2">
      <h3 className="ah-field__label m-0">{label}</h3>
      {hint ? <p className="ah-label m-0">{hint}</p> : null}
      {children}
    </div>
  );
}

/** What stops the rule, where it stands; the mod's own reason after it, its code under the lens (ErrorBand). */
function Said({ said }: { said: ModSaid }) {
  return (
    <div className="flex flex-col gap-1" data-testid={TID.raise.modProblem} data-value={said.id} data-item={said.item ?? ""}>
      {said.code ? <ErrorBand what={t(said.id)} code={said.code} /> : <p className="ah-note m-0" role="status">{t(said.id)}</p>}
      {said.reason ? <p className="ah-label m-0">{said.reason}</p> : null}
    </div>
  );
}
