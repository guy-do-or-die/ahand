import type { PublicRule } from "@ahand/sdk";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { isAddressEqual, type Address, type Hex } from "viem";

import { useHand, useNow } from "../../chain";
import { pathOfHand } from "../../chain/paths";
import { config, explorerUrl } from "../../config";
import { t, useLang } from "../../i18n";
import { useHoldsLink } from "../../link-carry";
import { navigate, usePlace } from "../../router";
import type { ScreenProps } from "../../routes";
import { rememberText, useOpened } from "../../store/memory";
import { Addr, Chat, ChatBox, CopyRow, ErrorBand, MetaLine, SwipeButton, minute, useLens, type ChatLine } from "../../ui";
import { useTypedSigner, useWallet } from "../../wallet";
import { MAX_WORDS } from "../give/flow";
import { coreOn } from "../my/place";
import type { GuardTerms } from "./chain";
import { readsNames, type ModRecords } from "./endpoint";
import type { RoleGraph } from "./roles";
import type { Restart } from "./restarts";
import { CardsRefused, conflictingIdentity, droppedTotal, pickCommand, pickTypedData, publicOf, publicPartOf, revealKeyOf, ruleOfPart, sendPick, type Card, type Cards, type Status } from "./mod";
import { CheckList } from "./Checks";
import { cardPhrases, lensFacts, pickRefusalText, verdictText } from "./phrases";
import { GTID } from "./testids";
import { GO, isRefusal, useEndpoint, useInfo, useModRecords, useRestarts, useRoleGraph, usePaid, useGuard, useReveal, useMod, type Read, type Mod } from "./useGuarded";

/**
 * The asker's page of a guarded Hand, `/g/<hand>` (READER §8.2).
 *
 * Calm layer: whether answers are still taken, how many came, and only for the holder of the link's
 * key R the top answers ("Answer 5 · passed the check · …"), each with "Say thanks" (the owner's
 * Pick is how that thanks is signed); once Core paid, the answer's words, "the very answer you said
 * thanks for", and the conversation with the helper. Under the lens: whose key every body was checked
 * by, what the answers were sealed to, the fingerprint, copies, wrong guesses, how each was checked.
 *
 * Nothing here trusts the mod for anything it could lie about: K comes from the guard's terms
 * on the chain, every body must be K's for this Hand, the cards open only with R, and words show only
 * when they hash to the Give Core paid.
 */
export default function GuardedScreen({ params }: ScreenProps) {
  const place = usePlace();
  const records = useModRecords();
  const opened = useOpened();
  const linked = revealKeyOf(opened?.fragment);
  // `/g` alone is the live demo Hand mod.ahand.eth names (`ahand.demo`), with its published key.
  const demo = params.hand === undefined ? records?.demo : undefined;
  const chainId = demo ? demo.chainId : Number(params.chain ?? config.chain.id);
  const handId = demo ? demo.handId : BigInt(params.hand ?? "0");
  const r = demo ? (demo.r ?? linked) : linked;
  // The hand's public part the raise put beside R: the checks' own words, checked against the hand.
  const part = demo ? undefined : publicPartOf(opened?.fragment);
  useEffect(() => {
    if (params.hand === undefined) return;
    // `/g/<site chain>/<n>` is taken too (a printed link may name the chain); the page stands at one path.
    const canonical = `/g${pathOfHand({ chainId, handId }, { siteChain: config.chain.id, canonical: config.cores.canonical })}`;
    if (place.path !== canonical) navigate(canonical + place.search, { replace: true });
  }, [params.hand, place.path, place.search, chainId, handId]);
  // The key is carried across a social login's reload, as an opened link is (link-carry.ts).
  useHoldsLink(linked !== undefined);
  const base = useEndpoint(chainId, handId, modIn(place.search));
  const core = coreOn(chainId);

  let body: ReactNode;
  if (params.hand === undefined && !records) body = <p className="ah-meta m-0" role="status">{t("guarded.reading")}</p>;
  else if (params.hand === undefined && !demo) body = <p className="m-0 text-[length:var(--fs-body-md)]">{t("guarded.demo.none")}</p>;
  else if (!core) body = <ErrorBand what={t("guarded.missing")} />;
  else body = <Body chainId={chainId} core={core} handId={handId} r={r} part={part} base={base} records={records} demo={demo !== undefined} />;

  return (
    <section className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-6 pb-14 pt-8 md:px-10 md:pt-12" data-screen="guarded" data-testid={GTID.page}>
      <h1 className="m-0 text-[length:var(--fs-title-m)] font-extrabold leading-[1.06] tracking-[-0.03em] md:text-[length:var(--fs-title)]">{t(demo ? "guarded.demo.title" : "guarded.title")}</h1>
      {demo ? <p className="m-0 text-[length:var(--fs-body-md)]">{t("guarded.demo.body")}</p> : null}
      {body}
    </section>
  );
}

