import { MATCH_ROOT_MAX_N, matchRoot, openAddress, readDescription, readHand, rootSeedOf, type CoreHand } from "@ahand/sdk";
import { useEffect, useState } from "react";
import { isAddressEqual, type Address, type Hex } from "viem";

import { clientOf, useHand, useNow, watcherOf } from "../../chain";
import { config } from "../../config";
import { notShown } from "../../not-shown";
import { t } from "../../i18n";
import { chainName } from "../../i18n/common/chain";
import { refKey } from "../../lists";
import { navigate } from "../../router";
import { bookOf, forHand, handKey, put, type HandRecord } from "../../store/db";
import { TID } from "../../testids";
import { CopyRow, Mark, Proof, QuietButton, SwipeButton, day, money, useLang, useLens, Loading, daysTo, Chevron } from "../../ui";
import { LogInButton, resume, useKeysSigner, useWallet } from "../../wallet";
import { isListed, useDecimals } from "../hand/useHeld";
import { useRefundHeld, type RefundedHand } from "../hand/useRefundHeld";
import { onItsWay, resumeRaise, type RaiseContext } from "../raise/flow";
import { fromCore, listChanged, useAnswers, useInboxSight, useRaised, useSecrets } from "./hooks";
import { countLine, formatCode, parseCode, parseHandNumber } from "./logic";
import { GET_HAND, OPTIONS, SITE, coreOn, domainOn } from "./place";
import { useNewSaid, useSaid } from "./said";
import { rebuildBare } from "./rebuild";
import { hasBook, unlock, unlockedFor, useSessionVersion } from "./session";
import { askFirst, keyFileLineFor, makeKeyFile, mastersOf, openWithKeyFile, type OwnProblem } from "../../store/keys";
import { CopyAsk } from "./CopyAsk";
import { Section, Title, UnlockBar, keysPlace, ownProblem, saveKeyFile, useComing, useOpensItself } from "./parts";
import { useCopyState, useRaisedCopies, useRaisedRead } from "../../store/copies";
import { handPath } from "../../chain/paths";

/**
 * /my: the raised Hands. With an account in they are that account's: those this device keeps, with
 * their words, and the rest as Core has them, by number. The Hands passed on are /my/shaken (Shaken.tsx).
 */
