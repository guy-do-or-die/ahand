import { Component, type ReactNode } from "react";

import { t } from "../i18n";
import { TID } from "../testids";
import { Title } from "../ui";
import { CrashDetails } from "./CrashDetails";

/**
 * Catches a screen that throws while drawing. It shows one sentence and a way to try again:
 * never the error's message, or anything the error carried (it could hold a link).
 * Nothing is logged; main.tsx also silences React's own reporting of caught errors. A build that
 * counts offers to send the error's class and place, which the person reads first (CrashDetails.tsx).
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean; error?: unknown }> {
  override state: { failed: boolean; error?: unknown } = { failed: false };

  static getDerivedStateFromError(error: unknown): { failed: boolean; error: unknown } {
    return { failed: true, error };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <section role="alert" data-testid={TID.shell.crash} className="mx-auto w-full max-w-[680px] px-6 py-12 md:px-10">
        <Title className="mb-3">
          {t("common.crash.title")}
        </Title>
        <p className="m-0 mb-6 text-[length:var(--fs-body-lg)] leading-[1.5]">{t("common.crash.body")}</p>
        <button type="button" className="ah-quiet" data-testid={TID.shell.crashRetry} onClick={() => this.setState({ failed: false, error: undefined })}>
          {t("common.crash.retry")}
        </button>
        <div className="mt-5">
          <CrashDetails error={this.state.error} />
        </div>
      </section>
    );
  }
}
