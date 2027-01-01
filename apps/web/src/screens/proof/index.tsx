import { collectRecord, decodeCoreError, exportBundle, passportOf, readBetween, usdText, type BuildFacts, type Check, type CoreBuild, type HandRecord } from "@ahand/sdk";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { formatEther, getAddress, isAddressEqual, type Address } from "viem";

import { clientOf } from "../../chain";
import { config } from "../../config";
import { t } from "../../i18n";
import { placeThere } from "../../elsewhere";
import { usePlace } from "../../router";
import { OpenThere } from "../../shell/OpenThere";
import type { ScreenProps } from "../../routes";
import { TID } from "../../testids";
import { ProofPage, CopyRow, Disclose, ErrorBand, QuietButton, Source, addrsIn, useOpenOne, count, day, money, moneyExact, receiptAmounts, shortAddress, useLang, type Lang, Title, Tick, Chevron, Row, Rows, Loading } from "../../ui";
import { reproduceLine } from "../core/facts";
import {
  amountOfCheck,
  raiserShakeKeyOf,
  bundleLine,
  bundleName,
  markOf,
  notCheckableKeyOf,
  payeeOfCheck,
  payoutRowsOf,
  positionOf,
  sectionsOf,
  sentenceKeyOf,
  sourceLine,
  tallyOf,
  verdictOf,
  type Verdict,
  verifyLine,
} from "./model";
import { bundleExtra, ethShort, feeOf, moveFor, readPageFacts, sentLines, timeChecks, withoutCoreBuild, withPageChecks, type PageFacts, type Sent } from "./sent";
import "./proof.css";
import { OnExplorer } from "../../shell/OnExplorer";
import { handPath, chainOf } from "../../chain/paths";

/**
 * The passport `/<chain>/<hand>/proof`: the SDK's `collectRecord` reads the Hand once,
 * `passportOf` proves every fact from that record in this browser, and the checks stand as one
 * timeline in a fixed order. Each line: a sentence, one of the three marks from its source,
 * and the evidence (formula, inputs, expected, actual, the event or view with its block). A check
 * that cannot be made here says so in words and is never drawn as failed; a failed one is a
 * finding, in ink and words. Nothing here reads a clock or a link: the record holds no secret.
 *
 * Beside the SDK's record the page reads (sent.ts) how the closing was sent, the token's own
 * `Transfer` for each payout, and the times of the two blocks that carry the raise and the
 * closing, which give two more lines (`time.opened`, `time.closed`). The first line says that the
 * numbers it derives Core from come with this site, and its evidence carries the command that
 * rebuilds the code's hash from a clone.
 */

type Load =
  | { phase: "reading" }
  | { phase: "ready"; record: HandRecord; checks: Check[]; facts: PageFacts | undefined }
  | { phase: "bad"; what: "chain" | "core" | "missing" | "offline" };

/** How this site's Core was created: the passport derives Core's address from it, never from the record. */
const CORE_BUILD: CoreBuild | undefined = config.deployment
  ? { factory: config.deployment.factory, salt: config.deployment.salt, initcodeHash: config.deployment.initcodeHash }
  : undefined;
/** What the site served, kept with the record for whoever reads it. */
const BUILD: BuildFacts | undefined = config.deployment ? { commit: config.deployment.commit, dirty: config.deployment.dirty } : undefined;

/** The pause between two lines while they tick in; none under reduced motion. */
const TICK_MS = 110;

function reducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function coreOf(params: ScreenProps["params"]): Address | undefined {
  if (params.core) return getAddress(params.core);
  return config.cores.canonical ?? undefined;
}

function decimalsOf(record: HandRecord): number | undefined {
  return config.tokens.find((entry) => isAddressEqual(entry.address, record.coreHand.token))?.decimals;
}

/**
 * Whether the passport writes every digit: when the payout rows cut to cents would not add up
 * to their total, or a row is below a cent, as the receipt decides it.
 */
function exactOf(checks: readonly Check[], record: HandRecord, lang: Lang): boolean {
  const decimals = decimalsOf(record);
  if (decimals === undefined) return false;
  const rows = payoutRowsOf(checks);
  return receiptAmounts(rows, rows.reduce((sum, amount) => sum + amount, 0n), decimals, lang).exact;
}

