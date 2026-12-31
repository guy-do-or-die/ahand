import { deviceClock, type Mode } from "../../store/db";
import { privyMarked, privyReturning } from "../../wallet/privy-mark";
import { walletMarked } from "../../wallet/wallet-mark";
import { onLogOut, onWhoChange, whoNow } from "../../wallet/who";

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
 * Not written again when the screen stops waiting for a raise ("Stop waiting"): that raise may
 * still land, so the form is kept again only once it is changed.
 *
 * Whose words they are. A form may say why somebody asks for help, and a phone is lent. So the form
 * is kept with the account that was in as it was typed, or that logged in after it (`by`), and goes
 * from the tab and from the screen (`onKeptRaise`) when somebody logs out, here or in another tab,
 * and when another account comes in. An account that only fell away (a wallet that locked, a session
 * that ran out) takes nothing with it: the words stand, and are still that account's. Opened again
 * with nobody in and nobody on their way back in, they stay in the tab unshown until that account is
 * in: it may have logged out in another tab while a phone had dropped this one. Words typed before
 * anyone logged in are the next account's to log in.
 *
 * Taken out as /raise opens (removed, but for the case above) and filled back in if it was written within
 * `KEPT_MS` by this device's clock (store/db.ts `deviceClock`). An entry that holds a hand that is
 * up leaves it kept, and the next new form takes it. Another tab never reads it. Closing the tab
 * ends it, unless the browser brings the tab back (reopening a closed tab, a restored session),
 * which brings its session storage back too. The raiser's own words and address, no seed, no key, no
 * link, but in plain text here, where `hands` keeps them sealed once a Hand is raised. Storage that
 * refuses (a private window, blocked site data) keeps nothing and throws nothing.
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

/** The words this tab's form holds, on the screen or kept, and whose they are; undefined while it holds none. */
let words: { by?: string } | undefined;
/** The kept form is an account's that is not in: it stands in the tab and is not shown. */
let unshown = false;
/** With no words typed, whose the choices made on the form are: the last account in since the form was opened or somebody logged out. */
let last: string | undefined;

/** Writes the form as it stands; with no words in it, removes it. Storage that refuses keeps nothing. */
export function keepRaise(form: RaiseForm, now: number = deviceClock()): void {
  if (form.poster.trim() === "" && form.details.trim() === "") {
    words = undefined;
    // The empty form over somebody's unshown words says nothing of them.
    return unshown ? undefined : dropKeptRaise();
  }
  const by = whoNow()?.toLowerCase() ?? words?.by;
  words = by ? { by } : {};
  unshown = false;
  write({ ...form, ...words, at: now });
}

function write(kept: RaiseForm & { by?: string; at: number }): void {
  try {
    sessionStorage.setItem("ahand-raise-draft", JSON.stringify(kept));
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
function isKept(value: unknown): value is RaiseForm & { by?: string; at: number } {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  const text = (s: unknown) => typeof s === "string" && s.length <= TEXT_MAX_UNITS;
  const whole = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
  return (
    text(v.poster) &&
    text(v.details) &&
    (v.rewardKey === "custom" || (typeof v.rewardKey === "string" && /^[0-9]{1,6}$/.test(v.rewardKey))) &&
    (v.custom === undefined || (typeof v.custom === "string" && /^[0-9]{1,78}$/.test(v.custom))) &&
    whole(v.days) &&
    (v.mode === "public" || v.mode === "unlisted" || v.mode === "hidden") &&
    whole(v.minClaimBps) &&
    whole(v.payoutGasK) &&
    (v.by === undefined || typeof v.by === "string") &&
    typeof v.at === "number"
  );
}

/** What stands in the tab: a form as `keepRaise` wrote it, or undefined (nothing, or nothing that parses). */
function read(): (RaiseForm & { by?: string; at: number }) | undefined {
  try {
    const kept: unknown = JSON.parse(sessionStorage.getItem("ahand-raise-draft") ?? "null");
    return isKept(kept) ? kept : undefined;
  } catch {
    return undefined;
  }
}

/** Whether someone may be on their way back in by themselves on this page (main.tsx `restoreLogin`). */
const mayComeBack = () => privyMarked() || privyReturning() || walletMarked() !== undefined;

/**
 * The kept form, removed from storage; undefined when none, when it does not parse, when older than
 * `KEPT_MS`, or when it is another account's. One whose account is not in, with nobody on their way
 * back in, is left where it is and not given.
 */
export function takeKeptRaise(now: number = deviceClock()): RaiseForm | undefined {
  const kept = read();
  const who = whoNow()?.toLowerCase();
  last = who;
  const good = kept !== undefined && kept.at <= now && now - kept.at < KEPT_MS && (!kept.by || !who || kept.by === who);
  unshown = good && kept.by !== undefined && !who && !mayComeBack();
  if (unshown) return undefined;
  dropKeptRaise();
  if (!good) return undefined;
  const { at: _at, by, ...form } = kept;
  words = by ? { by } : {};
  return form;
}

const listeners = new Set<(what: "gone" | "back") => void>();

/**
 * Tells the screen that the words it shows are to go with their account ("gone"), or that the account
 * whose words stand unshown is in, so they may be taken ("back"). Returns how to stop.
 */
export function onKeptRaise(listener: (what: "gone" | "back") => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

const tell = (what: "gone" | "back") => {
  for (const listener of [...listeners]) listener(what);
};

function forget(): void {
  words = undefined;
  unshown = false;
  dropKeptRaise();
  tell("gone");
}

/** Whose the form is, on the screen or in the tab; undefined while nobody's name is on it. */
function whose(): string | undefined {
  const kept = read();
  return words || kept ? (words?.by ?? kept?.by) : last;
}

onLogOut((who) => {
  const by = whose();
  // Two tabs may have two accounts in: the one that left another tab takes only its own words, and those nobody's name is on.
  if (by && who && by !== who.toLowerCase()) return;
  last = undefined;
  forget();
});

onWhoChange((_left, now) => {
  // One that only fell away takes nothing.
  if (!now) return;
  const who = now.toLowerCase();
  // Another account's words that stand unshown go from the tab alone: what is chosen on the screen is not that account's.
  if (unshown && read()?.by !== who) {
    unshown = false;
    dropKeptRaise();
  }
  const by = whose();
  last = who;
  if (by && by !== who) return forget();
  if (words) words = { by: who };
  const kept = read();
  if (kept && !kept.by) write({ ...kept, by: who });
  if (unshown) tell("back");
});