/** The mod's base URL a stand's link names in `?j=`; elsewhere the build pins it, or the Hand's ENS name says it. */
function modIn(search: string): string | undefined {
  const match = /[?&]j=([^&]*)/.exec(search);
  if (!match) return undefined;
  try {
    return decodeURIComponent(match[1]!);
  } catch {
    return undefined;
  }
}

function Body({ chainId, core, handId, r, part, base: endpoint, records, demo }: { chainId: number; core: Address; handId: bigint; r?: Hex; part?: string; base: string | null | undefined; records?: ModRecords; demo: boolean }) {
  const base = endpoint ?? undefined;
  const hand = useHand(core, handId, chainId);
  const read = hand.data?.hand;
  const rule = useMemo(() => (read ? ruleOfPart(part, read) : undefined), [part, read?.dataHash]);
  const raiser = hand.data?.hand.raiser;
  const guard = useGuard(chainId, raiser, handId);
  const state = hand.data?.state;
  const closed = state === "thanked" || state === "refunded";
  const terms = guard.state === "ok" ? guard.value : undefined;
  const mod = useMod(base, terms?.modKey, r, { chainId, handId }, closed);
  const paid = usePaid(chainId, core, handId, state === "thanked");
  // A mod that does not know the Hand has no cards either: Counters says why.
  const gone = mod?.status.state === "ok" && (!mod.status.value || mod.status.value.status === "unknown");

  if (hand.loading && !hand.data) return <p className="ah-meta m-0" role="status">{t("guarded.reading")}</p>;
  if (!hand.data) return <ErrorBand what={t(hand.error ? "guarded.unreachable" : "guarded.missing")} />;
  if (state === "missing") return <ErrorBand what={t("guarded.missing")} />;
  if (guard.state === "reading") return <p className="ah-meta m-0" role="status">{t("guarded.reading")}</p>;
  if (guard.state === "failed") return <ErrorBand what={t("guarded.unreachable")} />;
  if (!terms) return <ErrorBand what={t("guarded.notGuarded")} />;

  return (
    <>
      <StatusLine state={state} terms={terms} />
      <Counters mod={mod} base={endpoint} closed={closed} records={records} handId={handId} demo={demo} />
      {state === "thanked" ? (
        <Revealed chainId={chainId} core={core} handId={handId} r={r} paid={paid} pickTx={mod?.status.state === "ok" ? (mod.status.value?.outcome?.txHash ?? mod.status.value?.pick?.txHash) : undefined} />
      ) : (
        gone ? null : <Answers chainId={chainId} handId={handId} r={r} base={base} terms={terms} mod={mod} open={state === "open"} rule={rule} />
      )}
      <Lens chainId={chainId} handId={handId} terms={terms} r={r} base={base} mod={mod} paid={paid} />
    </>
  );
}

function StatusLine({ state, terms }: { state?: string; terms: GuardTerms }) {
  const lang = useLang();
  const now = useNow();
  let text: string;
  if (state === "thanked") text = t("guarded.paid");
  else if (state === "refunded") text = t("guarded.refunded");
  else if (state === "expired") text = t("guarded.expired");
  else if (now && now.timestamp >= terms.deadline) text = t("guarded.ended", { when: minute(terms.deadline, lang) });
  else text = t("guarded.open", { when: minute(terms.deadline, lang) });
  return (
    <p className="m-0 text-[length:var(--fs-body-lg)] font-semibold" data-testid={GTID.status} data-value={state}>
      {text}
    </p>
  );
}