function amountText(record: HandRecord, amount: bigint, lang: Lang, exact: boolean): string {
  const decimals = decimalsOf(record);
  if (decimals === undefined) return `${count(amount)}`;
  return exact ? moneyExact(amount, decimals, lang) : money(amount, decimals, lang);
}

function sentenceOf(check: Check, record: HandRecord, lang: Lang, exact: boolean): string {
  const position = positionOf(check.id);
  const amount = amountOfCheck(check);
  const payee = payeeOfCheck(check);
  return t(sentenceKeyOf(check), {
    n: position === undefined ? "" : String(position + 1),
    amount: amount === undefined ? "" : amountText(record, amount, lang, exact),
    who: payee ? shortAddress(payee) : "",
  });
}

/* ───────────────────────────────────────────────────────────── evidence ── */

/** What a check rests on beyond the block: the event or view it read, with its transaction and log. */
function sourceDetail(check: Check): string | undefined {
  const source = sourceLine(check.source);
  if (source.block === undefined) return undefined;
  return `${source.what}${source.tx ? ` · ${source.tx}` : ""}${source.logIndex !== undefined ? ` · ${t("proof.lens.log", { index: source.logIndex })}` : ""}`;
}

/**
 * What a line opens to: one source block (ui/Source.tsx). Its first line says in words where the
 * values come from; then the formula, what went into it, and what was expected and found, said
 * once when the two are the same.
 */
function Evidence({ id, check, children }: { id: string; check: Check; children?: ReactNode }) {
  const inputs = Object.entries(check.inputs);
  const source = sourceLine(check.source);
  const detail = sourceDetail(check);
  const same = check.expected === check.actual;
  return (
    <Source id={id} from={source.block === undefined ? "here" : "chain"} block={source.block} name={check.id}>
      <dl className="proof-evidence">
        {detail ? <dd>{detail}</dd> : null}
        {check.formula ? (
          <>
            <dt>{t("proof.lens.formula")}</dt>
            <dd>{check.formula}</dd>
          </>
        ) : null}
        {inputs.length > 0 ? (
          <>
            <dt>{t("proof.lens.inputs")}</dt>
            <dd>
              {inputs.map(([name, value]) => (
                <span key={name} className="block">
                  {name} = {value}
                </span>
              ))}
            </dd>
          </>
        ) : null}
        <dt>{t(same ? "proof.lens.same" : "proof.lens.expected")}</dt>
        <dd>{check.expected}</dd>
        {same ? null : (
          <>
            <dt>{t("proof.lens.actual")}</dt>
            <dd>{check.actual}</dd>
          </>
        )}
        {children}
      </dl>
    </Source>
  );
}

/** The row under a line's sentence that opens its source: "How this was checked". */
function How({ source, testId }: { source: { id: string; open: boolean; toggle: () => void }; testId?: string }) {
  return (
    <button type="button" className="ah-disclose" aria-expanded={source.open} aria-controls={source.open ? source.id : undefined} data-testid={testId} onClick={source.toggle}>
      <span className="ah-disclose__toggle">{t("proof.lens.evidence")}</span>
    </button>
  );
}

/**
 * The back of the first line: the command that rebuilds the code's hash from a clone (the same
 * line /core prints), and the two code hashes read from the chain, as information (the
 * runtime hash is recorded, it is not the proof).
 */
function CoreEvidence({ facts }: { facts: PageFacts | undefined }) {
  const command = reproduceLine(config.deployment?.commit || undefined);
  return (
    <>
      <dt>{t("proof.core.reproduce")}</dt>
      <dd data-testid={TID.proof.coreCommand}>{command}</dd>
      <dd className="grid w-full grid-cols-[minmax(0,1fr)] pt-1">
        <CopyRow value={command} />
      </dd>
      <dt>{t("proof.core.codeInfo")}</dt>
      <dd data-testid={TID.proof.codeHashes} data-runtime={facts?.runtimeHash ?? ""} data-factory={facts?.factoryCodeHash ?? ""}>
        <span className="block break-all">
          {t("proof.lens.runtimeHash")} = {facts?.runtimeHash ?? t("proof.lens.noCode")}
        </span>
        <span className="block break-all">
          {t("proof.lens.factoryHash")} = {facts?.factoryCodeHash ?? t("proof.lens.noCode")}
        </span>
      </dd>
    </>
  );
}

/* ─────────────────────────────────────────────── how the closing was sent ── */

