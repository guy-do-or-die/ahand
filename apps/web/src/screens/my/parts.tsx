import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Address } from "viem";

import { config } from "../../config";
import { t } from "../../i18n";
import { chainName } from "../../i18n/common/chain";
import { TID } from "../../testids";
import { Proof, QuietButton, useLens, Loading } from "../../ui";
import { useKeysSigner, useWallet } from "../../wallet";
import { useComingBack } from "../../wallet/who";
import { isOwnProblem, keyFileLineFor, makePasskey, openWithPasskey, restoringFor, useAskUnlock, type OwnProblem } from "../../store/keys";
import { passkeysHere } from "../../store/passkey";
import { unlock, unlockRefusedFor, unlockedFor, useSessionVersion, type UnlockOutcome } from "./session";
import { useCopyState, useSyncOn, type ShelfRead } from "../../store/copies";

/** The heading every screen of this pair carries: the app's one screen heading (ui/Title.tsx). */
export { Title } from "../../ui";
/** A part of a screen with its heading: the app's one section (ui/Sectioned.tsx). */
export { Section } from "../../ui/Sectioned";

/** The build's chain and Core the keys confirmation is bound to. */
export function keysPlace(): { chainId: number; core: Address } | undefined {
  const core = config.cores.canonical ?? config.cores.trusted.find((entry) => entry.chainId === config.chain.id)?.core;
  return core ? { chainId: config.chain.id, core } : undefined;
}

/**
 * Whether the lock is opening by itself right now, with nothing for the person to press: someone
 * is being let back in after a reload (wallet/who.ts), or the account that is in confirms on the
 * page (one Privy keeps while the lens is off, and the stand's test accounts) and has not refused.
 * While it is, no screen says "unlock": it says it is opening, and what it is checking.
 */
export function useOpensItself(account: Address | undefined): boolean {
  useSessionVersion();
  const wallet = useWallet();
  const lens = useLens();
  const comingBack = useComingBack();
  const place = keysPlace();
  if (!place) return false;
  if (!account) return comingBack;
  if (unlockedFor(place.chainId, place.core, account)) return false;
  // What this device kept of the account's unlock is being read: it opens with no question.
  if (restoringFor(account)) return true;
  const quiet = wallet.devRole !== undefined || (wallet.email === true && !lens);
  return quiet && !unlockRefusedFor(place.chainId, place.core, account);
}

/** How long a wallet asked for the keys confirmation may stay silent before the bar says so and lets it be asked again. */
export const SILENT_MS = 20_000;

/**
 * What is still on its way to a list from the account's other devices. "keys": the account is
 * being let in and its keys open by themselves (`UnlockBar` says so where it stands). "copies":
 * they are being read. "locked": what they hold is not known, and nothing goes until the person
 * presses or opens the list. "unread": too few relays answered to say what they hold, and they are
 * asked again. "off": sync is off on this device, so what they hold is not shown here. Undefined:
 * nothing is on its way, and the list is all there is.
 */
export function useComing(account: Address | undefined, read: ShelfRead): "keys" | "copies" | "locked" | "unread" | "off" | undefined {
  const opening = useOpensItself(account);
  const wallet = useWallet();
  const lens = useLens();
  const sync = useSyncOn();
  const copy = useCopyState();
  const place = keysPlace();
  if (!place || config.relays.length === 0) return undefined;
  if (sync === false) return account ? "off" : undefined;
  if (opening) return "keys";
  if (!account) return undefined;
  if (copy === "open") return read === "read" ? undefined : read === "reading" ? "copies" : read === "unread" ? "unread" : "locked";
  if (copy === "off") return "off";
  if (copy === "closed") return unlockedFor(place.chainId, place.core, account)?.master ? "copies" : "locked";
  const quiet = wallet.devRole !== undefined || (wallet.email === true && !lens);
  return quiet && copy !== "refused" ? "copies" : "locked";
}

/** In place of an empty list: that it is empty, said only once it is known, and until then one line that it is on its way. */
export function NothingHere({ loaded, coming, account, children }: { loaded: boolean; coming: ReturnType<typeof useComing>; account: Address | undefined; children: string }) {
  const copy = useCopyState();
  // With an account in, the line that its keys are opening is `UnlockBar`'s, under the list.
  if (loaded && coming === "keys" && account) return null;
  if (loaded && coming !== undefined && coming !== "keys" && coming !== "copies" && coming !== "locked") return <p className="ah-label m-0">{t(coming === "off" ? "my.other.off" : "my.other.unread")}</p>;
  // Changed keys wait for the person, who may take their time: the footer does not wait with them.
  return loaded && (coming === undefined || coming === "locked") ? <p className="ah-label m-0">{children}</p> : <Loading holds={copy !== "waiting" && copy !== "asking" && copy !== "jammed"}>{t("common.loading")}</Loading>;
}

