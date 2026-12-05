import { consentMessage, consentTypedData, mainnetClient, readPerson } from "@ahand/sdk";
import { useMemo, useState, type ReactNode } from "react";
import { isAddressEqual, type Hex } from "viem";

import { config } from "../../config";
import { t, useLang } from "../../i18n";
import { CopyRow, ErrorBand, Proof, QuietButton } from "../../ui";
import { useOpened } from "../../store/memory";
import { ConnectSheet, useTypedSigner, useWallet } from "../../wallet";
import { readConsentLink, typedName } from "./consent";

/**
 * /consent: the person a guarded Hand's rule names by ENS name says "it's me" (READER §5.7). They
 * type their name, read the plain text, and confirm it with the account their name points to
 * (EIP-712, as every confirmation in aHand): it names the Hand and the one answer it stands behind, moves no
 * money, and goes back to whoever answers, who seals it to the mod with the answer. Nothing here is
 * sent anywhere: the page reads the name on mainnet to say whether the signature will match.
 */

type Signed =
  | { kind: "idle" }
  | { kind: "asking" }
  | { kind: "no"; why: "rejected" | "failed" }
  | { kind: "done"; sig: Hex; check: { ok: boolean; addr: string; block: number } | "unread" };

function Frame({ children }: { children: ReactNode }) {
  return (
    <section className="mx-auto flex w-full max-w-[680px] flex-col gap-6 px-6 pb-16 pt-8 md:px-10" data-screen="consent">
      <h1 className="m-0 text-[length:var(--fs-title-m)] font-extrabold leading-[1.06] tracking-[-0.03em] md:text-[length:var(--fs-title)]">{t("consent.title")}</h1>
      {children}
    </section>
  );
}

export default function ConsentScreen() {
  useLang();
  // The link's parts ride after `#`, read once by link-intake.ts into the tab's memory.
  const opened = useOpened();
  const link = useMemo(() => readConsentLink(opened?.fragment ?? ""), [opened?.fragment]);
  const wallet = useWallet();
  const signer712 = useTypedSigner();
  const [typed, setTyped] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [signed, setSigned] = useState<Signed>({ kind: "idle" });
  const name = typedName(typed);

  if (!link) {
    return (
      <Frame>
        <div data-testid="consent-error" data-value="link">
          <ErrorBand what={t("consent.badLink")} />
        </div>
      </Frame>
    );
  }
  const message = name ? consentMessage({ name, ...link }) : undefined;

  async function sign() {
    if (!message || !name || !link || !wallet.address) return setConnecting(true);
    const signer = wallet.address;
    setSigned({ kind: "asking" });
    // EIP-712, as every confirmation in aHand: the wallet shows the name, the answer, the Hand.
    const answer = await signer712.sign(consentTypedData({ name, ...link }) as unknown as Parameters<typeof signer712.sign>[0]);
    if (!answer.ok) return setSigned({ kind: "no", why: answer.reason === "rejected" ? "rejected" : "failed" });
    const sig: Hex = answer.signature;
    // Whether it will count: the name's address on mainnet now (the mod reads it again), through the
    // site's configured mainnet RPCs only; a site without them says the name could not be checked.
    let check: { ok: boolean; addr: string; block: number } | "unread" = "unread";
    const rpcs = config.guard?.mainnet?.rpcUrls ?? [];
    if (rpcs.length) {
      try {
        const read = await readPerson(mainnetClient(rpcs), name);
        check = { ok: isAddressEqual(read.addr, signer), addr: read.addr, block: read.block };
      } catch {
        check = "unread";
      }
    }
    setSigned({ kind: "done", sig, check });
  }

  return (
    <Frame>
      <p className="m-0">{t("consent.why")}</p>
      <label className="ah-field" htmlFor="consent-name">
        <span className="ah-field__label">{t("consent.name.label")}</span>
      </label>
      <input
        id="consent-name"
        data-testid="consent-name"
        className="ah-input"
        value={typed}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        placeholder="alex.eth"
        aria-describedby="consent-name-hint"
        onChange={(event) => {
          setTyped(event.target.value);
          setSigned({ kind: "idle" });
        }}
      />
      <span id="consent-name-hint" className="ah-label -mt-4">
        {t("consent.name.hint")}
      </span>
      {message ? (
        <div className="flex flex-col gap-2">
          <span className="ah-label">{t("consent.text.label")}</span>
          <pre className="ah-note m-0 whitespace-pre-wrap break-all" data-testid="consent-text">
            {message}
          </pre>
        </div>
      ) : null}
      {wallet.status === "connected" ? (
        <QuietButton data-testid="consent-sign" disabled={!message || signed.kind === "asking"} onClick={() => void sign()}>
          {signed.kind === "asking" ? t("consent.signing") : t("consent.sign")}
        </QuietButton>
      ) : (
        <QuietButton data-testid="consent-connect" onClick={() => setConnecting(true)}>
          {t("consent.connect")}
        </QuietButton>
      )}
      {signed.kind === "no" ? <ErrorBand what={t(signed.why === "rejected" ? "consent.rejected" : "consent.failed")} /> : null}
      {signed.kind === "done" ? (
        <div className="flex flex-col gap-3" data-testid="consent-done" data-value={signed.check === "unread" ? "unread" : signed.check.ok ? "match" : "mismatch"}>
          <p className="ah-note m-0" role="status">
            {signed.check === "unread" ? t("consent.unread") : signed.check.ok ? t("consent.match") : t("consent.mismatch")}
          </p>
          <span className="ah-field__label">{t("consent.code")}</span>
          <CopyRow value={signed.sig} />
          {signed.check !== "unread" && wallet.address ? (
            <Proof>
              <p className="ah-meta ah-meta--exact m-0 break-all">{t("consent.lens", { address: wallet.address, name: name ?? "", addr: signed.check.addr, block: String(signed.check.block) })}</p>
            </Proof>
          ) : null}
        </div>
      ) : null}
      {connecting ? <ConnectSheet onClose={() => setConnecting(false)} /> : null}
    </Frame>
  );
}