/**
 * The closing transaction, as information beside the checks: who sent it, in which block, what
 * it cost them; its exact fields behind the disclosure. Money is read at the dated price
 * snapshot of the configuration, and says so.
 */
function SentLine({ sent, record, refunded, shown, lang }: { sent: Sent | undefined; record: HandRecord; refunded: boolean; shown: boolean; lang: Lang }) {
  const how = useOpenOne();
  if (!shown) return null;
  if (!sent) {
    return (
      <li className="proof-line proof-line--info" data-testid={TID.proof.sent} data-state="none">
        <p className="proof-nc">{t("proof.sent.none")}</p>
      </li>
    );
  }
  const fee = feeOf(sent);
  const point = (text: string) => (lang === "ru" ? text.replace(".", ",") : text);
  const usd = usdText(Number(formatEther(fee)) * config.prices.ethUsd);
  // The snapshot's date is a calendar day; noon UTC keeps it the same day in every time zone.
  const date = day(Date.parse(`${config.prices.date}T12:00:00Z`) / 1000, lang, "UTC");
  return (
    <li className="proof-line proof-line--info" data-testid={TID.proof.sent} data-state="read" data-from={sent.from} data-gas={String(sent.gasUsed)} data-fee={String(fee)} data-tx={sent.hash}>
      <p className="proof-line__sentence">
        {addrsIn(t(refunded ? "proof.sent.refund" : "proof.sent.thank", { who: shortAddress(sent.from), block: count(sent.blockNumber), eth: point(ethShort(fee)), usd: point(usd), date }), [sent.from])}
      </p>
      <p className="proof-nc">{t("proof.sent.info")}</p>
      <div className="proof-line__marks">
        <How source={how} testId={TID.proof.how} />
        <OnExplorer tx={sent.hash} />
      </div>
      {how.open ? (
        <Source id={how.id} from="chain" block={sent.blockNumber} name="sent">
          <span className="proof-evidence">
            <span className="block">eth_getTransactionReceipt</span>
            {sentLines(sent, record).map((line) => (
              <span key={line} className="block">
                {line}
              </span>
            ))}
          </span>
        </Source>
      ) : null}
    </li>
  );
}

/* ─────────────────────────────────────────────────────────────── a line ── */

function Line({ check, record, facts, section, shown, lang, exact }: { check: Check; record: HandRecord; facts: PageFacts | undefined; section: number; shown: boolean; lang: Lang; exact: boolean }) {
  const how = useOpenOne();
  const verdict = verdictOf(check);
  const mark = markOf(check);
  const paid = check.id.startsWith("payout.") && check.actual.startsWith("Paid");
  const move = paid ? moveFor(check, record, facts?.sent) : undefined;
  const raiserShake = raiserShakeKeyOf(check, record.coreHand.raiser);
  return (
    <li
      className={`proof-line proof-line--${shown ? verdict : "pending"}`}
      data-testid={TID.proof.check}
      data-index={section}
      data-value={check.id}
      data-verdict={shown ? verdict : "pending"}
      data-mark={mark}
      aria-busy={!shown}
    >
      <p className="proof-line__sentence">{addrsIn(sentenceOf(check, record, lang, exact), [payeeOfCheck(check)])}</p>
      {raiserShake ? (
        <p className="ah-note m-0" data-testid={TID.proof.raiserShake} data-value={check.id}>
          {t(raiserShake)}
        </p>
      ) : null}
      {shown && check.id === "core" && verdict !== "not-checkable" ? (
        <p className="proof-nc" data-testid={TID.proof.coreCaveat}>
          {t("proof.core.caveat")}
        </p>
      ) : null}
      {shown ? (
        <>
          {verdict === "not-checkable" ? (
            <p className="proof-nc">
              {t("proof.nc")}. {t(notCheckableKeyOf(check))}
            </p>
          ) : null}
          {verdict === "fail" ? (
            <div className="proof-finding" role="note">
              <p className="m-0">{t("proof.finding", { expected: check.expected, actual: check.actual })}</p>
            </div>
          ) : null}
          {check.id === "give-hash" && verdict === "ok" ? (
            <p className="proof-nc" data-testid={TID.proof.givehashMatches}>
              {t("proof.giveHashMatches")}
            </p>
          ) : null}
          {paid && facts?.sent ? (
            <div className="proof-move" data-testid={TID.proof.move} data-found={String(move !== undefined)} data-log={move ? move.logIndex : ""} data-to={move?.to ?? ""} data-amount={move ? String(move.amount) : ""}>
              {move ? (
                <>
                  <p className="m-0">{addrsIn(t("proof.move", { amount: amountText(record, move.amount, lang, exact), who: shortAddress(move.to) }), [move.to])}</p>
                  <span className="ah-meta ah-meta--exact">{addrsIn(t("proof.lens.move", { token: move.token, to: move.to, amount: String(move.amount), index: move.logIndex }), [move.token, move.to])}</span>
                </>
              ) : (
                <p className="m-0">{t("proof.move.none")}</p>
              )}
            </div>
          ) : null}
          <How source={how} testId={TID.proof.how} />
          {how.open ? (
            <Evidence id={how.id} check={check}>
              {check.id === "core" ? <CoreEvidence facts={facts} /> : null}
            </Evidence>
          ) : null}
        </>
      ) : (
        <span className="proof-line__wait ah-meta" aria-hidden="true">
          · · ·
        </span>
      )}
    </li>
  );
}

