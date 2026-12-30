import { deviceClock, type Mode } from "../../store/db";

/**
 * The raise form as it is typed, kept in this tab (docs/app.md "Logging in through Privy"). A
 * reload, a social login through Privy (Google, Apple, X: the person comes back by a fresh load
 * of /raise), a phone that drops the tab and loads it again, or going to another screen and back
 * would otherwise forget a form that lives only in the screen's state. So while /raise shows the
 * form and its words are not empty, the form is written to this tab's `sessionStorage` under the
 * one literal key "ahand-raise-draft", the way /give's answer goes with an opened link
 * (link-carry.ts). Emptied, it is removed.
 *
 * Removed too as the swipe leaves the form, right before the Hand is raised: a Hand that went up
 * never comes back as a form that could be raised and paid for a second time. A raise that fails
 * brings the form back, and the screen writes it again.
 *
 * Taken out as /raise opens (removed in any case) and filled back in if it was written within
 * `KEPT_MS` by this device's clock (store/db.ts `deviceClock`). Another tab never reads it, and
 * closing the tab drops it. The raiser's own words only, the same that `hands` keeps once a Hand is
 * raised: no seed, no key, no link. Between the writes the words sit in the tab's session storage,
 * which the browser may keep on disk while the tab can be restored. Storage that refuses (a
 * private window, blocked site data) keeps nothing and throws nothing.
 */

export interface RaiseForm {
  poster: string;
  details: string;
  rewardKey: string;
  /** A custom reward in the token's smallest units, as decimal digits. */
  custom?: string;
  days: number;
  mode: Mode;
  minClaimBps: number;
  payoutGasK: number;
}

/** How long a kept form stays good: a day, by this device's clock. A form left longer is a hand not meant any more. */
export const KEPT_MS = 24 * 60 * 60_000;

/** The longest text either part may hold: the title field's own hard stop is far below it. */
const TEXT_MAX_UNITS = 16_384;

/** Writes the form as it stands; with no words in it, removes it. Storage that refuses keeps nothing. */
export function keepRaise(form: RaiseForm, now: number = deviceClock()): void {
  if (form.poster.trim() === "" && form.details.trim() === "") return dropKeptRaise();
  try {
    sessionStorage.setItem("ahand-raise-draft", JSON.stringify({ ...form, at: now }));
  } catch {
    // Storage refused, or the words are too many for it: a reload starts from an empty form, as before.
  }
}

/** Removes the kept form, whatever it holds. */
export function dropKeptRaise(): void {
  try {
    sessionStorage.removeItem("ahand-raise-draft");
  } catch {
    // Storage refused: nothing was written either.
  }
}

/** Whether a parsed value has the shape `keepRaise` writes. */
function isKept(value: unknown): value is RaiseForm & { at: number } {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  const text = (s: unknown) => typeof s === "string" && s.length <= TEXT_MAX_UNITS;
  const whole = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
  return (
    text(v.poster) &&
    text(v.details) &&
    typeof v.rewardKey === "string" &&
    (v.custom === undefined || (typeof v.custom === "string" && /^[0-9]{1,78}$/.test(v.custom))) &&
    whole(v.days) &&
    (v.mode === "public" || v.mode === "unlisted" || v.mode === "hidden") &&
    whole(v.minClaimBps) &&
    whole(v.payoutGasK) &&
    typeof v.at === "number"
  );
}

/** The kept form, removed from storage; undefined when none, when it does not parse, or when older than `KEPT_MS`. */
export function takeKeptRaise(now: number = deviceClock()): RaiseForm | undefined {
  let raw: string | null;
  try {
    raw = sessionStorage.getItem("ahand-raise-draft");
  } catch {
    return undefined;
  }
  if (raw === null) return undefined;
  dropKeptRaise();
  let kept: unknown;
  try {
    kept = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isKept(kept) || !(kept.at <= now && now - kept.at < KEPT_MS)) return undefined;
  const { at: _at, ...form } = kept;
  return form;
}
