import { useEffect, useState, type FormEvent, type ReactNode } from "react";

import { useChainStatus } from "../../chain";
import { askOwnRpc } from "../../chain/own";
import { BUILT, config } from "../../config";
import { isCopy, keepOwnRpc, ownRpcProblem, readOwnRpc } from "../../config/own-rpc";
import { t, useLang } from "../../i18n";
import { TID } from "../../testids";
import { chainName } from "../../i18n/common/chain";
import { OnExplorer } from "../../shell/OnExplorer";
import { ActButton, ErrorBand, Proof, QuietButton, Title } from "../../ui";
import { privyMarked } from "../../wallet/privy-mark";
import { readServedBuild, type ServedBuild } from "../core/facts";

/**
 * "Do it without us": the app itself, to keep. One action, this very build as one file
 * (apps/web/pack.ts, ahand.html), and one line that says what it is for. Opened anywhere, it
 * thanks, sends back and takes out with no site of ours.
 *
 * A device that logs in by email is told at once that the copy cannot open that account: what a
 * person needs to act safely is never behind the lens.
 *
 * Under the lens stand the file's facts, how to check it and how to put it at an address, and the
 * ways that need no app at all: exit.html, one command over contracts/exit/ahand.sh, and a block
 * explorer's form field by field. The Core's address and the network close the page.
 *
 * A kept copy shows this screen too. It has nothing to download: it says that it is a copy, and,
 * opened from disk, that a crypto app in the browser cannot see a file. Under the lens it takes
 * the network address it reads first (config/own-rpc.ts) and gives the line that serves it.
 * Once the network has been silent in this visit, the address stands without the lens, under
 * the copy's own lines, and is not drawn under the lens a second time: a person who only has the
 * copy is not made to look for the one thing that lets them act (screens' failure lines link here,
 * shell/OtherNetwork.tsx). It stays there until the page loads again, and a field already
 * touched under the lens stays under it: it never moves while it is being typed in.
 */

const H2 = "m-0 text-[length:var(--fs-card-title-lg)] font-extrabold leading-[1.1] tracking-[-0.02em]";
/** One part under the lens: a hairline over it, no frame of its own. */
const PART = "flex flex-col gap-3 border-t-[length:var(--bw-hair)] border-[color:var(--ink-a12)] pt-5";

function Command({ lines, testId }: { lines: string[]; testId?: string }) {
  return (
    <pre data-testid={testId} className="m-0 max-w-full overflow-x-auto whitespace-pre-wrap break-all rounded-[var(--r-control-lg)] bg-[color:var(--ink-a035)] p-3 font-mono text-[length:var(--fs-mono-md)] leading-[1.55]">
      {lines.join("\n")}
    </pre>
  );
}