export default function MyList() {
  const wallet = useWallet();
  const account = wallet.status === "connected" ? wallet.address : undefined;
  const lens = useLens();
  // Under an account the list is that account's; what others raised in this browser is one line under it.
  const { loaded, mine, kept, others, whole } = useRaised(account);
  // With no hand in the list there is nothing to unlock: one phrase, one action, and with nobody in, one line on the hands of other devices.
  const some = mine.length > 0;
  const said = useSaid(mine);
  const copy = useCopyState();
  // Its keys were changed on another device, or somebody hides whether they were: CopyAsk says what is so and what to do.
  const elsewhere = copy === "waiting" || copy === "asking" || copy === "refused" || copy === "jammed";
  useRaisedCopies();
  const coming = useComing(account, useRaisedRead());

  return (
    <div className="flex flex-col gap-8">
      <Title>{t("my.title")}</Title>
      {/* The way in, only while it is needed: with hands of the account and nobody in, or with them still locked. A hand from Core alone may have its words in the copy the keys open. */}
      {some ? (
        <div className="flex flex-col gap-4 empty:hidden">
          <LogInButton />
          <UnlockBar account={account} />
        </div>
      ) : null}

      {some ? (
        <ul className="ah-hand-rows" data-testid={TID.my.list}>
          {mine.map((record) => (
            <ListItem key={record.intent} record={record} account={account} said={said} />
          ))}
        </ul>
      ) : !loaded || (account && whole === undefined) ? (
        <Loading holds>{t("common.loading")}</Loading>
      ) : (
        <div className="flex flex-col items-start gap-3" data-testid={TID.my.empty}>
          <p className="m-0 text-[length:var(--fs-card-title-lg)] font-extrabold tracking-[-0.02em]">{t(whole ? "my.empty.account" : "my.empty")}</p>
          <SwipeButton gesture="raise" data-testid={TID.my.raise} onClick={() => navigate("/raise")} className="w-full">
            {t("my.raise")}
          </SwipeButton>
          {/* Hands raised on other devices are found by the account alone. The way in is the header's: one on the screen is enough. */}
          {account ? null : (
            <p className="ah-label ah-label--dim m-0" data-testid={TID.my.emptyLogIn}>
              {t("my.empty.logIn")}
            </p>
          )}
        </div>
      )}
      {account ? <CopyAsk /> : null}
      {others > 0 ? (
        <p className="ah-label ah-label--dim m-0" data-testid={TID.my.others}>
          {t("my.others", { n: others })}
        </p>
      ) : null}
      {whole === false ? (
        <p className="ah-label ah-label--dim m-0" role="status" data-testid={TID.my.partial}>
          {t("my.partial")}
        </p>
      ) : null}
      {/* One line on where the words are: for the hands that have none here, or else that they are on this device alone. With sync there is nothing to say, nor while it waits for the new keys: CopyAsk says it. */}
      {coming === "copies" && some ? (
        <Loading>{t("common.loading")}</Loading>
      ) : coming === "keys" || elsewhere ? null : mine.length > kept ? (
        <p className="ah-label ah-label--dim m-0" data-testid={TID.my.noWords} data-value={mine.length - kept}>
          {t(coming === "unread" ? "my.other.unread" : copy === "open" ? "my.noWordsYet" : "my.noWords")}
        </p>
      ) : some && copy !== "open" ? (
        <p className="ah-label ah-label--dim m-0" data-testid={TID.my.deviceOnly} data-value={copy}>
          {t("my.deviceOnly")}
        </p>
      ) : null}

      {lens ? (
        <Section rule label={t("my.lens.title")}>
          {/* A hand this device does not list is a matter of numbers and codes: the lens's. */}
          <AddByNumber account={account} />
          <DeviceCode account={account} />
          <KeyFile account={account} />
          <RebuildFromCode account={account} />
        </Section>
      ) : null}
    </div>
  );
}

/**
 * A raise of this device stuck in "sent" (or asked, its answer lost) is read again from the chain
 * with the same check /raise uses: its hash, or its nonce and its own `Raised` log.
 * Found: the record becomes the Hand. Dropped: the record says nothing left the account. Nothing
 * is ever sent from here; the check stops when the list is left.
 */
function useSettleStuck(record: HandRecord): "checking" | undefined {
  const stuck = onItsWay(record) && record.chainId === config.chain.id;
  const [checking, setChecking] = useState(stuck);
  useEffect(() => {
    if (!stuck) return;
    const stop = new AbortController();
    const client = clientOf(record.chainId);
    const ctx = {
      client,
      chainId: record.chainId,
      core: record.core as Address,
      token: record.core as Address,
      maxExpiryPeriod: 0,
      site: config.site,
      options: OPTIONS,
    } as RaiseContext;
    const env = { client, chainId: record.chainId, signal: stop.signal, tick: () => watcherOf(record.chainId).nextTip().then(() => undefined) };
    setChecking(true);
    resumeRaise(record, ctx, (intent, options) => resume(env, intent, options))
      .then((outcome) => {
        if (stop.signal.aborted) return;
        setChecking(false);
        if (outcome.ok || outcome.problem.id !== "raise.error.lostSight") listChanged();
      })
      .catch(() => setChecking(false));
    return () => stop.abort(new Error("the list was left"));
  }, [stuck, record.intent]);
  return stuck && checking ? "checking" : undefined;
}

/**
 * The state line of a Hand by the network's clock: time left, time's up, or how it closed. `at` is
 * where a Hand that can have been sent back is kept: its reward is said to have gone back only once
 * Core is read to hold nothing for its raiser, and until then the line says the Hand is closed.
 */
