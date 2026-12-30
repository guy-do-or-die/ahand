import { useEffect, useState } from "react";

import { t } from "../../i18n";
import { changeAccountKeys, keysChanging } from "../../store/copies";
import type { ChangeOutcome } from "../../store/turn";
import { TID } from "../../testids";
import { QuietButton } from "../../ui";
import { useKeysSigner } from "../../wallet";

const KEYS_SAID = {
  changing: "common.person.settings.sync.changing",
  changed: "common.person.settings.sync.changed",
  rejected: "common.person.settings.sync.change.rejected",
  unread: "common.person.settings.sync.change.unread",
  relays: "common.person.settings.sync.change.relays",
  failed: "common.person.settings.sync.change.failed",
} as const;

/**
 * For a person who fears that someone else has their account's keys (store/turn.ts). One quiet word:
 * nobody is asked for it, and pressed, it says what it does before it does it. `jammed`: somebody shows
 * that they have the keys, so it stands open and says so. Where not everything could be read first, the
 * next press goes on without it.
 */
export function ChangeKeys({ jammed = false }: { jammed?: boolean }) {
  const { sign } = useKeysSigner();
  // A change still under way when this is drawn again (the settings shut and opened) is shown as going, not offered anew.
  const [open, setOpen] = useState(() => jammed || keysChanging() !== undefined);
  const [said, setSaid] = useState<keyof typeof KEYS_SAID | undefined>(() => (keysChanging() ? "changing" : undefined));
  const [live] = useState(() => ({ on: true }));
  const heard = (outcome: ChangeOutcome) => {
    if (!live.on) return;
    setSaid(outcome.ok ? "changed" : outcome.reason === "no-keys" ? "failed" : outcome.reason);
    if (outcome.ok) setOpen(false);
  };
  useEffect(() => {
    live.on = true;
    void keysChanging()?.then(heard);
    return () => {
      live.on = false;
    };
  }, []);
  const change = async () => {
    const anyway = said === "unread";
    setSaid("changing");
    heard(await changeAccountKeys(sign, anyway));
  };
  return (
    <div className="flex flex-col items-start gap-1.5 pt-2">
      {open ? (
        <>
          <p className="ah-label ah-label--dim m-0">{t(jammed ? "common.person.settings.sync.jammedWhy" : "common.person.settings.sync.changeWhy")}</p>
          <QuietButton data-testid={TID.shell.personKeysChange} disabled={said === "changing"} onClick={() => void change()}>
            {t("common.person.settings.sync.change")}
          </QuietButton>
        </>
      ) : (
        <QuietButton variant="text" className="ah-label" data-testid={TID.shell.personKeys} onClick={() => setOpen(true)}>
          {t("common.person.settings.sync.change")}
        </QuietButton>
      )}
      {said ? (
        <p className="ah-label m-0" role="status" data-testid={TID.shell.personKeysSaid} data-value={said}>
          {t(KEYS_SAID[said])}
        </p>
      ) : null}
    </div>
  );
}