function Counters({ mod, base, closed, records, handId, demo }: { mod?: Mod; base: string | null | undefined; closed: boolean; records?: ModRecords; handId: bigint; demo: boolean }) {
  if (base === undefined) return <p className="ah-meta m-0" role="status">{t("guarded.reading")}</p>;
  if (base === null) return closed ? null : <p className="ah-note m-0 rounded-[var(--r-control)] px-4 py-3">{t("guarded.mod.none")}</p>;
  const status = mod?.status;
  if (!status || status.state === "reading") return <p className="ah-meta m-0" role="status">{t("guarded.reading")}</p>;
  if (status.state === "failed") return <ModTrouble error={status.error} />;
  const value = status.value;
  // A mod that does not know the Hand (it restarted, or never took the rule) has nothing to count.
  if (!value || value.status === "unknown") {
    if (closed) return null;
    const live = records?.demo && records.demo.handId !== handId && !demo ? records.demo.handId : undefined;
    return (
      <div className="ah-note flex flex-col gap-2 rounded-[var(--r-control)] px-4 py-3" data-testid={GTID.trouble} data-value="unknown">
        <p className="m-0">{t("guarded.mod.gone")}</p>
        {live !== undefined ? (
          <a className="self-start font-semibold" href="/g" onClick={(event) => {
              event.preventDefault();
              navigate("/g");
            }}>
            {t("guarded.demo.live", { n: live.toString() })}
          </a>
        ) : null}
      </div>
    );
  }
  return (
    <div data-testid={GTID.counts} data-received={value.received} data-dropped={droppedTotal(value)}>
      <MetaLine text={t("guarded.received", { n: value.received })} />
    </div>
  );
}

function ModTrouble({ error }: { error: unknown }) {
  return (
    <p className="ah-note m-0 rounded-[var(--r-control)] px-4 py-3" role="status" data-testid={GTID.trouble} data-value={isRefusal(error) ? "refused" : "unreachable"}>
      {t(error instanceof CardsRefused && error.why === "not-yours" ? "guarded.notYours" : isRefusal(error) ? "guarded.mod.refused" : "guarded.mod.unreachable")}
    </p>
  );
}

type Picking = { state: "idle" } | { state: "asking"; giveHash: Hex } | { state: "sent"; giveHash: Hex; txHash: Hex } | { state: "refused"; giveHash: Hex; why: string } | { state: "elsewhere"; giveHash: Hex };

