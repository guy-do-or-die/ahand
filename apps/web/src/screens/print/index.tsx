import { getHandFor, handLogsAt, readDescription, receiptOf, type OpenedAddress, type ReceiptRow } from "@ahand/sdk";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { Address } from "viem";
import { isListed, otherNetwork, useDecimals } from "../hand/useHeld";

import { CLIENTS, clientOf, useChainStatus, useHand, useNow } from "../../chain";
import { config } from "../../config";
import { t, useLang } from "../../i18n";
import { usePlace } from "../../router";
import { rememberText, useOpened } from "../../store/memory";
import { TID } from "../../testids";
import { CopyRow, HandCard, handDescriptionOf, Disclose, ErrorBand, Qr, QuietButton, ReceiptTable, ActButton, day, money, qrOf, type QrCode, Title, Loading } from "../../ui";
import { Logo } from "../../ui/Logo";
import { CODE_MM, DPI_FOR_THREE_DOTS, MIN_MODULE_MM, moduleMm, offered, type Format } from "./fit";
import { closingOf, namesHand, paperDate } from "./head";
import { NotPrintable, openHeldLink, passportAddress, peekHeld, printableOf, receiptOfSearch, type Printable } from "./link";
import { LINK_OPTIONS } from "../../chain/paths";
import { notShown, SITE_NAME } from "../../not-shown";
import { notShownFailure, type Failure } from "../hand/held";
import { Refused } from "../hand/Refused";

/**
 * /print. The link this tab holds is re-encoded bare, with
 * everything inside, in digits, and the code's real version decides what is offered: the
 * 85 × 55 mm tag and the A6 card each only when their code keeps a module of at least 0.40 mm
 * (fit.ts). Otherwise: "Too dense to print small. Show it on a screen."
 *
 * `/print?receipt=<chain>/<hand>` prints a closed Hand's receipt instead: a head (the Hand's
 * number, the question when this tab holds the Hand's own link, how and when it closed, in which
 * block, and who asked), the table from Core's events, a code leading to the passport, and the
 * command that checks it from a clone.
 *
 * The page prints through design/print.css: only the chosen sheet, in ink on white, on a page of
 * its own size. Nothing here stores, logs or sends the link.
 */

const CORE: Address = config.cores.canonical ?? config.cores.trusted[0]!.core;
const getHand = getHandFor(CLIENTS, config.cores.trusted);
const RPC = config.chain.rpcUrls[0] ?? "$RPC";

type Prepared =
  | { status: "checking" }
  | { status: "ready"; opened: OpenedAddress; printable: Printable; code: QrCode }
  | { status: "failed"; id: string }
  /** A Hand the site does not show (not-shown.ts): nothing is printed, and it is said in the Hand view's words. */
  | { status: "refused"; failure: Failure };



export default function PrintScreen() {
  const place = usePlace();
  const receipt = receiptOfSearch(place.search ?? "");
  if (receipt) return <ReceiptPrint chainId={receipt.chainId} handId={receipt.handId} />;
  return <LinkPrint />;
}

/* ──────────────────────────────────────────────────── a link on paper */

function LinkPrint() {
  const held = useOpened();
  const [prepared, setPrepared] = useState<Prepared>({ status: "checking" });
  const key = held ? `${held.before}#${held.fragment}` : undefined;

  useEffect(() => {
    if (!held) return;
    let live = true;
    setPrepared({ status: "checking" });
    (async (): Promise<Prepared> => {
      // Refused by the number the link names, before it is opened: its words are not read.
      const head = peekHeld(held.fragment, LINK_OPTIONS);
      if (head && notShown(head)) return { status: "refused", failure: notShownFailure({ chainId: head.chainId, core: head.core, handId: head.handId }, SITE_NAME) };
      const opened = await openHeldLink(held, getHand, LINK_OPTIONS);
      const printable = await printableOf(opened, config.site, LINK_OPTIONS);
      return { status: "ready", opened, printable, code: qrOf(printable.address, 40) };
    })().then(
      (next) => live && setPrepared(next),
      (error: unknown) => {
        if (!live) return;
        const failure = otherNetwork(error, held);
        setPrepared(failure ? { status: "refused", failure } : { status: "failed", id: error instanceof NotPrintable ? "print.notLive" : failureId(error) });
      },
    );
    return () => {
      live = false;
    };
  }, [key]); // `key` carries the held link

  return (
    <Frame>
      <Head title={t("print.title")} lead={t("print.lead")} />
      {!held ? (
        <Paste />
      ) : prepared.status === "checking" ? (
        <Loading holds>{t("print.checking")}</Loading>
      ) : prepared.status === "failed" ? (
        <ErrorBand what={t(prepared.id)} />
      ) : prepared.status === "refused" ? (
        <Refused failure={prepared.failure} />
      ) : (
        <Sheets ready={prepared} />
      )}
    </Frame>
  );
}