export function StateLine({ state, hand, at }: { state: string | undefined; hand: Pick<CoreHand, "expiry" | "closedAt" | "reward"> & Partial<RefundedHand>; at: { chainId: number; core: Address } | undefined }) {
  const lang = useLang();
  const now = useNow();
  const { expiry, closedAt } = hand;
  const held = useRefundHeld(at?.chainId, at?.core, hand, state);
  if (state === "open") {
    if (!now) return null;
    const days = daysTo(now.timestamp, expiry);
    return <span>{days === 0 ? t("my.left.underDay") : t("my.left.days", { n: days })}</span>;
  }
  if (state === "expired") return <span>{t("common.state.expired")}</span>;
  if (state === "thanked") return <span>{t("common.state.thanked", { date: day(closedAt, lang) })}</span>;
  if (state === "refunded") return <span>{held === 0n ? t("common.state.refunded", { date: day(closedAt, lang) }) : t("common.state.closed")}</span>;
  return <span>{t("common.time.offline")}</span>;
}

function ListItem({ record, account, said }: { record: HandRecord; account: Address | undefined; /** Comments the open lists count, by the Hand. */ said: ReadonlyMap<string, number> | undefined }) {
  const core = record.core as Address;
  const handId = record.handId ? BigInt(record.handId) : undefined;
  const read = useHand(handId !== undefined ? core : undefined, handId, record.chainId);
  const secrets = useSecrets(record, account, read.data?.coreHand.dataHash); // starts listening on the inbox once unlocked
  const coreHand = read.data?.coreHand;
  const decimals = useDecimals(coreHand?.token, record.chainId);
  const lang = useLang();
  // Known from Core alone: nothing here can read its answers, so the row says no word of them.
  const bare = fromCore(record);
  const key = record.hand ?? (handId !== undefined ? handKey(record.chainId, core, handId) : undefined);
  const answers = useAnswers(key, handId !== undefined ? { chainId: record.chainId, core, handId } : undefined, read.data?.state);
  const answered = answers.reads.filter((answer) => answer.judged?.verdict === "answer").length;
  // "No answers yet" only after an unlocked read of the inbox; locked, the line says locked.
  const sight = useInboxSight(record, account, secrets, answers.settled, useOpensItself(account));
  const count = countLine(sight, answered);
  const settling = useSettleStuck(record);
  const ref = record.mode === "public" && handId !== undefined ? { chainId: record.chainId, core, handId: handId.toString() } : undefined;
  const comments = useNewSaid(ref, ref && said?.get(refKey(ref)));

  if (handId === undefined || !key) {
    return (
      <li className="ah-hand-row ah-hand-row--still" data-testid={TID.my.item} data-value={record.intent} data-status={record.status ?? ""}>
        <span className="ah-hand-row__title">{record.title}</span>
        {record.status === "dropped" ? (
          <span className="ah-hand-row__state" data-testid={TID.my.raiseDropped}>
            {t("raise.my.dropped")}
          </span>
        ) : (
          <span className="ah-hand-row__state">{record.status === "reverted" ? t("my.reverted") : settling ? t("raise.my.checking") : t("my.notUp")}</span>
        )}
      </li>
    );
  }

  const state = read.data?.state;
  const href = `/my/raised${handPath({ chainId: record.chainId, handId })}`;
  // A closed Hand has nothing left to do: its row says only how it ended.
  const closed = state === "thanked" || state === "refunded";
  // A Hand the site does not show is named by its number, its words left out (not-shown.ts).
  const title = notShown({ chainId: record.chainId, core, handId }) ? undefined : record.title;

  // One row for a Hand, and the whole row opens it: what was asked, then where it stands. What
  // the Hand pays and what can be done with it are its own page's, but for a Hand with no words here.
  return (
    <li data-testid={TID.my.item} data-value={key} data-state={state ?? "unknown"} data-from={bare ? "core" : undefined}>
      <a href={href} className="ah-hand-row">
        <Proof>
          <span className="ah-meta ah-exact">#{handId.toString()}</span>
        </Proof>
        <span className="ah-hand-row__title">{title || t("my.added", { id: handId.toString() })}</span>
        <span className="ah-hand-row__state">
          {bare ? (
            // With no words to know it by, the row says what the Hand pays.
            coreHand && coreHand.reward > 0n && decimals !== undefined ? <span>{money(coreHand.reward, decimals, lang, { listed: isListed(coreHand.token) })}</span> : null
          ) : (
            <span data-testid={TID.my.answerCount} data-value={answered} data-state={sight} data-new={answered > 0 ? "" : undefined} hidden={closed}>
              {t(count.id, count.values)}
            </span>
          )}
          {comments > 0 && !closed ? (
            <span data-new="" data-testid={TID.my.commentsNew} data-value={comments}>
              {t("my.comments.new", { n: comments })}
            </span>
          ) : null}
          {coreHand ? <StateLine state={state} hand={coreHand} at={{ chainId: record.chainId, core }} /> : null}
        </span>
        <Chevron dir="right" className="ah-hand-row__go" />
      </a>
      {!record.title && !bare ? <p className="ah-label ah-label--dim m-0">{t("my.addedWhy")}</p> : null}
    </li>
  );
}

