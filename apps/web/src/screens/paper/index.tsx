import { useEffect, useState } from "react";

import { t, useLang, type Lang } from "../../i18n";
import { TID } from "../../testids";
import type { Paper } from "../../../paper/render";
import { pdfName } from "../../../paper/name";
import "./paper.css";

/**
 * The whitepaper, in the language the site speaks: what aHand stands on, with its studies, its
 * decisions and its game theory. The text is docs/whitepaper/whitepaper.<lang>.md, built at commit
 * time into content.<lang>.ts (apps/web/paper/build.ts), so the page holds no Markdown parser and
 * its formulas are MathML. Each language is a chunk of its own, loaded when it is shown.
 *
 * At the top, the draft mark, the version and the date, and the PDF of this version in this
 * language (public/paper). The contents move to a section without touching the address: a
 * fragment there would be read as a Hand's link (link-intake.ts).
 */

/** The licence's own page; the build's audit lists it among the links the site's words lead to. */
const LICENCE_HREF = "https://creativecommons.org/licenses/by/4.0/";

const LOAD: Record<Lang, () => Promise<{ default: Paper }>> = {
  en: () => import("./content.en"),
  ru: () => import("./content.ru"),
};

/** The paper in `lang`: undefined while it is on its way, "failed" when it did not come. */
function usePaper(lang: Lang): Paper | "failed" | undefined {
  const [paper, setPaper] = useState<{ lang: Lang; paper: Paper | "failed" }>();
  useEffect(() => {
    let live = true;
    LOAD[lang]().then(
      (module) => live && setPaper({ lang, paper: module.default }),
      (error: unknown) => {
        if (live) setPaper({ lang, paper: "failed" });
        throw error;
      },
    );
    return () => {
      live = false;
    };
  }, [lang]);
  return paper?.lang === lang ? paper.paper : undefined;
}

function longDate(date: string, lang: Lang): string {
  return new Intl.DateTimeFormat(lang, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
}

export default function PaperScreen() {
  const lang = useLang();
  const read = usePaper(lang);
  const paper = read === "failed" ? undefined : read;
  useEffect(() => {
    if (paper) document.title = `${paper.meta.title} ${t("paper.draft")}`;
  }, [paper]);
  if (!paper) return <section className="paper-page" data-screen="paper" data-testid={TID.paper.screen} aria-busy={read === undefined} data-holds={read === undefined ? "" : undefined} />;
  const { meta, toc, html } = paper;
  return (
    <article className="paper-page" data-screen="paper" data-testid={TID.paper.screen} data-version={meta.version} lang={lang}>
      <header className="paper-head">
        <p className="paper-head__draft" data-testid={TID.paper.draft}>
          {t("paper.draft")}
        </p>
        <h1 className="paper-head__title">{meta.title}</h1>
        <p className="paper-head__subtitle">{meta.subtitle}</p>
        <p className="paper-head__meta">
          {meta.authors} · {t("paper.meta", { version: meta.version, date: longDate(meta.date, lang) })} ·{" "}
          <a href={LICENCE_HREF} target="_blank" rel="noopener noreferrer" data-testid={TID.paper.licence}>
            {meta.license}
          </a>
        </p>
        <a href={`/paper/${pdfName(meta.version, lang)}`} download className="paper-head__pdf" data-testid={TID.paper.pdf}>
          {t("paper.pdf")}
        </a>
      </header>
      <section className="paper-abstract" aria-labelledby="paper-abstract">
        <h2 id="paper-abstract">{t("paper.abstract")}</h2>
        <p>{meta.abstract}</p>
      </section>
      <nav className="paper-contents" aria-labelledby="paper-contents" data-testid={TID.paper.contents}>
        <h2 id="paper-contents">{t("paper.contents")}</h2>
        <ol>
          {toc.map((heading) => (
            <li key={heading.id}>
              <button type="button" onClick={() => document.getElementById(heading.id)?.scrollIntoView({ behavior: "smooth", block: "start" })}>
                {heading.text}
              </button>
            </li>
          ))}
        </ol>
      </nav>
      {/* Built from this repository's own Markdown at commit time, never from a reader's input. */}
      <div className="paper-body" dangerouslySetInnerHTML={{ __html: html }} />
    </article>
  );
}