/**
 * The keys confirmation of /my: one per session, for the connected account, shown only to the
 * account that raised the Hands it unlocks.
 *
 * An account that confirms on the page, with no window of its own (one Privy keeps while the lens
 * is off, and the stand's test accounts), is asked as soon as it is in: a button there would only
 * be a second press for something the person cannot judge, and the page would stand locked for no
 * reason they can see. An account with a window of its own (a crypto wallet, or one Privy keeps
 * under the lens) is asked only when the person presses, so no window opens by itself. If the
 * asking fails, the button stands with the reason.
 */
export function UnlockBar({ account }: { account: Address | undefined }) {
  useSessionVersion();
  const wallet = useWallet();
  const lens = useLens();
  const comingBack = useComingBack();
  const { sign, asking } = useKeysSigner();
  const asksEachVisit = useAskUnlock();
  const restoring = restoringFor(account);
  // A wallet that has not answered for a while (its window closed, its own process asleep): said, and it may be asked again.
  const [silent, setSilent] = useState(false);
  // Each press starts the wait anew; only the last press's answer is said.
  const tries = useRef(0);
  const [tried, setTried] = useState(0);
  useEffect(() => {
    setSilent(false);
    if (!asking) return;
    const timer = setTimeout(() => setSilent(true), SILENT_MS);
    return () => clearTimeout(timer);
  }, [asking, tried]);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  // What the wallet answered, under the lens beside the problem (wallet/said.ts).
  const [said, setSaid] = useState<string | undefined>(undefined);
  // A passkey made on this screen just now: its "done" stays until the screen is left.
  const [madeNow, setMadeNow] = useState(false);
  const place = keysPlace();
  const unlocked = place && account ? unlockedFor(place.chainId, place.core, account) : undefined;
  const quiet = wallet.devRole !== undefined || (wallet.email === true && !lens);
  const press = async () => {
    if (!place || !account) return;
    const mine = ++tries.current;
    setTried(mine);
    setProblem(undefined);
    setSaid(undefined);
    const outcome = await unlock(place.chainId, place.core, account, sign);
    // An earlier press whose wallet answered late: the press made after it speaks for the bar.
    if (mine !== tries.current) return;
    if (!outcome.ok) setSaid(outcome.said);
    if (!outcome.ok)
      setProblem(
        outcome.reason === "rejected"
          ? t("my.unlock.refused")
          : outcome.reason === "wrong-network"
            ? t("common.error.wrongNetwork", { network: chainName(config.chain) })
            : isOwnProblem(outcome.message)
              ? ownProblem(outcome.message)
              : t("my.unlock.failed", { reason: outcome.message ?? outcome.reason }),
      );
  };
  // Asked once for an account, by itself: a refusal or a failure leaves the button, never a loop.
  const asked = useRef<string | undefined>(undefined);
  useEffect(() => {
    // Nobody in: the account that comes next is asked afresh, the same one included (it logged out and back in).
    if (!account) asked.current = undefined;
    if (!place || !account || unlocked || restoring || !quiet || asked.current === account) return;
    asked.current = account;
    void press();
    // `press` is a new closure every render; it runs once per account that confirms on the page.
  }, [account, unlocked, restoring, quiet]);

  if (!place) return null;
  if (!account && comingBack) {
    // Logged in and being let back in: the same quiet line as while the lock opens by itself.
    return (
      <Loading data-testid={TID.my.unlock} data-value="opening">{t("my.unlock.opening")}</Loading>
    );
  }
  if (!account) return <p className="ah-label m-0">{t("my.unlock.logIn")}</p>;
  if (unlocked) {
    // An account whose confirmation gives no master may take keys of its own: a passkey of this site.
    const keyless = !unlocked.master && !unlocked.changed;
    return (
      // Unlocked is how the page simply is: nothing says so, the lens included; only what is unusual about it is said.
      <div className="flex flex-col gap-2 empty:hidden" data-testid={TID.my.unlock} data-value="unlocked">
        {unlocked.own ? (
          <Proof>
            <p className="ah-label ah-label--dim m-0">{t("my.unlock.own")}</p>
          </Proof>
        ) : null}
        {unlocked.notKey ? <p className="ah-label ah-label--dim m-0">{t("my.unlock.notKey")}</p> : unlocked.changed ? <p className="ah-label ah-label--dim m-0">{t("my.unlock.changed")}</p> : !unlocked.repeats && !unlocked.master ? <p className="ah-label ah-label--dim m-0">{t("my.unlock.differs")}</p> : null}
        {(keyless && passkeysHere()) || madeNow ? <OwnPasskey account={account} made={madeNow} onMade={() => setMadeNow(true)} /> : null}
        {/* Heard once: it may still turn out to be such an account, with a passkey made on another device. */}
        {unlocked.once && !madeNow && lens && passkeysHere() ? <OwnPasskey account={account} made={false} onMade={() => undefined} sure={() => unlock(place.chainId, place.core, account, sign, { sure: true })} /> : null}
      </div>
    );
  }
  // Being asked by itself, or opened from what this device kept: one quiet line, and no button to press meanwhile.
  if ((quiet && !problem) || restoring) {
    return (
      <Loading data-testid={TID.my.unlock} data-value="opening">{t("my.unlock.opening")}</Loading>
    );
  }
  return (
    <div className="ah-panel flex flex-col gap-3">
      <QuietButton data-testid={TID.my.unlock} data-value="locked" disabled={asking && !silent} onClick={() => void press()} className="self-start">
        {asking && !silent ? t("my.unlock.asking") : t("my.unlock")}
      </QuietButton>
      {asking && silent ? (
        <p className="ah-label m-0" role="status" data-testid={TID.my.unlockSilent}>
          {t("my.unlock.silent")}
        </p>
      ) : null}
      <p className="ah-label ah-label--dim m-0">{t(asksEachVisit ? "my.unlock.why" : "my.unlock.whyKept")}</p>
      {problem ? (
        <p className="ah-label m-0" role="status">
          {problem}
        </p>
      ) : null}
      {problem && said && lens ? <p className="ah-label ah-exact m-0">{said}</p> : null}
    </div>
  );
}

