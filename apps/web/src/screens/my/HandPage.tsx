import { publicWhyKeys, readDescription, openAddress, whyKeysOf } from "@ahand/sdk";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { withInk } from "@ahand/card";
import { isAddressEqual, type Address, type Hex } from "viem";

import { clientOf, useChainStatus, useHand, useNow } from "../../chain";
import { config } from "../../config";
import { t } from "../../i18n";
import { navigate } from "../../router";
import { notShown } from "../../not-shown";
import { handKey, type HandRecord } from "../../store/db";
import { rememberText } from "../../store/memory";
import { TID } from "../../testids";
import { isListed, useDecimals } from "../hand/useHeld";
import { useCardInk } from "../../shell/card-ink";
import { showPerson } from "../../shell/person";
import { TellMe } from "../../shell/TellMe";
import { Comments } from "../hand/Comments";
import { RefundWaits, rewardStands, useReceipt, useRefund } from "../hand/Closed";
import { Refund } from "../hand/Refund";
import { Addr, castingOf, HandCard, handDescriptionOf, ErrorBand, LinkOut, Mark, OPENED, Proof, Row, Rows, shortAddress, useLens, type HandDescription, Loading, daysTo } from "../../ui";
import { calm, drawIn, reveal } from "../../ui/reveal";
import { LogInButton, useWallet } from "../../wallet";
import { handPath } from "../../chain/paths";
import { AskerDownRow } from "../down/entry";
import { RaiserDonate } from "../thank/Donate";
import { useThankedHash } from "../thank/thanked";
import { SectionStrip, usePinned } from "../../ui/SectionStrip";
import { useRaisedCopies, useRaisedRead } from "../../store/copies";
import { AnswerCard } from "./Answer";
import { HandElsewhere } from "./Elsewhere";
import { useAnswers, useInboxSight, useMyHand, useSecrets, giveHashOf } from "./hooks";
import { openOwnLines, readOf } from "./inbox";
import { answersLines, formatCode, secondsLeft, wantsCare } from "./logic";
import { GET_HAND, OPTIONS, SITE, coreOn, domainOn } from "./place";
import { codeOf } from "../raise/link";
import { describeKept, rebuildBare, rebuildWithWords, seedFitsRoot } from "./rebuild";
import { hasBook, replyNamed, type HandSecrets } from "./session";
import { sawSaid } from "./said";
import { watchKey } from "../../notify";
import { raiseSettled } from "../give/signed-reply";
import { ThankedReceipt } from "./Thanked";
import { CopyAsk } from "./CopyAsk";
import { Section, Title, UnlockBar, useComing, useOpensItself } from "./parts";

type Shown =
  | { status: "idle" | "building" }
  | { status: "ok"; address: string; qr?: string; words: "attached" | "mismatch" | "none" }
  | { status: "no"; id: string };

/**
 * Whether the raise is in the chain's safe block, asked again with each new block until it is.
 * Once true it stays true for this Hand and dataHash.
 */
function useRaiseSettled(core: Address | undefined, handId: bigint, chainId: number, dataHash: Hex | undefined): boolean {
  const now = useNow(chainId);
  const [settled, setSettled] = useState<string>();
  const key = core && dataHash ? `${chainId}:${core}:${handId}:${dataHash}` : undefined;
  useEffect(() => {
    if (!key || settled === key) return;
    let live = true;
    void raiseSettled(clientOf(chainId), core!, handId, dataHash!).then((yes) => live && yes && setSettled(key));
    return () => {
      live = false;
    };
  }, [key, now?.number, settled]);
  return key !== undefined && settled === key;
}

/** The answer opened on a Hand's page, by the Hand's key: in this tab's memory and nowhere else. */
const openedAnswers = new Map<string, string>();

