import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { LANGS, setLang, t, useLang, type Lang } from "../i18n";
import { TID } from "../testids";

/**
 * The language, in the footer of every screen, beside the proof and the theme: the three things
 * this device is set to. It is one quiet word, the language in use, which opens the list of all
 * of them, each under its own name; a list takes any number. The list is the app's own (no
 * browser draws it), opens upward from the page's foot, closes on a choice, on Escape and on a
 * press anywhere else, and is walked with the arrows.
 * It stood in the header until the header's row no longer fitted a phone with the lockup, the
 * link to this device's hands and the way in: the header is the product and the viewer, and what
 * a device is set to is the footer's.
 * The person sheet draws the same one beside the language's name, as it draws the footer's theme and
 * lens: one control for one thing, wherever it is.
 */
export function LangSwitch({ testId = TID.shell.lang, className }: { /** The bubble's test id; an item of its list is `<testId>-<language>`. */ testId?: string; className?: string } = {}) {
  const lang = useLang();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const items = () => Array.from(wrap.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? []);
  useEffect(() => {
    if (!open) return;
    // Opened, the hand lands on the language in use; a press anywhere else closes the list.
    wrap.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    const away = (event: PointerEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  const onKey = (event: KeyboardEvent) => {
    if (!open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      return close();
    }
    if (event.key === "Tab") return setOpen(false);
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    const to = event.key === "ArrowDown" ? at + 1 : event.key === "ArrowUp" ? at - 1 : event.key === "Home" ? 0 : event.key === "End" ? list.length - 1 : undefined;
    if (to === undefined) return;
    event.preventDefault();
    list[(to + list.length) % list.length]?.focus();
  };
  return (
    <div ref={wrap} className={className ? `ah-lang ${className}` : "ah-lang"} onKeyDown={onKey}>
      <button
        ref={button}
        type="button"
        className="ah-lang__btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        data-testid={testId}
        data-value={lang}
        onClick={() => setOpen(!open)}
      >
        {/* Named by what it shows and then by what it is: "EN, language: English". */}
        <span>{lang}</span>
        <span className="sr-only">
          , {t("common.language")}: {t(`common.language.${lang}`)}
        </span>
        <svg width="10" height="6" viewBox="0 0 10 6" aria-hidden="true">
          <path d="M1 1 L5 5 L9 1" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open ? (
        <div id={id} role="menu" aria-label={t("common.language")} className="ah-lang__menu">
          {LANGS.map((code: Lang) => (
            <button
              key={code}
              type="button"
              role="menuitemradio"
              aria-checked={lang === code}
              lang={code}
              tabIndex={-1}
              data-testid={`${testId}-${code}`}
              onClick={() => {
                void setLang(code);
                close();
              }}
            >
              {t(`common.language.${code}`)}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