/** The words for why an account's own keys were not opened or made. */
export function ownProblem(reason: OwnProblem): string {
  switch (reason) {
    case "rejected":
      return t("my.own.rejected");
    case "no-prf":
    case "unsupported":
      return t("my.own.noPrf");
    case "other-account":
      return t("my.own.otherAccount");
    case "other-key":
      return t("my.own.otherKey");
    default:
      return t("my.own.failed", { reason });
  }
}

/** How a passkey of this site names the account in the person's credential manager. */
export function passkeyLabel(account: Address): string {
  return `aHand ${account.slice(0, 6)}…${account.slice(-4)}`;
}

/**
 * For an account whose confirmation gives no master: a passkey of this site, made here or brought
 * from another device, opens the links and replies of its new hands from now on (store/keys.ts
 * "own keys"). The line under it says, before anything is made, what deleting the passkey does.
 */
function OwnPasskey({ account, made, onMade, sure }: { account: Address; made: boolean; onMade: () => void; /** The account was heard once: it is asked again before a passkey, which opens only one whose answers make no keys. */ sure?: () => Promise<UnlockOutcome> }) {
  const [state, setState] = useState<"idle" | "asking" | OwnProblem>("idle");
  const place = keysPlace();
  if (!place) return null;
  if (made) {
    // The spare at once, in the same place: without it, a deleted passkey closes the new Hands for good.
    const line = keyFileLineFor(place.chainId, place.core, account);
    return (
      <div className="flex flex-col gap-2">
        <p className="ah-label m-0" role="status" data-testid={TID.my.ownState} data-value="done">
          {t("my.own.done")}
        </p>
        {line ? (
          <>
            <QuietButton data-testid={TID.my.ownSpare} onClick={() => saveKeyFile(account, line)} className="self-start">
              {t("my.own.spare")}
            </QuietButton>
            <p className="ah-label ah-label--dim m-0">{t("my.own.spareWhy")}</p>
          </>
        ) : null}
      </div>
    );
  }
  const run = async (how: "make" | "have") => {
    setState("asking");
    const heard = await sure?.();
    if (heard && !heard.ok) return setState(heard.reason === "rejected" ? "rejected" : "failed");
    const outcome = how === "make" ? await makePasskey(place.chainId, place.core, account, passkeyLabel(account)) : await openWithPasskey(place.chainId, place.core, account);
    if (outcome.ok) onMade();
    else setState(outcome.reason);
  };
  const asking = state === "asking";
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {sure ? null : (
          <QuietButton data-testid={TID.my.ownMake} disabled={asking} onClick={() => void run("make")}>
            {asking ? t("my.own.asking") : t("my.own.make")}
          </QuietButton>
        )}
        <QuietButton data-testid={TID.my.ownHave} disabled={asking} onClick={() => void run("have")}>
          {t("my.own.have")}
        </QuietButton>
      </div>
      {sure ? null : <p className="ah-label ah-label--dim m-0">{t("my.own.why")}</p>}
      {state !== "idle" && state !== "asking" ? (
        <p className="ah-label m-0" role="status" data-testid={TID.my.ownState} data-value={state}>
          {ownProblem(state)}
        </p>
      ) : null}
    </div>
  );
}

/** A key file's text: two lines for whoever finds it, in the page's language, and the key line. */
function keyFileText(account: Address, line: string): string {
  return [t("my.file.head", { account, network: chainName(config.chain) }), t("my.lens.fileWhy"), t("my.file.last"), "", line, ""].join("\n");
}

/** Hands the account's key file to the browser to save, named by the account's first letters. */
export function saveKeyFile(account: Address, line: string): void {
  const url = URL.createObjectURL(new Blob([keyFileText(account, line)], { type: "text/plain" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `ahand-key-${account.slice(2, 8).toLowerCase()}.txt`;
  anchor.rel = "noopener";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