/** /my/raised/<chain>/<hand>: one Hand of this device, its link again, and its answers. */
export default function HandPage({ chainId, handId }: { chainId: number; handId: bigint }) {
  const wallet = useWallet();
  const account = wallet.status === "connected" ? wallet.address : undefined;
  const core = coreOn(chainId);
  const key = core ? handKey(chainId, core, handId) : "";
  const stored = useMyHand(key);
  const record = stored.status === "ok" ? stored.value : undefined;
  const read = useHand(core, handId, chainId);
  const { offline } = useChainStatus(chainId);
  const now = useNow(chainId);
  const secrets = useSecrets(record, account, read.data?.coreHand.dataHash);
  // A reply is signed only once the raise is in the chain's safe block (give/signed-reply.ts).
  const safe = useRaiseSettled(core, handId, chainId, read.data?.coreHand.dataHash);
  const { reads: answers, settled } = useAnswers(record ? key : undefined, core ? { chainId, core, handId } : undefined, read.data?.state);
  // "Nothing has arrived yet." only after an unlocked read of the inbox; locked, it says locked.
  const opening = useOpensItself(account);
  const sight = useInboxSight(record, account, secrets, settled, opening);
  const lens = useLens();
  // Comments on this page are seen: the list says them new no more, and the next one may ring (notify.ts).
  const inboxSecret = secrets?.inbox?.secret;
  const onSeen = useCallback(
    (count: number, newest: string | undefined) => {
      if (!core || document.visibilityState !== "visible") return;
      void sawSaid({ chainId, core, handId: handId.toString() }, count);
      if (inboxSecret && newest) void watchKey("raiser", inboxSecret, { said: newest });
    },
    [chainId, core, handId, inboxSecret],
  );
  useRaisedCopies();
  const coming = useComing(account, useRaisedRead());
  // What the person wrote about this Hand on their other devices.
  useEffect(() => {
    if (core && inboxSecret) void openOwnLines({ chainId, core, handId: handId.toString() }, inboxSecret);
  }, [chainId, core, handId, inboxSecret]);
  // The long link once "Show the link again" has made it: the lens's evidence keeps it beside the number.
  const [long, setLong] = useState<string>();

  const view = read.data?.coreHand;
  const state = read.data?.state;
  // The account's own Hand that this device keeps nothing of.
  const elsewhere = stored.status === "ok" && !record && view !== undefined && account !== undefined && isAddressEqual(view.raiser, account);
  // Core takes neither a top-up nor a later date once a Hand is closed or its time is up: neither is offered then.
  const over = state !== undefined && state !== "open";
  const { held, reading: refundReading } = useRefund(chainId, core, view, state);
  // Its closing events are read only where Core holds something, and on the app's own chain, as the receipt is.
  const reward = rewardStands(held, useReceipt(core, handId, view?.closedAt ?? 0, (held ?? 0n) > 0n && chainId === config.chain.id));
  // Read from the token itself when the build does not list it; never a guess.
  const decimals = useDecimals(view?.token, chainId);
  const left = view ? secondsLeft(view.expiry, now?.timestamp) : undefined;
  const words = useCheckedWords(record, secrets, view?.dataHash);

  // The card speaks as the Hand, so it carries the words only once they are checked against what
  // the contract keeps (after the lock opens). Until then the device's own copy stands over the
  // card, said to be the device's; a copy that does not match is never shown as the Hand's.
  // A Hand the site does not show: its page keeps all that moves its money, and draws none of
  // its words, not even this device's own copy of them (not-shown.ts).
  const shown = !notShown({ chainId, ...(core ? { core } : {}), handId });
  const title = shown ? record?.title : undefined;
  const description: HandDescription = handDescriptionOf(shown && words === "attached" && record ? { status: "attached", title: record.title, ...(record.content !== undefined ? { content: record.content } : {}) } : undefined);
  const care = view && now && wantsCare(state, left) ? daysTo(now.timestamp, view.expiry) : undefined;
  // Once it ended, the words of the 👎 put on either side: by the dataHash of a public Hand, by the salt this device keeps of any other.
  const at = core ? { chainId, core, handId } : undefined;
  const whys = !over || !view || !at || !record ? undefined : record.mode === "public" ? publicWhyKeys(view.dataHash, at) : record.salt ? whyKeysOf("link", record.salt, at) : undefined;
  // Read down into the conversation, the Hand stays a press away: one line pinned over the window's
  // top while its card is out of view, as a messenger pins a message over a chat (docs/phone.md).
  const hand = usePinned();

  // Several answers are read by their first lines before any is opened: each stands as one row,
  // and the one pressed opens with its conversation and what can be done with it, one at a time,
  // so "Thank" stands once on the page however many answered. A lone answer is open: there is
  // nothing to compare it with. Which one was opened is kept for the tab, so the way back from
  // /thank finds it open.
  const cards = answers.filter((answer) => answer.judged?.verdict === "answer" || ((!answer.judged || answer.judged.verdict === "offline") && answer.record.accepted === true));
  const folds = cards.length > 1;
  const [openId, setOpenId] = useState<string | undefined>(() => openedAnswers.get(key));
  // Among several answers, the one the Hand was thanked for says so; what the Hand's card says of the rest is enough for a lone one.
  const thanked = useThankedHash(folds ? state : undefined, core, handId, chainId);
  const openAnswer = (id: string) => {
    openedAnswers.set(key, id);
    setOpenId(id);
  };
  // A lone answer stands open unpressed. Once the inbox was read in full, or as soon as anything in
  // the answer is used (its `onFocus`), it is the one opened, so the next answer to arrive
  // stands under it as a row and does not shut it while the raiser reads or types in it.
  const lone = cards.length === 1 ? cards[0]!.record.id : undefined;
  useEffect(() => {
    if (lone && sight === "read") openAnswer(lone);
  }, [lone, sight]);

  if (!core) return <HandElsewhere chainId={chainId} handId={handId} />;

  return (
    <div className="flex flex-col gap-8">
      {hand.pinned && title ? (
        <SectionStrip pinned label={t("give.nav.hand")} sections={[{ id: "hand", label: t("give.nav.hand"), value: title }]} current={undefined} onMove={hand.back} testId={TID.my.pinned} />
      ) : null}
      {/* 1. The Hand itself. Its card is the page's heading once its words are checked. */}
      <div ref={hand.ref} className="flex flex-col gap-3">
        {title && words !== "attached" ? (
          <div className="flex flex-col gap-2">
            <Title>{title}</Title>
            {record?.content ? <p className="m-0 text-[length:var(--fs-body-lg)]">{record.content}</p> : null}
            <p className="ah-label ah-label--dim m-0">{words === "mismatch" ? t("my.hand.wordsMismatch") : t(sight === "other" ? "my.hand.keptWords.only" : "my.hand.keptWords")}</p>
          </div>
        ) : null}
        {!title ? <Title>{t("my.added", { id: handId.toString() })}</Title> : null}
        {view && read.data && decimals !== undefined ? (
          <div data-testid={TID.hand.card}>
            <HandCard
              state={state === "missing" ? undefined : state}
              description={description}
              reward={view.reward}
              decimals={decimals}
              listed={isListed(view.token)}
              expiry={view.expiry}
              closedAt={view.closedAt}
              back={refundReading ? "reading" : reward === "back"}
              claimBps={view.minClaimBps}
              viewer="raiser"
              raiser={view.raiser}
              handId={handId}
              heading={description.status === "attached" ? "h1" : "h2"}
              {...(now ? { block: { number: now.number, timestamp: now.timestamp } } : {})}
            />
          </div>
        ) : (
          read.error ? <p className="ah-label m-0">{t("common.time.offline")}</p> : <Loading holds={read.loading && !offline}>{t("common.loading")}</Loading>
        )}
        {/* Past its end and still open: the reward goes back only when someone sends it, so the button is here as on the Hand's own page.
            The refund is sent on the app's own chain, so only a Hand on that chain gets it here. */}
        {view && core && state === "expired" && chainId === config.chain.id ? <Refund core={core} handId={handId} funded={view.reward > 0n} raiser={view.raiser} /> : null}
        {view && reward === "waits" ? (
          <p className="ah-note m-0" data-testid={TID.hand.refundWaits}>
            <RefundWaits raiser={view.raiser} />
          </p>
        ) : null}
        {/* Who got what, with the names the thanked answer came with. Read on the app's own chain, as on the Hand's own page. */}
        {view && state === "thanked" && decimals !== undefined && chainId === config.chain.id ? (
          <ThankedReceipt core={core} handId={handId} closedAt={view.closedAt} decimals={decimals} listed={isListed(view.token)} giveLinks={answers.map((answer) => answer.record.giveLink)} {...(record?.mode ? { mode: record.mode } : {})} />
        ) : null}
        {view && core ? (
          // The Hand's passport, where its record and receipt check themselves:
          // a way into the proof, so only under the lens.
          <Proof>
            <a href={`${handPath({ chainId, core, handId })}/proof`} className="ah-label inline-flex min-h-[44px] items-center self-start font-bold" data-testid={TID.my.proofLink}>
              {t("hand.proofLink")}
            </a>
          </Proof>
        ) : null}
      </div>

      {/* 2. The way in, only while it is needed: with nobody in, or with the Hand still locked. */}
      <div className="flex flex-col gap-4 empty:hidden">
        {sight === "other" ? (
          // Another account is in: its own lock is open and opens nothing here, so the page says
          // what the matter is and what to do, once.
          <div data-testid={TID.my.otherAccount}>
            <ErrorBand what={t("my.hand.otherAccount")} />
          </div>
        ) : (
          <>
            <LogInButton />
            {/* The account's own Hand raised elsewhere: its words may be in the copy these keys open. */}
            {record || elsewhere ? <UnlockBar account={account} /> : null}
            {account && (record || elsewhere) ? <CopyAsk /> : null}
          </>
        )}
      </div>

      {stored.status === "ok" && !record ? (
        elsewhere && coming === "copies" ? (
          <Loading>{t("common.loading")}</Loading>
        ) : elsewhere && coming === "keys" ? null : elsewhere ? (
          // The account's own Hand, raised elsewhere: the list leads here, so nothing is to be added by hand.
          <div className="flex flex-col gap-2" data-testid={TID.my.elsewhere}>
            <p className="m-0 font-semibold">{t("my.hand.elsewhere")}</p>
            <p className="ah-label ah-label--dim m-0">{t("my.hand.elsewhereWhy")}</p>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <p className="m-0 font-semibold">{t("my.hand.notHere")}</p>
            <p className="ah-label ah-label--dim m-0">{t("my.hand.notHereWhy")}</p>
          </div>
        )
      ) : null}

      {/* 3. What the page is for: the answers, each a conversation. */}
      {record && core ? (
        <Section rule label={t("my.answers.title")} testId={TID.my.answers} state={sight}>
          {answersLines(sight, answers.length, readOf(key)?.read ?? 0).map((line) => {
            const said = (
              line.id === "my.answers.reading" ? <Loading key={line.id}>{t(line.id)}</Loading> :
              <p className={line.id === "my.answers.listening" ? "ah-label ah-label--dim m-0" : "ah-label m-0"} key={line.id}>
                {t(line.id, line.values)}
                {/* How many relays carry the answers is the lens's, added after the same sentence. */}
                {line.id === "my.answers.listening" ? <Proof> {t("my.answers.relays", line.values)}</Proof> : null}
              </p>
            );
            // Once an answer stands under it, that the page still listens is not news: it is said while there is none (docs/phone.md).
            return line.id === "my.answers.listening" && answers.length > 0 ? null : said;
          })}
          {/* While the page is closed, this browser may tell the raiser instead (notify.ts). */}
          {sight === "read" && state === "open" ? <TellMe /> : null}
          {answers.map((answer) => (
            <AnswerCard
              key={answer.record.id}
              read={answer}
              shut={folds && answer.record.id !== openId}
              onOpen={() => openAnswer(answer.record.id)}
              handKey={key}
              ref_={{ chainId, core, handId: handId.toString() }}
              reward={view?.reward ?? 0n}
              {...(view ? { token: view.token, dataHash: view.dataHash } : {})}
              {...(record && secrets?.reply && replyNamed(record, secrets, view?.dataHash) ? { replySecret: secrets.reply.secret } : {})}
              settled={safe}
              decimals={decimals}
              listed={isListed(view?.token)}
              open={state === "open"}
              {...(view && thanked && thanked === giveHashOf(answer).toLowerCase() ? { thankedAt: view.closedAt } : {})}
              // Another account's own lock opens nothing here: to it the messages are locked, and said so.
              opening={opening && sight !== "other"}
              {...(secrets?.inbox ? { inboxSecret: secrets.inbox.secret } : {})}
            />
          ))}
        </Section>
      ) : null}

      {/* 4. What else can be done with the Hand, as a short list: none of it is the page's action. */}
      <Rows label={t("my.hand.more")}>
        {/* What everyone says of a public Hand: a row, for this page's work is the answers. The raiser writes as the raiser, so the field waits for the Hand's keys. */}
        {(record?.mode === "public" || whys) && core ? (
          <Comments
            row
            listed={record?.mode === "public"}
            {...(whys ? { whys } : {})}
            hand={{ chainId, core, handId: handId.toString() }}
            inbox={secrets?.inbox?.pub}
            raiser={secrets?.inbox ? { inboxSecret: secrets.inbox.secret, ...(secrets.post ? { post: secrets.post } : {}) } : undefined}
            silent={!secrets?.inbox}
            onSeen={onSeen}
            asker={view ? { account: view.raiser, onPerson: () => showPerson(view.raiser, { role: "raiser" }) } : undefined}
          />
        ) : null}
        {record && view ? <ShowLink record={record} secrets={secrets} rootKey={view.rootKey} chainId={chainId} core={core!} handId={handId} onShown={setLong} /> : null}
        {over ? null : <Row href={`/care${handPath({ chainId, handId })}`} label={t("my.addReward")} testId={TID.my.addReward} />}
        {view ? <AskerDownRow hand={{ chainId, handId }} state={state} token={view.token} reward={view.reward} expiry={view.expiry} closedAt={view.closedAt} /> : null}
        {over ? null : (
          <Row
            href={`/care${handPath({ chainId, handId })}`}
            label={t("my.keepOpen")}
            testId={TID.my.keepOpen}
            {...(care !== undefined ? { value: <span data-testid={TID.my.careBand}>{care === 0 ? t("my.left.underDay") : t("my.left.days", { n: care })}</span> } : {})}
          />
        )}
        {/* An answer handed over as a link is the way round a failed delivery; opening that link works by itself, so the row is the lens's. */}
        <Proof>
          <Row href="/thank" label={t("my.paste")} testId={TID.my.pasteAnswer} />
        </Proof>
        {/* Last, since it comes after its own reads: what already stands does not move for it. */}
        {view && core ? <RaiserDonate chainId={chainId} core={core} handId={handId} hand={view} state={state} /> : null}
      </Rows>

      {lens && record ? (
        <Section rule label={t("my.lens.title")}>
          {/* The way back that needs neither relays nor this site: the Hand's number and network (exit.html, ahand.sh and an
              explorer take them; Core's address stands in the footer) and, once shown, its long link, which the raiser holds
              already. A short link alone names neither without relays. */}
          <div className="flex flex-col gap-1" data-testid={TID.my.keep}>
            <p className="ah-meta ah-meta--exact m-0">
              {t("my.lens.handId", { id: handId.toString(), chain: String(chainId) })}
            </p>
            {long ? (
              <p className="ah-meta ah-meta--exact m-0 break-all" data-testid={TID.my.keepLong} data-value={long}>
                {long}
              </p>
            ) : null}
            <p className="ah-label ah-label--dim m-0">{t(long ? "my.lens.keep" : "my.lens.keepNumber")}</p>
          </div>
          {view ? <p className="ah-meta ah-meta--exact m-0">{t("my.lens.rootKey", { key: view.rootKey })}</p> : null}
          {secrets?.inbox ? <p className="ah-meta ah-meta--exact m-0 break-all">{t("my.lens.inbox", { key: secrets.inbox.pub })}</p> : null}
          {hasBook(record) ? (
            <p className="ah-meta ah-meta--exact m-0">
              {t("my.lens.code")}: {formatCode(record.book)} · n = {record.n}
            </p>
          ) : null}
          <p className="ah-meta ah-meta--exact m-0">
            raiser <Addr address={record.raiser} inline />
          </p>
        </Section>
      ) : null}
    </div>
  );
}

