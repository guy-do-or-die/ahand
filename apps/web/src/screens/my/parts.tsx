import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Address } from "viem";

import { config } from "../../config";
import { t } from "../../i18n";
import { chainName } from "../../i18n/common/chain";
import { TID } from "../../testids";
import { Proof, QuietButton, useLens } from "../../ui";
import { useTypedSigner, useWallet } from "../../wallet";
import { useComingBack } from "../../wallet/who";
import { unlock, unlockRefusedFor, unlockedFor, useSessionVersion } from "./session";

/** A section of the screen: a mono heading over a 1.5px ink rule. */
export function Section({ title, children, testId, state }: { title: string; children: ReactNode; testId?: string; state?: string }) {
  return (
    <section className="flex flex-col gap-4 border-t-[length:var(--bw-hair)] border-[var(--ink-a12)] pt-4" data-testid={testId} data-state={state}>
      <h2 className="ah-meta ah-meta--ink m-0">{title}</h2>
      {children}
    </section>
  );
}

/** The heading every screen of this pair carries. */
export function Title({ children }: { children: ReactNode }) {
  return <h1 className="m-0 text-[length:var(--fs-title-m)] font-extrabold leading-[1.06] tracking-[-0.03em] md:text-[length:var(--fs-title)]">{children}</h1>;
}

/** A small statement in the human voice. */
export function Line({ children, testId, dim }: { children: ReactNode; testId?: string; dim?: boolean }) {
  return (
    <p className={dim ? "ah-label ah-label--dim m-0" : "ah-label m-0"} data-testid={testId}>
      {children}
    </p>
  );
}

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
  const quiet = wallet.devRole !== undefined || (wallet.email === true && !lens);
  return quiet && !unlockRefusedFor(place.chainId, place.core, account);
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
  const { sign, asking } = useTypedSigner();
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const place = keysPlace();
  const unlocked = place && account ? unlockedFor(place.chainId, place.core, account) : undefined;
  const quiet = wallet.devRole !== undefined || (wallet.email === true && !lens);
  const press = async () => {
    if (!place || !account) return;
    setProblem(undefined);
    const outcome = await unlock(place.chainId, place.core, account, sign);
    if (!outcome.ok)
      setProblem(
        outcome.reason === "rejected"
          ? t("my.unlock.refused")
          : outcome.reason === "wrong-network"
            ? t("common.error.wrongNetwork", { network: chainName(config.chain) })
            : t("my.unlock.failed", { reason: outcome.message ?? outcome.reason }),
      );
  };
  // Asked once for an account, by itself: a refusal or a failure leaves the button, never a loop.
  const asked = useRef<string | undefined>(undefined);
  useEffect(() => {
    // Nobody in: the account that comes next is asked afresh, the same one included (it logged out and back in).
    if (!account) asked.current = undefined;
    if (!place || !account || unlocked || !quiet || asked.current === account) return;
    asked.current = account;
    void press();
    // `press` is a new closure every render; it runs once per account that confirms on the page.
  }, [account, unlocked, quiet]);

  if (!place) return null;
  if (!account && comingBack) {
    // Logged in and being let back in: the same quiet line as while the lock opens by itself.
    return (
      <p className="ah-label ah-label--dim m-0" data-testid={TID.my.unlock} data-value="opening" role="status">
        {t("my.unlock.opening")}
      </p>
    );
  }
  if (!account) return <Line>{t("my.unlock.logIn")}</Line>;
  if (unlocked) {
    return (
      // Unlocked is how the page simply is: the calm view says nothing of it, the lens says so.
      <div className="flex flex-col gap-2 empty:hidden" data-testid={TID.my.unlock} data-value="unlocked">
        <Proof>
          <Line>{t("my.unlock.done")}</Line>
        </Proof>
        {unlocked.notKey ? <Line dim>{t("my.unlock.notKey")}</Line> : unlocked.changed ? <Line dim>{t("my.unlock.changed")}</Line> : !unlocked.repeats ? <Line dim>{t("my.unlock.differs")}</Line> : null}
      </div>
    );
  }
  // Being asked by itself: one quiet line, and no button to press meanwhile.
  if (quiet && !problem) {
    return (
      <p className="ah-label ah-label--dim m-0" data-testid={TID.my.unlock} data-value="opening" role="status">
        {t("my.unlock.opening")}
      </p>
    );
  }
  return (
    <div className="ah-panel flex flex-col gap-3">
      <QuietButton data-testid={TID.my.unlock} data-value="locked" disabled={asking} onClick={() => void press()} className="self-start">
        {asking ? t("my.unlock.asking") : t("my.unlock")}
      </QuietButton>
      <Line dim>{t("my.unlock.why")}</Line>
      {problem ? (
        <p className="ah-label m-0" role="status">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