/** A LinkError's or the network's sentence; anything else is said as unknown. */
function failureId(error: unknown): string {
  const named = error as { name?: string; code?: string };
  if (named?.name === "LinkError" && named.code) return `link.${named.code}`;
  if (named?.name === "UntrustedCore") return "link.untrusted";
  return "common.time.offline";
}

function Paste() {
  const [text, setText] = useState("");
  return (
    <div className="flex flex-col gap-3">
      <p className="ah-label m-0">{t("print.none")}</p>
      <div className="ah-field">
        <label htmlFor="print-paste" className="ah-field__label">
          {t("print.paste.label")}
        </label>
        <textarea id="print-paste" data-testid={TID.print.paste} className="ah-input" rows={3} value={text} onChange={(event) => setText(event.target.value)} />
      </div>
      <ActButton data-testid={TID.print.open} disabled={text.trim() === ""} onClick={() => rememberText(text, "paste")}>
        {t("print.paste.open")}
      </ActButton>
    </div>
  );
}

function Sheets({ ready }: { ready: Extract<Prepared, { status: "ready" }> }) {
  const { opened, printable, code } = ready;
  const lang = useLang();
  const formats = offered(code.version === undefined ? undefined : code.side);
  const [format, setFormat] = useState<Format | undefined>(formats[0]);
  const chosen = format && formats.includes(format) ? format : formats[0];
  const now = useNow();
  const read = useHand(opened.head.core, opened.hand.handId, opened.head.chainId);
  const view = read.data?.coreHand;
  const decimals = useDecimals(view?.token);
  const digits = printable.address.length - printable.address.indexOf("#") - 1;

  return (
    <div className="flex flex-col gap-5">
      {formats.length > 0 ? (
        <div className="flex flex-col gap-2">
          <span className="ah-field__label">{t("print.format")}</span>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("print.format")}>
            {formats.map((item) => (
              <button key={item} type="button" role="radio" aria-checked={item === chosen} data-value={item} className={`ah-chip${item === chosen ? " ah-chip--selected" : ""}`} onClick={() => setFormat(item)}>
                {t(`print.format.${item}`)}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {!formats.includes("tag") ? (
        <div className="flex flex-col gap-3" data-testid={TID.print.tooDense} data-version={code.version ?? ""}>
          <p className="m-0 text-[length:var(--fs-body-lg)] font-semibold">{t("print.tooDense")}</p>
          {formats.length === 0 ? (
            <div className="flex flex-col gap-2">
              <span className="ah-field__label">{t("print.onScreen")}</span>
              <Qr value={printable.address} />
            </div>
          ) : null}
        </div>
      ) : null}

      {chosen === "tag" ? (
        <Sheet format="tag" testId={TID.print.tag} version={code.version!}>
          <div className="ah-print-tag">
            <Framed code={code} format="tag" />
            {/* A reason to scan: what is asked, in the raiser's own words, and the reward. Then what
                scanning does, and whose paper this is. */}
            <div className="ah-print-tag__words">
              <div className="ah-print-tag__ask">
                <p className="ah-print-tag__title">{printable.description.status === "attached" && printable.description.title ? printable.description.title : t("print.noWords")}</p>
                {view && decimals !== undefined && view.reward > 0n ? <p className="ah-print-tag__reward">{t("print.reward", { amount: money(view.reward, decimals, lang) })}</p> : null}
              </div>
              <p className="ah-print-tag__scan">{t("print.scan")}</p>
            </div>
          </div>
        </Sheet>
      ) : null}

      {chosen === "card" ? (
        <Sheet format="card" testId={TID.print.card} version={code.version!}>
          <div className="ah-print-card">
            {view && decimals !== undefined ? (
              <HandCard
                state={now && read.data?.state !== "missing" ? read.data?.state : undefined}
                description={handDescriptionOf(printable.description)}
                reward={view.reward}
                decimals={decimals}
                listed={isListed(view.token)}
                expiry={view.expiry}
                claimBps={opened.end.claimBps}
                raiser={view.raiser}
                handId={opened.hand.handId}
              />
            ) : null}
            <div className="ah-print-card__code">
              <Framed code={code} format="card" />
              <p className="ah-print-card__scan">{t("print.scan")}</p>
            </div>
          </div>
        </Sheet>
      ) : null}

      {chosen ? (
        <div className="flex flex-col gap-2">
          <ActButton data-testid={TID.print.go} onClick={() => window.print()}>
            {t("print.go")}
          </ActButton>
          <p className="ah-label ah-label--dim m-0">{t("print.secret")}</p>
        </div>
      ) : null}

      <Disclose label={t("print.how")}>
        <span className="ah-meta ah-meta--exact">
          {code.version !== undefined
            ? t("print.lens.code", { version: String(code.version), modules: String(code.modules), digits: String(digits), shakes: String(printable.shakes) })
            : `QR > v40 · ${digits} digits`}
        </span>
        <span className="ah-meta ah-meta--exact">{t("print.lens.rule", { min: MIN_MODULE_MM.toFixed(3), dpi: String(DPI_FOR_THREE_DOTS) })}</span>
        {code.version !== undefined ? (
          <>
            <span className="ah-meta ah-meta--exact">{t("print.lens.tag", { modules: String(code.modules), mm: moduleMm(code.side, CODE_MM.tag).toFixed(3) })}</span>
            <span className="ah-meta ah-meta--exact">{t("print.lens.card", { modules: String(code.modules), mm: moduleMm(code.side, CODE_MM.card).toFixed(3) })}</span>
          </>
        ) : null}
      </Disclose>
    </div>
  );
}

/** The code at its printed size: a plain SVG in millimetres, ink modules on white. */
function Code({ code, format, label }: { code: QrCode; format: Format | "receipt"; label?: string }) {
  const mm = format === "receipt" ? 40 : CODE_MM[format];
  return (
    <svg className="ah-print-code" viewBox={`0 0 ${code.side} ${code.side}`} style={{ width: `${mm}mm`, height: `${mm}mm` }} role="img" aria-label={label ?? `QR v${code.version}`} shapeRendering="crispEdges">
      <rect width={code.side} height={code.side} className="ah-print-code__ground" />
      <path d={code.path} className="ah-print-code__ink" />
    </svg>
  );
}

/**
 * The code as aHand's own: the lockup stands under it, with no frame. It lies outside the code's
 * quiet zone (the code's drawing carries its four quiet modules itself), so nothing here touches
 * what a camera reads: the code keeps its size and its lowest error-correction level, which is
 * what lets it fit the tag.
 */
function Framed({ code, format }: { code: QrCode; format: Format }) {
  return (
    <div className="ah-print-codeframe">
      <Code code={code} format={format} />
      <Logo size={format === "tag" ? 12 : 15} />
    </div>
  );
}

/** One sheet: what print.css prints alone, on a page of its own size, ink on white in every theme. */
function Sheet({ format, testId, version, children }: { format: Format | "receipt"; testId: string; version?: number; children: ReactNode }) {
  return (
    <div className="ah-print-frame">
      <div className={`ah-print-sheet ah-print-sheet--${format}`} data-theme="light" data-print-target="" data-format={format} data-testid={testId} {...(version !== undefined ? { "data-version": version } : {})}>
        {children}
      </div>
    </div>
  );
}

/* ──────────────────────────────────────────────────── the receipt */

/**
 * The question, from the link this tab holds when it names this very Hand and its words arrived
 * whole and match the dataHash Core keeps. The receipt's address carries no words of its own.
 */
function useQuestion(chainId: number, handId: bigint): string | undefined {
  const held = useOpened();
  // A Hand the site does not show keeps its receipt, which is money, and loses its question, which is its words.
  const named = held && !notShown({ chainId, core: CORE, handId }) ? namesHand(peekHeld(held.fragment, LINK_OPTIONS), chainId, CORE, handId) : false;
  const key = held && named ? `${held.before}#${held.fragment}` : undefined;
  const [read, setRead] = useState<{ key?: string; title?: string }>({});
  useEffect(() => {
    if (!held || !key) return;
    let live = true;
    openHeldLink(held, getHand, LINK_OPTIONS).then(
      (opened) => {
        const description = readDescription(opened);
        if (live) setRead({ key, ...(description.status === "attached" && description.title ? { title: description.title } : {}) });
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [key]); // `key` carries the held link
  return key && read.key === key ? read.title : undefined;
}

function ReceiptPrint({ chainId, handId }: { chainId: number; handId: bigint }) {
  const lang = useLang();
  const known = chainId === config.chain.id;
  const question = useQuestion(chainId, handId);
  const read = useHand(known ? CORE : undefined, known ? handId : undefined);
  const { offline } = useChainStatus();
  const view = read.data?.coreHand;
  const state = read.data?.state;
  const decimals = useDecimals(view?.token);
  const [rows, setRows] = useState<ReceiptRow[]>();
  const closedAt = view?.closedAt ?? 0;

  useEffect(() => {
    if (!known || closedAt === 0) return;
    let live = true;
    handLogsAt(clientOf(chainId), CORE, handId, closedAt).then(
      (logs) => live && setRows(receiptOf(logs).rows),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [known, chainId, handId, closedAt]);

  const passport = passportAddress(config.site, { chainId, core: CORE, handId }, { siteChain: config.chain.id, canonical: config.cores.canonical });
  const code = useMemo(() => qrOf(passport, 40), [passport]);
  const verify = `bun tools/ahand.ts verify --rpc ${RPC} --core ${CORE} ${handId}`;
  const closing = rows ? closingOf(rows) : undefined;

  return (
    <Frame>
      <Head title={t("print.receipt.title")} lead={t("print.receipt.lead")} />
      {!known ? (
        <ErrorBand what={t("print.receipt.unknown")} />
      ) : !view || decimals === undefined ? (
        read.error ? <p className="ah-label m-0">{t("common.time.offline")}</p> : <Loading holds={read.loading && !offline}>{t("print.checking")}</Loading>
      ) : state !== "thanked" && state !== "refunded" ? (
        <p className="ah-label m-0">{state === "missing" ? t("core.NotRaised") : t("print.receipt.open")}</p>
      ) : (
        <>
          <Sheet format="receipt" testId={TID.print.receipt}>
            <div className="ah-print-receipt">
              <header className="ah-print-receipt__header" data-testid={TID.print.header} data-closing={closing?.how ?? ""}>
                <h2 className="ah-print-receipt__title">{t("print.header", { id: handId.toString() })}</h2>
                {question ? <p className="ah-print-receipt__question">{question}</p> : null}
                {closing ? (
                  <p className="ah-print-receipt__when">
                    {t(`print.closed.${closing.how}`, { date: paperDate(closedAt, (at) => day(at, lang)), block: closing.block.toString() })}
                  </p>
                ) : null}
                <p className="ah-print-receipt__asker">{t("print.raiser", { who: view.raiser })}</p>
                <p className="ah-print-receipt__head">
                  {t("print.receipt.mark", { chain: chainId })} · CORE <span className="normal-case">{CORE}</span>
                </p>
              </header>
              {rows ? <ReceiptTable rows={rows} decimals={decimals} listed={isListed(view?.token)} /> : <Loading>{t("print.checking")}</Loading>}
              <div className="ah-print-receipt__foot">
                <Code code={code} format="receipt" label={passport} />
                <div className="flex min-w-0 flex-col gap-2">
                  <p className="m-0 font-semibold">{t("print.receipt.scan")}</p>
                  <p className="ah-meta ah-meta--exact m-0 break-all normal-case">{passport}</p>
                  <p className="ah-label m-0">{t("print.receipt.verify")}</p>
                  <p className="ah-meta ah-meta--exact m-0 break-all normal-case" data-testid={TID.print.verify}>
                    {verify}
                  </p>
                </div>
              </div>
            </div>
          </Sheet>
          {question ? null : <p className="ah-label ah-label--dim m-0">{t("print.question.none")}</p>}
          <CopyRow value={verify} />
          <ActButton data-testid={TID.print.go} onClick={() => window.print()}>
            {t("print.go")}
          </ActButton>
        </>
      )}
    </Frame>
  );
}

/* ──────────────────────────────────────────────────── frame */

function Head({ title, lead }: { title: string; lead: string }) {
  return (
    <div className="flex flex-col gap-2">
      <Title>{title}</Title>
      <p className="ah-label m-0">{lead}</p>
    </div>
  );
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <section className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-6 py-10 md:px-10" data-screen="print">
      {children}
    </section>
  );
}