function Form({ fn, say, fields }: { fn: string; say: string; fields: [string, string][] }) {
  return (
    <div className="flex flex-col gap-2 pt-1">
      <p className="m-0 font-mono text-[length:var(--fs-mono-lg)] font-medium">{fn}</p>
      <p className="ah-label m-0">{say}</p>
      <dl className="m-0 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 gap-y-1">
        {fields.map(([name, meaning]) => (
          <div key={name} className="contents">
            <dt className="font-mono text-[length:var(--fs-mono-md)] break-all">{name}</dt>
            <dd className="ah-label m-0">{meaning}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** What this site's `/build.json` says, asked once: the copy's file and its sha256. */
function useServedBuild(ask: boolean): ServedBuild | undefined {
  const [build, setBuild] = useState<ServedBuild>();
  useEffect(() => {
    if (!ask) return;
    let live = true;
    fetch("/build.json", { cache: "no-store" })
      .then(async (response) => (response.ok ? readServedBuild(response.headers.get("content-type"), await response.text()) : ({ kind: "none" } as const)))
      .then(
        (value) => live && setBuild(value),
        () => live && setBuild({ kind: "none" }),
      );
    return () => {
      live = false;
    };
  }, [ask]);
  return build;
}

/** The file's size in megabytes, to one place, written as the language writes numbers. */
function megabytes(bytes: number, lang: string): string {
  return new Intl.NumberFormat(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(bytes / 1_000_000);
}

/** The line that serves a folder to this computer only, and the address the copy then has, as a person types it. */
const SERVE = ["python3 -m http.server 8080 --bind 127.0.0.1", "127.0.0.1:8080/ahand.html"];

/** How a copy gets an address, where a crypto app in the browser can see it. */
function Serve() {
  return (
    <>
      <p className="m-0">{t("without-us.copy.serve")}</p>
      <Command lines={SERVE} />
    </>
  );
}

/** Under the lens, on the site: the file's facts, how to check it and how to put it at an address. */
function CopyFacts({ build, lang }: { build: ServedBuild | undefined; lang: string }) {
  const copy = build?.kind === "served" ? build.copy : undefined;
  return (
    <article className={PART} data-testid={TID.about.copy} data-hash={copy?.sha256 ?? ""}>
      <h2 className={H2}>{t("without-us.copy.title")}</h2>
      {build === undefined ? null : copy ? (
        <>
          <p className="ah-meta ah-meta--ink m-0">{t("without-us.copy.facts", { file: copy.file, size: megabytes(copy.bytes, lang) })}</p>
          <p className="m-0">{t("without-us.copy.hash")}</p>
          <p className="ah-meta ah-meta--ink ah-meta--exact m-0 break-all">{copy.sha256}</p>
          <Command lines={[`sha256sum ${copy.file}`]} />
          <Serve />
        </>
      ) : (
        <p className="m-0">{t("without-us.copy.none")}</p>
      )}
    </article>
  );
}

type Said = { kind: "asking" } | { kind: "bad" } | { kind: "silent" } | { kind: "other"; chain: number };

/**
 * A kept copy, under the lens: the network address it reads first. The address is asked which
 * network it is before it is kept, and the page loads again to read through it: every client is
 * made once, at start.
 */
function OwnRpc({ calm = false, onTouch }: { calm?: boolean; onTouch?: () => void }) {
  const kept = readOwnRpc();
  const [text, setText] = useState(kept ?? "");
  const [said, setSaid] = useState<Said>();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (ownRpcProblem(text)) return setSaid({ kind: "bad" });
    setSaid({ kind: "asking" });
    const answer = await askOwnRpc(text, BUILT.chain.id);
    if (answer.kind === "silent") return setSaid({ kind: "silent" });
    if (answer.kind === "other") return setSaid({ kind: "other", chain: answer.chainId });
    keepOwnRpc(text);
    window.location.reload();
  };
  const reset = () => {
    keepOwnRpc(undefined);
    window.location.reload();
  };
  return (
    <article className={calm ? "flex flex-col gap-3" : PART} data-testid={TID.about.rpc} data-value={kept ?? ""} data-calm={calm || undefined}>
      <h2 className={H2}>
        <label htmlFor="without-us-rpc">{t("without-us.rpc.title")}</label>
      </h2>
      <form onSubmit={submit} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3" noValidate>
        <input
          id="without-us-rpc"
          data-testid={TID.about.rpcInput}
          className="ah-input min-h-[44px] min-w-0 flex-1 font-mono text-[length:var(--fs-mono-md)]"
          value={text}
          onFocus={onTouch}
          onChange={(event) => {
            setText(event.target.value);
            setSaid(undefined);
          }}
          aria-describedby="without-us-rpc-hint"
          aria-invalid={said && said.kind !== "asking" ? true : undefined}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          inputMode="url"
          placeholder={BUILT.chain.rpcUrls[0] ?? "https://…"}
        />
        <QuietButton type="submit" data-testid={TID.about.rpcUse} disabled={said?.kind === "asking"} className="min-h-[44px] self-start sm:self-auto">
          {t("without-us.rpc.use")}
        </QuietButton>
      </form>
      <p id="without-us-rpc-hint" className="ah-label ah-label--dim m-0">
        {t("without-us.rpc.hint")}
      </p>
      {said?.kind === "asking" ? (
        <p className="ah-label m-0" role="status" data-testid={TID.about.rpcSaid} data-value="asking">
          {t("without-us.rpc.asking")}
        </p>
      ) : null}
      {said && said.kind !== "asking" ? (
        <div data-testid={TID.about.rpcSaid} data-value={said.kind}>
          <ErrorBand what={said.kind === "other" ? t("without-us.rpc.other", { chain: said.chain }) : t(said.kind === "bad" ? "without-us.rpc.bad" : "without-us.rpc.silent")} />
        </div>
      ) : null}
      {kept ? (
        <QuietButton compact className="self-start" data-testid={TID.about.rpcReset} onClick={reset}>
          {t("without-us.rpc.reset")}
        </QuietButton>
      ) : null}
    </article>
  );
}

/**
 * Whether the build's network has been silent at some moment of this visit while `listen` held:
 * in a kept copy only (the site asks the network nothing here). Once true it stays true.
 */
function useSilentOnce(listen: boolean): boolean {
  const { offline } = useChainStatus(config.chain.id, listen);
  const [silent, setSilent] = useState(listen && offline);
  useEffect(() => {
    if (listen && offline) setSilent(true);
  }, [listen, offline]);
  return silent;
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <section className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-6 py-10 md:px-10" data-screen="without-us">
      <Title>{t("without-us.title")}</Title>
      {children}
    </section>
  );
}

export default function WithoutUsScreen() {
  const lang = useLang(); // re-render on a language switch
  const own = isCopy();
  // A field already touched under the lens stays where it is: it never moves while being typed in.
  const [touched, setTouched] = useState(false);
  const silent = useSilentOnce(own && !touched);
  // A page opened from disk: it reads the chain, and a crypto app in the browser cannot see it.
  const asFile = own && typeof window !== "undefined" && window.location.protocol === "file:";
  const build = useServedBuild(!own);
  const copy = build?.kind === "served" ? build.copy : undefined;
  const core = config.cores.canonical ?? config.cores.trusted[0]?.core ?? "";
  const rpc = config.chain.rpcUrls[0] ?? "https://…";
  const env = `RPC=${rpc} CORE=${core}`;
  return (
    <Frame>
      {own ? (
        <div className="flex flex-col gap-3">
          <p className="m-0 text-[length:var(--fs-body-lg)]" data-testid={TID.about.own}>
            {t("without-us.own")}
          </p>
          {asFile ? (
            <p className="ah-note m-0" data-testid={TID.about.asFile}>
              {t("without-us.asFile")}
            </p>
          ) : null}
          {silent ? <OwnRpc calm /> : null}
        </div>
      ) : (
        <div className="flex flex-col gap-3 sm:max-w-[420px]">
          {/* The file is named by the build's own record; until it is read, the name every build writes it under. */}
          <ActButton href={`/${copy?.file ?? "ahand.html"}`} download data-testid={TID.about.getApp} aria-describedby="without-us-keep">
            {t("without-us.get")}
          </ActButton>
          <p id="without-us-keep" className="ah-label m-0">
            {t("without-us.keep")}
          </p>
          {privyMarked() ? (
            <p className="ah-note m-0" data-testid={TID.about.email}>
              {t("without-us.email")}
            </p>
          ) : null}
        </div>
      )}

      <Proof>
        {own ? silent ? null : <OwnRpc onTouch={() => setTouched(true)} /> : <CopyFacts build={build} lang={lang} />}
        {asFile ? (
          <article className={PART} data-testid={TID.about.serve}>
            <h2 className={H2}>{t("without-us.serve.title")}</h2>
            <Serve />
          </article>
        ) : null}

        <article className={PART} data-testid={TID.about.exitFile}>
          <h2 className={H2}>{t("without-us.file.title")}</h2>
          <p className="m-0">{t("without-us.file.body")}</p>
          <QuietAnchor href="/exit.html" download="ahand-exit.html" testId={TID.about.download}>
            {t("without-us.file.download")}
          </QuietAnchor>
          <p className="ah-meta m-0">exit.html · {t("without-us.file.size")}</p>
        </article>

        <article className={PART}>
          <h2 className={H2}>{t("without-us.command.title")}</h2>
          <p className="m-0">{t("without-us.command.body")}</p>
          <Command
            testId={TID.about.command}
            lines={[
              `${env} bash contracts/exit/ahand.sh status 12`,
              `${env} bash contracts/exit/ahand.sh refund 12 -- --ledger`,
              `${env} bash contracts/exit/ahand.sh pending <token> <payee>`,
              `${env} bash contracts/exit/ahand.sh withdraw <token> <payee> -- --ledger`,
            ]}
          />
          <p className="m-0">{t("without-us.command.thank")}</p>
          <Command lines={[`bun tools/ahand.ts thank-calldata '<give address>' --rpc ${rpc} --out thank.hex`, `${env} bash contracts/exit/ahand.sh thank thank.hex -- --ledger`]} />
        </article>

        <article className={PART} data-testid={TID.about.explorer}>
          <h2 className={H2}>{t("without-us.explorer.title")}</h2>
          <p className="m-0">{t("without-us.explorer.body")}</p>
          {core ? <OnExplorer address={core} /> : null}
          <Form fn="refund" say={t("without-us.explorer.refund")} fields={[["handId (uint256)", t("without-us.explorer.handId")]]} />
          <Form
            fn="withdraw"
            say={t("without-us.explorer.withdraw")}
            fields={[
              ["token (address)", t("without-us.explorer.token")],
              ["payee (address)", t("without-us.explorer.payee")],
              ["to (address)", t("without-us.explorer.to")],
              ["amount (uint256)", t("without-us.explorer.amount")],
            ]}
          />
          <Form
            fn="thank"
            say={t("without-us.explorer.thank")}
            fields={[
              ["handId (uint256)", t("without-us.explorer.handId")],
              ["signedShakes (tuple[])", t("without-us.explorer.shakes")],
              ["signedGive (tuple)", t("without-us.explorer.give")],
              ["dataHash (bytes32)", t("without-us.explorer.dataHash")],
            ]}
          />
        </article>

        <footer className="flex flex-col gap-1 border-t-[length:var(--bw-hair)] border-[color:var(--ink-a12)] pt-5" data-testid={TID.about.core}>
          <p className="ah-label m-0">{t("without-us.core")}</p>
          <p className="ah-meta ah-meta--ink ah-meta--exact m-0 text-[length:var(--fs-mono-lg)]">{core}</p>
          {core ? <OnExplorer address={core} /> : null}
          <p className="ah-meta m-0">{t("without-us.chain", { chain: config.chain.id, name: chainName(config.chain) })}</p>
        </footer>
      </Proof>
    </Frame>
  );
}

/** A quiet link that saves a file: the look of the quiet button, on an anchor. */
function QuietAnchor({ href, download, testId, children }: { href: string; download: string; testId: string; children: ReactNode }) {
  return (
    <a href={href} download={download} data-testid={testId} className="ah-quiet inline-flex min-h-[44px] items-center self-start no-underline">
      {children}
    </a>
  );
}
