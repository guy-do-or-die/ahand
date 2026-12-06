import type { ReactNode } from "react";

import { t } from "../../i18n";
import { TID } from "../../testids";
import { ChipRow, ErrorBand, Proof, QuietButton } from "../../ui";
import { MAX_CHECK_CHARS, MAX_CHECKS, MAX_FACT_CHARS, MAX_FACTS, MAX_LABEL_CHARS, withFacts, type ModFact, type ModForm, type RuleItem } from "./rule";

/**
 * The Mod piece of /raise: off by default, and offered only where the configuration pins a mod.
 * On, the raiser writes nothing more than without it: the mod suggests checks for the request by
 * itself (the screen asks it, index.tsx), and the piece shows them as lines to read, with one
 * button that opens them to edit (each line, add, remove). Under them, folded to one action, the
 * control question: the raiser's own question and the answer only the mod sees, up to two. How the
 * answer compares is read from it (rule.ts `factKind`); whether the mod thanks by itself at the
 * deadline is in the reward's fine-tune. The reward, the dates, who can see it and the preview are
 * the screen's own pieces: nothing here repeats them.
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

const FIRST_FACT: ModFact = { label: "", value: "" };

export function ModPiece({
  on,
  onOn,
  form,
  onForm,
  onChecks,
  edited,
  suggesting,
  onSuggest,
  stale,
  said,
}: {
  on: boolean;
  onOn: (on: boolean) => void;
  form: ModForm;
  /** The control question and the award: the checks go through `onChecks`. */
  onForm: (form: ModForm) => void;
  /** The raiser's own edit of the checks, or Change pressed: from then on theirs, not asked for again. */
  onChecks: (checks: string[]) => void;
  /** The checks are the raiser's own: they stay open to edit until the mod's next suggestion takes their place. */
  edited: boolean;
  suggesting: Suggesting;
  /** Asks the mod again for the request as it is now, in place of the raiser's checks. */
  onSuggest: () => void;
  /** The request changed since the mod was asked and the screen does not ask by itself: one action offers to ask again. */
  stale: boolean;
  said: ModSaid | undefined;
}) {
  const set = (part: Partial<ModForm>) => onForm({ ...form, ...part });
  const setCheck = (index: number, text: string) => onChecks(form.checks.map((each, i) => (i === index ? text : each)));
  const setFact = (index: number, part: Partial<ModFact>) => set({ facts: form.facts.map((each, i) => (i === index ? { ...each, ...part } : each)) });
  // The first control question turns on the mod's own thanks at the deadline, the last one removed turns it off (rule.ts `withFacts`).
  const setFacts = (facts: ModFact[]) => onForm(withFacts(form, facts));
  const under = (item: RuleItem | undefined) => (said && said.item === item ? <Said said={said} /> : null);

  const asking = suggesting.state === "asking";
  const failed = suggesting.state === "failed";
  // The lines open to edit: the raiser's own, when the mod could not suggest, or where a check is what
  // stops the rule. A line typed in makes them the raiser's own, so they stay open as the problem clears.
  const open = !asking && (edited || failed || (said?.item?.startsWith("c") ?? false));
  const checksState = asking ? "asking" : open ? (failed ? "failed" : "editing") : form.checks.length > 0 ? "list" : "none";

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
          {checksState !== "none" ? (
            <div className="flex flex-col gap-3 pt-2" data-testid={TID.raise.modChecks} data-state={checksState}>
              <h3 className="ah-field__label m-0">{t("raise.mod.checks")}</h3>
              {asking ? (
                <p className="ah-label m-0" role="status">
                  {t("raise.mod.suggesting")}
                </p>
              ) : open ? (
                <>
                  {failed ? (
                    // One quiet line: the raiser writes the checks. Why the mod could not, under the lens.
                    <div className="flex flex-col gap-1" data-testid={TID.raise.modProblem} data-value="raise.mod.suggest.failed" data-item="">
                      <p className="ah-label m-0" role="status">
                        {t("raise.mod.suggest.failed")}
                      </p>
                      {suggesting.said.code ? (
                        <Proof>
                          <span className="ah-meta ah-meta--exact">{suggesting.said.code}</span>
                        </Proof>
                      ) : null}
                    </div>
                  ) : null}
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
                      <QuietButton compact variant="text" className="self-start" data-testid={TID.raise.modCheckRemove} data-index={index} onClick={() => onChecks(form.checks.filter((_, i) => i !== index))}>
                        {t("raise.mod.check.remove")}
                      </QuietButton>
                    </div>
                  ))}
                  {form.checks.length < MAX_CHECKS ? (
                    <QuietButton compact className="self-start" data-testid={TID.raise.modCheckAdd} onClick={() => onChecks([...form.checks, ""])}>
                      {t("raise.mod.check.add")}
                    </QuietButton>
                  ) : null}
                </>
              ) : (
                <>
                  <ul className="m-0 flex list-disc flex-col gap-1 pl-5">
                    {form.checks.map((check, index) => (
                      <li key={index} data-testid={TID.raise.modCheckLine} data-index={index}>
                        {check}
                      </li>
                    ))}
                  </ul>
                  <QuietButton compact className="self-start" data-testid={TID.raise.modChecksChange} onClick={() => onChecks(form.checks)}>
                    {t("raise.mod.checks.change")}
                  </QuietButton>
                </>
              )}
              {stale && !asking ? (
                <QuietButton compact variant="text" className="self-start" data-testid={TID.raise.modSuggest} onClick={onSuggest}>
                  {t("raise.mod.suggest")}
                </QuietButton>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-col gap-3 pt-2">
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
                <QuietButton compact variant="text" className="self-start" data-testid={TID.raise.modFactRemove} data-index={index} onClick={() => setFacts(form.facts.filter((_, i) => i !== index))}>
                  {t("raise.mod.fact.remove")}
                </QuietButton>
              </div>
            ))}
            {form.facts.length < MAX_FACTS ? (
              <QuietButton compact className="self-start" data-testid={TID.raise.modFactAdd} onClick={() => setFacts([...form.facts, { ...FIRST_FACT }])}>
                {t("raise.mod.fact.add")}
              </QuietButton>
            ) : null}
            {form.facts.length === 0 ? <p className="ah-label m-0">{t("raise.mod.facts.hint")}</p> : null}
          </div>
          {said && (said.item === undefined || said.item === "question") ? <Said said={said} /> : null}
        </>
      ) : null}
    </>
  );
}

/** What stops the rule, where it stands; the mod's own reason after it, its code under the lens (ErrorBand). */
function Said({ said }: { said: ModSaid }): ReactNode {
  return (
    <div className="flex flex-col gap-1" data-testid={TID.raise.modProblem} data-value={said.id} data-item={said.item ?? ""}>
      {said.code ? <ErrorBand what={t(said.id)} code={said.code} /> : <p className="ah-note m-0" role="status">{t(said.id)}</p>}
      {said.reason ? <p className="ah-label m-0">{said.reason}</p> : null}
    </div>
  );
}