/**
 * "Add a hand by its number": reads `hands(id)` and keeps it only if the connected account raised
 * it. If this device's own code for the account holds its root key (found by `matchRoot` among the
 * numbers this device handed out), the record gets its place, so its link can be shown again.
 */
function AddByNumber({ account }: { account: Address | undefined }) {
  const [text, setText] = useState("");
  const [message, setMessage] = useState<{ id: string; error: boolean; values?: Record<string, string> } | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setMessage(undefined);
    const handId = parseHandNumber(text);
    if (handId === undefined) return setMessage({ id: "my.add.bad", error: true });
    if (!account) return setMessage({ id: "my.add.logIn", error: true });
    const place = keysPlace();
    const core = coreOn(place?.chainId ?? 0);
    if (!place || !core) return;
    setBusy(true);
    try {
      const { coreHand } = await readHand(clientOf(place.chainId), core, handId);
      if (coreHand.openedAt === 0) return setMessage({ id: "core.NotRaised", error: true });
      if (!isAddressEqual(coreHand.raiser, account)) return setMessage({ id: "my.add.notYours", error: true });
      const key = handKey(place.chainId, core, handId);
      if ((await forHand("hands", key)).length > 0) return setMessage({ id: "my.add.already", error: true });
      let book: Hex = "0x";
      let n = -1;
      const session = unlockedFor(place.chainId, core, account);
      const mine = await bookOf(account);
      let turn: number | undefined;
      for (const one of session && mine ? mastersOf(session) : []) {
        const found = await matchRoot(one.master, mine!.book, coreHand.rootKey, Math.max(0, mine!.next - 1));
        if (found === undefined) continue;
        book = mine!.book;
        n = found;
        turn = one.turn;
        break;
      }
      await put("hands", { intent: `added:${key}`, raiser: account.toLowerCase(), chainId: place.chainId, core, book, n, ...(turn === undefined ? {} : { turn }), mode: "hidden", title: "", hand: key, handId: handId.toString(), status: "up" });
      listChanged();
      setText("");
      setMessage({ id: "my.add.done", error: false, values: { id: handId.toString() } });
    } catch {
      setMessage({ id: "my.add.offline", error: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section rule label={t("my.add.title")}>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void add();
        }}
      >
        <label className="ah-field min-w-0 flex-1">
          <span className="ah-field__label">{t("my.add.label")}</span>
          <input className="ah-input ah-input--exact" inputMode="numeric" autoComplete="off" data-testid={TID.my.addByNumberInput} value={text} onChange={(event) => setText(event.target.value)} />
        </label>
        <QuietButton type="submit" data-testid={TID.my.addByNumberSubmit} disabled={busy}>
          {t("my.add.go")}
        </QuietButton>
      </form>
      {message ? (
        <p className="ah-label m-0" role="status" data-testid={message.error ? TID.my.addByNumberError : undefined} data-value={message.id}>
          {t(message.id, message.values)}
        </p>
      ) : null}
    </Section>
  );
}