/**
 * One part of the passport: a row that says what the part is and, on the right, what its checks
 * came to, and opens to its lines when pressed. One part stands open at a time. The lines stay in
 * the document while the part is shut, so a check ticks in whether or not anyone is looking.
 */
function Part({ name, index, title, state, children }: { name: string; index: number; title: string; state: "pending" | Verdict; children: ReactNode }) {
  // Its lines tick in after it opens: the page keeps them in view as they come, until the reader moves it.
  const part = useOpenOne("part", { grows: true });
  return (
    <li className="proof-section" data-section={name} data-state={state}>
      <div className="proof-section__node" aria-hidden="true">
        {index}
      </div>
      <h2 className="proof-section__title">
        <button ref={part.headRef} type="button" className="proof-section__row" aria-expanded={part.open} aria-controls={part.id} data-testid={TID.proof.part} onClick={part.toggle}>
          <span>{title}</span>
          <span className="proof-section__state">
            {state === "pending" ? "· · ·" : state === "ok" ? (
              <>
                <Tick alone /> {t("proof.part.ok")}
              </>
            ) : state === "fail" ? t("proof.part.fail") : t("proof.part.nc")}
            <Chevron dir="down" />
          </span>
        </button>
      </h2>
      <ul id={part.id} className="proof-lines" hidden={!part.open}>
        {children}
      </ul>
    </li>
  );
}

/* ──────────────────────────────────────────────────────────── the screen ── */

/**
 * The passport is itself the proof a person came to see, so it is drawn the same whatever the lens
 * says (`ProofPage`): what the checks came to in one sentence, then each part as a shut row with
 * its own outcome, each line's source one press away. The calm view only keeps the way here out of
 * ordinary screens.
 */
export default function ProofScreen({ params }: ScreenProps) {
  return (
    <ProofPage>
      <ProofScreenBody params={params} />
    </ProofPage>
  );
}