function Answers({ chainId, handId, r, base, terms, mod, open, rule }: { chainId: number; handId: bigint; r?: Hex; base?: string; terms: GuardTerms; mod?: Mod; open: boolean; rule?: PublicRule }) {
  const [picking, setPicking] = useState<Picking>({ state: "idle" });
  const wallet = useWallet();
  const signer = useTypedSigner();
  if (!r) return <p className="ah-note m-0 rounded-[var(--r-control)] px-4 py-3">{t("guarded.noKey")}</p>;
  const cards = mod?.cards;
  if (!cards || cards.state === "reading") return null;
  if (cards.state === "failed") return <ModTrouble error={cards.error} />;
  if (!cards.value || cards.value.cards.length === 0) return <p className="m-0 text-[length:var(--fs-body-md)]">{t("guarded.noCards")}</p>;
  const shown: Cards = cards.value;

  const owner = wallet.status === "connected" && wallet.address ? isAddressEqual(wallet.address, terms.owner) : false;

  const choose = async (card: Card) => {
    if (!owner || !base) {
      setPicking({ state: "elsewhere", giveHash: card.giveHash });
      return;
    }
    setPicking({ state: "asking", giveHash: card.giveHash });
    const typed = pickTypedData({ chainId, guard: terms.guard, handId, giveHash: card.giveHash, cardsHash: shown.cardsHash });
    const signed = await signer.sign(typed);
    if (!signed.ok) {
      setPicking({ state: "refused", giveHash: card.giveHash, why: signed.reason });
      return;
    }
    try {
      const answer = await sendPick(GO, base, terms.modKey, { chainId, handId, giveHash: card.giveHash, cardsHash: shown.cardsHash, sig: signed.signature });
      setPicking("txHash" in answer ? { state: "sent", giveHash: card.giveHash, txHash: answer.txHash } : { state: "refused", giveHash: card.giveHash, why: answer.refused });
    } catch {
      setPicking({ state: "refused", giveHash: card.giveHash, why: "unreachable" });
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <ul className="ah-hand-rows" data-testid={GTID.cards} data-cards-hash={shown.cardsHash}>
        {shown.cards.map((card) => (
          <CardRow key={card.giveHash} card={card} rule={rule}>
            {open && (picking.state !== "sent" || picking.giveHash === card.giveHash) ? <PickControl card={card} chainId={chainId} handId={handId} cardsHash={shown.cardsHash} picking={picking} owner={owner} onChoose={() => void choose(card)} /> : null}
          </CardRow>
        ))}
      </ul>
      {terms.modThanks && conflictingIdentity(shown.cards) ? (
        <p className="ah-meta m-0" data-testid={GTID.conflicting}>
          {t("guarded.award.conflicting")}
        </p>
      ) : null}
      {shown.more > 0 ? <p className="ah-meta m-0">{t("guarded.more", { n: shown.more })}</p> : null}
    </div>
  );
}

function CardRow({ card, rule, children }: { card: Card; rule?: PublicRule; children?: ReactNode }) {
  const lens = useLens();
  const phrases = cardPhrases(card, t);
  // The count of checks met is left out where each check of a checked card shows its own mark below: the same fact once. The lens keeps it.
  const counted = card.order > 0 && (lens || card.verdict !== "checked" || card.checks.length === 0) ? [verdictText(card, t)] : [];
  return (
    <li className="flex flex-col gap-2 py-4" data-testid={GTID.card} data-verdict={card.verdict} data-met={card.verdict === "checked" ? card.met : undefined} data-give-hash={card.giveHash}>
      <p className="m-0 text-[length:var(--fs-body-lg)] leading-snug">
        <span className="font-bold">{card.order > 0 ? t("guarded.card.title", { n: card.order }) : verdictText(card, t)}</span>
        {[...counted, ...phrases].map((phrase, index) => (
          <span key={index}>
            {" · "}
            {phrase}
          </span>
        ))}
      </p>
      {/* Each check in the raiser's own words where the page has the hand's rule, else by its number. */}
      <CheckList checks={card.checks} rule={rule} />
      {lens ? (
        <p className="ah-meta ah-meta--exact m-0 break-all">
          {[`giveHash ${card.giveHash}`, ...lensFacts(card, t), ...(card.receipt ? [`ACI ${card.receipt}`] : [])].join(" · ")}
        </p>
      ) : null}
      {children}
    </li>
  );
}

function PickControl({ card, chainId, handId, cardsHash, picking, owner, onChoose }: { card: Card; chainId: number; handId: bigint; cardsHash: Hex; picking: Picking; owner: boolean; onChoose: () => void }) {
  const mine = picking.state !== "idle" && picking.giveHash === card.giveHash;
  const busy = picking.state === "asking";
  return (
    // Room above the swipe, as under an answer in My hands: the hand rises out of the button into it.
    <div className="flex flex-col gap-3 pt-4">
      {picking.state === "sent" && mine ? (
        <p className="m-0 font-semibold" role="status" data-testid={GTID.picked}>
          {t("guarded.picked")}
        </p>
      ) : (
        // The app's own thank: the same swipe and hand as on /thank and an answer in My hands.
        <SwipeButton gesture="thank" variant="amber" className="w-full" data-testid={GTID.pick} disabled={busy} aria-busy={busy && mine ? true : undefined} onClick={onChoose}>
          {busy && mine ? t("guarded.picking") : t("my.answer.thank")}
        </SwipeButton>
      )}
      {mine && picking.state === "refused" ? <p className="ah-meta m-0" role="status">{pickRefusalText(picking.why, t)}</p> : null}
      {mine && picking.state === "elsewhere" ? (
        <div className="flex flex-col gap-2" data-testid={GTID.pickElsewhere}>
          <p className="m-0">{t(owner ? "guarded.mod.none" : "guarded.pickNotOwner")}</p>
          <CopyRow value={pickCommand({ chainId, handId, giveHash: card.giveHash, cardsHash })} />
        </div>
      ) : null}
    </div>
  );
}

/** The most characters a note to the helper takes: what a reply on /give takes. */
const MAX_NOTE = MAX_WORDS;

function Revealed({ chainId, core, handId, r, paid, pickTx }: { chainId: number; core: Address; handId: bigint; r?: Hex; paid?: Hex; pickTx?: Hex }) {
  const hand = useMemo(() => ({ chainId, core, handId }), [chainId, core, handId]);
  const { check, notes, send } = useReveal(r, hand, paid);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const explorer = pickTx ? explorerUrl("tx", pickTx) : undefined;
  const tippable = config.tip !== null && config.cores.canonical !== null && isAddressEqual(core, config.cores.canonical);
  if (!r) return <p className="ah-note m-0 rounded-[var(--r-control)] px-4 py-3">{t("guarded.noKey")}</p>;
  const fields = check?.ok ? Object.values(check.fields).filter(Boolean) : [];
  const lines: ChatLine[] = check?.ok
    ? [
        { id: check.giveHash, mine: false, text: check.text, ...(fields.length > 0 ? { note: fields.join(" · ") } : {}) },
        ...notes.map((note) => ({ id: note.id, mine: note.mine, text: note.text, ...(note.at !== undefined ? { at: note.at } : {}), ...(note.state ? { state: note.state } : {}) })),
      ]
    : [];
  const answer = async () => {
    const text = draft.trim();
    if (!text || !send) return;
    setBusy(true);
    setDraft("");
    await send(text);
    setBusy(false);
  };
  return (
    <div className="flex flex-col gap-3" data-testid={GTID.reveal} data-value={check ? (check.ok ? "match" : check.why) : "waiting"}>
      {!check ? <p className="ah-meta m-0" role="status">{t("guarded.reveal.waiting")}</p> : null}
      {check && !check.ok ? <p className="ah-note m-0 rounded-[var(--r-control)] px-4 py-3">{t("guarded.reveal.bad")}</p> : null}
      {check?.ok ? (
        <>
          <p className="m-0 font-semibold" data-testid={GTID.match}>
            {t("guarded.reveal.match")}
          </p>
          <Chat lines={lines} label={t("guarded.reveal.answer")} their={t("guarded.reveal.helper")} peer="giver" testId={GTID.words} replies={notes.filter((n) => !n.mine).length} />
          {send ? <ChatBox value={draft} onChange={setDraft} onSend={() => void answer()} label={t("guarded.reveal.reply")} maxLength={MAX_NOTE} busy={busy} inputTestId={GTID.replyInput} sendTestId={GTID.replySend} /> : null}
          {/* A tip, as on a closed answer in My hands: the paid Give's own link opens /tip, where AHandTip stands over this Core. */}
          {tippable ? (
            <div className="flex flex-col gap-3 pt-2">
              <SwipeButton
                gesture="tip"
                className="w-full"
                data-testid={GTID.tip}
                onClick={() => {
                  rememberText(check.giveLink, "handover");
                  navigate("/tip");
                }}
              >
                {t("my.answer.tip")}
              </SwipeButton>
              <p className="ah-meta m-0">{t("my.answer.tipWhy")}</p>
            </div>
          ) : null}
        </>
      ) : null}
      {explorer ? (
        <a className="ah-meta self-start" href={explorer} target="_blank" rel="noopener noreferrer">
          {t("guarded.reveal.explorer")}
        </a>
      ) : null}
    </div>
  );
}

/** Under the lens: whose key every body was checked by, what the cards were sealed to, the exact hashes. */
function Lens(props: { chainId: number; handId: bigint; terms: GuardTerms; r?: Hex; base?: string; mod?: Mod; paid?: Hex }) {
  return useLens() ? <LensFacts {...props} /> : null;
}

function LensFacts({ chainId, handId, terms, r, base, mod, paid }: { chainId: number; handId: bigint; terms: GuardTerms; r?: Hex; base?: string; mod?: Mod; paid?: Hex }) {
  const graph = useRoleGraph({ chainId, handId }, { asker: terms.owner, k: terms.modKey });
  const restarts = useRestarts(graph.state === "ok" ? graph.value?.resolver : undefined);
  const info = useInfo(base, terms.modKey);
  const status: Status | undefined = mod?.status.state === "ok" ? mod.status.value : undefined;
  const cards: Read<Cards | undefined> | undefined = mod?.cards;
  const opened = cards?.state === "ok" ? cards.value : undefined;
  return (
    <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 border-t border-[var(--ink-a10)] pt-4" data-testid={GTID.lens}>
      <Fact label={t("guarded.lens.mod")}>
        <Addr address={terms.modKey} full />
      </Fact>
      <Fact label={t("guarded.lens.checked")}>
        <span className="ah-meta ah-meta--exact">{t("guarded.lens.checkedBy", { hand: `${chainId}/${handId}` })}</span>
      </Fact>
      <Fact label={t("guarded.lens.guard")}>
        <Addr address={terms.guard} full />
      </Fact>
      <Fact label={t("guarded.lens.owner")}>
        <Addr address={terms.owner} full />
      </Fact>
      <Fact label={t("guarded.lens.rule")}>
        <span className="ah-meta ah-meta--exact break-all">{terms.ruleHash}</span>
      </Fact>
      {r ? (
        <Fact label={t("guarded.lens.sealed")}>
          <span className="ah-meta ah-meta--exact break-all">{t("guarded.lens.sealedTo", { r: publicOf(r), n: opened?.n ?? "…" })}</span>
        </Fact>
      ) : null}
      {opened ? (
        <Fact label="cardsHash">
          <span className="ah-meta ah-meta--exact break-all">{opened.cardsHash}</span>
        </Fact>
      ) : null}
      {opened ? (
        <Fact label="CardsPlain">
          <span className="ah-meta ah-meta--exact">{`failed ${opened.failed} · cantVerify ${opened.cantVerify} · wrongGuesses ${opened.wrongGuesses} · more ${opened.more}`}</span>
        </Fact>
      ) : null}
      {status ? (
        <Fact label={t("guarded.lens.dropped")}>
          <span className="ah-meta ah-meta--exact">{Object.entries(status.dropped).map(([reason, n]) => `${reason} ${n}`).join(" · ")}</span>
        </Fact>
      ) : null}
      {status?.ens ? (
        <Fact label="ENS">
          <span className="ah-meta ah-meta--exact break-all">{status.ens.name}</span>
        </Fact>
      ) : null}
      {paid ? (
        <Fact label={t("guarded.lens.fingerprint")}>
          <span className="ah-meta ah-meta--exact break-all">
            {paid} · {t("guarded.lens.fingerprintMatch", { hand: handId.toString() })}
          </span>
        </Fact>
      ) : null}
      {base ? (
        <Fact label={t("guarded.lens.endpoint")}>
          <span className="ah-meta ah-meta--exact break-all">{base}</span>
        </Fact>
      ) : null}
      {info ? (
        <Fact label={t("guarded.lens.host")}>
          {info.appId ? (
            <span className="ah-meta ah-meta--exact break-all">{t("guarded.lens.hostTee", { app: info.appId })}</span>
          ) : (
            <span className="ah-meta ah-meta--exact">{t(info.mode === "tee" ? "guarded.lens.hostTeeNoApp" : "guarded.lens.hostOperator")}</span>
          )}
        </Fact>
      ) : null}
      {/* A build that reads no name for the mod has no role graph and no restart log: neither row is drawn. */}
      {readsNames(config.guard) ? (
        <Fact label={t("guarded.lens.roles")}>
          <Roles graph={graph} />
        </Fact>
      ) : null}
      {restarts ? (
        <Fact label={t("guarded.lens.restarts")}>
          <Restarts restarts={restarts} k={terms.modKey} />
        </Fact>
      ) : null}
    </dl>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="ah-meta m-0">{label}</dt>
      <dd className="m-0 min-w-0">{children}</dd>
    </>
  );
}

/** Who holds which EAC role on the mod's name and the Hand's, one person to a line (READER §5.3). */
function Roles({ graph }: { graph: Read<RoleGraph | undefined> }) {
  if (graph.state === "reading") return <span className="ah-meta">{t("guarded.reading")}</span>;
  if (graph.state === "failed") return <span className="ah-meta">{t("guarded.lens.rolesFailed")}</span>;
  if (!graph.value) return <span className="ah-meta">{t("guarded.lens.rolesNone")}</span>;
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0" data-testid={GTID.roles}>
      {graph.value.rows.map((row) => (
        <li key={row.who} className="ah-meta ah-meta--exact m-0 break-all" data-who={row.who}>
          <span className="font-semibold">{row.who}</span> <Addr address={row.address} inline /> · {row.held.map((h) => `${h.where}: ${h.roles}`).join(" · ")}
        </li>
      ))}
    </ul>
  );
}

/** Each start of the mod `ahand.instance` records, newest first; the one this Hand's K names is marked. */
function Restarts({ restarts, k }: { restarts: Read<Restart[]>; k: Address }) {
  if (restarts.state === "reading") return <span className="ah-meta">{t("guarded.reading")}</span>;
  if (restarts.state === "failed" || restarts.value.length === 0) return <span className="ah-meta">{t("guarded.lens.restartsNone")}</span>;
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0" data-testid={GTID.restarts}>
      {restarts.value.map((restart) => (
        <li key={restart.tx} className="ah-meta ah-meta--exact m-0 break-all" data-serves={isAddressEqual(restart.k as Address, k) || undefined}>
          {t("guarded.lens.restart", { block: restart.block.toString(), boot: restart.boot, chain: config.chain.name, k: restart.k })}
          {isAddressEqual(restart.k as Address, k) ? ` · ${t("guarded.lens.restartThis")}` : ""}
        </li>
      ))}
    </ul>
  );
}