const FILE_PROBLEM: Partial<Record<OwnProblem, string>> = {
  keyed: "my.lens.fileKeyed",
  "bad-file": "my.lens.fileBad",
  "other-account": "my.lens.fileOtherAccount",
  "other-key": "my.lens.fileOtherKey",
  storage: "my.lens.fileStorage",
};

/**
 * Under the lens: the key file of an account whose confirmation gives no master (store/keys.ts
 * "own keys"). While the account's own secret is in this tab its file can be saved; an account
 * with none yet can make one (for a browser whose passkeys cannot hold keys); and a key file made
 * elsewhere opens the account's keys here. Never for an account whose own confirmation makes them.
 */
function KeyFile({ account }: { account: Address | undefined }) {
  useSessionVersion();
  const { sign } = useKeysSigner();
  const [state, setState] = useState<"idle" | "opened" | "made" | OwnProblem>("idle");
  const place = keysPlace();
  if (!account || !place) return null;
  const session = unlockedFor(place.chainId, place.core, account);
  const line = keyFileLineFor(place.chainId, place.core, account);
  // An account whose confirmation makes its keys, or one that changed, has no key file.
  if (session && !session.own && ((session.master && !session.once) || session.changed)) return null;
  const save = (text: string) => saveKeyFile(account, text);
  const make = async () => {
    const outcome = await makeKeyFile(place.chainId, place.core, account);
    if (!outcome.ok) return setState(outcome.reason);
    const made = keyFileLineFor(place.chainId, place.core, account);
    if (made) save(made);
    setState("made");
  };
  const open = async (file: File | undefined) => {
    if (!file) return;
    // The account is asked first where this device has not heard it yet: a key file opens only an
    // account whose own confirmation gives no master (store/keys.ts), never one that makes its keys.
    // Heard once, it may still turn out to be such an account: it is asked again.
    const known = unlockedFor(place.chainId, place.core, account);
    if (!known || known.once) {
      const asked = await unlock(place.chainId, place.core, account, sign, { sure: true });
      if (!asked.ok) return setState(asked.reason === "rejected" ? "rejected" : "failed");
      if (asked.unlocked.master) return setState("keyed");
    }
    const outcome = await openWithKeyFile(place.chainId, place.core, account, await file.text());
    setState(outcome.ok ? "opened" : outcome.reason);
  };
  const problem = state !== "idle" && state !== "opened" && state !== "made" ? (FILE_PROBLEM[state] ? t(FILE_PROBLEM[state]!) : ownProblem(state)) : undefined;
  return (
    <div className="flex flex-col gap-2" data-testid={TID.my.fileState} data-value={state}>
      <p className="ah-meta m-0">{t("my.lens.file")}</p>
      {line ? (
        <>
          <QuietButton data-testid={TID.my.fileSave} onClick={() => save(line)} className="self-start">
            {t("my.lens.fileSave")}
          </QuietButton>
          <p className="ah-label ah-label--dim m-0">{t("my.lens.fileWhy")}</p>
        </>
      ) : null}
      {!line && session && !session.master ? (
        <>
          <QuietButton data-testid={TID.my.fileMake} onClick={() => void make()} className="self-start">
            {t("my.lens.fileMake")}
          </QuietButton>
          <p className="ah-label ah-label--dim m-0">{t("my.lens.fileMakeWhy")}</p>
        </>
      ) : null}
      {!session?.master || session.once ? (
        <label className="ah-field">
          <span className="ah-field__label">{t("my.lens.fileOpen")}</span>
          <input type="file" accept=".txt,text/plain" data-testid={TID.my.fileOpen} onChange={(event) => void open(event.target.files?.[0])} />
        </label>
      ) : null}
      {state === "opened" ? <p className="ah-label m-0">{t("my.lens.fileOpened")}</p> : null}
      {problem ? (
        <p className="ah-label m-0" role="status">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

/** Under the lens: this device's code for the connected account (its book, not a secret). */
function DeviceCode({ account }: { account: Address | undefined }) {
  const [book, setBook] = useState<Hex | undefined | null>(undefined);
  useEffect(() => {
    if (!account) return setBook(undefined);
    let live = true;
    bookOf(account).then(
      (record) => live && setBook(record?.book ?? null),
      () => live && setBook(null),
    );
    return () => {
      live = false;
    };
  }, [account]);
  if (!account || book === undefined) return null;
  return (
    <div className="flex flex-col gap-2" data-testid={TID.my.deviceCode} data-value={book ?? ""}>
      <p className="ah-meta m-0">{t("my.lens.code")}</p>
      {book ? <CopyRow value={formatCode(book)} dashed={false} /> : <p className="ah-label m-0">{t("my.lens.noCode")}</p>}
      <p className="ah-label ah-label--dim m-0">{t("my.lens.codeWhy")}</p>
    </div>
  );
}

type RebuildState =
  | { status: "idle" }
  | { status: "searching" }
  | { status: "error"; id: string; values?: Record<string, string> }
  | { status: "done"; address: string; handId: bigint; n: number; kept: boolean };

/** The master and the number that make a Hand's root key, among the account's own. */
async function matchAny(masters: readonly { master: Hex; turn?: number }[], book: Hex, rootKey: Address): Promise<{ master: Hex; turn?: number; n: number } | undefined> {
  for (const one of masters) {
    const n = await matchRoot(one.master, book, rootKey, MATCH_ROOT_MAX_N);
    if (n !== undefined) return { ...one, n };
  }
  return undefined;
}

/**
 * "Rebuild a link from another device's code": with the same keys
 * confirmation and the other device's code, `matchRoot` finds the Hand's number in that code by
 * the root key Core keeps; the link is written bare, and its words did not arrive: they are never
 * on the chain. The link is opened here before it is shown.
 */
function RebuildFromCode({ account }: { account: Address | undefined }) {
  const { sign } = useKeysSigner();
  const [code, setCode] = useState("");
  const [number, setNumber] = useState("");
  const [state, setState] = useState<RebuildState>({ status: "idle" });
  const run = async () => {
    const book = parseCode(code);
    if (!book) return setState({ status: "error", id: "my.lens.rebuildBadCode" });
    const handId = parseHandNumber(number);
    if (handId === undefined) return setState({ status: "error", id: "my.add.bad" });
    const place = keysPlace();
    if (!account || !place) return setState({ status: "error", id: "my.add.logIn" });
    const core = place.core;
    let session = unlockedFor(place.chainId, core, account);
    if (!session) {
      const outcome = await unlock(place.chainId, core, account, sign);
      if (!outcome.ok) {
        if (outcome.reason === "wrong-network") return setState({ status: "error", id: "common.error.wrongNetwork", values: { network: chainName(config.chain) } });
        return setState({ status: "error", id: outcome.reason === "rejected" ? "my.unlock.refused" : "my.add.offline" });
      }
      session = outcome.unlocked;
    }
    if (!session.master) return setState({ status: "error", id: session.notKey ? "my.unlock.notKey" : session.changed ? "my.unlock.changed" : "my.unlock.differs" });
    setState({ status: "searching" });
    try {
      const client = clientOf(place.chainId);
      const { coreHand, hand } = await readHand(client, core, handId);
      if (coreHand.openedAt === 0) return setState({ status: "error", id: "core.NotRaised" });
      if (!isAddressEqual(coreHand.raiser, account)) return setState({ status: "error", id: "my.add.notYours" });
      let found = await matchAny(mastersOf(session), book, coreHand.rootKey);
      // The other device may have raised it with the confirmation's first form, which this one was never asked.
      if (!found && !session.own && session.earlier?.[0] === undefined) {
        const first = await askFirst({ chainId: place.chainId, core, raiser: account }, sign);
        found = first && (await matchAny([{ master: first }], book, coreHand.rootKey));
      }
      if (!found) return setState({ status: "error", id: "my.lens.rebuildNotFound", values: { max: String(MATCH_ROOT_MAX_N) } });
      const { n, turn } = found;
      const seed = await rootSeedOf(found.master, book, n);
      const address = await rebuildBare({ domain: domainOn(place.chainId, core), hand, seed, site: SITE, options: OPTIONS });
      // Opened here as any reader would open it, before it is shown.
      const opened = await openAddress(address, GET_HAND, OPTIONS);
      if (opened.hand.handId !== handId || readDescription(opened).status === "attached") throw new Error("the rebuilt link did not open as expected");
      // Keep its place in the list, so its link and its answers are there next time.
      const key = handKey(place.chainId, core, handId);
      const existing = (await forHand("hands", key))[0];
      let kept = false;
      const at = turn === undefined ? {} : { turn };
      if (!existing || !hasBook(existing)) {
        await put("hands", existing ? { ...existing, book, n, ...at } : { intent: `rebuilt:${key}`, raiser: account.toLowerCase(), chainId: place.chainId, core, book, n, ...at, mode: "hidden", title: "", hand: key, handId: handId.toString(), status: "up" });
        listChanged();
        kept = true;
      }
      setState({ status: "done", address, handId, n, kept });
    } catch {
      setState({ status: "error", id: "my.add.offline" });
    }
  };
  return (
    <div className="flex flex-col gap-3">
      <p className="ah-meta m-0">{t("my.lens.rebuild")}</p>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void run();
        }}
      >
        <label className="ah-field">
          <span className="ah-field__label">{t("my.lens.rebuildCode")}</span>
          <input className="ah-input ah-input--exact" autoComplete="off" spellCheck={false} data-testid={TID.my.rebuildInput} value={code} onChange={(event) => setCode(event.target.value)} placeholder="0000 0000 0000 0000" />
        </label>
        <label className="ah-field">
          <span className="ah-field__label">{t("my.lens.rebuildHand")}</span>
          <input className="ah-input ah-input--exact" inputMode="numeric" autoComplete="off" data-testid={TID.my.rebuildHand} value={number} onChange={(event) => setNumber(event.target.value)} />
        </label>
        <QuietButton type="submit" className="self-start" data-testid={TID.my.rebuildSubmit} disabled={state.status === "searching"}>
          {t("my.lens.rebuildGo")}
        </QuietButton>
      </form>
      {state.status === "searching" ? <Loading>{t("my.lens.rebuildSearching", { max: String(MATCH_ROOT_MAX_N) })}</Loading> : null}
      {state.status === "error" ? (
        <p className="ah-label m-0" role="status" data-testid={TID.my.rebuildError} data-value={state.id}>
          {t(state.id, state.values)}
        </p>
      ) : null}
      {state.status === "done" ? (
        <div className="flex flex-col gap-2" data-testid={TID.my.rebuildResult} data-value={state.address}>
          <p className="m-0 font-semibold">{t("my.lens.rebuildDone", { id: state.handId.toString(), n: String(state.n) })}</p>
          <Mark kind="checked" />
          <CopyRow value={state.address} />
          <p className="ah-label m-0">{t("my.lens.rebuildWhy")}</p>
          {state.kept ? <p className="ah-label ah-label--dim m-0">{t("my.lens.rebuildKept")}</p> : null}
          <a href={state.address} className="ah-quiet ah-quiet--compact self-start" data-testid={TID.my.rebuildOpen}>
            {t("my.lens.rebuildOpen")}
          </a>
        </div>
      ) : null}
    </div>
  );
}