function ProofScreenBody({ params }: ScreenProps) {
  const lang = useLang();
  const chainId = Number(params.chain);
  const { path } = usePlace();
  const handId = BigInt(params.hand ?? "0");
  const core = coreOf(params);
  const [load, setLoad] = useState<Load>({ phase: "reading" });
  const [shown, setShown] = useState(0);
  const [running, setRunning] = useState(false);
  const [readingBetween, setReadingBetween] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const trusted = core !== undefined && config.cores.trusted.some((entry) => entry.chainId === chainId && isAddressEqual(entry.core, core));

  /** Shows the lines one after another, in order; at once under reduced motion. */
  const tick = useCallback((total: number) => {
    if (timer.current) clearTimeout(timer.current);
    if (reducedMotion()) {
      setShown(total);
      return;
    }
    setShown(0);
    let at = 0;
    const next = () => {
      at += 1;
      setShown(at);
      if (at < total) timer.current = setTimeout(next, TICK_MS);
    };
    timer.current = setTimeout(next, TICK_MS);
  }, []);

  const prove = useCallback(
    async (record: HandRecord, facts: PageFacts | undefined) => {
      const passport = CORE_BUILD ? await passportOf(record, { coreBuild: CORE_BUILD }) : withoutCoreBuild(await passportOf(record));
      const checks = withPageChecks(passport, timeChecks(record, facts));
      setLoad({ phase: "ready", record, checks, facts });
      tick(checks.length);
    },
    [tick],
  );

  const run = useCallback(async () => {
    if (chainId !== config.chain.id) return setLoad({ phase: "bad", what: "chain" });
    if (!core || !trusted) return setLoad({ phase: "bad", what: "core" });
    setRunning(true);
    try {
      const client = clientOf(chainId);
      const record = await collectRecord(client, core, handId, BUILD ? { build: BUILD } : {});
      // The page's own reads never fail the passport: what could not be read is said on its line.
      const facts = await readPageFacts(client, record, CORE_BUILD?.factory).catch(() => undefined);
      await prove(record, facts);
    } catch (error) {
      setLoad({ phase: "bad", what: decodeCoreError(error)?.name === "NotRaised" ? "missing" : "offline" });
    } finally {
      setRunning(false);
    }
  }, [chainId, core, trusted, handId, prove]);

  useEffect(() => {
    void run();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
    // one read per Hand address
  }, [params.chain, params.core, params.hand]);

  const between = async (record: HandRecord, facts: PageFacts | undefined) => {
    setReadingBetween(true);
    try {
      await prove(await readBetween(clientOf(chainId), record), facts);
    } catch {
      setLoad({ phase: "bad", what: "offline" });
    } finally {
      setReadingBetween(false);
    }
  };

  const download = (record: HandRecord, facts: PageFacts | undefined) => {
    // The SDK's bundle, with what this page read beside it under `extra` (readBundle ignores it).
    const blob = new Blob([exportBundle({ ...record, extra: bundleExtra(facts) } as HandRecord)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = bundleName(record.chainId, record.handId);
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const there = placeThere(config.elsewhere, chainId, path);
  const handAt = handPath({ chainId: chainOf(params.chain), core: params.core, handId: params.hand ?? "0" });

  return (
    <section className="proof mx-auto flex w-full max-w-[720px] flex-col gap-6 px-6 py-10 md:px-10" data-screen="proof">
      <header className="flex flex-col gap-3">
        <Title>{t("proof.title")}</Title>
        <p className="m-0 text-[length:var(--fs-body-lg)] leading-snug">{t("proof.intro", { hand: params.hand ?? "" })}</p>
      </header>

      {load.phase === "reading" ? (
        <Loading holds>{t("proof.loading")}</Loading>
      ) : null}

      {load.phase === "bad" ? (
        <ErrorBand
          what={t(`proof.bad.${load.what}`)}
          {...(load.what === "offline" ? { kept: t("proof.bad.kept") } : {})}
          action={
            load.what === "offline" ? (
              <QuietButton compact onClick={() => void run()}>
                {t("proof.retry")}
              </QuietButton>
            ) : load.what === "chain" && there ? (
              <OpenThere address={there} />
            ) : undefined
          }
        />
      ) : null}

      {load.phase === "ready" ? <Passport chainId={chainId} load={load} shown={shown} lang={lang} running={running} readingBetween={readingBetween} onAgain={() => void run()} onBetween={between} onDownload={download} handPath={handAt} core={core!} /> : null}
    </section>
  );
}

function Passport({
  chainId,
  load,
  shown,
  lang,
  running,
  readingBetween,
  onAgain,
  onBetween,
  onDownload,
  handPath,
  core,
}: {
  chainId: number;
  load: Extract<Load, { phase: "ready" }>;
  shown: number;
  lang: Lang;
  running: boolean;
  readingBetween: boolean;
  onAgain: () => void;
  onBetween: (record: HandRecord, facts: PageFacts | undefined) => Promise<void>;
  onDownload: (record: HandRecord, facts: PageFacts | undefined) => void;
  handPath: string;
  core: Address;
}) {
  const { record, checks, facts } = load;
  const sections = sectionsOf(checks);
  const refunded = checks.some((check) => check.id === "refunded");
  // The line about how the closing was sent opens the part that holds the payouts.
  const sentIn = record.closingTx ? (refunded ? "back" : "payouts") : undefined;
  const tally = tallyOf(checks);
  const exact = exactOf(checks, record, lang);
  const done = shown >= checks.length;
  const commit = config.deployment?.commit || undefined;
  const rpc = config.chain.rpcUrls[0];
  let ordinal = 0;

  return (
    <>
      {done ? (
        <p className="proof-tally" role="status" aria-live="polite" data-testid={TID.proof.tally} data-done={true}>
          {[tally.fail > 0 ? t("proof.tally.fail", { n: tally.fail }) : "", t(tally.fail > 0 ? "proof.tally.okToo" : "proof.tally.ok", { n: tally.ok }), tally.notCheckable > 0 ? t("proof.tally.nc", { n: tally.notCheckable }) : ""].filter(Boolean).join(" ")}
        </p>
      ) : (
        <Loading className="proof-tally" data-testid={TID.proof.tally} data-done={false}>
          {t("proof.again.running")}
        </Loading>
      )}

      {record.between && !record.between.read ? (
        <div className="ah-note flex flex-col items-start gap-3">
          <span>{t("proof.between", { n: record.between.requests })}</span>
          <QuietButton compact data-testid={TID.proof.longRead} disabled={readingBetween} onClick={() => void onBetween(record, facts)}>
            {t("proof.between.go")}
          </QuietButton>
        </div>
      ) : null}

      <ol className="proof-timeline" aria-label={t("proof.title")}>
        {sections.map((section) => {
          const first = ordinal;
          const verdicts = section.checks.map(verdictOf);
          const state = first + section.checks.length > shown ? "pending" : verdicts.includes("fail") ? "fail" : verdicts.includes("not-checkable") ? "not-checkable" : "ok";
          return (
            <Part key={section.key} name={section.key} index={section.index} title={t(`proof.section.${section.key}`)} state={state}>
              {section.key === sentIn ? <SentLine sent={facts?.sent} record={record} refunded={refunded} shown={ordinal < shown} lang={lang} /> : null}
              {section.checks.map((check) => {
                ordinal += 1;
                return <Line key={check.id} check={check} record={record} facts={facts} section={section.index} shown={ordinal <= shown} lang={lang} exact={exact} />;
              })}
            </Part>
          );
        })}
      </ol>

      {/* What can be done with the passport is a short list of quiet rows, never a row of equal
          buttons (docs/phone.md): the passport itself is what the page is for. */}
      <Rows label={t("proof.title")}>
        <Row label={t("proof.print")} testId={TID.proof.print} href={`/print?receipt=${record.chainId}/${record.handId}`} />
        <Row label={t("proof.openHand")} href={handPath} />
      </Rows>
      {/* Acts done here at once: quiet words on one line, not rows that read as leading on. */}
      <div className="flex flex-wrap gap-x-5">
        <QuietButton variant="text" data-testid={TID.proof.again} disabled={running || !done} onClick={onAgain}>
          {running || !done ? t("proof.again.running") : t("proof.again")}
        </QuietButton>
        <QuietButton variant="text" data-testid={TID.proof.download} onClick={() => onDownload(record, facts)}>
          {t("proof.download")}
        </QuietButton>
      </div>
      <p className="ah-label ah-label--dim m-0">{t("proof.download.note")}</p>
      <p className="ah-meta m-0" data-testid={TID.proof.meta}>
        {addrsIn(t("proof.meta", { chain: chainId, core: shortAddress(core), hand: record.handId.toString(), block: count(record.block) }), [core])}
      </p>

      <div data-testid={TID.proof.withoutSite} className="flex flex-col gap-3">
        <Disclose label={t("proof.withoutSite")}>
          <span className="ah-label m-0">{t("proof.withoutSite.body")}</span>
          {commit ? null : <span className="ah-label m-0">{t("proof.withoutSite.noCommit")}</span>}
          <div className="grid w-full grid-cols-[minmax(0,1fr)]">
            <CopyRow value={verifyLine({ ...(commit ? { commit } : {}), ...(rpc ? { rpc } : {}), core, handId: record.handId })} />
          </div>
          <code className="ah-meta ah-meta--exact break-all" data-testid={TID.proof.verifyLine}>
            {verifyLine({ ...(commit ? { commit } : {}), ...(rpc ? { rpc } : {}), core, handId: record.handId })}
          </code>
          <span className="ah-label m-0">{t("proof.withoutSite.bundle")}</span>
          <code className="ah-meta ah-meta--exact break-all">{bundleLine(record.chainId, record.handId, rpc)}</code>
        </Disclose>
      </div>
    </>
  );
}