/**
 * Whether the words this device keeps are the Hand's own: they (with the inbox key) give the
 * dataHash Core keeps. Known only once the inbox key is known, so after unlocking.
 */
function useCheckedWords(record: HandRecord | undefined, secrets: HandSecrets | undefined, dataHash: Hex | undefined): "attached" | "mismatch" | "unknown" {
  return useMemo(() => {
    if (!record?.title || !secrets || !dataHash) return "unknown";
    const words = { mode: record.mode, title: record.title, ...(record.content !== undefined ? { content: record.content } : {}), ...(record.salt ? { salt: record.salt } : {}) };
    return describeKept(words, secrets.inbox?.pub, dataHash, secrets.reply?.address) ? "attached" : "mismatch";
  }, [record, secrets, dataHash]);
}

/**
 * "Show the link again": the first link, rebuilt from (book, n) and the kept words. The derived
 * key must be the root key Core keeps; if it is not, the screen says so plainly and shows nothing.
 * The link stays in this tab's memory (React state); it is never stored or logged.
 */
function ShowLink({
  record,
  secrets,
  rootKey,
  chainId,
  core,
  handId,
  onShown,
}: {
  record: HandRecord;
  secrets: HandSecrets | undefined;
  rootKey: Address;
  chainId: number;
  core: Address;
  handId: bigint;
  /** The long link, once it is made and checked here. */
  onShown?: (address: string) => void;
}) {
  const [built, setShown] = useState<Shown>({ status: "idle" });
  // The address as it is handed over: with this device's choice of the picture's ground in it (shell/card-ink.ts).
  const ink = useCardInk();
  const shown = useMemo<Shown>(() => (built.status === "ok" ? { ...built, address: withInk(built.address, ink) } : built), [built, ink]);
  // Shut again by a second press; opened by a press, the link is drawn in and brought into view (ui/reveal.ts).
  const [shut, setShut] = useState(false);
  const head = useRef<HTMLButtonElement>(null);
  const part = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  const partId = useId();
  const opened = built.status === "ok" && !shut;
  useLayoutEffect(() => {
    if (!opened || !pressed.current || !head.current || !part.current) return;
    pressed.current = false;
    drawIn(part.current);
    reveal(head.current, part.current, { smooth: !calm() });
  }, [opened]);
  const show = async () => {
    if (!secrets) return;
    if (!secrets.seed) return setShown({ status: "no", id: secrets.noSeed === "no-book" ? "my.link.noBook" : "my.link.copyDropped" });
    if (!seedFitsRoot(secrets.seed, rootKey)) return setShown({ status: "no", id: "my.link.keyBad" });
    setShown({ status: "building" });
    try {
      const hand = await GET_HAND({ chainId, core, handId });
      const domain = domainOn(chainId, core);
      const rebuilt = record.title
        ? await rebuildWithWords({
            domain,
            hand,
            seed: secrets.seed,
            ...(secrets.inbox ? { inbox: secrets.inbox.pub } : {}),
            ...(secrets.reply ? { reply: secrets.reply.address } : {}),
            words: { mode: record.mode, title: record.title, ...(record.content !== undefined ? { content: record.content } : {}), ...(record.salt ? { salt: record.salt } : {}) },
            site: SITE,
            options: OPTIONS,
          })
        : { address: await rebuildBare({ domain, hand, seed: secrets.seed, site: SITE, options: OPTIONS }), words: "none" as const };
      // Opened here as a reader would open it before it is shown.
      const opened = await openAddress(rebuilt.address, GET_HAND, OPTIONS);
      if (opened.hand.handId !== handId) throw new Error("the rebuilt link names another hand");
      const status = readDescription(opened).status;
      // What a code carries, written the way the raise wrote it (raise/link.ts); a link is shown without one if that fails.
      const code = await codeOf(opened, { domain, hand, seed: secrets.seed, site: SITE, options: OPTIONS }).catch(() => undefined);
      onShown?.(rebuilt.address);
      setShown({ status: "ok", address: rebuilt.address, ...(code ? { qr: code.qr } : {}), words: status === "attached" ? "attached" : rebuilt.words === "attached" ? "mismatch" : rebuilt.words });
    } catch {
      setShown({ status: "no", id: "common.time.offline" });
    }
  };

  if (!secrets) return <Row label={t("my.link.show")} testId={TID.my.showLink} expanded={false} disabled />;
  // The row opens the link under itself and a second press shuts it; built once, it opens again at once.
  const open = shown.status === "ok" && !shut;
  const press = () => {
    pressed.current = shown.status !== "ok" || shut;
    if (shown.status === "ok") setShut(!shut);
    else void show();
  };
  return (
    <div className={!open && shown.status !== "no" && !secrets.fromCopy ? "contents" : `${OPENED} flex flex-col gap-3`}>
      {secrets.fromCopy ? (
        <p className="ah-note m-0" data-testid={TID.my.lockedCopy}>
          {t("my.link.lockedHere")}
        </p>
      ) : null}
      <Row ref={head} label={t("my.link.show")} testId={TID.my.showLink} expanded={open} {...(open ? { controls: partId } : {})} disabled={shown.status === "building"} onPress={press} />
      {shown.status === "no" ? (
        <p className="ah-label m-0" role="status" data-testid={TID.my.linkRefused} data-value={shown.id}>
          {t(shown.id)}
        </p>
      ) : null}
      {open ? (
        <div ref={part} id={partId} className="flex flex-col gap-2" data-testid={TID.my.linkRow} data-value={shown.address} data-words={shown.words}>
          {/* The same block as on the screen a Hand goes up on: one drawing of a ready link. */}
          <LinkOut address={shown.address} {...(shown.qr ? { qr: shown.qr } : {})} line={shown.words === "attached" ? t("my.link.here") : t("my.link.bare")} casting={castingOf(record.mode)} copyTestId={TID.my.linkCopy}
            qrTestId={TID.my.linkQr}
            printTestId={TID.my.print}
            // /print takes the link from the tab's memory, as from the screen a Hand goes up on.
            onPrint={() => {
              rememberText(shown.address, "handover");
              navigate("/print");
            }}
          />
          <Proof>
            <div className="flex flex-wrap items-center gap-2">
              <Mark kind="checked" />
              <span className="ah-label ah-label--dim">{t("my.link.keyOk")}</span>
            </div>
          </Proof>
          {shown.words === "mismatch" ? <p className="ah-label ah-label--dim m-0">{t("my.hand.wordsMismatch")}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
